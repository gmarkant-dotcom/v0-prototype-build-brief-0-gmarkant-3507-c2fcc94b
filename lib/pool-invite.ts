import { partnershipPoolColumn } from "@/lib/partnership-state"

/**
 * What inviting a vendor should do, given the rows this agency already has for them.
 *
 * The rows must have been found by BOTH keys: the vendor's organization (never a person's id, which
 * is what let a second invitation add a second row) and the address.
 */

export type PoolInviteRow = {
  id: string
  status: string | null
  vendor_org_id: string | null
  invitation_sent_at?: string | null
}

export type PoolInviteDecision =
  | { action: "create" }
  | { action: "reinvite"; row: PoolInviteRow }
  | { action: "refuse"; row: PoolInviteRow; message: string }

function refusal(row: PoolInviteRow): string {
  switch (partnershipPoolColumn(row)) {
    case "invited":
      return "This vendor already exists in your pool and has been invited. You can resend the invitation from their card."
    case "discovered":
      return "This vendor already exists in your pool as a contact. You can send the invitation from their card."
    case "removed":
      return "This vendor already exists in your pool under Removed contacts."
    default:
      return row.status === "suspended"
        ? "This vendor already exists in your pool, and the partnership is paused."
        : "This vendor already exists in your pool."
  }
}

/**
 * `matchedAccount` is true when the vendor's account could be read, so their organization was
 * looked for too.
 */
export function decidePoolInvite(rows: PoolInviteRow[], matchedAccount: boolean): PoolInviteDecision {
  const current = rows.find((r) => r.status !== "terminated" && r.status !== "removed")
  if (current) return { action: "refuse", row: current, message: refusal(current) }

  // A declined or ended partnership is invited again on its own row.
  const ended = rows.find((r) => r.status === "terminated")
  if (ended) return { action: "reinvite", row: ended }

  // UNCHANGED ON PURPOSE, pending the owner's ruling on adding back a former vendor: a removed row
  // refuses, except a removed vendor whose account was matched, who is invited on a new row.
  const removed = rows.find((r) => r.status === "removed" && !(matchedAccount && r.vendor_org_id))
  if (removed) return { action: "refuse", row: removed, message: refusal(removed) }

  return { action: "create" }
}
