import { resolveCallerOrgIds, orgIdFromColumn, type OrgId } from "@/lib/entitlements"
import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { agencyGateRefusal } from "@/lib/api-auth"
import { recordMilestone } from "@/lib/milestone-events"
import { agencyEstimateFor, readLineEstimatedBudgets } from "@/lib/server/rfp-record"
import { VENDOR_NAME_SELECT, vendorNameOf } from "@/lib/org-contact"
import { CONFIRMED_PAYMENT_CHANGE, CONFIRMED_PAYMENT_DELETE } from "@/lib/payment-receipt"
import { isConfirmedPaymentRefusal, readPaymentReceipts, receiptFields } from "@/lib/server/payment-receipts"
import { withRecordNotes, writeRecordNote } from "@/lib/server/record-notes"

export const dynamic = "force-dynamic"

const noStore = { "Cache-Control": "private, no-store, no-cache, must-revalidate" } as const

function parseClientBudget(raw: unknown): number | null {
  if (raw == null) return null
  if (typeof raw === "number" && Number.isFinite(raw)) return raw
  if (typeof raw !== "string") return null
  const s = raw.replace(/[$,\s]/g, "").trim()
  if (!s) return null
  const n = parseFloat(s)
  return Number.isFinite(n) ? n : null
}


/**
 * 079 PARAMETER CLASS, BRANDED. The local copy of the same helper in
 * app/api/agency/client-cash-flow/route.ts, with the same defect and the same fix:
 * `projects.org_id` REFERENCES organizations(id) and the POST call site passed `user.id`.
 * A SET rather than a scalar for the reason stated there - the POST body's own
 * `.in("lead_org_id", callerOrgIds)` check a few lines below this helper's call site is
 * scoped exactly this way, and the two must agree or an awarded response resolves for a
 * project the ownership gate has already refused.
 *
 * Returns the project's own organization, or null when the project is not the caller's.
 */
async function ownedProjectOrgId(
  supabase: Awaited<ReturnType<typeof createClient>>,
  agencyOrgIds: readonly OrgId[],
  projectId: string
): Promise<OrgId | null> {
  if (agencyOrgIds.length === 0) return null
  const { data, error } = await supabase
    .from("projects")
    .select("id, org_id")
    .eq("id", projectId)
    .in("org_id", agencyOrgIds)
    .maybeSingle()
  if (error || !data) return null
  return orgIdFromColumn(data.org_id)
}

export async function GET() {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore })

    // G1: the active organization must be a paid lead agency. No role column is read.
    const refusal = await agencyGateRefusal(user.id, supabase)
    if (refusal) return NextResponse.json(refusal.body, { status: refusal.status, headers: noStore })

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    // 079: projects.org_id is an ORGANIZATION id, not the auth user id. RLS resolves the
    // same way (projects' policy is org_id IN current_user_org_ids()), so this filter and
    // the policy now agree instead of coinciding.
    const { data: projectRows, error: projErr } = await supabase
      .from("projects")
      .select("*")
      .in("org_id", callerOrgIds)
      .order("created_at", { ascending: false })

    // Temporary debug: raw PostgREST outcome for projects (dev or MSA_DEBUG_PROJECTS=1).
    if (process.env.NODE_ENV === "development" || process.env.MSA_DEBUG_PROJECTS === "1") {
      console.log("[api/agency/msa/milestones] DEBUG projects query raw", {
        authUserId: user.id,
        error: projErr
          ? { message: projErr.message, code: projErr.code, details: projErr.details, hint: projErr.hint }
          : null,
        data: projectRows,
        dataRowCount: projectRows?.length ?? 0,
        sampleRowsAgencyId: (projectRows || []).slice(0, 3).map((p) => (p as { org_id?: string }).org_id),
      })
    }

    if (projErr) {
      console.error("[api/agency/msa/milestones] projects query failed", {
        message: projErr.message,
        code: projErr.code,
        details: projErr.details,
        hint: projErr.hint,
      })
      return NextResponse.json({ error: "Failed to load projects" }, { status: 500, headers: noStore })
    }

    const projects = projectRows || []
    const agencyProjectIds = projects.map((p) => p.id as string)

    let milestoneRows: Record<string, unknown>[] = []

    if (agencyProjectIds.length > 0) {
      const { data, error: milErr } = await supabase
        .from("payment_milestones")
        .select(
          "id, project_id, partnership_id, response_id, title, amount, currency, due_date, status, notes, paid_at, created_at, updated_at"
        )
        .in("project_id", agencyProjectIds)
        .order("due_date", { ascending: true })
      if (milErr) {
        console.error("[api/agency/msa/milestones] payment_milestones query failed (continuing with empty milestones)", {
          message: milErr.message,
          code: milErr.code,
          details: milErr.details,
          hint: milErr.hint,
        })
        milestoneRows = []
      } else {
        milestoneRows = (data ?? []) as Record<string, unknown>[]
      }
    }

    // The agency's own notes live beside the payment, where the vendor cannot read them (131).
    const noted = await withRecordNotes(supabase, "payment", milestoneRows)
    if (noted.error) console.error("[api/agency/msa/milestones] notes not read", noted.error)
    milestoneRows = noted.rows

    // The vendor's own word (128), shown beside the agency's status and never merged into it.
    const receipts = await readPaymentReceipts(supabase, milestoneRows.map((m) => String(m.id)))
    if (receipts.error) {
      console.error("[api/agency/msa/milestones] receipts not read", receipts.error)
    }

    const milestonesByProject = new Map<string, Record<string, unknown>[]>()
    for (const m of milestoneRows) {
      const pid = m.project_id as string
      const arr = milestonesByProject.get(pid) || []
      arr.push(m)
      milestonesByProject.set(pid, arr)
    }

    let awardedScopes: Array<{
      response_id: string
      project_id: string
      partnership_id: string | null
      scope_item_name: string
      estimated_budget: string | null
      partner_display_name: string
      budget_proposal: string | null
    }> = []

    if (agencyProjectIds.length > 0) {
      const { data: respRows, error: respErr } = await supabase
        .from("partner_rfp_responses")
        .select("id, partner_display_name, inbox_item_id, budget_proposal")
        .in("lead_org_id", callerOrgIds)
        .eq("status", "awarded")

      if (respErr) {
        console.error("[api/agency/msa/milestones] partner_rfp_responses (awarded) query failed", {
          message: respErr.message,
          code: respErr.code,
          details: respErr.details,
          hint: respErr.hint,
        })
        return NextResponse.json({ error: "Failed to load awarded bids" }, { status: 500, headers: noStore })
      }

      const inboxIds = [...new Set((respRows || []).map((r) => r.inbox_item_id as string).filter(Boolean))]
      const inboxById = new Map<
        string,
        {
          project_id: string | null
          partnership_id: string | null
          scope_item_name: string | null
          estimated_budget: string | null
        }
      >()

      if (inboxIds.length > 0) {
        const { data: inboxRows, error: inboxErr } = await supabase
          .from("partner_rfp_inbox")
          .select("id, project_id, partnership_id, scope_item_name, estimated_budget, rfp_line_id")
          .in("lead_org_id", callerOrgIds)
          .in("id", inboxIds)

        if (inboxErr) {
          console.error("[api/agency/msa/milestones] partner_rfp_inbox batch for awarded responses failed", {
            message: inboxErr.message,
            code: inboxErr.code,
            details: inboxErr.details,
            hint: inboxErr.hint,
          })
          return NextResponse.json({ error: "Failed to load awarded bids" }, { status: 500, headers: noStore })
        }

        // Step C: the agency's own estimate, from its RFP record line for a linked row
        // (partner_rfp_inbox.estimated_budget is the vendor's released figure since step C).
        const lineEstimates = await readLineEstimatedBudgets(
          supabase,
          "GET /api/agency/msa/milestones",
          (inboxRows || []).map((row) => row.rfp_line_id as string | null),
          callerOrgIds
        )
        for (const row of inboxRows || []) {
          inboxById.set(row.id as string, {
            project_id: row.project_id != null ? String(row.project_id) : null,
            partnership_id: row.partnership_id != null ? String(row.partnership_id) : null,
            scope_item_name: (row.scope_item_name as string | null) ?? null,
            estimated_budget: agencyEstimateFor(
              {
                rfp_line_id: (row.rfp_line_id as string | null) ?? null,
                estimated_budget: (row.estimated_budget as string | null) ?? null,
              },
              lineEstimates
            ),
          })
        }
      }

      for (const r of respRows || []) {
        const ib = inboxById.get(r.inbox_item_id as string)
        const project_id = ib?.project_id ?? null
        if (!project_id || !agencyProjectIds.includes(project_id)) continue
        awardedScopes.push({
          response_id: r.id as string,
          project_id,
          partnership_id: ib?.partnership_id ?? null,
          scope_item_name: (ib?.scope_item_name || "Scope").trim() || "Scope",
          estimated_budget: ib?.estimated_budget ?? null,
          partner_display_name: (r.partner_display_name as string) || "Vendor",
          budget_proposal: (r.budget_proposal as string | null) ?? null,
        })
      }
    }

    const scopesByProject = new Map<string, typeof awardedScopes>()
    for (const s of awardedScopes) {
      const arr = scopesByProject.get(s.project_id) || []
      arr.push(s)
      scopesByProject.set(s.project_id, arr)
    }

    const milestonePartnershipIds = [
      ...new Set(
        milestoneRows
          .map((m) => (m.partnership_id != null ? String(m.partnership_id) : null))
          .filter((v: unknown): v is string => Boolean(v))
      ),
    ]
    const milestoneResponseIds = [
      ...new Set(
        milestoneRows
          .map((m) => (m.response_id != null ? String(m.response_id) : null))
          .filter((v: unknown): v is string => Boolean(v))
      ),
    ]

    const partnerNameByPartnership = new Map<string, string>()
    if (milestonePartnershipIds.length > 0) {
      const { data: partnershipRows } = await supabase
        .from("partnerships")
        .select(VENDOR_NAME_SELECT)
        .in("lead_org_id", callerOrgIds)
        .in("id", milestonePartnershipIds)

      for (const row of partnershipRows || []) {
        partnerNameByPartnership.set(String(row.id), vendorNameOf(row))
      }
    }

    const partnerNameByResponse = new Map<string, string>()
    if (milestoneResponseIds.length > 0) {
      const { data: responseRows } = await supabase
        .from("partner_rfp_responses")
        .select("id, partner_display_name")
        .in("lead_org_id", callerOrgIds)
        .in("id", milestoneResponseIds)
      for (const row of responseRows || []) {
        partnerNameByResponse.set(
          String(row.id),
          ((row.partner_display_name as string | null) || "").trim() || "Vendor"
        )
      }
    }

    let clientCashFlowRows: Array<{
      id: string
      project_id: string
      label: string
      amount: number
      currency: string
      expected_date: string
      status: string
      received_at: string | null
      created_at: string
    }> = []
    if (agencyProjectIds.length > 0) {
      const { data: cfRows, error: cfErr } = await supabase
        .from("client_cash_flow")
        .select("id, project_id, label, amount, currency, expected_date, status, received_at, created_at")
        .in("org_id", callerOrgIds)
        .in("project_id", agencyProjectIds)
        .order("expected_date", { ascending: true })
        .order("created_at", { ascending: true })
      if (cfErr) {
        // If migration hasn't been run yet, keep page functional with empty cash-flow rows.
        const missingTable = cfErr.code === "42P01"
        if (!missingTable) {
          console.error("[api/agency/msa/milestones] client_cash_flow query failed", {
            message: cfErr.message,
            code: cfErr.code,
            details: cfErr.details,
            hint: cfErr.hint,
          })
        }
      } else {
        clientCashFlowRows = (cfRows || []).map((r) => ({
          id: String(r.id),
          project_id: String(r.project_id),
          label: String(r.label || "Client payment"),
          amount: Number(r.amount || 0),
          currency: String(r.currency || "USD"),
          expected_date: String(r.expected_date || ""),
          status: String(r.status || "expected"),
          received_at: (r.received_at as string | null) ?? null,
          created_at: String(r.created_at || ""),
        }))
      }
    }
    const clientCashFlowByProject = new Map<string, typeof clientCashFlowRows>()
    for (const row of clientCashFlowRows) {
      const arr = clientCashFlowByProject.get(row.project_id) || []
      arr.push(row)
      clientCashFlowByProject.set(row.project_id, arr)
    }

    const payload = projects.map((p) => {
      const pid = p.id as string
      const raw = p as Record<string, unknown>
      const project_name =
        String(raw.title || raw.name || "")
          .trim() || "Untitled project"
      const client_name = (raw.client_name as string | null) ?? null
      const client_budget = parseClientBudget(raw.budget_range)
      const client_budget_range =
        typeof raw.budget_range === "string"
          ? raw.budget_range.trim() || null
          : raw.budget_range != null
            ? String(raw.budget_range)
            : null

      const ms = milestonesByProject.get(pid) || []
      const total_milestones_amount = ms.reduce((sum, x) => sum + Number(x.amount ?? 0), 0)
      const total_paid = ms.filter((x) => x.status === "paid").reduce((sum, x) => sum + Number(x.amount ?? 0), 0)
      const total_outstanding = ms.filter((x) => x.status !== "paid").reduce((sum, x) => sum + Number(x.amount ?? 0), 0)

      const budget_alert =
        client_budget != null && total_milestones_amount > client_budget + 1e-9

      return {
        project_id: pid,
        project_name,
        client_name,
        client_budget,
        client_budget_range,
        total_milestones_amount,
        total_paid,
        total_outstanding,
        budget_alert,
        milestones: ms.map((m) => ({
          id: m.id as string,
          project_id: m.project_id as string,
          partnership_id: (m.partnership_id as string | null) ?? null,
          response_id: (m.response_id as string | null) ?? null,
          partner_name:
            ((m.partnership_id as string | null) && partnerNameByPartnership.get(String(m.partnership_id))) ||
            ((m.response_id as string | null) && partnerNameByResponse.get(String(m.response_id))) ||
            null,
          title: m.title as string,
          amount: Number(m.amount),
          currency: (m.currency as string) || "USD",
          due_date: m.due_date as string,
          status: m.status as string,
          notes: (m.notes as string | null) ?? null,
          paid_at: (m.paid_at as string | null) ?? null,
          ...receiptFields(receipts, String(m.id)),
          created_at: m.created_at as string,
          updated_at: (m.updated_at as string | null) ?? null,
        })),
        awarded_scopes: scopesByProject.get(pid) || [],
        client_cash_flow: clientCashFlowByProject.get(pid) || [],
      }
    })

    return NextResponse.json({ projects: payload, receipts_available: receipts.available }, { headers: noStore })
  } catch (e) {
    console.error("[api/agency/msa/milestones] GET", e)
    return NextResponse.json({ error: "Failed" }, { status: 500, headers: noStore })
  }
}

export async function POST(req: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore })

    // G1: the active organization must be a paid lead agency. No role column is read.
    const refusal = await agencyGateRefusal(user.id, supabase)
    if (refusal) return NextResponse.json(refusal.body, { status: refusal.status, headers: noStore })

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const body = await req.json().catch(() => ({}))
    const project_id = (body.project_id as string | undefined)?.trim()
    const title = (body.title as string | undefined)?.trim()
    const amount = body.amount
    const currency = ((body.currency as string | undefined)?.trim() || "USD").toUpperCase()
    const due_date = (body.due_date as string | undefined)?.trim()
    const notes = body.notes != null ? String(body.notes).trim() : null
    const partnership_id =
      body.partnership_id != null && String(body.partnership_id).trim() !== ""
        ? String(body.partnership_id).trim()
        : null
    const response_id =
      (body.response_id != null && String(body.response_id).trim() !== ""
        ? String(body.response_id).trim()
        : null) ||
      (body.partner_rfp_response_id != null && String(body.partner_rfp_response_id).trim() !== ""
        ? String(body.partner_rfp_response_id).trim()
        : null)

    if (!project_id || !title || due_date == null || due_date === "") {
      return NextResponse.json(
        { error: "project_id, title, and due_date are required" },
        { status: 400, headers: noStore }
      )
    }
    const amt = typeof amount === "number" ? amount : parseFloat(String(amount))
    if (!Number.isFinite(amt)) {
      return NextResponse.json({ error: "Invalid amount" }, { status: 400, headers: noStore })
    }

    // 079 PARAMETER CLASS: `user.id` filtered projects.org_id, an organization column, by a
    // profiles id. `callerOrgIds` is the same set the awarded-response check below uses.
    const projectOrgId = await ownedProjectOrgId(supabase, callerOrgIds, project_id)
    if (!projectOrgId) {
      return NextResponse.json({ error: "Project not found" }, { status: 404, headers: noStore })
    }

    if (response_id) {
      const { data: resp, error: rErr } = await supabase
        .from("partner_rfp_responses")
        .select("id, inbox_item_id")
        .eq("id", response_id)
        .in("lead_org_id", callerOrgIds)
        .eq("status", "awarded")
        .maybeSingle()
      if (rErr || !resp) {
        return NextResponse.json({ error: "Invalid awarded response" }, { status: 400, headers: noStore })
      }
      const { data: inbox } = await supabase
        .from("partner_rfp_inbox")
        .select("project_id")
        .eq("id", resp.inbox_item_id as string)
        .maybeSingle()
      if (!inbox || String(inbox.project_id) !== project_id) {
        return NextResponse.json({ error: "Response does not belong to this project" }, { status: 400, headers: noStore })
      }
    }

    if (partnership_id) {
      // The project's own organization, not any of the caller's: a caller in two agencies must not
      // attach one agency's vendor to the other's project. 124 holds the same rule in the database.
      const { data: ship } = await supabase
        .from("partnerships")
        .select("id")
        .eq("id", partnership_id)
        .eq("lead_org_id", projectOrgId)
        .maybeSingle()
      if (!ship) {
        return NextResponse.json({ error: "Invalid partnership" }, { status: 400, headers: noStore })
      }
    }

    const { data: row, error } = await supabase
      .from("payment_milestones")
      .insert({
        project_id,
        title,
        amount: amt,
        currency,
        due_date,
        status: "pending",
        partnership_id,
        response_id,
      })
      .select()
      .single()

    if (error) {
      console.error("[api/agency/msa/milestones] POST", error)
      return NextResponse.json({ error: "Failed to save the payment" }, { status: 500, headers: noStore })
    }

    if (notes) {
      const { error: noteErr } = await writeRecordNote(supabase, "payment", row.id as string, notes)
      if (noteErr) {
        // The form holds the payment and its note together: both are saved, or neither.
        console.error("[api/agency/msa/milestones] POST note", { code: noteErr.code })
        await supabase.from("payment_milestones").delete().eq("id", row.id as string)
        return NextResponse.json({ error: "Failed to save the payment" }, { status: 500, headers: noStore })
      }
    }

    return NextResponse.json({ milestone: { ...row, notes: notes || null } }, { headers: noStore })
  } catch (e) {
    console.error("[api/agency/msa/milestones] POST", e)
    return NextResponse.json({ error: "Failed" }, { status: 500, headers: noStore })
  }
}

export async function PATCH(req: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore })

    // G1: the active organization must be a paid lead agency. No role column is read.
    const refusal = await agencyGateRefusal(user.id, supabase)
    if (refusal) return NextResponse.json(refusal.body, { status: refusal.status, headers: noStore })

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const body = await req.json().catch(() => ({}))
    const id = (body.id as string | undefined)?.trim()
    if (!id) return NextResponse.json({ error: "id is required" }, { status: 400, headers: noStore })

    /**
     * PREREQUISITES FOR THE payment.mark_paid MILESTONE. NOT THE MILESTONE ITSELF.
     *
     * Nothing in this commit emits anything. Three things this handler could not answer are
     * made answerable, in their own commit, because widening the queries an action runs is a
     * change to the action - and an emitter is not allowed to make one. The emitter follows
     * separately and only reads what is derived here.
     *
     * 1. `projects` gains `org_id`, so the acting organization can be resolved from the
     *    milestone's project. This handler resolved `callerOrgIds` and a flat list of project
     *    ids and had no single org_id to attribute anything to.
     * 2. The pre-read gains `status`, so a transition into paid can be told apart from a
     *    re-save of a milestone that was already paid.
     * 3. The vendor is looked up from `partnerships`, the read the GET half of this file
     *    already performs at :237-243 and the PATCH half never did.
     */
    const { data: agencyProjectRows, error: apErr } = await supabase
      .from("projects")
      // 079: org_id is the acting organization. Selected under `.in("org_id", callerOrgIds)`,
      // so every value returned is provably one of the caller's own.
      .select("id, org_id")
      .in("org_id", callerOrgIds)
    if (apErr) {
      console.error("[api/agency/msa/milestones] PATCH agency projects", apErr)
      return NextResponse.json({ error: "Failed to verify projects" }, { status: 500, headers: noStore })
    }
    const agencyProjectIds = (agencyProjectRows || []).map((p) => p.id as string)
    const orgIdByProjectId = new Map<string, string>(
      (agencyProjectRows || [])
        .filter((p) => p.id != null && p.org_id != null)
        .map((p) => [String(p.id), String(p.org_id)] as const)
    )
    if (agencyProjectIds.length === 0) {
      return NextResponse.json({ error: "Milestone not found" }, { status: 404, headers: noStore })
    }

    const { data: existing, error: exErr } = await supabase
      .from("payment_milestones")
      // `status` is the prior value. Without it this handler cannot tell a transition from a
      // repeat, and every emitter in the product fires on the transition.
      .select("id, status, amount, currency")
      .eq("id", id)
      .in("project_id", agencyProjectIds)
      .maybeSingle()
    if (exErr || !existing) {
      return NextResponse.json({ error: "Milestone not found" }, { status: 404, headers: noStore })
    }
    const wasPaid = existing.status === "paid"

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() }

    if (typeof body.title === "string") updates.title = body.title.trim()
    if (body.amount !== undefined) {
      const amt = typeof body.amount === "number" ? body.amount : parseFloat(String(body.amount))
      if (!Number.isFinite(amt)) {
        return NextResponse.json({ error: "Invalid amount" }, { status: 400, headers: noStore })
      }
      updates.amount = amt
    }
    if (typeof body.currency === "string") updates.currency = body.currency.trim().toUpperCase()
    if (typeof body.due_date === "string") updates.due_date = body.due_date.trim()
    if (typeof body.status === "string") {
      const s = body.status.trim().toLowerCase()
      if (!["pending", "invoiced", "paid"].includes(s)) {
        return NextResponse.json({ error: "Invalid status" }, { status: 400, headers: noStore })
      }
      updates.status = s
      if (s === "paid") {
        updates.paid_at = new Date().toISOString()
      } else {
        updates.paid_at = null
      }
    }

    // A confirmation says "I received this amount". The database holds this rule from 131; the check here
    // gives the same answer before it. If the confirmations cannot be read, the money is not changed.
    const moneyChanges =
      (updates.amount !== undefined && updates.amount !== Number(existing.amount)) ||
      (updates.currency !== undefined && updates.currency !== existing.currency)
    if (moneyChanges) {
      const receipts = await readPaymentReceipts(supabase, [id])
      if (receipts.error) {
        console.error("[api/agency/msa/milestones] PATCH receipts", receipts.error)
        return NextResponse.json({ error: "Failed to save the payment" }, { status: 500, headers: noStore })
      }
      if (receipts.confirmedAt.has(id)) {
        return NextResponse.json({ error: CONFIRMED_PAYMENT_CHANGE }, { status: 409, headers: noStore })
      }
    }

    const { data: row, error } = await supabase
      .from("payment_milestones")
      .update(updates)
      .eq("id", id)
      .in("project_id", agencyProjectIds)
      .select()
      .single()

    if (isConfirmedPaymentRefusal(error)) {
      return NextResponse.json({ error: CONFIRMED_PAYMENT_CHANGE }, { status: 409, headers: noStore })
    }
    if (error) {
      console.error("[api/agency/msa/milestones] PATCH", error)
      return NextResponse.json({ error: "Failed to save the payment" }, { status: 500, headers: noStore })
    }

    if (body.notes !== undefined) {
      const { error: noteErr } = await writeRecordNote(supabase, "payment", id, body.notes === null ? null : String(body.notes))
      if (noteErr) {
        console.error("[api/agency/msa/milestones] PATCH note", { code: noteErr.code })
        return NextResponse.json({ error: "The payment was saved, but the note was not. Please try again." }, { status: 500, headers: noStore })
      }
    }
    const [shown] = (await withRecordNotes(supabase, "payment", [row as Record<string, unknown>])).rows

    // The transition, not the requested status: `wasPaid` is the prior value read above, so a
    // re-save of an already-paid milestone is not a mark-paid act.
    const isMarkingPaid = !wasPaid && updates.status === "paid"

    // The acting organization, and the vendor being paid. Resolved only on the transition, so
    // an ordinary edit runs no query it did not run before. Both are non-fatal: this runs
    // after the update has already succeeded and returned to nobody's detriment, and a
    // failure here must leave that success exactly as it is.
    const paidOrgId = isMarkingPaid ? (orgIdByProjectId.get(String(row?.project_id ?? "")) ?? null) : null
    let paidVendorOrgId: string | null = null
    const paidPartnershipId = isMarkingPaid ? ((row?.partnership_id as string | null) ?? null) : null
    if (paidPartnershipId) {
      const { data: partnershipRow, error: partnershipErr } = await supabase
        .from("partnerships")
        // Same read, same scoping, as the GET half of this file at :237-243.
        .select("id, vendor_org_id")
        .eq("id", paidPartnershipId)
        .in("lead_org_id", callerOrgIds)
        .maybeSingle()
      if (partnershipErr) {
        console.error("[api/agency/msa/milestones] PATCH partnership lookup failed (non-fatal)", {
          milestoneId: id,
          partnershipId: paidPartnershipId,
          message: partnershipErr.message,
          code: partnershipErr.code,
        })
      }
      paidVendorOrgId = (partnershipRow?.vendor_org_id as string | null) ?? null
    }
    /**
     * Milestone: payment.mark_paid.
     *
     * Fires on the transition only. `isMarkingPaid` is `!wasPaid && next === "paid"`, and
     * `wasPaid` is the prior status read before the update - so a re-save of an already-paid
     * milestone records nothing, and a milestone moved back to pending and paid again records
     * a second, genuinely second, event.
     *
     * PAYLOAD: `{ amount, currency, paid_at }` and NOTHING ELSE.
     *
     * The amount is the vendor's own, on their own milestone, and it is theirs to see - the
     * type is on 080's vendor-visible whitelist and RLS hands the counterparty the whole row,
     * payload included. What must never appear here is anything project-level:
     * `total_paid`, `total_outstanding` and `total_milestones_amount` are computed in the GET
     * half of this same file at :365-367 and are one variable away, and every one of them
     * sums across all vendors on the project. A project's total paid tells one vendor what
     * the others are being paid.
     *
     * Non-fatal and last: recordMilestone() catches everything and returns void, and this runs
     * after the update has already succeeded, so the emitter cannot change the result of the
     * payment it describes.
     */
    if (isMarkingPaid) {
      await recordMilestone(supabase, {
        eventType: "payment.mark_paid",
        // 079 PARAMETER CLASS: resolved from the milestone's project through a map built under
        // `.in("org_id", callerOrgIds)`, so it is provably one of the caller's own
        // organizations - it clears 080's org_id foreign key and the SELECT policy's
        // `org_id IN (SELECT public.current_user_org_ids())` alike.
        orgId: orgIdFromColumn(paidOrgId),
        actorId: user.id,
        vendorOrgId: orgIdFromColumn(paidVendorOrgId),
        // What makes the row reachable by the vendor being paid.
        partnershipId: paidPartnershipId,
        subjectType: "payment_milestone",
        // The payment_milestones row id - the same id the caller passed and the same one the
        // update keyed on.
        subjectId: id,
        payload: {
          // Nulls, not placeholders: a milestone with no amount recorded says so.
          amount: row?.amount != null ? Number(row.amount) : null,
          currency: typeof row?.currency === "string" ? row.currency.trim() || null : null,
          paid_at: (row?.paid_at as string | null) ?? null,
        },
      })
    }

    return NextResponse.json({ milestone: shown }, { headers: noStore })
  } catch (e) {
    console.error("[api/agency/msa/milestones] PATCH", e)
    return NextResponse.json({ error: "Failed" }, { status: 500, headers: noStore })
  }
}

export async function DELETE(req: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore })
    // G1: the active organization must be a paid lead agency. No role column is read.
    const refusal = await agencyGateRefusal(user.id, supabase)
    if (refusal) return NextResponse.json(refusal.body, { status: refusal.status, headers: noStore })

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const body = await req.json().catch(() => ({}))
    const idsRaw = Array.isArray(body.ids) ? body.ids : []
    const ids = idsRaw
      .map((v: unknown) => (typeof v === "string" ? v.trim() : ""))
      .filter((v: unknown): v is string => Boolean(v))
    if (ids.length === 0) {
      return NextResponse.json({ error: "ids are required" }, { status: 400, headers: noStore })
    }

    const { data: agencyProjects, error: apErr } = await supabase
      .from("projects")
      .select("id")
      .in("org_id", callerOrgIds)
    if (apErr) {
      console.error("[api/agency/msa/milestones] DELETE agency projects", apErr)
      return NextResponse.json({ error: "Failed to verify projects" }, { status: 500, headers: noStore })
    }
    const agencyProjectIds = (agencyProjects || []).map((p) => String(p.id))
    if (agencyProjectIds.length === 0) {
      return NextResponse.json({ deleted: 0 }, { headers: noStore })
    }

    const { data: candidates, error: cErr } = await supabase
      .from("payment_milestones")
      .select("id")
      .in("id", ids)
      .in("project_id", agencyProjectIds)
    if (cErr) {
      console.error("[api/agency/msa/milestones] DELETE candidates", cErr)
      return NextResponse.json({ error: "Failed to validate milestones" }, { status: 500, headers: noStore })
    }
    const deletableIds = (candidates || []).map((r) => String(r.id))
    if (deletableIds.length === 0) {
      return NextResponse.json({ deleted: 0 }, { headers: noStore })
    }

    // Deleting a milestone deletes the vendor's confirmation with it, so a confirmed one stays. If the
    // confirmations cannot be read, nothing is deleted.
    const receipts = await readPaymentReceipts(supabase, deletableIds)
    if (receipts.error) {
      console.error("[api/agency/msa/milestones] DELETE receipts", receipts.error)
      return NextResponse.json({ error: "Failed to validate milestones" }, { status: 500, headers: noStore })
    }
    if (receipts.confirmedAt.size > 0) {
      return NextResponse.json({ error: CONFIRMED_PAYMENT_DELETE }, { status: 409, headers: noStore })
    }

    const { error } = await supabase.from("payment_milestones").delete().in("id", deletableIds)
    if (isConfirmedPaymentRefusal(error)) {
      return NextResponse.json({ error: CONFIRMED_PAYMENT_DELETE }, { status: 409, headers: noStore })
    }
    if (error) {
      console.error("[api/agency/msa/milestones] DELETE", error)
      return NextResponse.json({ error: "Failed to delete milestones" }, { status: 500, headers: noStore })
    }
    return NextResponse.json({ deleted: deletableIds.length }, { headers: noStore })
  } catch (e) {
    console.error("[api/agency/msa/milestones] DELETE", e)
    return NextResponse.json({ error: "Failed" }, { status: 500, headers: noStore })
  }
}
