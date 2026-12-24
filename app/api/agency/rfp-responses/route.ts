import { resolveCallerOrgIds } from "@/lib/entitlements"
import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { agencyGateResponse } from "@/lib/api-auth"
import { parseBudgetProposal, parseTimelineProposal } from "@/lib/rfp-response-fields"
import { normalizeBusinessCriteriaRequired } from "@/lib/business-criteria"
import { isRfpClosureStatus as isClosedInboxStatus } from "@/lib/rfp-closure"
import { requestSendState } from "@/lib/invitation-resend"
import { attachResponsePrivate } from "@/lib/server/rfp-response-private"
import { ORG_CONTACT_SELECT, resolveOrgContact, type OrgEmbedRow } from "@/lib/org-contact"
import { readCompanyContact } from "@/lib/server/company-contact"
import { readDiscoverableProfiles } from "@/lib/server/discoverable-profiles"
import { readInboxLineIds, readRecordLines, readTokenLinksByResponse, resolutionFor } from "@/lib/server/rfp-record"
import { readRecordClientSummaries } from "@/lib/server/rfp-vendor-text"

export const dynamic = "force-dynamic"

const RECORD_READ_SITE = "GET /api/agency/rfp-responses"

export async function GET(request: Request) {
  try {
    const url = new URL(request.url)
    const projectIdParam = (url.searchParams.get("projectId") || "").trim()
    const route = "/api/agency/rfp-responses"
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const { data: profile, error: profileErr } = await supabase.from("profiles").select("role, active_role").eq("id", user.id).single()
    if (profileErr) {
      console.error("[agency/rfp-responses] GET profile load failed", {
        route,
        userId: user.id,
        message: profileErr.message,
        code: profileErr.code,
      })
      return NextResponse.json({ error: "Failed to load profile" }, { status: 500 })
    }

    // G1: the active organization must be a paid lead agency. No role column is read.
    const refused = await agencyGateResponse(user.id, supabase)
    if (refused) return refused
    console.log("[api] start", { route, method: "GET", userId: user.id, role: profile?.role, projectId: projectIdParam || null })

    // RLS: policy "Agencies select RFP responses they own" — USING (lead_org_id = auth.uid())
    // Optional project-scoped filtering is applied via partner_rfp_inbox.project_id, unioned with
    // guest (magic-link) responses scoped via rfp_magic_tokens.project_id — guest rows have no
    // inbox_item_id, so they'd otherwise be silently excluded by the inbox-scoped filter below.
    let inboxIdsForProject: string[] | null = null
    let magicResponseIdsForProject: string[] = []
    if (projectIdParam) {
      const [{ data: scopedInboxes, error: inboxErr }, { data: scopedMagicTokens, error: magicErr }] = await Promise.all([
        supabase.from("partner_rfp_inbox").select("id").in("lead_org_id", callerOrgIds).eq("project_id", projectIdParam),
        supabase
          .from("rfp_magic_tokens")
          .select("response_id")
          .in("org_id", callerOrgIds)
          .eq("project_id", projectIdParam)
          .not("response_id", "is", null),
      ])
      if (inboxErr) {
        console.error("[agency/rfp-responses] partner_rfp_inbox scoped select error", {
          route,
          userId: user.id,
          projectId: projectIdParam,
          message: inboxErr.message,
          code: inboxErr.code,
        })
        return NextResponse.json({ error: "Failed to load bids" }, { status: 500 })
      }
      if (magicErr) {
        console.error("[agency/rfp-responses] rfp_magic_tokens scoped select error", {
          route,
          userId: user.id,
          projectId: projectIdParam,
          message: magicErr.message,
          code: magicErr.code,
        })
        return NextResponse.json({ error: "Failed to load bids" }, { status: 500 })
      }
      inboxIdsForProject = (scopedInboxes || []).map((r) => r.id as string)
      magicResponseIdsForProject = (scopedMagicTokens || []).map((r) => r.response_id as string)
      if (inboxIdsForProject.length === 0 && magicResponseIdsForProject.length === 0) {
        return NextResponse.json({ responses: [], rfp_records: {} }, { headers: { "Cache-Control": "private, no-store, no-cache, must-revalidate" } })
      }
    }

    let responsesQuery = supabase
      .from("partner_rfp_responses")
      .select(
        "id, inbox_item_id, vendor_org_id, partner_display_name, status, budget_proposal, proposal_text, timeline_proposal, payment_terms, terms_disclosure, attachments, business_criteria_responses, agency_feedback, feedback_updated_at, submitted_at, shortlisted_at, created_at, updated_at, ai_summary_short, ai_summary_detailed, ai_summary_generated_at, composite_score"
      )
      .in("lead_org_id", callerOrgIds)
      .order("updated_at", { ascending: false })
      .limit(500)
    if (inboxIdsForProject) {
      const orFilters: string[] = []
      if (inboxIdsForProject.length > 0) orFilters.push(`inbox_item_id.in.(${inboxIdsForProject.join(",")})`)
      if (magicResponseIdsForProject.length > 0) orFilters.push(`id.in.(${magicResponseIdsForProject.join(",")})`)
      responsesQuery = responsesQuery.or(orFilters.join(","))
    }
    const { data: responses, error } = await responsesQuery

    if (error) {
      console.error("[agency/rfp-responses] partner_rfp_responses select error", {
        userId: user.id,
        message: error.message,
        code: error.code,
      })
      return NextResponse.json({ error: "Failed to load bids" }, { status: 500 })
    }

    // 109: the four agency-only fields (composite_score, ai_summary_*) come from
    // partner_rfp_response_private once it exists. The legacy columns stay in the select above
    // as the pre-109 fallback; attachResponsePrivate overwrites them either way.
    const list = await attachResponsePrivate(supabase, callerOrgIds, responses)

    // P2-1/P2-2 pre-migration safety: budget_lines (072) and proposal_sections (076) are NOT
    // added to the explicit column list above on purpose - selecting a column that does not
    // exist yet 500s this whole route, which is exactly the breakage the S4 discovery flagged.
    // They are fetched separately instead, and any failure (including 42703) simply leaves the
    // structured data absent, which every consumer already renders as "this bid has none".
    const phase2ById = new Map<string, { budget_lines?: unknown; proposal_sections?: unknown }>()
    if (list.length > 0) {
      const { data: phase2Rows, error: phase2Err } = await supabase
        .from("partner_rfp_responses")
        .select("id, budget_lines, proposal_sections")
        .in("lead_org_id", callerOrgIds)
        .in("id", list.map((r) => r.id as string))
      if (phase2Err) {
        console.warn("[agency/rfp-responses] structured bid columns unavailable, rendering without them", {
          code: phase2Err.code,
          message: phase2Err.message,
        })
      } else {
        for (const row of phase2Rows || []) {
          phase2ById.set(row.id as string, {
            budget_lines: (row as Record<string, unknown>).budget_lines,
            proposal_sections: (row as Record<string, unknown>).proposal_sections,
          })
        }
      }
      for (const row of list) {
        const extra = phase2ById.get(row.id as string)
        if (extra) Object.assign(row, extra)
      }
    }

    // Guest (magic-link) responses have no inbox_item_id — resolve their display
    // context (project, scope item, vendor identity) via rfp_magic_tokens instead.
    const guestResponseIds = list.filter((r) => !r.inbox_item_id).map((r) => r.id as string)
    let magicTokenByResponseId: Record<
      string,
      {
        vendor_email: string
        vendor_name: string | null
        scope_item_name: string | null
        project_id: string | null
        business_criteria_required: unknown
        created_at: string | null
        response_deadline?: string | null
      }
    > = {}
    if (guestResponseIds.length > 0) {
      type MagicRow = {
        response_id: string
        vendor_email: string
        vendor_name: string | null
        scope_item_name: string | null
        project_id: string | null
        business_criteria_required: unknown
        created_at: string | null
        response_deadline?: string | null
      }
      let magicRows: MagicRow[] | null = null
      let magicRowsErr: { message: string; code?: string } | null = null
      const first = await supabase
        .from("rfp_magic_tokens")
        .select(
          "response_id, vendor_email, vendor_name, scope_item_name, project_id, business_criteria_required, created_at, response_deadline"
        )
        .in("response_id", guestResponseIds)
      magicRows = first.data as MagicRow[] | null
      magicRowsErr = first.error
      // F2 pre-migration safety: migration 074 (rfp_magic_tokens.response_deadline) may not be
      // applied yet - retry once without the column on Postgres undefined_column (42703).
      if (magicRowsErr?.code === "42703") {
        console.warn(
          "[agency/rfp-responses] rfp_magic_tokens.response_deadline missing (migration 074 not yet applied) - retrying without it"
        )
        const retry = await supabase
          .from("rfp_magic_tokens")
          .select("response_id, vendor_email, vendor_name, scope_item_name, project_id, business_criteria_required, created_at")
          .in("response_id", guestResponseIds)
        magicRows = retry.data as MagicRow[] | null
        magicRowsErr = retry.error
      }
      if (magicRowsErr) {
        console.error("[agency/rfp-responses] rfp_magic_tokens enrichment select error", {
          route,
          userId: user.id,
          message: magicRowsErr.message,
          code: magicRowsErr.code,
        })
        return NextResponse.json({ error: "Failed to load bids" }, { status: 500 })
      }
      magicTokenByResponseId = Object.fromEntries((magicRows || []).map((m) => [m.response_id as string, m]))
    }

    let inboxQuery = supabase
      .from("partner_rfp_inbox")
      .select(
        "id, project_id, partnership_id, scope_item_name, scope_item_description, created_at, updated_at, response_deadline, partner_intent, intent_set_at, master_rfp_json, status, vendor_org_id, recipient_email, invite_token, invite_token_expires_at, claimed_at, nda_gate_enforced, nda_confirmed_at"
      )
      .in("lead_org_id", callerOrgIds)
      .order("created_at", { ascending: false })
    if (projectIdParam) inboxQuery = inboxQuery.eq("project_id", projectIdParam)
    const { data: inboxesWithLinks, error: allInboxErr } = await inboxQuery
    // The link opens the request, so it stays here. The screen gets when it was last sent instead.
    const sendStateByInboxId = new Map((inboxesWithLinks || []).map((i) => [i.id as string, requestSendState(i)]))
    const allInboxes = inboxesWithLinks?.map(({ invite_token: _link, ...rest }) => rest)
    if (allInboxErr) {
      console.error("[agency/rfp-responses] partner_rfp_inbox list select error", {
        route,
        userId: user.id,
        projectId: projectIdParam || null,
        message: allInboxErr.message,
        code: allInboxErr.code,
      })
      return NextResponse.json({ error: "Failed to load bids" }, { status: 500 })
    }

    const inboxIds = [...new Set((allInboxes || []).map((r) => r.id as string))]

    // STEP B. Requirements and budget categories come from the agency's own RFP record wherever
    // the bid's inbox row (or, failing that, its token) carries rfp_line_id. The vendor copy
    // (master_rfp_json) and the token columns below are read only for unlinked rows. Session
    // client, after G1, filtered to the caller's organizations (lib/server/rfp-record.ts).
    const [inboxLineIds, tokenLinks] = await Promise.all([
      readInboxLineIds(supabase, RECORD_READ_SITE, inboxIds, callerOrgIds),
      readTokenLinksByResponse(supabase, RECORD_READ_SITE, list.map((r) => r.id as string), callerOrgIds),
    ])
    const recordViews = await readRecordLines(
      supabase,
      RECORD_READ_SITE,
      [...inboxLineIds.values(), ...[...tokenLinks.values()].map((t) => t.lineId)],
      callerOrgIds
    )
    // B3 and OV-A: one summary per record behind this list (the client control on each RFP group
    // and the read-only text warnings), batched over every record at once. Agency only.
    const recordSummaries = await readRecordClientSummaries(
      supabase,
      RECORD_READ_SITE,
      [...recordViews.values()].map((v) => v.recordId),
      callerOrgIds
    )
    const partnerIds = [...new Set((allInboxes || []).map((r) => r.vendor_org_id).filter(Boolean) as string[])]
    // vendor_org_id is a COMPANY's id, so the name comes from organizations.
    const vendorNameByOrgId: Record<string, string> = {}
    if (partnerIds.length > 0) {
      const { data: vendorOrgs, error: vendorOrgsErr } = await supabase
        .from("organizations")
        .select(ORG_CONTACT_SELECT)
        .in("id", partnerIds)
      if (vendorOrgsErr) {
        console.error("[agency/rfp-responses] vendor names read failed", {
          route,
          userId: user.id,
          partnerIdCount: partnerIds.length,
          message: vendorOrgsErr.message,
          code: vendorOrgsErr.code,
        })
      }
      for (const org of (vendorOrgs || []) as unknown as OrgEmbedRow[]) {
        const contact = resolveOrgContact(org)
        const name = contact.orgName ?? contact.contactFullName ?? contact.contactEmail
        if (contact.orgId && name) vendorNameByOrgId[contact.orgId] = name
      }
      // 115: a bidder this agency has no partnership with is named only if it listed itself.
      await Promise.all(
        partnerIds
          .filter((id) => !vendorNameByOrgId[id])
          .map(async (id) => {
            const { contactUserId } = await readCompanyContact(supabase, id)
            if (!contactUserId) return
            const [listed] = (await readDiscoverableProfiles(supabase, { ids: [contactUserId] })).data
            const name = listed?.company_name || listed?.full_name
            if (name) vendorNameByOrgId[id] = name
          })
      )
    }

    const projectIdsFromInbox = [
      ...new Set(
        [
          ...(allInboxes || []).map((i) => i.project_id as string | null),
          ...Object.values(magicTokenByResponseId).map((m) => m.project_id),
        ].filter(Boolean)
      ),
    ] as string[]
    const projectMetaById: Record<string, { project_name: string; client_name: string | null }> = {}
    if (projectIdsFromInbox.length > 0) {
      const { data: projRows } = await supabase
        .from('projects')
        .select('id, name, client_name')
        .in('id', projectIdsFromInbox)
      for (const pr of projRows || []) {
        projectMetaById[pr.id as string] = {
          project_name: ((pr.name as string | null) || '').trim() || 'Untitled project',
          client_name: (pr.client_name as string | null) ?? null,
        }
      }
    }
    const inboxById = Object.fromEntries((allInboxes || []).map((i) => {
      const pid = (i.project_id as string | null) ?? null
      const meta = pid ? projectMetaById[pid] : null
      return [i.id as string, {
        ...(i as Record<string, unknown>),
        project_name: meta?.project_name ?? null,
        client_name: meta?.client_name ?? null,
      }]
    }))
    console.log("[api] success", { route, method: "GET", userId: user.id, role: profile.role, responseCount: list.length, inboxCount: inboxIds.length })

    const merged = list.map((r) => {
      const inboxRow = inboxById[r.inbox_item_id as string] ?? null
      const magicToken = !r.inbox_item_id ? magicTokenByResponseId[r.id as string] ?? null : null
      const pid = inboxRow ? (inboxRow as Record<string,unknown>).vendor_org_id as string | null : null
      const displayName =
        (pid && vendorNameByOrgId[pid]) ||
        (r.vendor_org_id && vendorNameByOrgId[r.vendor_org_id as string]) ||
        ((inboxRow as Record<string, unknown> | null)?.recipient_email as string | null | undefined) ||
        magicToken?.vendor_name ||
        magicToken?.vendor_email ||
        'Vendor'
      const magicProjectMeta = magicToken?.project_id ? projectMetaById[magicToken.project_id] : null
      // Requirements live on partner_rfp_inbox.master_rfp_json for partner bids, or on
      // rfp_magic_tokens.business_criteria_required for guest bids (no inbox row exists there).
      const inboxMasterRfp = inboxRow
        ? ((inboxRow as Record<string, unknown>).master_rfp_json as Record<string, unknown> | null)
        : null
      const record = resolutionFor(
        (r.inbox_item_id ? inboxLineIds.get(r.inbox_item_id as string) : undefined) ?? tokenLinks.get(r.id as string)?.lineId,
        recordViews
      )
      const businessCriteriaRequiredSource = record.linked
        ? record.view?.businessCriteriaRequired ?? null
        : inboxRow
          ? inboxMasterRfp?.business_criteria_required ?? null
          : magicToken?.business_criteria_required ?? null
      return {
        ...r,
        response_id: r.id,
        response_exists: true,
        partner_display_name: (r as Record<string,unknown>).partner_display_name as string || displayName,
        project_name: inboxRow ? (inboxRow as Record<string,unknown>).project_name as string | null : (magicProjectMeta?.project_name ?? null),
        client_name: inboxRow ? (inboxRow as Record<string,unknown>).client_name as string | null : (magicProjectMeta?.client_name ?? null),
        inbox: inboxRow ?? (magicToken
          ? { scope_item_name: magicToken.scope_item_name, response_deadline: magicToken.response_deadline ?? null, project_id: magicToken.project_id }
          : null),
        vendor_email: magicToken?.vendor_email ?? null,
        business_criteria_required: normalizeBusinessCriteriaRequired(businessCriteriaRequiredSource),
        // P2-1. Wizard-flow only: master_rfp_json is already selected, so this needs no
        // migration. The magic-token select above is an explicit column list, and adding
        // budget_categories to it would 500 this route before 072 is applied - guest bids
        // therefore fall back to the union of what their own budget lines carry, which the
        // comparison component already handles.
        budget_categories: record.linked ? record.view?.budgetCategories ?? null : inboxMasterRfp?.budget_categories ?? null,
        rfp_sent_at: inboxRow
          ? ((inboxRow as Record<string, unknown>).created_at as string | null) ?? null
          : magicToken?.created_at ?? null,
        // The RFP record this bid belongs to, when it is linked and readable; null otherwise.
        rfp_record_id: record.linked ? record.view?.recordId ?? null : null,
      }
    })

    // "Awarded" timeline entry: project_assignments has its own awarded_at, keyed by
    // (project_id, partnership_id) rather than by response id - batch-resolve it only for
    // awarded rows where both keys are available. No row here means the entry is just omitted.
    const awardedLookupKeys: { responseId: string; projectId: string; partnershipId: string }[] = []
    for (const r of merged) {
      if (r.status !== "awarded") continue
      const inboxRow = inboxById[r.inbox_item_id as string] ?? null
      const projectId = inboxRow ? ((inboxRow as Record<string, unknown>).project_id as string | null) : null
      const partnershipId = inboxRow ? ((inboxRow as Record<string, unknown>).partnership_id as string | null) : null
      if (projectId && partnershipId) {
        awardedLookupKeys.push({ responseId: r.id as string, projectId, partnershipId })
      }
    }
    const awardedAtByResponseId: Record<string, string | null> = {}
    if (awardedLookupKeys.length > 0) {
      const { data: assignmentRows, error: assignmentErr } = await supabase
        .from("project_assignments")
        .select("project_id, partnership_id, awarded_at")
        .in("project_id", [...new Set(awardedLookupKeys.map((k) => k.projectId))])
        .in("partnership_id", [...new Set(awardedLookupKeys.map((k) => k.partnershipId))])
      if (assignmentErr) {
        console.error("[agency/rfp-responses] project_assignments lookup error", {
          route,
          userId: user.id,
          message: assignmentErr.message,
          code: assignmentErr.code,
        })
      } else {
        const awardedAtByKey = new Map<string, string | null>(
          (assignmentRows || []).map((a) => [
            `${a.project_id as string}:${a.partnership_id as string}`,
            (a.awarded_at as string | null) ?? null,
          ])
        )
        for (const k of awardedLookupKeys) {
          awardedAtByResponseId[k.responseId] = awardedAtByKey.get(`${k.projectId}:${k.partnershipId}`) ?? null
        }
      }
    }
    const mergedWithAwardedAt = merged.map((r) => ({
      ...r,
      awarded_at: awardedAtByResponseId[r.id as string] ?? null,
    }))

    const responseIds = merged.map((r) => r.id).filter(Boolean)
    let versionsByResponseId: Record<string, unknown[]> = {}
    if (responseIds.length > 0) {
      const { data: versions, error: versionsErr } = await supabase
        .from("partner_rfp_response_versions")
        .select(
          "id, response_id, version_number, proposal_text, budget_proposal, timeline_proposal, attachments, status_at_submission, submitted_at, change_notes"
        )
        .in("response_id", responseIds)
        .order("version_number", { ascending: false })
      if (versionsErr) {
        console.error("[agency/rfp-responses] partner_rfp_response_versions select error", {
          route,
          userId: user.id,
          responseIdCount: responseIds.length,
          message: versionsErr.message,
          code: versionsErr.code,
        })
        return NextResponse.json({ error: "Failed to load bids" }, { status: 500 })
      }
      for (const rawVersion of versions || []) {
        const budgetParsed = parseBudgetProposal((rawVersion.budget_proposal as string) || "")
        const timelineParsed = parseTimelineProposal((rawVersion.timeline_proposal as string) || "")
        const v = {
          ...rawVersion,
          budget: budgetParsed.amount || null,
          budget_currency:
            budgetParsed.currency === "Other"
              ? budgetParsed.customOther || "Other"
              : budgetParsed.currency || null,
          timeline: timelineParsed.duration || null,
          timeline_unit: timelineParsed.unit || null,
        }
        const responseId = v.response_id as string
        if (!versionsByResponseId[responseId]) versionsByResponseId[responseId] = []
        versionsByResponseId[responseId].push(v)
      }
    }

    // Ranking eligibility (Phase 2 scoring) needs evaluation status, not just
    // composite_score - a bid can have a composite score while still 'in_progress'.
    // ranked_recommendation/_group let the pipeline show a cached ranking narrative
    // without an extra round-trip to /api/agency/bids/rank on every render.
    let evaluationByResponseId: Record<
      string,
      { status: string; ranked_recommendation: string | null; ranked_recommendation_group: string | null }
    > = {}
    if (responseIds.length > 0) {
      const { data: evaluations, error: evaluationsErr } = await supabase
        .from("bid_evaluations")
        .select("response_id, status, ranked_recommendation, ranked_recommendation_group")
        .in("response_id", responseIds)
      if (evaluationsErr) {
        console.error("[agency/rfp-responses] bid_evaluations select error", {
          route,
          userId: user.id,
          message: evaluationsErr.message,
          code: evaluationsErr.code,
        })
      } else {
        evaluationByResponseId = Object.fromEntries(
          (evaluations || []).map((e) => [
            e.response_id as string,
            {
              status: e.status as string,
              ranked_recommendation: e.ranked_recommendation as string | null,
              ranked_recommendation_group: e.ranked_recommendation_group as string | null,
            },
          ])
        )
      }
    }

    const mergedWithVersions = mergedWithAwardedAt.map((r) => ({
      ...r,
      versions: versionsByResponseId[r.id as string] || [],
      evaluation_status: evaluationByResponseId[r.id as string]?.status ?? null,
      ranked_recommendation: evaluationByResponseId[r.id as string]?.ranked_recommendation ?? null,
    }))

    const existingInboxIds = new Set(mergedWithVersions.map((r) => r.inbox_item_id as string))
    const awaitingRows = (allInboxes || [])
      .filter((i) => !existingInboxIds.has(i.id as string))
      .map((i) => {
        const pid = (i.vendor_org_id as string | null) || null
        const displayName = (pid && vendorNameByOrgId[pid]) || (i.recipient_email as string | null) || "Vendor"
        return {
          id: `inbox-${i.id}`,
          response_id: null,
          response_exists: false,
          inbox_item_id: i.id,
          partner_display_name: displayName,
          project_name: (inboxById[i.id as string] as Record<string,unknown>)?.project_name as string | null ?? null,
          client_name: (inboxById[i.id as string] as Record<string,unknown>)?.client_name as string | null ?? null,
          proposal_text: isClosedInboxStatus(i.status)
            ? "This request was closed without a bid."
            : "Awaiting vendor response.",
          budget_proposal: "",
          timeline_proposal: "",
          attachments: [],
          /**
           * 0b-6. THIS USED TO BE THE LITERAL "awaiting_response" AND NEVER READ
           * i.status AT ALL.
           *
           * The synthetic row is how /agency/bids shows a vendor who was sent an
           * RFP and has not bid. With the status hardcoded, an agency that closed
           * an RFP would still see that row badged "New" - its own action,
           * invisible to it, on the only surface where it could take the action.
           *
           * Only the two CLOSURE statuses are carried through. Every other inbox
           * status on a row with no response is still "awaiting_response",
           * because the agency-side badge vocabulary (lib/bid-shared.ts) is the
           * RESPONSE vocabulary, and mapping e.g. 'viewed' into it would say
           * something about a bid that does not exist.
           */
          status: isClosedInboxStatus(i.status) ? (i.status as string) : "awaiting_response",
          created_at: i.created_at,
          updated_at: i.updated_at || i.created_at,
          inbox: i,
          invitation: isClosedInboxStatus(i.status) ? { kind: "none" } : sendStateByInboxId.get(i.id as string) ?? { kind: "none" },
          versions: [],
          rfp_record_id: recordViews.get(inboxLineIds.get(i.id as string) ?? "")?.recordId ?? null,
        }
      })

    const combined = [...mergedWithVersions, ...awaitingRows].sort(
      (a, b) => new Date(b.updated_at as string).getTime() - new Date(a.updated_at as string).getTime()
    )

    return NextResponse.json(
      { responses: combined, rfp_records: Object.fromEntries(recordSummaries) },
      {
        headers: {
          "Cache-Control": "private, no-store, no-cache, must-revalidate",
        },
      }
    )
  } catch (e) {
    console.error("[api] failure", {
      route: "/api/agency/rfp-responses",
      method: "GET",
      code: 500,
      message: e instanceof Error ? e.message : String(e),
    })
    return NextResponse.json({ error: "Failed to load responses" }, { status: 500 })
  }
}
