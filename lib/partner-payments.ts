/**
 * Shared paid-vs-pending-vs-overdue derivation for a partner's payment_milestones - used by
 * the partner dashboard's stat tiles and overdue block, and available to any other surface that
 * renders milestones, so they can never disagree on what counts as paid, pending, or overdue.
 *
 * "Paid" is the agency's status `paid`: the table allows pending, invoiced and paid only
 * (payment_milestones_status_check). This file used to test for "payment_received", which that rule
 * has never allowed, so a milestone the agency had paid still showed here as pending or overdue.
 *
 * "Settled" is what the vendor's own screens count by: the agency marked it paid, or the vendor
 * confirmed receipt (migration 128, lib/payment-receipt.ts). A vendor that has said the money
 * arrived is not told that it is overdue.
 *
 * Overdue (ruled in docs/ligament-design-language.md): not settled AND due date before today,
 * compared as calendar days with no grace period. Pending and overdue are mutually
 * exclusive - an unpaid milestone is one or the other, never both, matching the doc's
 * "switches its Pending label to an OVERDUE badge" language. Date comparison is a plain
 * string comparison of "YYYY-MM-DD" values (both due_date and "today" normalized to that
 * format), not a Date-object comparison - due_date is stored as a date-only value, and
 * string comparison sidesteps any timezone/hour-of-day pitfall entirely. "Today" is the
 * viewer's local calendar date, since this always runs client-side.
 */
import { agencyMarkedPaid } from "@/lib/payment-receipt"

export type PartnerMilestoneForSummary = {
  amount: number
  status: string
  due_date?: string | null
  receipt_confirmed_at?: string | null
}

export type PartnerPaymentSummary = {
  paid: number
  pending: number
  overdue: number
}

/** The agency's record says paid. */
export function isMilestonePaid(status: string): boolean {
  return agencyMarkedPaid(status)
}

/** Paid according to the agency, or received according to the vendor. */
export function isMilestoneSettled(m: Pick<PartnerMilestoneForSummary, "status" | "receipt_confirmed_at">): boolean {
  return isMilestonePaid(m.status) || Boolean(m.receipt_confirmed_at)
}

function todayDateString(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

/** A milestone is overdue when it is not settled and its due_date (YYYY-MM-DD) is strictly before
 *  today's date string. No due_date means it can never be overdue. */
export function isMilestoneOverdue(m: PartnerMilestoneForSummary, today: string = todayDateString()): boolean {
  if (isMilestoneSettled(m)) return false
  const due = (m.due_date || "").slice(0, 10)
  if (!due) return false
  return due < today
}

export function summarizePartnerMilestones(milestones: PartnerMilestoneForSummary[]): PartnerPaymentSummary {
  const today = todayDateString()
  let paid = 0
  let pending = 0
  let overdue = 0
  for (const m of milestones) {
    const amount = Number(m.amount) || 0
    if (isMilestoneSettled(m)) {
      paid += amount
    } else if (isMilestoneOverdue(m, today)) {
      overdue += amount
    } else {
      pending += amount
    }
  }
  return { paid, pending, overdue }
}
