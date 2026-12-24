/**
 * AT MOST 100 OUTGOING INVITATIONS A DAY FOR EACH COMPANY, COUNTED BY THE DATABASE (migration 131).
 *
 * A route takes the number it is about to send BEFORE it writes anything, all of them or none, and says
 * sent() for each email that went out. What was not sent is given back when the request ends, whichever
 * way the route is left. Two requests at once cannot share the last one.
 *
 * WHAT COUNTS: an email that asks somebody to come to Ligament or to join: a vendor into the pool, a guest
 * link, a request to an address that was typed in, a colleague, and each of these sent again. A request to
 * a vendor that already works with the agency is not an invitation and is not counted.
 *
 * Before 131, or without a server key, nothing is counted and nothing is refused, as before.
 */
import { after, NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { isMissingTableOrFunction } from "@/lib/server/db-missing"
import { serviceClient } from "@/lib/server/service-client"

type Reserved = { allowed: boolean; day: string; sent: number; left: number; max: number }
export type InvitationTicket = {
  /** Set when the day's invitations do not cover this request: return it, before anything is written. */
  refused: NextResponse | null
  /** One of them went out. */
  sent: () => void
}
type Deps = { service: SupabaseClient | null; later: (work: () => Promise<void>) => void }
const real = (): Deps => ({ service: serviceClient(), later: after })

export function invitationLimitMessage(wanted: number, left: number, max: number): string {
  const rule = `A company can send ${max} invitations a day.`
  const again = "The count starts again at midnight UTC (Coordinated Universal Time)."
  if (left <= 0) return `Nothing was sent. ${rule} Yours are used up for today. ${again}`
  return `Nothing was sent. ${rule} You have ${left} left today and this would send ${wanted}. ${again}`
}

export async function reserveInvitations(orgId: string, count: number, { service, later }: Deps = real()): Promise<InvitationTicket> {
  const free: InvitationTicket = { refused: null, sent: () => {} }
  if (count < 1) return free
  if (!service) {
    console.error("[invitation-limit] no server key, so invitations are not counted")
    return free
  }
  const { data, error } = await service.rpc("reserve_invitations", { p_org_id: orgId, p_count: count })
  if (isMissingTableOrFunction(error)) return free
  if (error || !data) throw new Error(`the invitation count could not be read: ${error?.code ?? "no answer"}`)
  const got = data as Reserved
  if (!got.allowed) {
    const body = { error: invitationLimitMessage(count, got.left, got.max), code: "invitation_limit", left: got.left }
    return { refused: NextResponse.json(body, { status: 429, headers: { "Cache-Control": "private, no-store" } }), sent: () => {} }
  }
  let out = 0
  later(async () => {
    const unsent = count - out
    if (unsent < 1) return
    const back = await service.rpc("release_invitations", { p_org_id: orgId, p_day: got.day, p_count: unsent })
    if (back.error) console.error("[invitation-limit] unsent invitations were not given back", { code: back.error.code })
  })
  return { refused: null, sent: () => void (out += 1) }
}
