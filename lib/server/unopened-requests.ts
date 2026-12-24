import type { SupabaseClient } from "@supabase/supabase-js"
import { emitClosureNotifications, type ClosureRow } from "@/lib/server/rfp-closure-notices"

export type SentRequest = ClosureRow & { status: string; viewed_at: string | null }

const address = (email: string | null) => email?.trim().toLowerCase() || null

/**
 * Of everybody asked for this part, the ones who never opened it. A company or an address that opened or
 * answered another copy of the same request (it was sent twice) knows of it, and is not one of them.
 */
export function neverOpened(rows: SentRequest[], winner: { orgId: string | null; emails: string[] }): SentRequest[] {
  const untouched = rows.filter((r) => r.status === "new" && !r.viewed_at)
  const known = rows.filter((r) => !untouched.includes(r))
  const orgs = new Set([winner.orgId, ...known.map((r) => r.vendor_org_id)].filter(Boolean))
  const emails = new Set([...winner.emails.map(address), ...known.map((r) => address(r.recipient_email))].filter(Boolean))
  return untouched.filter((r) => !(r.vendor_org_id && orgs.has(r.vendor_org_id)) && !emails.has(address(r.recipient_email)))
}

/**
 * The work went to somebody. Whoever was asked for the same part and never opened the request is told,
 * once: their request becomes "not selected" in the same statement that finds it still untouched, so a
 * second award, or two clicks, finds nobody left. Somebody who opened it may be writing a bid, and is
 * left to the agency. Never throws: the award is already recorded.
 */
export async function tellThoseWhoNeverOpened(
  supabase: SupabaseClient,
  award: { leadOrgId: string; projectId: string; scopeItemName: string | null; winner: { orgId: string | null; emails: string[] }; actorUserId: string; route: string }
): Promise<void> {
  const { leadOrgId, projectId, scopeItemName, winner, actorUserId, route } = award
  if (!scopeItemName) return
  try {
    const columns = "id, vendor_org_id, recipient_email, scope_item_name, project_id, invite_token"
    const sent = await supabase
      .from("partner_rfp_inbox")
      .select(`${columns}, status, viewed_at`)
      .eq("lead_org_id", leadOrgId)
      .eq("project_id", projectId)
      .eq("scope_item_name", scopeItemName)
    if (sent.error) throw sent.error
    const ids = neverOpened((sent.data ?? []) as unknown as SentRequest[], winner).map((r) => r.id)
    if (!ids.length) return
    const now = new Date().toISOString()
    const closed = await supabase
      .from("partner_rfp_inbox")
      .update({ status: "not_selected", closed_at: now, updated_at: now })
      .eq("lead_org_id", leadOrgId)
      .in("id", ids)
      .eq("status", "new")
      .is("viewed_at", null)
      .select(columns)
    if (closed.error) throw closed.error
    await emitClosureNotifications({
      supabase: supabase as Parameters<typeof emitClosureNotifications>[0]["supabase"],
      rows: (closed.data ?? []) as unknown as ClosureRow[],
      status: "not_selected",
      leadOrgId,
      actorUserId,
      route,
      toAnotherVendor: true,
    })
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code
    console.error("[api] bid award: vendors who never opened the request were not told", {
      route,
      projectId,
      code: typeof code === "string" ? code : undefined,
      message: e instanceof Error ? e.message : undefined,
    })
  }
}
