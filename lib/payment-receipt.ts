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
  /** The amount that was confirmed (migration 131). Null when there is nothing to say about it. */
  receipt_confirmed: { amount: number; currency: string } | "not recorded" | null
}

/** Why a confirmed payment stays as it is. */
export const CONFIRMED_PAYMENT_CHANGE =
  "The vendor confirmed that it received this payment, so its amount, currency and vendor cannot change. Ask the vendor to take back its confirmation first. Nothing was changed."
export const CONFIRMED_PAYMENT_DELETE =
  "The vendor confirmed receipt of one or more of these payments, so they were not removed. Ask the vendor to take back its confirmation first. Nothing was changed."

/** " of USD 1,200" after "confirmed receipt", or a plain sentence when the amount is not known. */
export function confirmedAmountText(confirmed: ReceiptFields["receipt_confirmed"] | undefined): string {
  if (!confirmed) return ""
  if (confirmed === "not recorded") return " (the amount was not recorded at the time)"
  return ` of ${confirmed.currency} ${confirmed.amount.toLocaleString("en-US")}`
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
