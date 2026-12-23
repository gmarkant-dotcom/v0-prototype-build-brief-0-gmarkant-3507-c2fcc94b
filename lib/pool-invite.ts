import { canRestoreRemovedContact, partnershipPoolColumn } from "@/lib/partnership-state"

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
  accepted_at?: string | null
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
 * `hasAccount` is true when the address belongs to a Ligament account.
 */
export function decidePoolInvite(rows: PoolInviteRow[], hasAccount: boolean): PoolInviteDecision {
  const current = rows.find((r) => r.status !== "terminated" && r.status !== "removed")
  if (current) return { action: "refuse", row: current, message: refusal(current) }

  // A declined or ended partnership is invited again on its own row.
  const ended = rows.find((r) => r.status === "terminated")
  if (ended) return { action: "reinvite", row: ended }

  // Owner decision C, 2026-12-22: a removed vendor who has an account, or who once accepted, is invited
  // again on the same row. A second row for them would break the one-row-per-vendor rule. The row that
  // names their organization comes first.
  const removed = rows.filter((r) => r.status === "removed")
  const former = removed.find((r) => r.vendor_org_id) ?? removed.find((r) => !canRestoreRemovedContact(r, hasAccount))
  if (former) return { action: "reinvite", row: former }
  // A removed contact with no account who never accepted: unchanged.
  if (removed[0]) return { action: "refuse", row: removed[0], message: refusal(removed[0]) }

  return { action: "create" }
}
