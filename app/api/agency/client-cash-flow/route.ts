import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { agencyGateRefusal } from "@/lib/api-auth"
import { resolveCallerOrgIds, resolveCallerWriteOrgId, type OrgId } from "@/lib/entitlements"
export const dynamic = "force-dynamic"

const noStore = { "Cache-Control": "private, no-store, no-cache, must-revalidate" } as const


/**
 * 079 PARAMETER CLASS, BRANDED. `projects.org_id` REFERENCES organizations(id), and both
 * call sites below passed `user.id` into it - correct by accident for the accounts whose
 * organization id equals their founder's user id, and a silent 404 for every account
 * created after 079. `OrgId` is not assignable from a bare string, so the compiler now
 * refuses the substitution rather than production discovering it.
 *
 * A SET rather than a scalar, deliberately. The read this gates is already scoped
 * `.in("org_id", callerOrgIds)`; a scalar here would have to invent an acting-organization
 * pick that the surrounding query does not make, and would 404 a multi-organization
 * caller on a project their own list query returns. Same shape as the `.in()` filters
 * either side of it.
 */
async function assertProjectOwned(
  supabase: Awaited<ReturnType<typeof createClient>>,
  agencyOrgIds: readonly OrgId[],
  projectId: string
) {
  if (agencyOrgIds.length === 0) return false
  const { data, error } = await supabase
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .in("org_id", agencyOrgIds)
    .maybeSingle()
  if (error || !data) return false
  return true
}

export async function GET(req: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore })
    // G1: the active organization must be a paid lead agency. No role column is read.
    const refusal = await agencyGateRefusal(user.id, supabase)
    if (refusal) return NextResponse.json(refusal.body, { status: refusal.status, headers: noStore })

    // 079: an organization column is not a user id. Scope by membership.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const url = new URL(req.url)
    const project_id = (url.searchParams.get("project_id") || "").trim()

    let query = supabase
      .from("client_cash_flow")
      .select("id, project_id, org_id, label, amount, currency, expected_date, status, received_at, created_at")
      .in("org_id", callerOrgIds)
      .order("expected_date", { ascending: true })
      .order("created_at", { ascending: true })

    if (project_id) {
      // 079 PARAMETER CLASS: `user.id` here filtered projects.org_id - an organization
      // column - by a profiles id. The list query above is already scoped by membership;
      // this narrowing gate now uses the same set, so the 404 and the empty page agree.
      if (!(await assertProjectOwned(supabase, callerOrgIds, project_id))) {
        return NextResponse.json({ error: "Project not found" }, { status: 404, headers: noStore })
      }
      query = query.eq("project_id", project_id)
    }

    const { data, error } = await query
    if (error) {
      console.error("[api/agency/client-cash-flow] GET", error)
      return NextResponse.json({ error: "Failed to load client cash flow" }, { status: 500, headers: noStore })
    }
    return NextResponse.json({ entries: data || [] }, { headers: noStore })
  } catch (e) {
    console.error("[api/agency/client-cash-flow] GET", e)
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

    // 079: a write is attributed to the caller's OWN organization. Never a visibility set.
    const writeOrgId = await resolveCallerWriteOrgId(user.id, supabase)
    if (!writeOrgId) {
      return NextResponse.json({ error: "Your account is not linked to an organization yet" }, { status: 403, headers: noStore })
    }

    const body = await req.json().catch(() => ({}))
    const project_id = (body.project_id as string | undefined)?.trim()
    const label = (body.label as string | undefined)?.trim()
    const amountRaw = body.amount
    const currency = ((body.currency as string | undefined)?.trim() || "USD").toUpperCase()
    const expected_date = (body.expected_date as string | undefined)?.trim()
    const statusRaw = ((body.status as string | undefined)?.trim().toLowerCase() || "expected") as
      | "expected"
      | "received"
    const status = statusRaw === "received" ? "received" : "expected"

    if (!project_id || !label || !expected_date) {
      return NextResponse.json(
        { error: "project_id, label, and expected_date are required" },
        { status: 400, headers: noStore }
      )
    }
    const amount = typeof amountRaw === "number" ? amountRaw : parseFloat(String(amountRaw))
    if (!Number.isFinite(amount)) {
      return NextResponse.json({ error: "Invalid amount" }, { status: 400, headers: noStore })
    }
    // 079 PARAMETER CLASS: same defect as the GET, checked against the organization the
    // row is about to be attributed to rather than the caller's whole membership set - the
    // insert below writes `org_id: writeOrgId`, so a cash flow entry can only be added to a
    // project that same organization owns. Checking a wider set here would let a
    // multi-organization caller attach one organization's project to another's ledger.
    if (!(await assertProjectOwned(supabase, [writeOrgId], project_id))) {
      return NextResponse.json({ error: "Project not found" }, { status: 404, headers: noStore })
    }

    const received_at = status === "received" ? new Date().toISOString() : null
    const { data, error } = await supabase
      .from("client_cash_flow")
      .insert({
        project_id,
        org_id: writeOrgId,
        label,
        amount,
        currency,
        expected_date,
        status,
        received_at,
      })
      .select("id, project_id, org_id, label, amount, currency, expected_date, status, received_at, created_at")
      .single()

    if (error) {
      console.error("[api/agency/client-cash-flow] POST", error)
      return NextResponse.json({ error: "Failed to add the payment" }, { status: 500, headers: noStore })
    }
    return NextResponse.json({ entry: data }, { headers: noStore })
  } catch (e) {
    console.error("[api/agency/client-cash-flow] POST", e)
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

    // 079: an organization column is not a user id. Scope by membership.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const body = await req.json().catch(() => ({}))
    const id = (body.id as string | undefined)?.trim()
    if (!id) return NextResponse.json({ error: "id is required" }, { status: 400, headers: noStore })

    const { data: existing, error: exErr } = await supabase
      .from("client_cash_flow")
      .select("id")
      .eq("id", id)
      .in("org_id", callerOrgIds)
      .maybeSingle()
    if (exErr || !existing) {
      return NextResponse.json({ error: "Entry not found" }, { status: 404, headers: noStore })
    }

    const updates: Record<string, unknown> = {}
    if (typeof body.label === "string") updates.label = body.label.trim()
    if (body.amount !== undefined) {
      const amount = typeof body.amount === "number" ? body.amount : parseFloat(String(body.amount))
      if (!Number.isFinite(amount)) {
        return NextResponse.json({ error: "Invalid amount" }, { status: 400, headers: noStore })
      }
      updates.amount = amount
    }
    if (typeof body.currency === "string") updates.currency = body.currency.trim().toUpperCase()
    if (typeof body.expected_date === "string") updates.expected_date = body.expected_date.trim()
    if (typeof body.status === "string") {
      const status = body.status.trim().toLowerCase()
      if (!["expected", "received"].includes(status)) {
        return NextResponse.json({ error: "Invalid status" }, { status: 400, headers: noStore })
      }
      updates.status = status
      updates.received_at = status === "received" ? new Date().toISOString() : null
    }

    const { data, error } = await supabase
      .from("client_cash_flow")
      .update(updates)
      .eq("id", id)
      .in("org_id", callerOrgIds)
      .select("id, project_id, org_id, label, amount, currency, expected_date, status, received_at, created_at")
      .single()
    if (error) {
      console.error("[api/agency/client-cash-flow] PATCH", error)
      return NextResponse.json({ error: "Failed to update the payment" }, { status: 500, headers: noStore })
    }

    return NextResponse.json({ entry: data }, { headers: noStore })
  } catch (e) {
    console.error("[api/agency/client-cash-flow] PATCH", e)
    return NextResponse.json({ error: "Failed" }, { status: 500, headers: noStore })
  }
}
