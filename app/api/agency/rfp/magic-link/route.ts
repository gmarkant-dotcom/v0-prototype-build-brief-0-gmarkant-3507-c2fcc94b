import { NextResponse, type NextRequest } from "next/server"
import { createClient as createAnonClient } from "@/lib/supabase/server"
import { agencyGateRefusal } from "@/lib/api-auth"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { orgIdFromColumn, resolveCallerOrgIds, resolveCallerWriteOrgId, resolveOrgIdForUser } from "@/lib/entitlements"
import { buildVendorInvitationEmail, sendTransactionalEmail } from "@/lib/email"
import { normalizeBusinessCriteriaRequired } from "@/lib/business-criteria"
import { normalizeBudgetCategories } from "@/lib/budget-categories"
import { normalizeRfpEvaluationCriteria } from "@/lib/rfp-evaluation-criteria"
import { markPartnershipInvited } from "@/lib/partnership-invitations"
import {
  attachMagicTokenToPartnerInbox,
  MAGIC_TOKEN_ATTACH_COLUMNS,
  MAGIC_TOKEN_ATTACH_COLUMNS_NO_DEADLINE,
  type MagicTokenForAttach,
} from "@/lib/magic-token-attach"
import { isResendRequest, planMagicLinkResend, type ResendExistingToken } from "@/lib/magic-link-resend"
import { recordMilestones, type MilestoneEvent } from "@/lib/milestone-events"
import { defaultResponseDeadlineIso } from "@/lib/rfp-response-deadline"
import { guestLinkExpiry } from "@/lib/guest-link-time"
import { exactEmailIlike, sameEmail } from "@/lib/email-match"
import { vendorTokenReferenceMaterials } from "@/lib/rfp-vendor-copy"
import {
  checkVendorText,
  criteriaAndCategoryVendorTextFields,
  lineVendorTextFields,
  sharedVendorTextFields,
  type VendorTextMatch,
} from "@/lib/rfp-vendor-text-check"
import { readProjectClientNames } from "@/lib/server/rfp-vendor-text"
import {
  createRfpRecordDraft,
  logColumnMissingOnce,
  magicLinkRecordFieldsSchema,
  markRfpRecordBroadcast,
  missingColumnName,
  setLinkColumn,
} from "@/lib/server/rfp-record"
import { companyNameOf } from "@/lib/server/company-name"
import { reserveInvitations } from "@/lib/server/invitation-limit"

export const dynamic = "force-dynamic"

const RECORD_SITE = "POST /api/agency/rfp/magic-link"

function getServiceSupabase() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return null
  }
  // Service role used here intentionally — agency user is pre-verified via the
  // anon client's auth.getUser() + role check below before any service-role write.
  return createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
}

/** Advanced Options (output template) config captured on the Lightning RFP brief step.
 *  Nested inside rfp_magic_tokens.reference_materials so no new column is needed. */
function normalizeOutputTemplateConfig(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const mode = r.mode === "ai" ? "ai" : r.mode === "upload" ? "upload" : null
  if (!mode) return null

  const sensitivityRaw = r.sensitivity && typeof r.sensitivity === "object" ? (r.sensitivity as Record<string, unknown>) : null
  const uploadedRaw = r.uploadedTemplate && typeof r.uploadedTemplate === "object" ? (r.uploadedTemplate as Record<string, unknown>) : null

  return {
    mode,
    templateStyle: typeof r.templateStyle === "string" ? r.templateStyle : null,
    outputFormat: typeof r.outputFormat === "string" ? r.outputFormat : null,
    sensitivity: sensitivityRaw
      ? {
          scrubBrand: Boolean(sensitivityRaw.scrubBrand),
          scrubBudget: Boolean(sensitivityRaw.scrubBudget),
          scrubStrategy: Boolean(sensitivityRaw.scrubStrategy),
          scrubTimeline: Boolean(sensitivityRaw.scrubTimeline),
        }
      : null,
    uploadedTemplate: uploadedRaw
      ? { name: String(uploadedRaw.name || ""), url: String(uploadedRaw.url || "") }
      : null,
    generatedTemplate: typeof r.generatedTemplate === "string" ? r.generatedTemplate.slice(0, 50000) : "",
  }
}

async function requireAgency() {
  const supabase = await createAnonClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false as const, status: 401, body: { error: "Unauthorized" } as Record<string, unknown> }
  // G1: the active organization must be a paid lead agency. No role column is read.
  const refusal = await agencyGateRefusal(user.id, supabase)
  if (refusal) return { ok: false as const, status: refusal.status, body: refusal.body as Record<string, unknown> }
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, active_role, company_name, full_name, display_name")
    .eq("id", user.id)
    .single()
  // `supabase` is the caller's session client: the RFP record (step A) is written on it, so 118's
  // RLS applies even though this route's other writes use the service role.
  return { ok: true as const, userId: user.id, profile, supabase }
}

export async function POST(request: NextRequest) {
  const route = "/api/agency/rfp/magic-link"
  try {
    const auth = await requireAgency()
    if (!auth.ok) return NextResponse.json(auth.body, { status: auth.status })

    const service = getServiceSupabase()
    if (!service) {
      return NextResponse.json({ error: "Missing Supabase service configuration" }, { status: 500 })
    }

    // 079: THE SERVICE CLIENT BYPASSES RLS COMPLETELY, so the policy rewrite in 079
    // protects nothing on this route - the checks in this file ARE the permission. Before
    // 079 they were correct by accident: `org_id = <session uid>` was simultaneously the
    // ownership check and, coincidentally, the membership check, because one user was one
    // company. Scope by MEMBERSHIP instead. An empty set matches nothing, which fails
    // closed, so it is returned as a 403 rather than as an empty result set.
    const callerOrgIds = await resolveCallerOrgIds(auth.userId, service)
    if (callerOrgIds.length === 0) {
      console.error("[api] failure", { route, code: 403, message: "caller belongs to no organization" })
      return NextResponse.json({ error: "No organization found for this account" }, { status: 403 })
    }

    const body = await request.json().catch(() => ({}))
    // Step A (migration 118): the three new request fields, validated. Everything else on the RFP
    // record is taken from what this route already validates below, or derived on the server.
    const recordFields = magicLinkRecordFieldsSchema.safeParse(body)
    if (!recordFields.success) {
      return NextResponse.json(
        { error: "Invalid request: show_client_to_vendors and release_budget must be true or false, estimated_budget a short text" },
        { status: 400 }
      )
    }
    const vendorEmail = String(body.vendor_email || "").trim().toLowerCase()
    const vendorName = String(body.vendor_name || "").trim() || null
    const projectId = String(body.project_id || "").trim()
    const rawScopeItemId = String(body.scope_item_id || "").trim()
    // rfp_magic_tokens.scope_item_id is a uuid column, but the agency UI's client-side
    // scope items use Date.now().toString() ids (see app/agency/page.tsx addScopeItem) —
    // not valid uuids. Only persist it when it actually is one; the name/description
    // snapshot below is the real source of truth for the guest brief either way.
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    const scopeItemId = UUID_RE.test(rawScopeItemId) ? rawScopeItemId : null
    const scopeItemName = String(body.scope_item_name || "").trim() || null
    const scopeItemDescription = String(body.scope_item_description || "").trim() || null
    const referenceMaterials = Array.isArray(body.reference_materials)
      ? body.reference_materials
          .filter(
            (m: unknown): m is { type: string; label: string; url: string; created_at: string } =>
              !!m &&
              typeof m === "object" &&
              ("type" in m) &&
              ((m as Record<string, unknown>).type === "link" || (m as Record<string, unknown>).type === "file") &&
              typeof (m as Record<string, unknown>).url === "string" &&
              typeof (m as Record<string, unknown>).label === "string"
          )
          .slice(0, 20)
      : []
    const outputTemplateConfig = normalizeOutputTemplateConfig(body.output_template_config)
    const businessCriteriaRequired = normalizeBusinessCriteriaRequired(body.business_criteria_required)
    // P2-1. Never trust the client payload, same posture as business criteria above.
    const budgetCategories = normalizeBudgetCategories(body.budget_categories)
    const evaluationCriteria = normalizeRfpEvaluationCriteria(body.evaluation_criteria)
    // P2-4. Explicit true only - anything else leaves the RFP open, per the standing ruling.
    const closeBiddingAtDeadline = body.close_bidding_at_deadline === true
    // Only set on an explicit value (initial send). Resends omit this field so the upsert's
    // ON CONFLICT DO UPDATE leaves the originally-set requirement untouched.
    const hasRequireTermsDisclosure = typeof body.require_terms_disclosure === "boolean"
    const requireTermsDisclosure = body.require_terms_disclosure === true
    // F2: mirrors the same parsing broadcast-rfp/route.ts already does for
    // partner_rfp_inbox.response_deadline - this flow just never read it at all.
    const responseDeadlineRaw =
      typeof body.response_deadline === "string" && body.response_deadline.trim().length > 0
        ? body.response_deadline.trim()
        : null
    /**
     * R1. THE FALLBACK IS A DATE, NOT NULL. Same change as
     * app/api/agency/broadcast-rfp/route.ts, same reason, same constant.
     *
     * ONE BEHAVIOUR CHANGE THAT IS SPECIFIC TO THIS ROUTE AND IS INTENDED.
     * `tokenUpsertPayload` below writes `response_deadline` UNCONDITIONALLY, so a
     * resend that omitted this field used to WIPE the deadline the first send had
     * set. It now replaces it with a fresh horizon instead. A resend is a fresh
     * ask - the vendor is being invited again, from today - so a horizon measured
     * from today is the right answer, and it is unambiguously better than the null
     * it replaces, which is the state this whole change exists to stop producing.
     *
     * The wizard always sends a date, so this only affects a caller that does not.
     */
    const responseDeadline =
      responseDeadlineRaw && !Number.isNaN(new Date(responseDeadlineRaw).getTime())
        ? new Date(responseDeadlineRaw).toISOString()
        : defaultResponseDeadlineIso()

    if (!vendorEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vendorEmail)) {
      return NextResponse.json({ error: "A valid vendor email is required" }, { status: 400 })
    }
    if (!projectId) {
      return NextResponse.json({ error: "project_id is required" }, { status: 400 })
    }

    const { data: project, error: projectErr } = await service
      .from("projects")
      .select("id, name, client_name, budget_range")
      .eq("id", projectId)
      .in("org_id", callerOrgIds)
      .maybeSingle()
    if (projectErr) {
      console.error("[api] failure", { route, method: "POST", code: 500, message: projectErr.message })
      return NextResponse.json({ error: "Failed to load project" }, { status: 500 })
    }
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 })
    }

    const { data: profileRow } = await service
      .from("profiles")
      .select("id, email")
      .ilike("email", exactEmailIlike(vendorEmail))
      .limit(1)
      .maybeSingle()
    const matchedProfile = sameEmail(profileRow?.email as string | null | undefined, vendorEmail) ? profileRow : null
    // Internal only: chooses the portal attach and the email copy. Not returned (2026-10-12).
    const is_existing_partner = Boolean(matchedProfile?.id)

    // Look up any existing row for this (agency, project, vendor) triple before deciding
    // whether to mint a new token or reuse the live one. A repeat send - an explicit resend,
    // or a different invite surface targeting the same recipient - must never orphan a link
    // already sitting in the vendor's inbox. Non-transactional by design: a double-click race
    // minting two tokens is an acceptable, rare cost at this scale, not worth locking for.
    const { data: existingToken, error: existingErr } = await service
      .from("rfp_magic_tokens")
      .select("token, expires_at, response_id")
      .in("org_id", callerOrgIds)
      .eq("project_id", projectId)
      .eq("vendor_email", vendorEmail)
      .maybeSingle()
    if (existingErr) {
      console.error("[api] failure", { route, method: "POST", code: 500, message: existingErr.message })
      return NextResponse.json({ error: "Failed to check for an existing invitation" }, { status: 500 })
    }

    // F7: an explicit resend renews the invitation and writes nothing else (lib/magic-link-resend.ts).
    // No RFP record, no upsert: the content the first send wrote stays on the token. A body without
    // `resend: true` is a first send and continues below exactly as before.
    if (isResendRequest(body)) {
      if (!existingToken) {
        return NextResponse.json({ error: "There is no invitation to resend for this vendor" }, { status: 404 })
      }
      return await resendInvitation({
        route,
        userId: auth.userId,
        profile: auth.profile,
        service,
        callerOrgIds,
        project: { id: project.id as string, name: project.name as string },
        vendorEmail,
        vendorName,
        matchedProfileId: (matchedProfile?.id as string | undefined) ?? null,
        matchedProfileEmail: (matchedProfile?.email as string | undefined) ?? null,
      })
    }

    const existingIsExpired =
      !!existingToken && new Date(existingToken.expires_at as string).getTime() <= Date.now()
    // A submitted bid's linkage must survive any resend, including a resend that mints a
    // fresh token because the old one had genuinely expired - the vendor's response stays
    // reachable at the new link either way. Only a token that was never submitted resets to
    // a clean "pending" slate on a fresh mint.
    const wasSubmitted = Boolean(existingToken?.response_id)

    const token =
      existingToken && !existingIsExpired
        ? (existingToken.token as string)
        : crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "")
    // Always refreshed: a resend is a renewed invitation, whether the token itself is new or
    // reused. The live token is kept, so sending with a later bid date also moves the link already sent.
    const expires_at = guestLinkExpiry(responseDeadline)

    // 079: a write is attributed to ONE organization, not to the caller's whole membership
    // set. resolveCallerWriteOrgId() picks the organization the caller owns, then
    // administers, then the first by membership - deterministic rather than arbitrary.
    // Deliberately NOT agencyEntitlementId(): that resolver returns the user id unchanged
    // when membership does not resolve, and rfp_magic_tokens.org_id REFERENCES
    // organizations(id) after 079, so the fallback is a 23503 rather than a safe default.
    const writeOrgId = await resolveCallerWriteOrgId(auth.userId, service)
    if (!writeOrgId) {
      console.error("[api] failure", { route, method: "POST", code: 403, message: "caller belongs to no organization" })
      return NextResponse.json({ error: "Your account is not linked to an organization yet" }, { status: 403 })
    }

    const invitations = await reserveInvitations(writeOrgId, 1)
    if (invitations.refused) return invitations.refused

    // Step A, write order (1) and (2): this send's RFP record WITHOUT broadcast_at, then its one
    // line (D4: one record per send; D6: a magic-link send is its own record, source 'magic_link').
    // Written on the SESSION client, so 118's RLS (paid lead agency, D1) applies, and the project
    // must be writeOrgId's own (118's WITH CHECK). FAIL CLOSED: any error other than the two
    // fallbacks returns before the token is written or any mail leaves. A missing table (118 not
    // applied) skips the record and this route behaves exactly as before.
    const enteredBudget = (recordFields.data.estimated_budget || "").trim() || null
    // The agency's own record falls back to the project's budget. The RELEASE never does: budget_range
    // is the master budget and reaches no vendor (owner ruling 2026-12-22), so a send with
    // release_budget on and no figure entered releases nothing.
    const recordEstimatedBudget = enteredBudget || (project.budget_range as string | null) || null
    const releasedBudget = recordFields.data.release_budget === true ? enteredBudget : null
    const recordDraft = await createRfpRecordDraft(
      auth.supabase,
      RECORD_SITE,
      {
        leadOrgId: writeOrgId,
        projectId: project.id as string,
        source: "magic_link",
        createdBy: auth.userId,
        masterRfp: {
          projectName: project.name ?? null,
          scopeItems: [{ id: rawScopeItemId || null, name: scopeItemName, description: scopeItemDescription }],
          referenceMaterials,
        },
        evaluationCriteria,
        budgetCategories,
        businessCriteriaRequired,
        // D9 and step C: the output template lives on the record only; the token no longer carries it.
        outputTemplateConfig,
        totalBudget: (project.budget_range as string | null) ?? null,
        showClientToVendors: recordFields.data.show_client_to_vendors === true,
        clientNameSnapshot: (project.client_name as string | null) ?? null,
        responseDeadline,
        closeBiddingAtDeadline,
        // A resend that omits it leaves the token's value alone; the record takes the column default.
        requireTermsDisclosure: hasRequireTermsDisclosure ? requireTermsDisclosure : true,
        ndaLink: null,
      },
      [
        {
          scopeItemKey: rawScopeItemId || "magic",
          scopeItemName: scopeItemName || (project.name as string | null)?.trim() || "Scope item",
          scopeItemDescription,
          estimatedBudget: recordEstimatedBudget,
          // D2: hidden unless the agency released this line. Only an explicit true releases it.
          releasedBudget,
          sortOrder: 0,
        },
      ]
    )
    if (recordDraft.status === "failed") {
      return NextResponse.json(
        { error: "Could not save the RFP record, so the invitation was not sent. Please try again." },
        { status: 500 }
      )
    }
    const recordLineId =
      recordDraft.status === "created" ? recordDraft.lineIdByKey.get(rawScopeItemId || "magic") ?? null : null

    // STEP C (leak #8): what the vendor may hold of this send. The client name only when this RFP
    // shows it (D3), the budget only when this line is released (D2). Both go on the token's and
    // the inbox row's release columns, never into JSON, and the invitation email follows the same
    // two choices.
    const showClientToVendors = recordFields.data.show_client_to_vendors === true
    const clientNameReleased = showClientToVendors ? ((project.client_name as string | null)?.trim() || null) : null

    // The deadline this send is about to OVERWRITE, read before the upsert discards it.
    //
    // This is what tells rfp.deadline_set from rfp.deadline_change, and it is the whole
    // reason migration 080's header calls the deadline path destructive today: the upsert
    // below writes `response_deadline` unconditionally, so a resend carrying a new date
    // replaces the old one with nothing anywhere recording what it was or who changed it.
    //
    // Deliberately a SEPARATE, best-effort query rather than a column added to the
    // `existingToken` select above. That select is load-bearing for the invitation itself -
    // it decides whether the live token is reused - and widening its column list would let a
    // missing column (74's `response_deadline`, guarded against everywhere else in this
    // file) fail a real send for the sake of a breadcrumb. An emitter may not change the
    // success or failure of the action it observes.
    //
    // Skipped entirely when there is no prior row, which is every first send: absent row
    // means absent deadline, known without asking. `priorDeadlineKnown` stays false only
    // when the read itself failed, and a deadline event is then not emitted at all - a
    // guessed one would be worse than a missing one.
    let priorDeadline: string | null = null
    let priorDeadlineKnown = false
    if (responseDeadline) {
      if (!existingToken) {
        priorDeadlineKnown = true
      } else {
        try {
          const { data: priorRow, error: priorErr } = await service
            .from("rfp_magic_tokens")
            .select("response_deadline")
            .in("org_id", callerOrgIds)
            .eq("project_id", projectId)
            .eq("vendor_email", vendorEmail)
            .maybeSingle()
          if (priorErr) {
            console.warn("[api] rfp/magic-link: could not read the prior response_deadline; deadline milestone skipped", {
              route,
              projectId,
              code: priorErr.code,
            })
          } else {
            priorDeadline = (priorRow?.response_deadline as string | null) ?? null
            priorDeadlineKnown = true
          }
        } catch (priorReadErr) {
          console.warn("[api] rfp/magic-link: prior response_deadline read threw; deadline milestone skipped", {
            route,
            projectId,
            message: priorReadErr instanceof Error ? priorReadErr.message : String(priorReadErr),
          })
        }
      }
    }

    const tokenUpsertPayload = {
      org_id: writeOrgId,
      project_id: projectId,
      vendor_email: vendorEmail,
      vendor_name: vendorName,
      scope_item_id: scopeItemId,
      scope_item_name: scopeItemName,
      scope_item_description: scopeItemDescription,
      // STEP C (D9): the materials only (lib/rfp-vendor-copy.ts, TOKEN_REFERENCE_MATERIALS_KEYS); the
      // output template is on the record. Only when no record could be written (118 missing) does
      // the token keep it, because nothing else would hold it.
      reference_materials:
        recordDraft.status === "created"
          ? vendorTokenReferenceMaterials(referenceMaterials)
          : { materials: referenceMaterials, output_template_config: outputTemplateConfig },
      client_name_released: clientNameReleased,
      business_criteria_required: businessCriteriaRequired,
      token,
      expires_at,
      // Never reset status/submitted_at/response_id for a row that already has a
      // submitted bid - a resend (or a second invite surface hitting the same recipient)
      // must not sever a live submission from its token.
      ...(wasSubmitted ? {} : { status: "pending", submitted_at: null, response_id: null }),
      ...(hasRequireTermsDisclosure ? { require_terms_disclosure: requireTermsDisclosure } : {}),
      response_deadline: responseDeadline,
      budget_categories: budgetCategories,
      evaluation_criteria: evaluationCriteria,
      close_bidding_at_deadline: closeBiddingAtDeadline,
      // Step A, write order (3): the token carries the line it was sent from. A resend is a new
      // send (D4), so the token moves to the newest record's line, the one matching its content.
      ...(recordLineId ? { rfp_line_id: recordLineId } : {}),
    }

    // Pre-migration safety, progressive. Each retry drops one more optional column that a
    // not-yet-applied migration may not have created yet, newest migration first, so a
    // partially-migrated database still persists everything it can actually hold. Same 42703
    // (undefined_column) guard already used for business_criteria_acknowledgments pre-071.
    // Extend OPTIONAL_TOKEN_COLUMNS when a later phase adds another optional token column.
    const OPTIONAL_TOKEN_COLUMNS = ["close_bidding_at_deadline", "evaluation_criteria", "budget_categories", "response_deadline"] as const
    let payloadAttempt: Record<string, unknown> = tokenUpsertPayload
    let { data: tokenRow, error: upsertErr } = await service
      .from("rfp_magic_tokens")
      .upsert(payloadAttempt, { onConflict: "org_id,project_id,vendor_email" })
      .select()
      .single()
    // Step A fallback: rfp_line_id and client_name_released do not exist before 118. Dropped and
    // retried, logged once each.
    for (let attempt = 0; attempt < 2; attempt++) {
      const missing = missingColumnName(upsertErr)
      if (missing !== "rfp_line_id" && missing !== "client_name_released") break
      logColumnMissingOnce(RECORD_SITE, "rfp_magic_tokens", missing)
      const { [missing]: _omitted, ...rest } = payloadAttempt
      payloadAttempt = rest
      ;({ data: tokenRow, error: upsertErr } = await service
        .from("rfp_magic_tokens")
        .upsert(payloadAttempt, { onConflict: "org_id,project_id,vendor_email" })
        .select()
        .single())
    }
    for (const column of OPTIONAL_TOKEN_COLUMNS) {
      if (upsertErr?.code !== "42703") break
      console.warn(`[api] rfp/magic-link: optional column missing, retrying without it - ${column}`)
      const { [column]: _omitted, ...rest } = payloadAttempt
      payloadAttempt = rest
      ;({ data: tokenRow, error: upsertErr } = await service
        .from("rfp_magic_tokens")
        .upsert(payloadAttempt, { onConflict: "org_id,project_id,vendor_email" })
        .select()
        .single())
    }

    if (upsertErr || !tokenRow) {
      // The record, if one was written, stays an unsent draft: broadcast_at is not set.
      console.error("[api] failure", { route, method: "POST", code: 500, message: upsertErr?.message })
      return NextResponse.json({ error: "Failed to create invitation" }, { status: 500 })
    }

    // G1 send-time attach: the recipient already has a Ligament account (matchedProfile,
    // looked up above for is_existing_partner) - also surface this RFP in their portal
    // inbox, not just as a bearer link in the invitation email below. Idempotent, so a
    // resend through this same route never creates a duplicate inbox row.
    // 079 PARAMETER CLASS: the recipient is NOT the caller here, so neither caller resolver
    // applies - this is "which organization does that person belong to", which had no answer
    // before 079 because a profiles.id WAS the company. matchedProfile.id is a profiles.id
    // and is written into vendor_org_id, which REFERENCES organizations(id). Null means the
    // matched account has no organization: the attach is skipped rather than writing a user
    // id, and the invitation email below still sends, so the vendor is never left with
    // nothing.
    const matchedVendorOrgId = matchedProfile?.id
      ? await resolveOrgIdForUser(matchedProfile.id as string, service)
      : null
    let attached = false
    let attachedInboxId: string | null = null
    if (matchedProfile?.id && !matchedVendorOrgId) {
      console.error("[api] rfp/magic-link: matched account belongs to no organization, skipping portal attach", {
        route,
        matchedProfileId: matchedProfile.id,
        vendorEmail,
      })
    }
    if (matchedVendorOrgId) {
      const attachResult = await attachMagicTokenToPartnerInbox(service, {
        tokenRow: tokenRow as unknown as MagicTokenForAttach,
        partnerId: matchedVendorOrgId,
        vendorEmail: (matchedProfile?.email as string | undefined) ?? null,
      })
      if (attachResult.attached) {
        attached = true
        attachedInboxId = attachResult.inboxId
      } else {
        console.error("[api] rfp/magic-link: send-time portal attach failed", {
          route,
          projectId,
          reason: attachResult.reason,
        })
      }
    }

    // Step A, write order (3) and (4), on the service client like every other write here: the
    // attached inbox row carries this send's line, and the token points at the inbox row
    // (attached_inbox_id, the only join since step C; the attach helper writes no _magic_token,
    // D8). STEP C: the row also carries this send's release choices, the client name (D3) and the
    // line's released budget (D2), so a resend that changes either is what the vendor sees. A
    // failure here is logged, leaves broadcast_at unset, and does not fail the send, exactly as a
    // failed attach never has.
    let recordLinksOk = true
    if (recordDraft.status === "created" && attachedInboxId) {
      if (recordLineId) {
        recordLinksOk =
          (await setLinkColumn(service, RECORD_SITE, "partner_rfp_inbox", { column: "id", value: attachedInboxId }, {
            rfp_line_id: recordLineId,
            client_name_released: clientNameReleased,
            estimated_budget: releasedBudget,
          })) && recordLinksOk
      }
      recordLinksOk =
        (await setLinkColumn(service, RECORD_SITE, "rfp_magic_tokens", { column: "token", value: tokenRow.token as string }, {
          attached_inbox_id: attachedInboxId,
        })) && recordLinksOk
    }

    const agencyName = await companyNameOf(service, writeOrgId, "A lead agency", auth.profile)
    // STEP C (leak #8): the email carries the client name only when this RFP shows it (D3), and a
    // budget only when this line's budget is released (D2) - the released figure, not the
    // project's whole budget range.
    const scopeSummary = [
      `${agencyName} has invited you to bid on ${project.name}${clientNameReleased ? ` for ${clientNameReleased}` : ""}.`,
      releasedBudget ? `Budget: ${releasedBudget}.` : null,
      scopeItemName ? `Scope: ${scopeItemName}.` : null,
    ]
      .filter(Boolean)
      .join(" ")

    // sendTransactionalEmail swallows Resend API failures internally and returns false rather
    // than throwing (and returns false immediately, with no Resend attempt, if RESEND_API_KEY
    // is unset). A try/catch alone cannot detect a failed send, so the return value is checked too.
    let emailSent = false
    try {
      const invitation = buildVendorInvitationEmail({
        agencyName,
        vendorName: vendorName || undefined,
        projectName: project.name,
        scopeSummary,
        token: tokenRow.token as string,
        deadline: responseDeadline,
      })
      emailSent = await sendTransactionalEmail({ to: vendorEmail, ...invitation })
      if (emailSent) invitations.sent()
      else {
        console.error("[api] vendor invitation email not sent", {
          route,
          method: "POST",
          projectId,
          reason: "sendTransactionalEmail returned false. The [email] line above carries the provider's code.",
        })
      }
    } catch (emailErr) {
      console.error("[api] vendor invitation email failed", {
        route,
        method: "POST",
        projectId,
        message: emailErr instanceof Error ? emailErr.message : String(emailErr),
      })
    }

    // Step A, write order (5): broadcast_at LAST, only when every send succeeded: the token is
    // written, the invitation reached the vendor (the email, or the portal attach), and the link
    // writes above succeeded. Otherwise the record stays an honest unsent draft. Never fails the
    // route: the token already exists.
    if (recordDraft.status === "created" && (emailSent || attached) && recordLinksOk) {
      await markRfpRecordBroadcast(auth.supabase, RECORD_SITE, recordDraft.recordId)
    }

    let partnershipId: string | null = null
    if (emailSent) {
      try {
        // 079 PARAMETER CLASS: both ids here are organization ids written into
        // partnerships.lead_org_id / .vendor_org_id. `auth.userId` was a user id and
        // `matchedProfile.id` a profiles.id; both REFERENCE organizations(id) now.
        const ref = await markPartnershipInvited(service, {
          agencyId: writeOrgId,
          vendorEmail,
          partnerId: matchedVendorOrgId,
        })
        partnershipId = ref.partnershipId
      } catch (partnershipErr) {
        console.error("[api] failed to mark partnership invited", {
          route,
          method: "POST",
          vendorEmail,
          message: partnershipErr instanceof Error ? partnershipErr.message : String(partnershipErr),
        })
      }
    }

    // Milestones: rfp.magic_link_send, and rfp.deadline_set / rfp.deadline_change.
    //
    // ONE recordMilestones call, so all of them share one statement, one transaction and
    // therefore one `created_at` - which is what lets the feed group them
    // (lib/activity-feed.ts, milestoneGroupKey). recordMilestones catches everything and
    // returns void; nothing below can change what this route returns.
    //
    // ON THE SERVICE CLIENT. Every other emit in the product runs on a session client, so
    // this is the first row written with RLS bypassed: migration 080's INSERT policy does
    // not run here and the checks at the top of this file ARE the permission, exactly as
    // the 079 note at line 80 says for every other write on this route. The row is still
    // correct for RLS on the way OUT - `writeOrgId` is the caller's own organization, so
    // the SELECT policy's `org_id IN (SELECT public.current_user_org_ids())` matches for
    // the team, and `partnership_id` is what the counterparty policy reads.
    //
    // EVERY PAYLOAD FIELD BELOW IS ABOUT THE ONE RECIPIENT THIS ROW IS FOR. All three types
    // are on public.vendor_visible_event_types() and the counterparty policy grants the
    // WHOLE row, payload included. This route sends to exactly ONE vendor per call, so
    // there is no cross-vendor figure available to leak here even by accident - and the
    // one field that must never appear regardless is `tokenRow.token`, which is a BEARER
    // CREDENTIAL for this RFP. It is deliberately absent below.
    const milestones: MilestoneEvent[] = []
    if (emailSent) {
      milestones.push({
        eventType: "rfp.magic_link_send",
        // 079 PARAMETER CLASS: milestone_events.org_id REFERENCES organizations(id).
        // writeOrgId is the caller's own organization, already resolved above for the token
        // row itself, so both the key and the read policy are satisfied by the same value.
        orgId: writeOrgId,
        actorId: auth.userId,
        // Null whenever the recipient has no account, or has one that belongs to no
        // organization - both are ordinary here, this route exists to reach vendors who are
        // not on the platform yet.
        vendorOrgId: matchedVendorOrgId,
        partnershipId,
        // Same subject as rfp.broadcast: the project. That is what makes the feed resolve a
        // project name and a project href for this line rather than dropping it on
        // /agency/bids. Not in UNION_REPLACING_EVENT_TYPES, so it dedupes nothing away.
        subjectType: "project",
        subjectId: projectId,
        payload: {
          scope_item_name: scopeItemName,
          recipient_email: vendorEmail,
          response_deadline: responseDeadline,
        },
      })
    }
    // The deadline pair. Emitted on the persisted value, NOT gated on `emailSent`: the
    // upsert has already committed the new deadline by this point, so it is true whether or
    // not the mail left. Nothing is emitted when the read of the prior value failed, and
    // nothing is emitted when the deadline did not actually move.
    if (responseDeadline && priorDeadlineKnown && priorDeadline !== responseDeadline) {
      milestones.push({
        eventType: priorDeadline === null ? "rfp.deadline_set" : "rfp.deadline_change",
        orgId: writeOrgId,
        actorId: auth.userId,
        vendorOrgId: matchedVendorOrgId,
        partnershipId,
        subjectType: "project",
        subjectId: projectId,
        payload: {
          scope_item_name: scopeItemName,
          response_deadline: responseDeadline,
          // The value the upsert discarded. Greg's ruling: the old deadline IS this
          // vendor's own and may be shown to them; what may not be shown is who ELSE the
          // change touched, and this route touches exactly one vendor, so no such figure
          // exists here. Null on a first set - never a placeholder string, so the renderer
          // and any later consumer can tell "there was none" from "there was one".
          previous_response_deadline: priorDeadline,
        },
      })
    }
    if (milestones.length > 0) {
      await recordMilestones(service, milestones)
    }

    console.log("[api] success", { route, method: "POST", userId: auth.userId, projectId, is_existing_partner, emailSent, attached })
    // OV-A: WARN, NEVER BLOCK. The vendor-visible text of this send, checked after it went out and
    // returned in this AGENCY response only, never as a refusal; the guest link and the vendor portal
    // never receive it. A Lightning send's whole brief is its one line's description, so figures there
    // are flagged only when the line's budget is not released. A failure returns no warnings.
    let warnings: VendorTextMatch[] = []
    try {
      const names = (await readProjectClientNames(auth.supabase, RECORD_SITE, [projectId], callerOrgIds)).get(projectId) ?? []
      warnings = checkVendorText({
        clientHidden: !showClientToVendors,
        clientNames: [project.client_name as string | null, ...names],
        fields: [
          ...sharedVendorTextFields({ projectName: project.name }),
          // G4 (finding F1): the budget category names and notes and the requirements notes, the
          // same normalized values the token row carries and the browser check covers.
          ...criteriaAndCategoryVendorTextFields({
            budget_categories: budgetCategories,
            business_criteria_required: businessCriteriaRequired,
          }),
          ...lineVendorTextFields({
            key: rawScopeItemId || "magic",
            name: scopeItemName,
            description: scopeItemDescription,
            budgetReleased: releasedBudget !== null,
          }),
        ],
      })
    } catch (err) {
      console.error("[api] magic-link vendor text check failed; no warnings returned", { route, name: err instanceof Error ? err.name : "unknown" })
    }
    // is_existing_partner is not returned: no client reads it, and it answered "does this address
    // have a Ligament account" for any email the caller typed.
    return NextResponse.json({ token: tokenRow.token, expires_at, email_sent: emailSent, attached, warnings })
  } catch (error) {
    console.error("[api] failure", {
      route,
      method: "POST",
      code: 500,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: "Failed to create invitation" }, { status: 500 })
  }
}

/**
 * F7. THE RESEND PATH. Renews one existing invitation: a fresh expiry (lib/guest-link-time.ts), the same token while
 * it is live (a new one once it has lapsed), the stored deadline unless it is missing or passed,
 * and the invitation email again. It writes only the columns in RESEND_WRITABLE_TOKEN_COLUMNS, so
 * evaluation criteria, budget categories, reference materials, business criteria, the scope item,
 * client_name_released and rfp_line_id keep what the first send wrote. It creates no RFP record:
 * nothing about the RFP changed, and a new record would move the token onto an empty line.
 *
 * Same permission as the first send: the caller is a paid lead agency (requireAgency), the project
 * is one of the caller's organizations', and the token is read and updated only within them.
 */
async function resendInvitation(ctx: {
  route: string
  userId: string
  profile: { company_name?: string | null; full_name?: string | null; display_name?: string | null } | null
  service: NonNullable<ReturnType<typeof getServiceSupabase>>
  callerOrgIds: Awaited<ReturnType<typeof resolveCallerOrgIds>>
  project: { id: string; name: string }
  vendorEmail: string
  vendorName: string | null
  matchedProfileId: string | null
  /** The matched account's own address, for the attach step's exact comparison. */
  matchedProfileEmail: string | null
}) {
  const { route, service, callerOrgIds, project, vendorEmail } = ctx
  const readExisting = (columns: string) =>
    service
      .from("rfp_magic_tokens")
      .select(`${columns}, vendor_name`)
      .in("org_id", callerOrgIds)
      .eq("project_id", project.id)
      .eq("vendor_email", vendorEmail)
      .maybeSingle()
  let read = await readExisting(MAGIC_TOKEN_ATTACH_COLUMNS)
  let deadlineReadable = true
  if (read.error?.code === "42703") {
    deadlineReadable = false
    read = await readExisting(MAGIC_TOKEN_ATTACH_COLUMNS_NO_DEADLINE)
  }
  if (read.error || !read.data) {
    console.error("[api] failure", { route, method: "POST", code: 500, message: read.error?.message ?? "resend: token vanished" })
    return NextResponse.json({ error: "Failed to resend invitation" }, { status: 500 })
  }
  const existing = read.data as unknown as MagicTokenForAttach & { vendor_name: string | null }
  const existingForPlan: ResendExistingToken = {
    token: existing.token,
    expires_at: existing.expires_at,
    response_id: existing.response_id ?? null,
    vendor_name: existing.vendor_name ?? null,
    ...(deadlineReadable ? { response_deadline: existing.response_deadline ?? null } : {}),
  }
  const invitations = await reserveInvitations(existing.org_id, 1)
  if (invitations.refused) return invitations.refused

  const now = new Date()
  const plan = planMagicLinkResend({
    existing: existingForPlan,
    requestVendorName: ctx.vendorName,
    nowMs: now.getTime(),
    mintToken: () => crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, ""),
    defaultDeadlineIso: defaultResponseDeadlineIso(now),
  })

  const { data: updated, error: updateErr } = await service
    .from("rfp_magic_tokens")
    .update(plan.patch)
    .eq("token", existing.token)
    .in("org_id", callerOrgIds)
    .select(deadlineReadable ? MAGIC_TOKEN_ATTACH_COLUMNS : MAGIC_TOKEN_ATTACH_COLUMNS_NO_DEADLINE)
    .single()
  if (updateErr || !updated) {
    console.error("[api] failure", { route, method: "POST", code: 500, message: updateErr?.message })
    return NextResponse.json({ error: "Failed to resend invitation" }, { status: 500 })
  }
  const tokenRow = updated as unknown as MagicTokenForAttach
  // The token was read and updated within callerOrgIds, so its organization is the caller's own.
  const tokenOrgId = orgIdFromColumn(tokenRow.org_id)
  if (!tokenOrgId) {
    console.error("[api] failure", { route, method: "POST", code: 500, message: "resend: token has no organization" })
    return NextResponse.json({ error: "Failed to resend invitation" }, { status: 500 })
  }

  // Same send-time attach as a first send. The attach reads the token's own line and client
  // release, which this resend left as they were, and is idempotent on attached_inbox_id.
  const matchedVendorOrgId = ctx.matchedProfileId ? await resolveOrgIdForUser(ctx.matchedProfileId, service) : null
  let attached = false
  if (matchedVendorOrgId) {
    const attachResult = await attachMagicTokenToPartnerInbox(service, {
      tokenRow,
      partnerId: matchedVendorOrgId,
      vendorEmail: ctx.matchedProfileEmail,
    })
    if (attachResult.attached) attached = true
    else console.error("[api] rfp/magic-link: resend portal attach failed", { route, reason: attachResult.reason })
  }

  // The client name only as the token releases it (D3). No budget: the token carries no released
  // figure, and a resend does not read the record, so the vendor is told less, never more (D2).
  const agencyName = await companyNameOf(service, tokenRow.org_id, "A lead agency", ctx.profile)
  const clientNameReleased = tokenRow.client_name_released?.trim() || null
  const scopeItemName = tokenRow.scope_item_name?.trim() || null
  const scopeSummary = [
    `${agencyName} has invited you to bid on ${project.name}${clientNameReleased ? ` for ${clientNameReleased}` : ""}.`,
    scopeItemName ? `Scope: ${scopeItemName}.` : null,
  ]
    .filter(Boolean)
    .join(" ")
  const resentVendorName = plan.patch.vendor_name ?? existing.vendor_name ?? null
  let emailSent = false
  try {
    const invitation = buildVendorInvitationEmail({
      agencyName,
      vendorName: resentVendorName || undefined,
      projectName: project.name,
      scopeSummary,
      token: tokenRow.token,
      deadline: plan.responseDeadline,
    })
    emailSent = await sendTransactionalEmail({ to: vendorEmail, ...invitation })
    if (emailSent) invitations.sent()
    else {
      console.error("[api] vendor invitation email not sent (resend)", { route, method: "POST", projectId: project.id })
    }
  } catch (emailErr) {
    console.error("[api] vendor invitation email failed (resend)", {
      route,
      method: "POST",
      projectId: project.id,
      message: emailErr instanceof Error ? emailErr.message : String(emailErr),
    })
  }

  let partnershipId: string | null = null
  if (emailSent) {
    try {
      const ref = await markPartnershipInvited(service, { agencyId: tokenOrgId, vendorEmail, partnerId: matchedVendorOrgId })
      partnershipId = ref.partnershipId
    } catch (partnershipErr) {
      console.error("[api] failed to mark partnership invited (resend)", {
        route,
        vendorEmail,
        message: partnershipErr instanceof Error ? partnershipErr.message : String(partnershipErr),
      })
    }
  }

  // The same milestones a first send emits, on the same terms: the send only when the mail left,
  // the deadline pair only when this resend actually moved the deadline. No token in any payload.
  const milestones: MilestoneEvent[] = []
  if (emailSent) {
    milestones.push({
      eventType: "rfp.magic_link_send",
      orgId: tokenOrgId,
      actorId: ctx.userId,
      vendorOrgId: matchedVendorOrgId,
      partnershipId,
      subjectType: "project",
      subjectId: project.id,
      payload: { scope_item_name: scopeItemName, recipient_email: vendorEmail, response_deadline: plan.responseDeadline },
    })
  }
  if (plan.deadlineChanged && plan.responseDeadline) {
    milestones.push({
      eventType: plan.priorDeadline === null ? "rfp.deadline_set" : "rfp.deadline_change",
      orgId: tokenOrgId,
      actorId: ctx.userId,
      vendorOrgId: matchedVendorOrgId,
      partnershipId,
      subjectType: "project",
      subjectId: project.id,
      payload: {
        scope_item_name: scopeItemName,
        response_deadline: plan.responseDeadline,
        previous_response_deadline: plan.priorDeadline,
      },
    })
  }
  if (milestones.length > 0) await recordMilestones(service, milestones)

  console.log("[api] success", { route, method: "POST", userId: ctx.userId, projectId: project.id, resend: true, emailSent, attached })
  // Same shape as a first send. No OV-A warnings: a resend sends no new text.
  return NextResponse.json({ token: tokenRow.token, expires_at: plan.expiresAt, email_sent: emailSent, attached, warnings: [] })
}

/** The day after this route began to record its sends as milestones. */
const SENDS_RECORDED_SINCE = "2026-08-21"

/**
 * Which of these addresses are in the caller's own vendor pool. Asked of the pool and not of the accounts:
 * whether an address has a Ligament account is not the agency's to know.
 */
async function inVendorPool(
  service: NonNullable<ReturnType<typeof getServiceSupabase>>,
  callerOrgIds: Awaited<ReturnType<typeof resolveCallerOrgIds>>,
  emails: string[]
): Promise<Set<string>> {
  if (emails.length === 0) return new Set()
  const { data, error } = await service.from("partnerships").select("partner_email").in("lead_org_id", callerOrgIds)
  if (error) console.error("[api] rfp/magic-link: pool not read", { code: error.code })
  return new Set(emails.filter((email) => (data ?? []).some((p) => sameEmail(p.partner_email as string | null, email))))
}

export async function GET(request: NextRequest) {
  const route = "/api/agency/rfp/magic-link"
  try {
    const auth = await requireAgency()
    if (!auth.ok) return NextResponse.json(auth.body, { status: auth.status })

    const service = getServiceSupabase()
    if (!service) {
      return NextResponse.json({ error: "Missing Supabase service configuration" }, { status: 500 })
    }

    // 079: THE SERVICE CLIENT BYPASSES RLS COMPLETELY, so the policy rewrite in 079
    // protects nothing on this route - the checks in this file ARE the permission. Before
    // 079 they were correct by accident: `org_id = <session uid>` was simultaneously the
    // ownership check and, coincidentally, the membership check, because one user was one
    // company. Scope by MEMBERSHIP instead. An empty set matches nothing, which fails
    // closed, so it is returned as a 403 rather than as an empty result set.
    const callerOrgIds = await resolveCallerOrgIds(auth.userId, service)
    if (callerOrgIds.length === 0) {
      console.error("[api] failure", { route, code: 403, message: "caller belongs to no organization" })
      return NextResponse.json({ error: "No organization found for this account" }, { status: 403 })
    }

    const url = new URL(request.url)
    const checkEmail = (url.searchParams.get("check_email") || "").trim().toLowerCase()
    const projectId = (url.searchParams.get("project_id") || "").trim()

    if (checkEmail) {
      const [inPool, { data: existingInvite }] = await Promise.all([
        inVendorPool(service, callerOrgIds, [checkEmail]),
        projectId
          ? service
              .from("rfp_magic_tokens")
              .select("id, expires_at")
              .in("org_id", callerOrgIds)
              .eq("project_id", projectId)
              .eq("vendor_email", checkEmail)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ])
      const existingInviteExpired =
        !!existingInvite && new Date(existingInvite.expires_at as string).getTime() <= Date.now()
      return NextResponse.json({
        is_existing_partner: inPool.has(checkEmail),
        // has_pending_invite means "an unexpired invite already exists" - sending now will
        // reuse its token (see POST) rather than mint a new one. has_expired_invite means the
        // opposite: sending now mints a fresh token because the old one has lapsed.
        has_pending_invite: Boolean(existingInvite?.id) && !existingInviteExpired,
        has_expired_invite: Boolean(existingInvite?.id) && existingInviteExpired,
      })
    }

    if (projectId) {
      // G5 / H5: the columns the invite card (components/agency-rfp-magic-link-invite.tsx,
      // MagicTokenRow) reads, and nothing else. Never `*`: that returned the bearer token, which
      // opens the guest bid page, and every other token column. The card resends by email and
      // project id, so it never needs the token.
      const { data: invites, error: invitesErr } = await service
        .from("rfp_magic_tokens")
        .select("id, vendor_email, vendor_name, status, created_at, expires_at")
        .in("org_id", callerOrgIds)
        .eq("project_id", projectId)
        .order("created_at", { ascending: false })
      if (invitesErr) {
        console.error("[api] failure", { route, method: "GET", code: 500, message: invitesErr.message })
        return NextResponse.json({ error: "Failed to load invitations" }, { status: 500 })
      }
      const emails = [...new Set((invites || []).map((i) => (i.vendor_email as string).toLowerCase()))]
      const [inPool, sends] = await Promise.all([
        inVendorPool(service, callerOrgIds, emails),
        // Every email that went out left one of these. A link without one was never emailed.
        service
          .from("milestone_events")
          .select("payload")
          .in("org_id", callerOrgIds)
          .eq("event_type", "rfp.magic_link_send")
          .eq("subject_id", projectId),
      ])
      if (sends.error) console.error("[api] rfp/magic-link: sends not read", { route, code: sends.error.code })
      const emailed = new Set(
        (sends.data ?? []).map((s) => String((s.payload as { recipient_email?: unknown } | null)?.recipient_email ?? "").toLowerCase())
      )
      const enriched = (invites || []).map((i) => ({
        ...i,
        is_existing_partner: inPool.has((i.vendor_email as string).toLowerCase()),
        // Unknown is not "not sent": older links and a failed read say nothing.
        not_emailed:
          !sends.error && i.status === "pending" && (i.created_at as string) >= SENDS_RECORDED_SINCE && !emailed.has((i.vendor_email as string).toLowerCase()),
      }))
      return NextResponse.json({ invites: enriched })
    }

    return NextResponse.json({ error: "check_email or project_id is required" }, { status: 400 })
  } catch (error) {
    console.error("[api] failure", {
      route,
      method: "GET",
      code: 500,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: "Failed to load invitations" }, { status: 500 })
  }
}
