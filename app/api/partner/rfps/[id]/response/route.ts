import { resolveCallerOrgIds, resolveCallerWriteOrgId, orgIdsFromColumns, orgIdFromColumn } from "@/lib/entitlements"
import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createClient as createServiceClient, type SupabaseClient } from "@supabase/supabase-js"
import { selectVendorResponse } from "@/lib/server/rfp-response-private"
import { partnerCanAccessPartnerRfpInbox } from "@/lib/partner-inbox-access"
import { isBudgetValidForSubmit, isTimelineValidForSubmit, formatBudgetForDisplay, formatTimelineForDisplay } from "@/lib/rfp-response-fields"
import { buildAgencyBidNotificationEmail, resolveOrgNotificationRecipients, sendToOrgRecipients } from "@/lib/email"
import { withBusinessCriteriaDefaults, normalizeAcknowledgments } from "@/lib/business-criteria"
import { normalizeBudgetLines } from "@/lib/budget-categories"
import { buildProposalSectionsForSave, normalizeProposalSections } from "@/lib/proposal-sections"
import { isBiddingClosed, BIDDING_CLOSED_API_MESSAGE } from "@/lib/bid-close"
import { markBidSummaryPending } from "@/lib/bid-summary-generation"
import { validateTermsDisclosure, isTermsDisclosureStarted, withTermsDisclosureDefaults } from "@/lib/terms-disclosure"
import { notifyBidSubmitted } from "@/lib/notifications"
import { bidEditEmailDue } from "@/lib/server/bid-notices"
import { recordMilestone } from "@/lib/milestone-events"
import { isRfpClosureStatus } from "@/lib/rfp-closure"
import { resolveVendorBidStatus, type VendorRequestedStatus } from "@/lib/vendor-bid-status"
import { bidAttachmentProblem } from "@/lib/server/bid-attachments"
import { dbRefusalResponse } from "@/lib/server/db-refusal"
import { companyNameOf } from "@/lib/server/company-name"

export const dynamic = "force-dynamic"

/** Service role, for the one write this vendor route makes on the agency's behalf: marking a
 *  revised bid's AI summary pending (ruling S-A). */
function getServiceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createServiceClient(url, key, { auth: { persistSession: false } })
}

type Body = {
  proposal_text?: string
  budget_proposal?: string
  timeline_proposal?: string
  terms_disclosure?: unknown
  attachments?: unknown
  business_criteria_responses?: unknown
  /** Cannot-meet acknowledgments (S4-1). Column added by migration 071 - see the write
   *  guard around `saveResponseRow` below for pre-migration safety. */
  business_criteria_acknowledgments?: unknown
  /** P2-1/P2-2. Absent on every request shaped like today's. */
  budget_lines?: unknown
  proposal_sections?: unknown
  /** 121 (S1): absent means "content only, keep the bid's status" (the vendor page autosave). */
  status?: "draft" | "submitted"
  change_notes?: string
}

/**
 * Optional columns a not-yet-applied migration may not have created yet, newest migration
 * first. saveResponseRow drops them one at a time on Postgres undefined_column (42703), so a
 * partially-migrated database still persists everything it can actually hold rather than
 * failing the whole save or discarding every optional field at once.
 *   proposal_sections                  - migration 076 (P2-2)
 *   budget_lines                       - migration 072 (P2-1)
 *   business_criteria_acknowledgments  - migration 071 (S4-1), applied
 */
const SAVE_FAILED = "Your bid could not be saved. Try again."
const BID_CHANGED = "This bid was sent or answered a moment ago, so this click changed nothing. Reload the page to see it."
// 121's guard refuses a vendor save with 42501 when the bid is past the point a vendor may edit
// it, or the change touches a field only the agency sets. Its own text is never forwarded.
const SAVE_REFUSED = {
  forbidden: "This bid can no longer be changed from here. Refresh the page to see its current status.",
  conflict: BID_CHANGED,
}

const OPTIONAL_RESPONSE_COLUMNS =["proposal_sections", "budget_lines", "business_criteria_acknowledgments"] as const

async function saveResponseRow<T>(
  attempt: (row: Record<string, unknown>) => PromiseLike<{ data: T | null; error: { code?: string; message: string } | null }>,
  row: Record<string, unknown>
): Promise<{ data: T | null; error: { code?: string; message: string } | null }> {
  let current = row
  let result = await attempt(current)
  for (const column of OPTIONAL_RESPONSE_COLUMNS) {
    if (!result.error || result.error.code !== "42703") break
    if (!(column in current)) continue
    console.warn(`[partner/rfps/[id]/response] optional column missing, retrying without it - ${column}`)
    const { [column]: _omitted, ...rest } = current
    current = rest
    result = await attempt(current)
  }
  return result
}

const ALLOWED_TYPES = new Set([
  "work_example",
  "capabilities_overview",
  "proposal",
  "timeline",
  "budget",
  "other",
])

export type SavedAttachment = {
  type: string
  label: string
  url: string
}

function normalizeAttachments(raw: unknown): SavedAttachment[] {
  if (!Array.isArray(raw)) return []
  const out: SavedAttachment[] = []
  for (const item of raw.slice(0, 6)) {
    if (!item || typeof item !== "object") continue
    const o = item as Record<string, unknown>
    const type = String(o.type ?? "").trim()
    const url = String(o.url ?? "").trim()
    let label = String(o.label ?? "").trim()
    if (!ALLOWED_TYPES.has(type) || !url) continue
    if (type === "other") {
      if (!label) continue
    } else if (!label) {
      label = defaultLabelForType(type)
    }
    out.push({ type, label, url })
  }
  return out
}

function defaultLabelForType(type: string): string {
  switch (type) {
    case "work_example":
      return "Work Example"
    case "capabilities_overview":
      return "Capabilities Overview"
    case "proposal":
      return "Proposal"
    case "timeline":
      return "Timeline"
    case "budget":
      return "Budget"
    default:
      return type
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const route = "/api/partner/rfps/[id]/response"
    const { id: inboxId } = await params

    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)
    // 079: a write is attributed to the caller's OWN organization. Never a visibility set.
    const writeOrgId = await resolveCallerWriteOrgId(user.id, supabase)
    if (!writeOrgId) {
      return NextResponse.json({ error: "Your account is not linked to an organization yet" }, { status: 403 })
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, active_role, company_name, full_name, email")
      .eq("id", user.id)
      .single()
    console.log("[api] start", { route, method: "POST", userId: user.id, role: profile?.role ?? null })

    if (profile?.role !== "partner" && profile?.active_role !== "partner") {
      return NextResponse.json({ error: "Vendors only" }, { status: 403 })
    }

    const { data: inbox, error: inboxErr } = await supabase
      .from("partner_rfp_inbox")
      .select("id, lead_org_id, vendor_org_id, recipient_email, status, nda_gate_enforced, nda_confirmed_at, require_terms_disclosure")
      .eq("id", inboxId)
      .maybeSingle()

    if (inboxErr || !inbox) {
      return NextResponse.json({ error: "RFP not found or access denied" }, { status: 404 })
    }

    /**
     * 0b-11. A CLOSED REQUEST DOES NOT ACCEPT A BID. SERVER SIDE.
     *
     * This route read nothing about inbox.status before. It gated on NDA access
     * and on close_bidding_at_deadline and nothing else, so a vendor could POST a
     * bid onto an RFP the agency had already closed - and the write at the foot
     * of this handler would then set the row back to 'bid_submitted', silently
     * UN-CLOSING it.
     *
     * The client already hides the form: the canEdit allow-lists at
     * app/partner/rfps/[id]/page.tsx:1186-1192 and :1355-1360 do not contain
     * either closure status, so they fail closed. That is correct behaviour and
     * it is not a guard - the route is the trust boundary and a hidden button is
     * not an access control.
     *
     * 409 and not 403: the request is well-formed and the caller is entitled to
     * this RFP. What has changed is the state of the thing, which is what 409
     * means. The message is deliberately specific so a vendor whose form was
     * open when the agency closed it reads an explanation rather than a fault.
     */
    if (isRfpClosureStatus(inbox.status)) {
      console.log("[api] bid refused, request already closed", {
        route, userId: user.id, inboxId, status: inbox.status,
      })
      return NextResponse.json(
        {
          error: "rfp_closed",
          message:
            inbox.status === "not_selected"
              ? "This agency has moved forward without your company on this request, so it is no longer accepting bids."
              : "This request has been closed by the agency and is no longer accepting bids.",
        },
        { status: 409 }
      )
    }

    const access = partnerCanAccessPartnerRfpInbox(
      {
        vendor_org_id: (inbox.vendor_org_id as string | null) ?? null,
        recipient_email: (inbox.recipient_email as string | null) ?? null,
        nda_gate_enforced: (inbox.nda_gate_enforced as boolean | null) ?? false,
        nda_confirmed_at: (inbox.nda_confirmed_at as string | null) ?? null,
      },
      callerOrgIds,
      profile?.email
    )
    if (!access.allowed) {
      if (access.reason === "nda_required") {
        return NextResponse.json({ error: "nda_required", inboxItemId: inboxId }, { status: 403 })
      }
      return NextResponse.json({ error: "RFP not found or access denied" }, { status: 404 })
    }

    const body = (await req.json().catch(() => ({}))) as Body

    // 121 (S1): what the vendor asked for. The status written is decided below, against the
    // stored one (lib/vendor-bid-status.ts); `status` is the request, and "submitted" means this
    // save is a submission (validation, version row, summary pending, notifications).
    const requestedStatus: VendorRequestedStatus =
      body.status === "submitted" ? "submitted" : body.status === "draft" ? "draft" : null
    const status = requestedStatus === "submitted" ? "submitted" : "draft"
    const proposal_text = (body.proposal_text ?? "").toString()
    const budget_proposal = (body.budget_proposal ?? "").toString()
    const timeline_proposal = (body.timeline_proposal ?? "").toString()
    const attachments = normalizeAttachments(body.attachments)
    const business_criteria_responses = withBusinessCriteriaDefaults(body.business_criteria_responses)
    // Write guard (S4-1): only carries acknowledgment data when the request actually sent
    // some - never invents an empty object on requests shaped like today's.
    // P2-1: never trust the client payload. normalizeBudgetLines returns null for anything
    // malformed, which is the same state as "this RFP has no categories".
    // P2-4 trust boundary. close_bidding_at_deadline is kept out of the inbox select above,
    // because selecting a column that does not exist yet errors the whole route - it is read
    // separately here, and a failed read means "open", which is today's behavior.
    const { data: closeConfig, error: closeErr } = await supabase
      .from("partner_rfp_inbox")
      .select("close_bidding_at_deadline, response_deadline")
      .eq("id", inboxId)
      .maybeSingle()
    if (closeErr && closeErr.code !== "42703") {
      console.warn("[partner/rfps/[id]/response] close-at-deadline config unavailable, treating RFP as open", {
        code: closeErr.code,
        message: closeErr.message,
      })
    }
    if (isBiddingClosed(closeConfig)) {
      return NextResponse.json({ error: BIDDING_CLOSED_API_MESSAGE }, { status: 403 })
    }

    const budget_lines = normalizeBudgetLines(body.budget_lines)
    const proposal_sections = buildProposalSectionsForSave(normalizeProposalSections(body.proposal_sections))
    const hasAcknowledgments = body.business_criteria_acknowledgments != null
    const business_criteria_acknowledgments = hasAcknowledgments
      ? normalizeAcknowledgments(body.business_criteria_acknowledgments)
      : null
    const changeNotes = (body.change_notes ?? "").toString().trim()

    if (status === "submitted") {
      if (!proposal_text.trim()) {
        console.error("[api] failure", { route, method: "POST", userId: user.id, role: profile?.role ?? null, code: 400, message: "Proposal text is required to submit" })
        return NextResponse.json({ error: "Proposal text is required to submit" }, { status: 400 })
      }
      if (!isBudgetValidForSubmit(budget_proposal)) {
        console.error("[api] failure", { route, method: "POST", userId: user.id, role: profile?.role ?? null, code: 400, message: "Budget proposal is required to submit" })
        return NextResponse.json(
          {
            error: "Budget proposal is required to submit",
            detail: "Enter a positive amount and currency (or use a valid saved value).",
          },
          { status: 400 }
        )
      }
      if (!isTimelineValidForSubmit(timeline_proposal)) {
        console.error("[api] failure", { route, method: "POST", userId: user.id, role: profile?.role ?? null, code: 400, message: "Timeline proposal is required to submit" })
        return NextResponse.json(
          {
            error: "Timeline proposal is required to submit",
            detail: "Enter a positive duration and unit (Days, Weeks, or Months).",
          },
          { status: 400 }
        )
      }
    }

    // Trust boundary: the client only blocks submission client-side, so re-validate here
    // regardless of what the form sent. Drafts never block on terms completeness, matching
    // the proposal/budget/timeline checks above.
    const termsRequired = status === "submitted" && inbox.require_terms_disclosure === true
    const termsValidation = validateTermsDisclosure(body.terms_disclosure, termsRequired)
    if (!termsValidation.ok) {
      console.error("[api] failure", { route, method: "POST", userId: user.id, role: profile?.role ?? null, code: 400, message: "Invalid terms disclosure", errors: termsValidation.errors })
      return NextResponse.json({ error: "Please complete the required term disclosures", detail: termsValidation.errors }, { status: 400 })
    }
    const parsedTermsDisclosure = withTermsDisclosureDefaults(body.terms_disclosure)
    const terms_disclosure =
      status === "submitted"
        ? termsValidation.value
        : isTermsDisclosureStarted(parsedTermsDisclosure)
          ? parsedTermsDisclosure
          : null

    const partner_display_name = await companyNameOf(supabase, writeOrgId, profile.email?.trim() || "Vendor", profile)

    const row = {
      proposal_text,
      budget_proposal,
      timeline_proposal,
      terms_disclosure,
      attachments,
      business_criteria_responses,
      partner_display_name,
      updated_at: new Date().toISOString(),
      ...(hasAcknowledgments ? { business_criteria_acknowledgments } : {}),
      ...(budget_lines ? { budget_lines } : {}),
      ...(proposal_sections ? { proposal_sections } : {}),
    }

    const { data: existing, error: existingErr } = await supabase
      .from("partner_rfp_responses")
      .select("id, status, vendor_org_id, attachments, updated_at, proposal_text, budget_proposal, timeline_proposal")
      .eq("inbox_item_id", inboxId)
      .in("vendor_org_id", callerOrgIds)
      .maybeSingle()
    if (existingErr) {
      console.error("[api] failure", { route, method: "POST", userId: user.id, role: profile?.role ?? null, code: 500, message: existingErr.message })
      return NextResponse.json({ error: "Failed to load your bid" }, { status: 500 })
    }

    // 121, ruling S1. A vendor edit never changes a status the agency set, and a final bid is not
    // edited at all. Migration 121's guard enforces the same rule for every vendor session; this is
    // the readable answer, and it keeps the inbox row's status in step below.
    const decision = resolveVendorBidStatus((existing?.status as string | null | undefined) ?? null, requestedStatus)
    if (!decision.ok) {
      console.log("[api] bid edit refused, bid is final", { route, userId: user.id, inboxId, status: decision.current })
      return NextResponse.json({ error: decision.message, code: "bid_final" }, { status: 409 })
    }
    const attachmentProblem = await bidAttachmentProblem(
      attachments,
      existing?.attachments,
      (ref) => ref.segments[0] === "partner-rfp-bids" && ref.segments[2] === inboxId
    )
    if (attachmentProblem) return NextResponse.json({ error: attachmentProblem }, { status: 400 })
    const savedStatus = decision.status
    const statusRow = { ...row, status: savedStatus }

    const insertRow = {
      inbox_item_id: inboxId,
      vendor_org_id: writeOrgId,
      lead_org_id: inbox.lead_org_id,
      ...statusRow,
    }

    let versionWarning: string | null = null
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let saved: any
    let wasUpdate = false
    if (existing?.id) {
      wasUpdate = true
      const { data, error } = await saveResponseRow(
        (attemptRow) =>
          selectVendorResponse((columns) =>
            // Only from the status this request read: the second of two clicks on "send" finds no row,
            // so the agency hears once and there is one version.
            supabase
              .from("partner_rfp_responses")
              .update(attemptRow)
              .eq("id", existing.id)
              .eq("status", existing.status as string)
              // And only the bid as it was read: of two changes at the same moment, the second finds no row.
              .eq("updated_at", existing.updated_at as string)
              .select(columns)
              .single()
          ),
        statusRow
      )
      if (error?.code === "PGRST116") return NextResponse.json({ error: BID_CHANGED }, { status: 409 })
      if (error) {
        console.error("[api] failure", { route, method: "POST", userId: user.id, role: profile?.role ?? null, code: 500, dbCode: error.code, message: error.message })
        // Ruling 42: a refusal is 403 or 409, and the database's own text never reaches the client.
        return dbRefusalResponse(error, SAVE_REFUSED) ?? NextResponse.json({ error: SAVE_FAILED }, { status: 500 })
      }
      saved = data
    } else {
      const { data, error } = await saveResponseRow(
        (attemptRow) =>
          selectVendorResponse((columns) => supabase.from("partner_rfp_responses").insert(attemptRow).select(columns).single()),
        insertRow
      )
      if (error) {
        console.error("[api] failure", { route, method: "POST", userId: user.id, role: profile?.role ?? null, code: 500, dbCode: error.code, message: error.message })
        return dbRefusalResponse(error, SAVE_REFUSED) ?? NextResponse.json({ error: SAVE_FAILED }, { status: 500 })
      }
      saved = data
    }
    if (!saved) {
      console.error("[api] failure", { route, method: "POST", userId: user.id, role: profile?.role ?? null, code: 500, message: "Save returned no row" })
      return NextResponse.json({ error: "Save failed" }, { status: 500 })
    }

    if (status === "submitted") {
      // 121 (S1): only when the bid itself is now submitted. A resubmitted shortlisted or
      // meeting-requested bid keeps its status, so its inbox row keeps the agency's status too.
      if (savedStatus === "submitted") {
        await supabase
          .from("partner_rfp_inbox")
          .update({ status: "bid_submitted", updated_at: new Date().toISOString() })
          .eq("id", inboxId)
      }

      const readLatestVersion = async () => {
        const { data } = await supabase
          .from("partner_rfp_response_versions")
          .select("version_number, created_at, proposal_text, budget_proposal, timeline_proposal, attachments")
          .eq("response_id", saved.id)
          .order("version_number", { ascending: false })
          .limit(1)
          .maybeSingle()
        return data
      }
      const isThisBid = (kept: { proposal_text?: unknown; budget_proposal?: unknown; timeline_proposal?: unknown; attachments?: unknown }) =>
        kept.proposal_text === proposal_text &&
        kept.budget_proposal === budget_proposal &&
        kept.timeline_proposal === timeline_proposal &&
        JSON.stringify(normalizeAttachments(kept.attachments)) === JSON.stringify(attachments)
      let latestVersion = await readLatestVersion()
      // This very bid was already saved a moment ago: the other of two clicks is still recording its version.
      // It is given three seconds. If it never does, this click records it, so no bid is left without one.
      const otherClickIsSaving =
        existing &&
        existing.status !== "draft" &&
        Math.abs(Date.now() - new Date(existing.updated_at as string).getTime()) < 60_000 &&
        isThisBid(existing)
      for (let i = 0; otherClickIsSaving && i < 12 && !(latestVersion && isThisBid(latestVersion)); i++) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        latestVersion = await readLatestVersion()
      }
      // The same bid sent again within a minute is one bid: no second version, email or notification.
      const repeated =
        latestVersion &&
        Date.now() - new Date(latestVersion.created_at as string).getTime() < 60_000 &&
        isThisBid(latestVersion)
      if (repeated) return NextResponse.json({ response: saved })
      const nextVersion = Number(latestVersion?.version_number || 0) + 1
      const versionInsertPayload = {
        response_id: saved.id,
        vendor_org_id: writeOrgId,
        lead_org_id: inbox.lead_org_id,
        version_number: nextVersion,
      }
      const { error: versionErr } = await supabase.from("partner_rfp_response_versions").insert({
        ...versionInsertPayload,
        proposal_text,
        budget_proposal,
        timeline_proposal,
        attachments,
        status_at_submission: status,
        change_notes: changeNotes || null,
      })
      if (versionErr) {
        console.error("[api] version insert failed", {
          route,
          method: "POST",
          userId: user.id,
          responseId: saved.id,
          versionNumber: nextVersion,
          code: versionErr.code,
          message: versionErr.message,
        })
        // Ruling 42: the bid itself saved, so the save does not fail. The caller is told the
        // history entry is missing, in plain words and never with the database text.
        versionWarning = "Your bid was saved, but this version could not be added to its history."
      }

      // RULING S-A (2026-10-14): no AI summary is generated here. The bid saves with its summary
      // pending (ai_summary_generated_at NULL) and the agency generates it through its own
      // generate-summary route, which reads the agency's RFP record; this vendor request must not
      // (D1). A REVISION marks the old summary pending again, since it describes the old bid.
      // 109: that table has no vendor policy, so the service role writes the three NULLs, scoped
      // to the inbox's lead organization. This route has already proved the vendor owns `saved`
      // (it was written under the vendor's own session above).
      if (wasUpdate) {
        const summaryClient = getServiceClient()
        if (!summaryClient) {
          console.error("[api] could not mark the summary pending: SUPABASE_SERVICE_ROLE_KEY is not configured", {
            route,
            responseId: saved.id,
          })
        } else {
          await markBidSummaryPending(summaryClient, saved.id, orgIdsFromColumns(inbox.lead_org_id))
        }
      }

      // Agency notification (email + in-app) on every submitted transition - initial
      // submission previously sent nothing at all here (only revisions did); both now
      // notify the same way the guest/magic-link path does, via the shared email builder.
      // 079: inbox.lead_org_id is an ORGANISATION id, resolved to that organization's
      // notification recipients. The caller's right to this inbox row was proved above.
      const [agencyRecipients, { data: inboxDetail }] = await Promise.all([
        resolveOrgNotificationRecipients(inbox.lead_org_id, supabase, { excludeUserId: user.id }),
        // Step C: only the one allow-listed key this email uses, not the whole vendor copy.
        supabase
          .from("partner_rfp_inbox")
          .select("scope_item_name, project_name:master_rfp_json->>projectName")
          .eq("id", inboxId)
          .maybeSingle(),
      ])
      const projectName = (inboxDetail?.project_name as string | null | undefined)?.toString?.() || "Project"
      const scopeItemName = (inboxDetail?.scope_item_name as string | null | undefined) || "Scope item"
      // A draft sent for the first time is a new bid to the agency, not a change to one.
      const isRevision = Boolean(existing?.id) && existing?.status !== "draft"
      const emailAgency = !isRevision || (await bidEditEmailDue(saved.id))
      await sendToOrgRecipients(
        emailAgency ? agencyRecipients : [],
        (agencyRecipientName) =>
          buildAgencyBidNotificationEmail({
            agencyRecipientName,
            vendorNameOrEmail: partner_display_name,
            projectName,
            scopeItemName,
            proposalText: proposal_text,
            budgetSummary: formatBudgetForDisplay(budget_proposal),
            timelineSummary: formatTimelineForDisplay(timeline_proposal),
            isRevision,
          })
      )
      try {
        await notifyBidSubmitted(supabase, inbox.lead_org_id, partner_display_name, scopeItemName, saved.id, isRevision, emailAgency)
      } catch (notifyErr) {
        console.error("[api] bid submission: in-app notification failed", {
          route,
          responseId: saved.id,
          message: notifyErr instanceof Error ? notifyErr.message : String(notifyErr),
        })
      }

      /**
       * Milestone: bid.submit, from the PORTAL. The first vendor-side write in the product
       * that RLS actually applies to.
       *
       * This route runs on a SESSION client, so unlike the guest path it goes through a
       * policy - "Vendors insert own company milestone events", authored in
       * supabase/migrations/088_vendor_milestone_events.sql and shipped in this same commit,
       * which is what 080:366-372 said would happen.
       *
       * IF 088 IS NOT APPLIED YET, THIS IS HARMLESS. Deny-by-default refuses the insert with
       * 42501, lib/milestone-events.ts catches it, logs at ERROR and returns void. The bid is
       * already saved by this point and nothing here can touch it. The cost of the window
       * between deploy and apply is lost breadcrumbs, nothing else - see ORDERING AGAINST THE
       * CODE in the migration.
       *
       * WHAT THE POLICY REQUIRES, AND WHY EACH FIELD IS WHAT IT IS:
       *   - actor_side "vendor", actor_id = auth.uid(). The policy demands the caller's own
       *     id and does NOT accept a null one; a null actor is the guest shape and this
       *     caller is not a guest.
       *   - NO actorEmail. The policy requires `actor_email IS NULL`, which is the writer's
       *     own rule (resolveActorEmail) made structural. An authenticated actor has a
       *     profile and never needs one stored.
       *   - org_id is the AGENCY. It is the column the agency's SELECT policy reads, so it is
       *     what puts this line on their dashboard. The acting company rides on vendor_org_id.
       *   - partnership_id is REQUIRED by the policy, which pins org_id through it. Resolved
       *     below, non-fatally: no partnership means no breadcrumb, never a failed bid.
       *     The refusal is 42501 and it is now REPORTED - lib/milestone-events.ts sends every
       *     drop to Sentry with drop_reason "insert-failed" and vendorPartnershipMissing
       *     true. The two types this block emits degrade DIFFERENTLY and the difference is
       *     worth knowing: bid.submit is on UNION_REPLACING_EVENT_TYPES, so a refused row
       *     still leaves the dashboard's derived line from partner_rfp_responses.submitted_at
       *     and only the actor is lost. bid.revise is NOT on that list and a revision writes
       *     no new derived line, so a refused bid.revise is a feed line that does not exist
       *     at all.
       *
       * ONE TYPE PER TRANSITION. `nextVersion === 1` means no prior version row exists for
       * this response, and version rows are written only inside this `status === "submitted"`
       * branch - so version 1 is the first submitted transition and every later one is a
       * revision.
       *
       * bid.revise WAS ADDED AFTERWARDS and it is the same emit with a different type. It is
       * on vendor_emittable_event_types() already (088), lib/activity-feed.ts:392 already
       * carries its copy, and nothing about it needed a ruling - the only reason it was not
       * in the original commit is that the original commit was about the policy. The guest
       * path still records neither, because a magic-link guest has no version history to
       * revise.
       *
       * The one way version 1 could fire twice is if a previous version insert failed -
       * which logs loudly above - and even then the feed absorbs it: both rows carry the
       * dedupe key `bid:<response_id>` and mergeActivityEntries keeps one.
       */
      {
        const milestoneType = nextVersion === 1 ? ("bid.submit" as const) : ("bid.revise" as const)
        try {
          // The partnership, read independently rather than by widening either the acting
          // query or the notification query above. Preferred from the inbox row, which is the
          // authoritative link; falling back to the (lead, vendor) pair for inbox rows that
          // predate the link. Both are scoped to the caller by RLS already.
          const { data: inboxLink } = await supabase
            .from("partner_rfp_inbox")
            .select("partnership_id")
            .eq("id", inboxId)
            .maybeSingle()
          let milestonePartnershipId = (inboxLink?.partnership_id as string | null) ?? null
          if (!milestonePartnershipId) {
            const { data: pair } = await supabase
              .from("partnerships")
              .select("id")
              .eq("lead_org_id", inbox.lead_org_id)
              .in("vendor_org_id", callerOrgIds)
              .limit(1)
              .maybeSingle()
            milestonePartnershipId = (pair?.id as string | null) ?? null
          }

          await recordMilestone(supabase, {
            eventType: milestoneType,
            actorSide: "vendor",
            orgId: orgIdFromColumn(inbox.lead_org_id),
            actorId: user.id,
            // actorEmail deliberately absent. See the block above.
            // The bid's own organization. A caller in two vendor organizations may be editing the
            // other one's bid, and 124 refuses an entry whose vendor is not the bid's.
            vendorOrgId: orgIdFromColumn(existing?.vendor_org_id) ?? writeOrgId,
            partnershipId: milestonePartnershipId,
            // The response id, not the inbox id - lib/activity-feed.ts:498 keys the derived
            // union for this type on the response, and source 2 on the agency dashboard keys
            // on the same id.
            subjectType: "bid",
            subjectId: saved.id as string,
            // inboxDetail?.scope_item_name, NOT scopeItemName: the latter has already fallen
            // back to the literal "Scope item" for the email subject line, and a display
            // placeholder must never be persisted where a null belongs.
            payload: {
              scope_item_name: (inboxDetail?.scope_item_name as string | null)?.trim?.() || null,
            },
          })
        } catch (milestoneErr) {
          // recordMilestone() never throws; this catches the two lookups above.
          console.error("[api] bid submission: milestone context lookup failed (non-fatal)", {
            route,
            responseId: saved.id,
            milestoneType,
            message: milestoneErr instanceof Error ? milestoneErr.message : String(milestoneErr),
          })
        }
      }
    }

    console.log("[api] success", {
      route,
      method: "POST",
      userId: user.id,
      role: profile?.role ?? null,
      recordId: saved?.id,
      status,
      savedStatus,
      attachmentCount: attachments.length,
    })
    return NextResponse.json(versionWarning ? { response: saved, warning: versionWarning } : { response: saved })
  } catch (e) {
    console.error("[api] failure", {
      route: "/api/partner/rfps/[id]/response",
      method: "POST",
      code: 500,
      message: e instanceof Error ? e.message : String(e),
    })
    return dbRefusalResponse(e) ?? NextResponse.json({ error: "Failed to save response" }, { status: 500 })
  }
}
