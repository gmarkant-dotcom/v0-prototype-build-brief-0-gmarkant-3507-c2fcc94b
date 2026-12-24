import { orgIdsFromColumns, orgIdFromColumn, resolveOrgIdForUser, type OrgId } from "@/lib/entitlements"
import { NextResponse } from "next/server"
import { resolveVendorBidStatus } from "@/lib/vendor-bid-status"
import { createClient as createServiceClient, SupabaseClient } from "@supabase/supabase-js"
import { serializeBudget, formatBudgetForDisplay } from "@/lib/rfp-response-fields"
import { buildAgencyBidNotificationEmail, buildAgencyPoolNotificationEmail, buildVendorConfirmationEmail, resolveOrgNotificationRecipients, sendToOrgRecipients, sendTransactionalEmail } from "@/lib/email"
import { normalizeBusinessCriteriaRequired, withBusinessCriteriaDefaults, normalizeAcknowledgments } from "@/lib/business-criteria"
import { normalizeBudgetCategories, normalizeBudgetLines } from "@/lib/budget-categories"
import { isBiddingClosed, BIDDING_CLOSED_API_MESSAGE } from "@/lib/bid-close"
import { buildProposalSectionsForSave, normalizeProposalSections } from "@/lib/proposal-sections"
import { isFreeEmailDomain, getEmailDomain } from "@/lib/email-domains"
import { markBidSummaryPending } from "@/lib/bid-summary-generation"
import { selectVendorResponse } from "@/lib/server/rfp-response-private"
import { validateTermsDisclosure } from "@/lib/terms-disclosure"
import { notifyBidSubmitted } from "@/lib/notifications"
import { recordMilestone } from "@/lib/milestone-events"
import { escapeLikePattern, exactEmailIlike, sameEmail } from "@/lib/email-match"
import { buildGuestBidContent } from "@/lib/guest-bid-row"
import { bidAttachmentProblem, MAX_BID_ATTACHMENTS } from "@/lib/server/bid-attachments"
import { bidEditEmailDue } from "@/lib/server/bid-notices"
import { dbRefusalResponse } from "@/lib/server/db-refusal"
import { guestReferenceMaterials } from "@/lib/server/guest-file-access"
import { unwrapOne } from "@/lib/org-contact"
import { companyNameOf } from "@/lib/server/company-name"

export const dynamic = "force-dynamic"

type PoolClassification = {
  poolStatus: "existing_user_added" | "ghost_created" | "domain_match_flagged" | "self_account_skipped"
  domainMatchProfileId: string | null
}

/**
 * Auto-adds a guest bidder to the lead agency's partner pool (magic link auto-add).
 * Callers must wrap this in try/catch - classification failures must never block or
 * fail the bid submission itself, only be logged.
 *
 * Activation here (Case 1) stays partner-initiated by design - the vendor is submitting a
 * real bid on this agency's RFP, an affirmative act, unlike an agency-side import matching
 * an email with no consent from the matched person. Self-partnership must still be
 * impossible either way (shared self-guard concern with lib/server/partner-import-guard.ts,
 * even though this route doesn't import that module - the domain-match logic below is
 * specific to this flow and intentionally untouched).
 */
async function classifyGuestVendorForPool(
  supabase: SupabaseClient,
  // The ORGANIZATION of the account that holds this address, never the person's own id.
  params: { agencyId: string; vendorEmail: string; matchedOrgId: OrgId | null }
): Promise<PoolClassification> {
  const { agencyId, vendorEmail, matchedOrgId } = params

  if (matchedOrgId && matchedOrgId === agencyId) {
    return { poolStatus: "self_account_skipped", domainMatchProfileId: null }
  }

  // Case 1: vendor email matches an existing account.
  if (matchedOrgId) {
    const byId = await supabase
      .from("partnerships")
      .select("id, vendor_org_id")
      .eq("lead_org_id", agencyId)
      .eq("vendor_org_id", matchedOrgId)
      .limit(1)
      .maybeSingle()
    if (byId.error) throw byId.error

    let existingPartnership = byId.data as { id: string; vendor_org_id: string | null } | null

    // A partnership between this agency and this email may already exist with no
    // vendor_org_id yet - e.g. a manual invite-by-email sent before the vendor had an
    // account, or an older unclaimed magic-link ghost row. The vendor_org_id-only lookup
    // above misses it, and inserting a new row for the same (lead_org_id, partner_email)
    // would collide with it. Check by email too before deciding to insert.
    if (!existingPartnership) {
      const byEmail = await supabase
        .from("partnerships")
        .select("id, vendor_org_id, partner_email")
        .eq("lead_org_id", agencyId)
        .ilike("partner_email", exactEmailIlike(vendorEmail))
        .limit(1)
        .maybeSingle()
      if (byEmail.error) throw byEmail.error
      existingPartnership = sameEmail(byEmail.data?.partner_email as string | null | undefined, vendorEmail)
        ? (byEmail.data as { id: string; vendor_org_id: string | null })
        : null
    }

    if (!existingPartnership) {
      const { error: insertErr } = await supabase.from("partnerships").insert({
        lead_org_id: agencyId,
        vendor_org_id: matchedOrgId,
        partner_email: vendorEmail,
        status: "active",
        profile_status: "active",
      })
      if (insertErr) throw insertErr
    } else if (!existingPartnership.vendor_org_id) {
      // Found by email, unclaimed - claim it onto this profile instead of inserting a
      // duplicate row for the same (lead_org_id, partner_email).
      const { error: claimErr } = await supabase
        .from("partnerships")
        .update({ vendor_org_id: matchedOrgId, profile_status: "active", updated_at: new Date().toISOString() })
        .eq("id", existingPartnership.id)
      if (claimErr) throw claimErr
    }
    return { poolStatus: "existing_user_added", domainMatchProfileId: null }
  }

  // Case 3: no exact profile match, but a custom (non-free) company domain shared with
  // another existing profile - flag for manual review. A ghost partnership row is still
  // created below (same as Case 2) so the vendor shows up in the pool's Discovered/Invited
  // sections either way; the "Domain Match - Review" badge (driven by poolStatus, cross-
  // referenced from rfp_magic_tokens on read) is what flags it for manual review, not
  // whether it gets a pool row at all.
  let poolStatus: PoolClassification["poolStatus"] = "ghost_created"
  let domainMatchProfileId: string | null = null
  if (!isFreeEmailDomain(vendorEmail)) {
    const domain = getEmailDomain(vendorEmail)
    if (domain) {
      const { data: domainMatch, error: domainErr } = await supabase
        .from("profiles")
        .select("id, email")
        .ilike("email", `%@${escapeLikePattern(domain)}`)
        .limit(1)
        .maybeSingle()
      if (domainErr) throw domainErr
      if (domainMatch?.id && getEmailDomain((domainMatch.email as string | null) ?? "") === domain) {
        poolStatus = "domain_match_flagged"
        domainMatchProfileId = domainMatch.id as string
      }
    }
  }

  // Case 2 (and the domain-match-flagged case above) - create a ghost partnership row so
  // the vendor shows up in the pool. No invitation_sent_at here: the vendor bid via a magic
  // link they already had, nobody sent them an invitation to join the network, so this
  // lands in Discovered, not Invited.
  const { data: existingGhost, error: ghostLookupErr } = await supabase
    .from("partnerships")
    .select("id, partner_email")
    .eq("lead_org_id", agencyId)
    .ilike("partner_email", exactEmailIlike(vendorEmail))
    .limit(1)
    .maybeSingle()
  if (ghostLookupErr) throw ghostLookupErr
  if (!sameEmail(existingGhost?.partner_email as string | null | undefined, vendorEmail)) {
    const { error: insertErr } = await supabase.from("partnerships").insert({
      lead_org_id: agencyId,
      vendor_org_id: null,
      partner_email: vendorEmail,
      profile_status: "unclaimed",
      status: "pending",
    })
    if (insertErr) throw insertErr
  }
  return { poolStatus, domainMatchProfileId }
}

function getServiceSupabase() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return null
  }
  // Service role required throughout: guests have no authenticated session for RLS.
  return createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
}

// ---------------------------------------------------------------------------------------------
// WHAT A GUEST RECEIVES. A guest is a vendor holding a bearer link, with no session.
//
// rfp_magic_tokens is read by an explicit column list, never "*", and the GET answers with
// explicitly built objects, never a spread row. The token row also carries agency-only data the
// guest screen (app/rfp/respond/[token]/page.tsx) never reads: evaluation_criteria (the rubric),
// reference_materials.output_template_config, org_id, project_id, response_id, pool_status,
// domain_match_profile_id (another company's profile id), and the token itself.
//
// Owner rulings applied here (2026-10-12, D2/D3): the client name is hidden from vendors unless an
// RFP turns it on. Step C: it is sent only from rfp_magic_tokens.client_name_released, which the
// agency's per-RFP toggle sets (118/119), never from projects.client_name. A vendor sees only the
// budget released for its own scope line; projects.budget_range is the whole project's figure and
// the token carries no per-line release, so no budget is sent.
// ---------------------------------------------------------------------------------------------

/** Base token columns, present since before the migration log (057-070). */
const GUEST_TOKEN_BASE_COLUMNS = [
  "token",
  "org_id",
  "project_id",
  "vendor_email",
  "vendor_name",
  "scope_item_name",
  "scope_item_description",
  "reference_materials",
  "business_criteria_required",
  "require_terms_disclosure",
  "status",
  "response_id",
  "expires_at",
  "submitted_at",
  "created_at",
] as const

/** 072, 074, 076, 118. Applied, but dropped on 42703 so a database without them still serves the link. */
const GUEST_TOKEN_OPTIONAL_COLUMNS = [
  "budget_categories",
  "response_deadline",
  "close_bidding_at_deadline",
  "client_name_released",
] as const

type GuestTokenRow = {
  token: string
  org_id: string
  project_id: string | null
  vendor_email: string | null
  vendor_name: string | null
  scope_item_name: string | null
  scope_item_description: string | null
  reference_materials: unknown
  business_criteria_required: unknown
  require_terms_disclosure: boolean | null
  status: string | null
  response_id: string | null
  expires_at: string
  submitted_at: string | null
  created_at: string | null
  budget_categories?: unknown
  response_deadline?: string | null
  close_bidding_at_deadline?: boolean | null
  client_name_released?: string | null
}

async function selectGuestToken(
  supabase: SupabaseClient,
  token: string
): Promise<{ data: GuestTokenRow | null; error: { code?: string; message: string } | null }> {
  const run = (columns: readonly string[]) =>
    supabase.from("rfp_magic_tokens").select(columns.join(", ")).eq("token", token).maybeSingle()
  const first = await run([...GUEST_TOKEN_BASE_COLUMNS, ...GUEST_TOKEN_OPTIONAL_COLUMNS])
  if (!first.error || first.error.code !== "42703") {
    return { data: (first.data as unknown as GuestTokenRow | null) ?? null, error: first.error }
  }
  const second = await run(GUEST_TOKEN_BASE_COLUMNS)
  return { data: (second.data as unknown as GuestTokenRow | null) ?? null, error: second.error }
}

/** The token fields the guest screen reads. Its own vendor_email drives the account-match and sign-up links. */
function guestTokenView(row: GuestTokenRow) {
  return {
    vendor_email: row.vendor_email,
    require_terms_disclosure: row.require_terms_disclosure,
    created_at: row.created_at,
    submitted_at: row.submitted_at,
    budget_categories: normalizeBudgetCategories(row.budget_categories),
    response_deadline: row.response_deadline ?? null,
    close_bidding_at_deadline: row.close_bidding_at_deadline ?? null,
    expires_at: row.expires_at,
  }
}

/** The submitted bid, minus its row id and updated_at, which the screen never reads. */
const GUEST_RESPONSE_KEYS = [
  "proposal_text",
  "budget_proposal",
  "timeline_proposal",
  "payment_terms",
  "terms_disclosure",
  "attachments",
  "business_criteria_responses",
  "business_criteria_acknowledgments",
  "budget_lines",
  "proposal_sections",
  "status",
  "agency_feedback",
  "feedback_updated_at",
  "submitted_at",
] as const

function guestResponseView(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of GUEST_RESPONSE_KEYS) if (key in row) out[key] = row[key]
  return out
}

function labelFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname
    const last = decodeURIComponent(pathname.split("/").pop() || "")
    return last || "Attachment"
  } catch {
    return "Attachment"
  }
}

function normalizeGuestAttachments(raw: unknown): { type: string; label: string; url: string }[] {
  if (!Array.isArray(raw)) return []
  const out: { type: string; label: string; url: string }[] = []
  // One more than a bid may hold, so that too many is refused in words and never cut off quietly.
  for (const item of raw.slice(0, MAX_BID_ATTACHMENTS + 1)) {
    // Legacy shape: a bare URL string, with no label/type of its own.
    if (typeof item === "string") {
      const url = item.trim()
      if (!url) continue
      out.push({ type: "other", label: labelFromUrl(url), url })
      continue
    }
    // Current shape: { type: 'file' | 'link', label, url } from the guest response form.
    if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>
      const url = typeof obj.url === "string" ? obj.url.trim() : ""
      if (!url) continue
      const type = obj.type === "link" ? "link" : obj.type === "file" ? "file" : "other"
      const label = typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : labelFromUrl(url)
      out.push({ type, label, url })
    }
  }
  return out
}

/**
 * Who is asking: the company's name, and the logo its contact person uploaded. org_id is a COMPANY's
 * id, so it is never looked up among people. Exactly these three fields reach a guest, and no id.
 * company_logo_url is the company's logo; avatar_url is a personal photo and is not shown here.
 */
async function readAskingAgency(supabase: NonNullable<ReturnType<typeof getServiceSupabase>>, orgId: string | null) {
  if (!orgId) return { view: null, error: null }
  const { data, error } = await supabase
    .from("organizations")
    .select("name, primary_contact:profiles!primary_contact_user_id(display_name, company_logo_url)")
    .eq("id", orgId)
    .maybeSingle()
  if (!data) return { view: null, error }
  type Contact = { display_name: string | null; company_logo_url: string | null }
  const contact = unwrapOne(data.primary_contact as unknown as Contact | Contact[] | null)
  return {
    view: {
      company_name: (data.name as string | null)?.trim() || null,
      display_name: contact?.display_name ?? null,
      company_logo_url: contact?.company_logo_url ?? null,
    },
    error,
  }
}

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const route = "/api/rfp/guest/[token]"
  try {
    const { token } = await params
    const supabase = getServiceSupabase()
    if (!supabase) {
      return NextResponse.json({ error: "Missing Supabase service configuration" }, { status: 500 })
    }

    const { data: tokenRow, error: tokenErr } = await selectGuestToken(supabase, token)

    if (tokenErr) {
      console.error("[api] failure", { route, method: "GET", code: 500, message: tokenErr.message })
      return NextResponse.json({ error: "Failed to load invitation" }, { status: 500 })
    }
    if (!tokenRow) {
      return NextResponse.json({ error: "not_found" }, { status: 404 })
    }

    const isExpired = new Date(tokenRow.expires_at as string).getTime() <= Date.now()
    if (isExpired) {
      if (tokenRow.status !== "expired") {
        await supabase.from("rfp_magic_tokens").update({ status: "expired" }).eq("token", token)
      }
      const { view } = await readAskingAgency(supabase, tokenRow.org_id)
      return NextResponse.json(
        {
          error: "expired",
          agencyName: view?.company_name ?? view?.display_name ?? null,
          submitted: Boolean(tokenRow.response_id),
          expiredAt: tokenRow.expires_at,
        },
        { status: 410 }
      )
    }

    // Project/agency/scope-item context is needed for the "RFP Details" tab regardless of
    // whether a bid has already been submitted, so fetch it up front for both branches.
    // No id, projects.client_name or budget_range: see "WHAT A GUEST RECEIVES" above. No
    // projects.description either: it is the agency's internal text until the owner rules otherwise
    // (2026-12-22). The guest reads the scope item's description, which was written for the vendor.
    const [{ data: project, error: projectErr }, { view: agencyView, error: agencyErr }] = await Promise.all([
      supabase
        .from("projects")
        .select("name, start_date, end_date")
        .eq("id", tokenRow.project_id)
        .maybeSingle(),
      readAskingAgency(supabase, tokenRow.org_id),
    ])
    if (projectErr || agencyErr) {
      console.error("[api] failure", {
        route,
        method: "GET",
        code: 500,
        message: projectErr?.message || agencyErr?.message,
      })
      return NextResponse.json({ error: "Failed to load brief" }, { status: 500 })
    }

    // Keyed on scope_item_name rather than scope_item_id: the agency UI's scope item ids
    // (Date.now().toString()) aren't valid uuids, so scope_item_id is often left null even
    // when a scope item snapshot was provided — see app/api/agency/rfp/magic-link/route.ts.
    const scopeItem = tokenRow.scope_item_name
      ? { name: tokenRow.scope_item_name, description: tokenRow.scope_item_description || null }
      : null
    // reference_materials is stored as { materials, output_template_config } — output_template_config
    // is an internal agency-side setting and is intentionally not exposed to guests. Older rows may
    // still hold a bare array from before that shape existed, so support both.
    const referenceMaterials = guestReferenceMaterials(tokenRow.reference_materials)
    const projectView = project
      ? {
          name: project.name ?? null,
          // Step C: the released client name only (null unless the agency shows it, D3).
          client_name: tokenRow.client_name_released ?? null,
          start_date: project.start_date ?? null,
          end_date: project.end_date ?? null,
        }
      : null

    if (tokenRow.status === "submitted" && tokenRow.response_id) {
      // 109: an explicit guest column list, never "*". The whole row carried the lead agency's
      // composite_score and AI bid summaries to anyone holding the token.
      const { data: response, error: responseErr } = await selectVendorResponse<Record<string, unknown>>((columns) =>
        supabase.from("partner_rfp_responses").select(columns).eq("id", tokenRow.response_id).maybeSingle()
      )
      if (responseErr) {
        console.error("[api] failure", { route, method: "GET", code: 500, message: responseErr.message })
        return NextResponse.json({ error: "Failed to load submitted bid" }, { status: 500 })
      }
      const vendorEmail = (tokenRow.vendor_email || "").trim().toLowerCase()
      const { data: matchedProfile } = await supabase
        .from("profiles")
        .select("id, email")
        .ilike("email", exactEmailIlike(vendorEmail))
        .limit(1)
        .maybeSingle()
      const is_existing_partner = Boolean(matchedProfile?.id) && sameEmail(matchedProfile?.email as string | null | undefined, vendorEmail)
      console.log("[api] success", { route, method: "GET", projectId: tokenRow.project_id, responseId: tokenRow.response_id, status: "submitted" })
      return NextResponse.json({
        status: "submitted",
        token: guestTokenView(tokenRow),
        project: projectView,
        scopeItem,
        agency: agencyView,
        reference_materials: referenceMaterials,
        business_criteria_required: normalizeBusinessCriteriaRequired(tokenRow.business_criteria_required),
        is_existing_partner,
        response: response
          ? {
              ...guestResponseView(response),
              // partner_rfp_responses may not carry its own submitted_at; the token row's
              // submitted_at (set on every (re)submission) is the reliable source.
              submitted_at: response.submitted_at || tokenRow.submitted_at,
            }
          : null,
      })
    }

    console.log("[api] success", { route, method: "GET", projectId: tokenRow.project_id, status: "active" })
    return NextResponse.json({
      status: "active",
      token: guestTokenView(tokenRow),
      project: projectView,
      scopeItem,
      agency: agencyView,
      reference_materials: referenceMaterials,
      business_criteria_required: normalizeBusinessCriteriaRequired(tokenRow.business_criteria_required),
    })
  } catch (error) {
    console.error("[api] failure", {
      route,
      method: "GET",
      code: 500,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: "Failed to load invitation" }, { status: 500 })
  }
}

type PostBody = {
  token?: string
  proposal_text?: string
  budget_proposal?: { amount?: unknown; currency?: unknown; custom?: unknown }
  timeline_proposal?: string
  terms_disclosure?: unknown
  attachments?: unknown
  business_criteria_responses?: unknown
  /** Cannot-meet acknowledgments (S4-1). Column added by migration 071 - see the write
   *  guard around `saveGuestResponseRow` below for pre-migration safety. */
  business_criteria_acknowledgments?: unknown
  /** P2-1/P2-2. Absent on every request shaped like today's. */
  budget_lines?: unknown
  proposal_sections?: unknown
  is_edit?: boolean
}

/**
 * Optional columns a not-yet-applied migration may not have created yet, newest migration
 * first. Dropped one at a time on Postgres undefined_column (42703) so a partially-migrated
 * database still persists everything it can hold. Mirrors the identical guard in the portal
 * response route - the two bid paths write the same table and must degrade the same way.
 *   proposal_sections                  - migration 076 (P2-2)
 *   budget_lines                       - migration 072 (P2-1)
 *   business_criteria_acknowledgments  - migration 071 (S4-1), applied
 */
const OPTIONAL_RESPONSE_COLUMNS = ["proposal_sections", "budget_lines", "business_criteria_acknowledgments"] as const

async function saveGuestResponseRow<T>(
  attempt: (row: Record<string, unknown>) => PromiseLike<{ data: T | null; error: { code?: string; message: string } | null }>,
  row: Record<string, unknown>
): Promise<{ data: T | null; error: { code?: string; message: string } | null }> {
  let current = row
  let result = await attempt(current)
  for (const column of OPTIONAL_RESPONSE_COLUMNS) {
    if (!result.error || result.error.code !== "42703") break
    if (!(column in current)) continue
    console.warn(`[rfp/guest] optional column missing, retrying without it - ${column}`)
    const { [column]: _omitted, ...rest } = current
    current = rest
    result = await attempt(current)
  }
  return result
}

export async function POST(req: Request) {
  const route = "/api/rfp/guest/[token]"
  try {
    const supabase = getServiceSupabase()
    if (!supabase) {
      return NextResponse.json({ error: "Missing Supabase service configuration" }, { status: 500 })
    }

    const body = (await req.json().catch(() => ({}))) as PostBody
    const token = (body.token || "").trim()
    if (!token) {
      return NextResponse.json({ error: "Your bid was not sent. Open the link in your email again." }, { status: 400 })
    }

    const { data: tokenRow, error: tokenErr } = await selectGuestToken(supabase, token)
    if (tokenErr) {
      console.error("[api] failure", { route, method: "POST", code: 500, message: tokenErr.message })
      return NextResponse.json({ error: "Failed to load invitation" }, { status: 500 })
    }
    if (!tokenRow) {
      return NextResponse.json({ error: "Your bid was not sent. This link is no longer valid. Ask the agency for a new one." }, { status: 400 })
    }
    if (new Date(tokenRow.expires_at as string).getTime() <= Date.now()) {
      return NextResponse.json(
        {
          error: "Your bid was not sent. This link has stopped working. Ask the agency for a new one, and copy what you wrote before you close this page.",
          code: "expired",
        },
        { status: 400 }
      )
    }
    // P2-4 trust boundary: the form disables its own submit, so this is the check that actually
    // enforces it. selectGuestToken drops the optional columns on 42703, so the flag is simply
    // undefined before migration 076 and reads as "open", which is today's behavior.
    if (isBiddingClosed({
      close_bidding_at_deadline: tokenRow.close_bidding_at_deadline,
      response_deadline: tokenRow.response_deadline,
    })) {
      return NextResponse.json({ error: BIDDING_CLOSED_API_MESSAGE }, { status: 403 })
    }
    const is_edit = body.is_edit === true
    const alreadySent = () =>
      NextResponse.json(
        { error: "A bid was already sent from this link. Open the link again to see it or change it.", code: "already_submitted" },
        { status: 409 }
      )
    if (tokenRow.status === "submitted" && tokenRow.response_id && !is_edit) return alreadySent()
    if (is_edit && !tokenRow.response_id) {
      return NextResponse.json({ error: "There is no bid to change yet. Open the link again and send one." }, { status: 400 })
    }
    // 121, ruling S1. This route writes on the service role, so migration 121's vendor guard does
    // not see it; the rule is applied here. A guest edit is always a resubmission: it moves draft,
    // submitted or changes requested (under_review) to submitted, keeps shortlisted and
    // meeting_requested, and is refused once the bid is awarded or declined.
    let guestEditStatus = "submitted"
    let alreadyListed: unknown = null
    if (is_edit) {
      const { data: currentBid, error: currentBidErr } = await supabase
        .from("partner_rfp_responses")
        .select("status, attachments")
        .eq("id", tokenRow.response_id)
        .maybeSingle()
      if (currentBidErr || !currentBid) {
        console.error("[api] failure", { route, method: "POST", code: 500, message: currentBidErr?.message ?? "bid row not found" })
        return NextResponse.json({ error: "Failed to load your bid" }, { status: 500 })
      }
      const decision = resolveVendorBidStatus((currentBid.status as string | null) ?? null, "submitted")
      if (!decision.ok) {
        console.log("[api] guest bid edit refused, bid is final", { route, status: decision.current })
        return NextResponse.json({ error: decision.message, code: "bid_final" }, { status: 409 })
      }
      guestEditStatus = decision.status
      alreadyListed = currentBid.attachments
    }

    const proposal_text = (body.proposal_text || "").toString().trim()
    const amount = Number(body.budget_proposal?.amount)
    // "Other" is the one option that is not an ISO code, so it must survive the uppercase
    // that normalizes the rest - serializeBudget matches it case-sensitively, and an "OTHER"
    // that misses that check stores an amount whose currency reads as a literal "OTHER".
    const currencyRaw = String(body.budget_proposal?.currency || "").trim()
    const currency = currencyRaw.toLowerCase() === "other" ? "Other" : currencyRaw.toUpperCase()
    const currencyCustom = String(body.budget_proposal?.custom || "").trim()
    const timeline_proposal = (body.timeline_proposal || "").toString().trim()

    if (!proposal_text) {
      return NextResponse.json({ error: "Proposal is required" }, { status: 400 })
    }
    if (!Number.isFinite(amount) || amount <= 0 || !currency) {
      return NextResponse.json({ error: "A valid budget amount and currency are required" }, { status: 400 })
    }
    if (!timeline_proposal) {
      return NextResponse.json({ error: "Timeline is required" }, { status: 400 })
    }

    // Trust boundary: the guest form only blocks submission client-side, so re-validate
    // here regardless of what was sent. Guest submissions are always final (no draft
    // concept for this flow), so this always enforces the RFP's requirement.
    const termsValidation = validateTermsDisclosure(body.terms_disclosure, tokenRow.require_terms_disclosure === true)
    if (!termsValidation.ok) {
      return NextResponse.json(
        { error: "Please complete the required term disclosures", detail: termsValidation.errors },
        { status: 400 }
      )
    }
    const terms_disclosure = termsValidation.value

    const vendorEmail = (tokenRow.vendor_email || "").trim().toLowerCase()
    const { data: profileRow, error: matchedProfileErr } = await supabase
      .from("profiles")
      .select("id, email, company_name, full_name, display_name")
      .ilike("email", exactEmailIlike(vendorEmail))
      .limit(1)
      .maybeSingle()
    const matchedProfile = sameEmail(profileRow?.email as string | null | undefined, vendorEmail) ? profileRow : null
    if (matchedProfileErr) {
      console.error("[api] failure", { route, method: "POST", code: 500, message: matchedProfileErr.message })
    }
    const is_existing_partner = Boolean(matchedProfile?.id)

    const attachments = normalizeGuestAttachments(body.attachments)
    const attachmentProblem = await bidAttachmentProblem(
      attachments,
      alreadyListed,
      (ref) => ref.segments[0] === "rfp-guest-uploads" && ref.segments[1] === tokenRow.token
    )
    if (attachmentProblem) return NextResponse.json({ error: attachmentProblem }, { status: 400 })
    const business_criteria_responses = withBusinessCriteriaDefaults(body.business_criteria_responses)
    // Write guard (S4-1): only carries acknowledgment data when the request actually sent
    // some - never invents an empty object on requests shaped like today's.
    // P2-1: never trust the client payload. Malformed input normalizes to null, which is the
    // same state as "this RFP has no budget categories".
    const budget_lines = normalizeBudgetLines(body.budget_lines)
    const proposal_sections = buildProposalSectionsForSave(normalizeProposalSections(body.proposal_sections))
    const hasAcknowledgments = body.business_criteria_acknowledgments != null
    const business_criteria_acknowledgments = hasAcknowledgments
      ? normalizeAcknowledgments(body.business_criteria_acknowledgments)
      : null
    const budget_proposal = serializeBudget(amount, currency, currencyCustom || undefined)
    // /agency/bids groups bids by this exact string (see app/agency/bids/page.tsx groupBy
    // "partner"). For a known vendor, use their real profile name so the bid lands in the
    // same group as every other bid tied to vendor_org_id - not a separate group keyed off
    // whatever name/email the agency typed into the magic-link invite. The company's own name first,
    // as the vendor portal writes it.
    const partner_display_name = is_existing_partner
      ? await companyNameOf(supabase, await resolveOrgIdForUser(matchedProfile!.id as string, supabase), vendorEmail, matchedProfile)
      : (tokenRow.vendor_name || "").trim() || vendorEmail
    // Bid content only (lib/guest-bid-row.ts), shared by the edit and the first submit.
    const bidContent = {
      proposal_text,
      budget_proposal,
      timeline_proposal,
      terms_disclosure,
      attachments,
      business_criteria_responses,
      business_criteria_acknowledgments,
      hasAcknowledgments,
      budget_lines,
      proposal_sections,
    }

    if (is_edit) {
      const submittedAt = new Date().toISOString()
      const editRow = {
        ...buildGuestBidContent({ ...bidContent, nowIso: submittedAt }),
        submitted_at: submittedAt,
      }
      const { error: updateErr } = await saveGuestResponseRow(
        (attemptRow) => supabase.from("partner_rfp_responses").update(attemptRow).eq("id", tokenRow.response_id),
        // 121 (S1): the status decided above, never a blind "submitted" over the agency's.
        { ...editRow, status: guestEditStatus }
      )

      if (updateErr) {
        console.error("[api] failure", { route, method: "POST", code: 500, dbCode: updateErr.code, message: updateErr.message })
        return dbRefusalResponse(updateErr) ?? NextResponse.json({ error: "Your change was not saved. The bid you sent before is unchanged. Please try again." }, { status: 500 })
      }

      const { error: tokenUpdateErr } = await supabase
        .from("rfp_magic_tokens")
        .update({ submitted_at: submittedAt })
        .eq("token", token)
      if (tokenUpdateErr) {
        console.error("[api] failure", { route, method: "POST", code: 500, message: tokenUpdateErr.message })
      }

      // RULING S-A (2026-10-14): no AI summary is generated on a guest request. The revised bid's
      // old summary describes the old bid, so it is marked pending (ai_summary_generated_at NULL)
      // and the agency's bids page regenerates it through the agency route, which reads the RFP
      // record. Nothing else is read or written.
      await markBidSummaryPending(supabase, tokenRow.response_id as string, orgIdsFromColumns(tokenRow.org_id))

      // Guest revisions previously sent no agency notification at all (email or in-app) -
      // the mirror-image gap of the portal path, which only notified on revision, not on
      // first submission. Both paths now notify on every submitted transition.
      // 079: tokenRow.org_id is a lead agency ORGANISATION id (rfp_magic_tokens is a
      // one-company table). The token is the guest's right to this agency's request.
      const [{ data: editProject }, editAgencyRecipients] = await Promise.all([
        supabase.from("projects").select("name").eq("id", tokenRow.project_id).maybeSingle(),
        resolveOrgNotificationRecipients(orgIdFromColumn(tokenRow.org_id), supabase, { excludeEmail: vendorEmail }),
      ])
      const editVendorName = (tokenRow.vendor_name || "").trim() || vendorEmail
      const editScopeItemName = (tokenRow.scope_item_name as string | null) || "Scope item"
      const emailAgency = await bidEditEmailDue(tokenRow.response_id as string)
      await sendToOrgRecipients(emailAgency ? editAgencyRecipients : [], (agencyRecipientName) =>
        buildAgencyBidNotificationEmail({
          agencyRecipientName,
          vendorNameOrEmail: editVendorName,
          projectName: editProject?.name || "Project",
          scopeItemName: editScopeItemName,
          proposalText: proposal_text,
          budgetSummary: formatBudgetForDisplay(budget_proposal),
          timelineSummary: timeline_proposal,
          isRevision: true,
        })
      )
      try {
        await notifyBidSubmitted(
          supabase,
          tokenRow.org_id as string,
          editVendorName,
          editScopeItemName,
          tokenRow.response_id as string,
          true,
          emailAgency
        )
      } catch (notifyErr) {
        console.error("[api] guest bid revision: in-app notification failed", {
          route,
          message: notifyErr instanceof Error ? notifyErr.message : String(notifyErr),
        })
      }

      console.log("[api] success", { route, method: "POST", responseId: tokenRow.response_id, is_existing_partner, is_edit: true })
      return NextResponse.json({ success: true, is_existing_partner, is_edit: true })
    }

    // vendor_org_id is an organization column. The matched person's own id there is refused by the
    // database for every account made since migration 079, and the bid was lost.
    const matchedOrgId = matchedProfile?.id ? await resolveOrgIdForUser(matchedProfile.id as string, supabase) : null

    const insertRow = {
      lead_org_id: tokenRow.org_id,
      vendor_org_id: matchedOrgId,
      inbox_item_id: null,
      partner_display_name,
      // F8: the first submit dropped the guest's sections. Same builder as the edit row above, so it
      // now carries them exactly as the edit and the vendor portal do.
      ...buildGuestBidContent({ ...bidContent, nowIso: new Date().toISOString() }),
    }
    // The link is taken before the bid is written, in one statement, so two clicks can never make two bids.
    // A link taken by a request that then died is free again after two minutes.
    const { data: taken, error: takeErr } = await supabase
      .from("rfp_magic_tokens")
      .update({ status: "submitted", submitted_at: new Date().toISOString() })
      .eq("token", token)
      .is("response_id", null)
      .or(`status.is.null,status.neq.submitted,submitted_at.lt.${new Date(Date.now() - 120_000).toISOString()}`)
      .select("token")
    if (takeErr) {
      console.error("[api] failure", { route, method: "POST", code: 500, dbCode: takeErr.code })
      return NextResponse.json({ error: "Your bid was not sent. Please try again." }, { status: 500 })
    }
    if (!taken?.length) return alreadySent()

    const { data: saved, error: insertErr } = await saveGuestResponseRow<{ id: string; [key: string]: unknown }>(
      (attemptRow) => supabase.from("partner_rfp_responses").insert(attemptRow).select("id").single(),
      insertRow
    )

    if (insertErr || !saved) {
      console.error("[api] failure", { route, method: "POST", code: 500, dbCode: insertErr?.code, message: insertErr?.message })
      await supabase.from("rfp_magic_tokens").update({ status: "pending", submitted_at: null }).eq("token", token).is("response_id", null)
      return dbRefusalResponse(insertErr) ?? NextResponse.json({ error: "Your bid was not sent. Please try again." }, { status: 500 })
    }

    const submittedAt = new Date().toISOString()
    const { error: tokenUpdateErr } = await supabase
      .from("rfp_magic_tokens")
      .update({ status: "submitted", submitted_at: submittedAt, response_id: saved.id })
      .eq("token", token)
    if (tokenUpdateErr) {
      console.error("[api] failure", { route, method: "POST", code: 500, message: tokenUpdateErr.message })
    }

    // RULING S-A (2026-10-14): no AI summary is generated on a guest request. The bid saves with
    // its summary pending (no private row, ai_summary_generated_at NULL); the agency's bids page
    // generates it through the agency route, which reads the RFP record.

    // Partner-pool auto-classification (magic link auto-add). Must never block or fail
    // the bid submission response - any failure here is logged loudly and swallowed.
    // On failure, pool_status is set to 'classification_error' (best-effort, also swallowed)
    // so a broken classification is visible with a plain SELECT on rfp_magic_tokens, not
    // just in function logs, which have short retention.
    let poolClassification: PoolClassification | null = null
    try {
      poolClassification = await classifyGuestVendorForPool(supabase, {
        agencyId: tokenRow.org_id,
        vendorEmail,
        matchedOrgId,
      })
      const { error: poolStatusErr } = await supabase
        .from("rfp_magic_tokens")
        .update({
          pool_status: poolClassification.poolStatus,
          domain_match_profile_id: poolClassification.domainMatchProfileId,
        })
        .eq("token", token)
      if (poolStatusErr) {
        console.error("[api] partner-pool classification: failed to persist pool_status", {
          route,
          responseId: saved.id,
          vendorEmail,
          // Not `details`: the database can quote the whole row there, the link's token included.
          code: poolStatusErr.code,
          message: poolStatusErr.message,
          hint: poolStatusErr.hint,
        })
      }
    } catch (classifyErr) {
      const supabaseErr = classifyErr as { code?: string; message?: string; hint?: string }
      console.error("[api] partner-pool classification failed", {
        route,
        responseId: saved.id,
        vendorEmail,
        agencyId: tokenRow.org_id,
        matchedOrgId,
        code: supabaseErr?.code,
        message: classifyErr instanceof Error ? classifyErr.message : String(classifyErr),
        hint: supabaseErr?.hint,
        stack: classifyErr instanceof Error ? classifyErr.stack : undefined,
      })
      try {
        await supabase.from("rfp_magic_tokens").update({ pool_status: "classification_error" }).eq("token", token)
      } catch (markErr) {
        console.error("[api] partner-pool classification: failed to mark classification_error", {
          route,
          responseId: saved.id,
          message: markErr instanceof Error ? markErr.message : String(markErr),
        })
      }
    }

    const { data: project } = await supabase
      .from("projects")
      .select("name")
      .eq("id", tokenRow.project_id)
      .maybeSingle()
    // 079: as above. Organization recipients, not a profile row of the same id.
    const agencyRecipients = await resolveOrgNotificationRecipients(orgIdFromColumn(tokenRow.org_id), supabase, {
      excludeEmail: vendorEmail,
    })

    const projectName = project?.name || "Project"
    const budgetSummary = formatBudgetForDisplay(budget_proposal)

    try {
      const confirmation = buildVendorConfirmationEmail({
        vendorName: tokenRow.vendor_name || undefined,
        vendorEmail,
        projectName,
        submittedAt,
        budgetSummary,
        timelineSummary: timeline_proposal,
      })
      await sendTransactionalEmail({ to: vendorEmail, ...confirmation })
    } catch (emailErr) {
      console.error("[api] vendor confirmation email failed", {
        route,
        message: emailErr instanceof Error ? emailErr.message : String(emailErr),
      })
    }

    const submissionVendorName = (tokenRow.vendor_name || "").trim() || vendorEmail
    const submissionScopeItemName = (tokenRow.scope_item_name as string | null) || "Scope item"

    await sendToOrgRecipients(agencyRecipients, (agencyRecipientName) =>
      buildAgencyBidNotificationEmail({
        agencyRecipientName,
        vendorNameOrEmail: submissionVendorName,
        projectName,
        scopeItemName: submissionScopeItemName,
        proposalText: proposal_text,
        budgetSummary,
        timelineSummary: timeline_proposal,
        isRevision: false,
      })
    )

    try {
      await notifyBidSubmitted(supabase, tokenRow.org_id as string, submissionVendorName, submissionScopeItemName, saved.id as string, false)
    } catch (notifyErr) {
      console.error("[api] guest bid submission: in-app notification failed", {
        route,
        message: notifyErr instanceof Error ? notifyErr.message : String(notifyErr),
      })
    }

    if (poolClassification && poolClassification.poolStatus !== "domain_match_flagged") {
      await sendToOrgRecipients(agencyRecipients, (agencyRecipientName) =>
        buildAgencyPoolNotificationEmail({
          agencyRecipientName,
          vendorNameOrEmail: (tokenRow.vendor_name || "").trim() || vendorEmail,
          vendorEmail,
          proposalText: proposal_text,
          budgetSummary,
          timelineSummary: timeline_proposal,
        })
      )
    }

    /**
     * Milestone: bid.submit. THE FIRST VENDOR-SIDE EVENT IN THE PRODUCT.
     *
     * Everything recorded until now was the agency acting on a vendor. This is the vendor
     * acting on the agency, and it lands on the AGENCY's feed - `org_id` is the agency, which
     * is what "Members read own company milestone events" reads, so their own dashboard shows
     * a line whose actor is the counterparty. `lib/activity-feed.ts` already names actor kinds
     * by relation rather than by side, so it renders as a counterparty without a change there.
     *
     * WHY THIS NEEDS NO NEW POLICY, AND WHY IT IS ONLY WRITTEN HERE. This route is
     * service-role throughout (getServiceSupabase(), used at :192 and :379) and RLS is not
     * enforced for the service key, so 080's agency-only INSERT policy is never consulted.
     * That is not a loophole: a magic-link guest is not `authenticated`, holds a bearer token
     * rather than a session, and `auth.uid()` is null for them - no policy `TO authenticated`
     * could ever serve this caller, and the alternative, granting `anon` an INSERT, would be
     * forgeable by anyone holding the anon key. The token check this route already performed
     * is a stronger constraint than any RLS predicate could express.
     *
     * The authenticated portal bid submit (app/api/partner/rfps/[id]/response/route.ts) is a
     * SESSION client and gets no emitter here. It is reported, not written.
     *
     * ONCE, ON THE TRANSITION. This branch is the first-submission branch: :416 returns 409
     * for a token already marked submitted, and the edit branch returns before reaching here.
     * One bid.submit per token, and a later revision records nothing (bid.revise on the edit
     * branch is the obvious next one and is deliberately not written in this commit).
     *
     * IDENTITY. actor_id is null - a guest has no account - and actor_email is the vendor's
     * address FROM THE TOKEN ROW, never from the request body. That is the shape the writer's
     * actor_email rule permits, and the only shape it permits.
     *
     * PAYLOAD is about this vendor and this scope only: the scope item they were invited to
     * bid on. Nothing about the other recipients of the same broadcast, nothing about their
     * bid's contents, and no amount - the agency reads the bid itself in the portal, and a
     * figure in a counterparty-readable payload is a figure with a second set of read rules.
     */
    try {
      // The partnership the classification above created or found, read back independently
      // rather than by widening classifyGuestVendorForPool()'s return type - it is what makes
      // the row reachable by the vendor on their own feed. Same key the classifier uses.
      const { data: partnershipRow } = await supabase
        .from("partnerships")
        .select("id, partner_email")
        .eq("lead_org_id", tokenRow.org_id)
        .ilike("partner_email", exactEmailIlike(vendorEmail))
        .limit(1)
        .maybeSingle()
      const milestonePartnership = sameEmail(partnershipRow?.partner_email as string | null | undefined, vendorEmail) ? partnershipRow : null

      await recordMilestone(supabase, {
        eventType: "bid.submit",
        actorSide: "vendor",
        // The agency. On a vendor-side row org_id still names the agency - it is the column
        // their SELECT policy reads, and the acting company is carried by vendorOrgId.
        orgId: orgIdFromColumn(tokenRow.org_id),
        actorId: null,
        actorEmail: vendorEmail || null,
        vendorOrgId: matchedOrgId,
        partnershipId: (milestonePartnership?.id as string | null) ?? null,
        // The response id, NOT the inbox id - a guest bid has no inbox row at all, and
        // lib/activity-feed.ts:498 keys the derived union for this type on the response.
        subjectType: "bid",
        subjectId: saved.id as string,
        payload: { scope_item_name: (tokenRow.scope_item_name as string | null)?.trim?.() || null },
      })
    } catch (milestoneErr) {
      // recordMilestone() never throws; this catches the two reads above. A breadcrumb is
      // strictly less important than the bid it describes, and the bid is already saved.
      console.error("[api] guest bid submission: milestone context lookup failed (non-fatal)", {
        route,
        responseId: saved.id,
        message: milestoneErr instanceof Error ? milestoneErr.message : String(milestoneErr),
      })
    }

    console.log("[api] success", {
      route,
      method: "POST",
      responseId: saved.id,
      is_existing_partner,
      pool_status: poolClassification?.poolStatus ?? null,
    })
    return NextResponse.json({ success: true, is_existing_partner })
  } catch (error) {
    console.error("[api] failure", {
      route,
      method: "POST",
      code: 500,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: "Failed to submit bid" }, { status: 500 })
  }
}
