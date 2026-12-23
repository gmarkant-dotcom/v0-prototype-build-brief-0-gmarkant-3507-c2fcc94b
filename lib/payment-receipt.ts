/**
 * PAYMENT RECEIVED (owner decision A, 2026-12-22, migration 128).
 *
 * Two separate facts about one milestone, by two different people:
 *   the agency's record   payment_milestones.status and paid_at
 *   the vendor's word     payment_milestone_receipts.confirmed_at
 * Neither changes the other. When they disagree, both screens say so in plain words.
 */

/** The only status that means paid. The table allows pending, invoiced and paid. */
const PAID = "paid"

export function agencyMarkedPaid(status: string | null | undefined): boolean {
  return String(status ?? "").trim().toLowerCase() === PAID
}

/** The vendor's word on a milestone, as the two payment routes return it. */
export type ReceiptFields = {
  receipt_confirmed_at: string | null
}

/** The line under the agency's status when the two records do not agree. Null when they do. */
export function agencyReceiptNote(status: string, confirmedAt: string | null): string | null {
  const paid = agencyMarkedPaid(status)
  if (confirmedAt && !paid) return "The vendor says this was received. Your record does not show it as paid."
  if (!confirmedAt && paid) return "Marked paid by you. The vendor has not confirmed receipt."
  return null
}

/** The same for the vendor. */
export function vendorReceiptNote(status: string, confirmedAt: string | null): string | null {
  const paid = agencyMarkedPaid(status)
  if (confirmedAt && !paid) return "You confirmed receipt. The agency's record does not show it as paid."
  if (!confirmedAt && paid) return "The agency marked this as paid. You have not confirmed receipt."
  return null
}
