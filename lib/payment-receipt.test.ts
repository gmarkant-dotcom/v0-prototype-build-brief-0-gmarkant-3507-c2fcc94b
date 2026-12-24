/**
 * Payment received: two records, neither changing the other. No network.
 * Run with: npx -y tsx lib/payment-receipt.test.ts
 */
import assert from "node:assert/strict"
import type { SupabaseClient } from "@supabase/supabase-js"
import { agencyReceiptNote, confirmedAmountText, vendorReceiptNote } from "./payment-receipt"
import { isMilestoneOverdue, isMilestonePaid, isMilestoneSettled, summarizePartnerMilestones } from "./partner-payments"
import { isMissingColumn, isMissingTableOrFunction } from "./server/db-missing"
import { isConfirmedPaymentRefusal, readPaymentReceipts, receiptFields } from "./server/payment-receipts"

const AT = "2026-12-22T10:00:00Z"

// The table allows pending, invoiced and paid. Only paid means paid.
assert.equal(isMilestonePaid("paid"), true)
assert.equal(isMilestonePaid("invoiced"), false)
assert.equal(isMilestonePaid("payment_received"), false)

// Both facts, whenever they differ. Nothing to add when they agree.
assert.match(agencyReceiptNote("invoiced", AT)!, /vendor says this was received.*does not show it as paid/)
assert.match(agencyReceiptNote("paid", null)!, /vendor has not confirmed/)
assert.equal(agencyReceiptNote("paid", AT), null)
assert.equal(agencyReceiptNote("pending", null), null)
assert.match(vendorReceiptNote("pending", AT)!, /You confirmed receipt.*does not show it as paid/)
assert.match(vendorReceiptNote("paid", null)!, /agency marked this as paid.*have not confirmed/)
assert.equal(vendorReceiptNote("paid", AT), null)
assert.equal(vendorReceiptNote("invoiced", null), null)

// The vendor's own totals: settled is never overdue.
const past = "2020-01-01"
assert.equal(isMilestoneOverdue({ amount: 1, status: "invoiced", due_date: past }), true)
assert.equal(isMilestoneOverdue({ amount: 1, status: "invoiced", due_date: past, receipt_confirmed_at: AT }), false)
assert.equal(isMilestoneOverdue({ amount: 1, status: "paid", due_date: past }), false)
assert.equal(isMilestoneSettled({ status: "pending", receipt_confirmed_at: null }), false)
assert.deepEqual(
  summarizePartnerMilestones([
    { amount: 10, status: "paid" },
    { amount: 20, status: "invoiced", due_date: past, receipt_confirmed_at: AT },
    { amount: 40, status: "invoiced", due_date: past },
    { amount: 80, status: "pending", due_date: "2999-01-01" },
  ]),
  { paid: 30, pending: 80, overdue: 40 }
)

for (const code of ["42P01", "PGRST205", "42883", "PGRST202"]) assert.equal(isMissingTableOrFunction({ code }), true)
for (const code of ["42703", "PGRST204"]) assert.equal(isMissingColumn({ code }), true)
assert.equal(isMissingTableOrFunction({ code: "42501" }), false)
assert.equal(isMissingColumn(null), false)

/** A stand-in for the database client that answers one table read. */
function fake(answer: { data: unknown; error: unknown }, asked: string[][] = []): SupabaseClient {
  return {
    from: () => ({ select: () => ({ in: (_c: string, ids: string[]) => (asked.push(ids), Promise.resolve(answer)) }) }),
  } as unknown as SupabaseClient
}

async function main() {
  const read = await readPaymentReceipts(fake({ data: [{ milestone_id: "m1", confirmed_at: AT }], error: null }), ["m1", "m1", "m2"])
  assert.equal(read.available, true)
  assert.equal(read.confirmedAt.get("m1"), AT)
  assert.equal(read.confirmedAt.has("m2"), false)

  // Before migration 128: not available, and not an error.
  const before = await readPaymentReceipts(fake({ data: null, error: { code: "PGRST205", message: "x" } }), ["m1"])
  assert.deepEqual([before.available, before.error], [false, null])

  const broken = await readPaymentReceipts(fake({ data: null, error: { code: "57014", message: "timeout" } }), ["m1"])
  assert.equal(broken.available, false)
  assert.equal(broken.error?.code, "57014")

  // 131 keeps what was confirmed. A confirmation it could not prove says so.
  const kept = await readPaymentReceipts(
    fake({ data: [
      { milestone_id: "m1", confirmed_at: AT, confirmed_amount: "1200.50", confirmed_currency: "EUR" },
      { milestone_id: "m2", confirmed_at: AT, confirmed_amount: null, confirmed_currency: null },
    ], error: null }), ["m1", "m2", "m3"])
  assert.deepEqual(receiptFields(kept, "m1"), { receipt_confirmed_at: AT, receipt_confirmed: { amount: 1200.5, currency: "EUR" } })
  assert.equal(receiptFields(kept, "m2").receipt_confirmed, "not recorded")
  assert.deepEqual(receiptFields(kept, "m3"), { receipt_confirmed_at: null, receipt_confirmed: null })
  assert.equal(confirmedAmountText(receiptFields(kept, "m1").receipt_confirmed), " of EUR 1,200.5")
  assert.match(confirmedAmountText("not recorded"), /not recorded/)
  assert.equal(confirmedAmountText(null), "")

  // Between 128 and 131: the amount columns are missing. The date is still read, nothing is said of the amount.
  const between = await readPaymentReceipts(
    { from: () => ({ select: (c: string) => ({ in: () => Promise.resolve(c.includes("confirmed_amount") ? { data: null, error: { code: "42703", message: "x" } } : { data: [{ milestone_id: "m1", confirmed_at: AT }], error: null }) }) }) } as unknown as SupabaseClient, ["m1"])
  assert.deepEqual([between.available, between.error, receiptFields(between, "m1")], [true, null, { receipt_confirmed_at: AT, receipt_confirmed: null }])
  assert.deepEqual([isConfirmedPaymentRefusal({ code: "LG13P" }), isConfirmedPaymentRefusal(null)], [true, false])

  const asked: string[][] = []
  await readPaymentReceipts(fake({ data: [], error: null }, asked), Array.from({ length: 250 }, (_, i) => `m${i}`))
  assert.deepEqual(asked.map((a) => a.length), [100, 100, 50])
  console.log("payment-receipt: all passed")
}
void main()
