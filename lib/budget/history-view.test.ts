/**
 * The money history in words. No network.
 * Run with: npx -y tsx lib/budget/history-view.test.ts
 */
import assert from "node:assert/strict"
import { historyItem, recordName, type HistoryRow } from "./history-view"

const row = (over: Partial<HistoryRow>): HistoryRow => ({
  id: 1, kind: "ledger_entry", record_id: "00000000-0000-4000-8000-000000000001", action: "changed", actor_id: "p", actor_side: "agency",
  happened_at: "2026-12-24T10:00:00Z", before: null, after: null, ...over,
})
const names = { record: "Fern Print", person: "Ada Test" }

const changed = historyItem(row({ before: { amount: 1200.5 }, after: { amount: "900" } }), names)
assert.equal(changed.what, 'Ledger entry "Fern Print" changed')
assert.equal(changed.who, "Ada Test, your agency")
assert.deepEqual(changed.changes, [{ label: "Amount", from: "1,200.50", to: "900.00" }])

const added = historyItem(row({ kind: "budget_line", action: "added", after: { name: "Print", estimate: 500 } }), { record: "Print", person: null })
assert.equal(added.who, "Somebody at your agency")
assert.deepEqual(added.changes.map((c) => [c.label, c.from, c.to]), [["Estimate", null, "500.00"], ["Name", null, "Print"]])

const removed = historyItem(row({ kind: "payment_milestone", action: "deleted", before: { title: "Deposit", amount: 10, currency: "EUR" } }), names)
assert.match(removed.what, /^Payment .* removed$/)
assert.deepEqual(removed.changes[0], { label: "Amount", from: "10.00", to: null })

// Voiding says yes or no, never a raw time. A field that was emptied keeps what it held.
assert.deepEqual(historyItem(row({ before: {}, after: { voided_at: "2026-12-24T10:00:00Z", void_reason: "twice" } }), names).changes, [
  { label: "Reason for voiding", from: null, to: "twice" }, { label: "Voided", from: "no", to: "yes" }])

// Another record's id is never shown, and an unknown field still says that something changed.
const moved = historyItem(row({ before: { category_id: "id-one" }, after: { category_id: "id-two" } }), names)
assert.deepEqual(moved.changes, [{ label: "Category", from: null, to: "changed" }])
assert.equal(JSON.stringify(moved).includes("id-"), false)
assert.deepEqual(historyItem(row({ before: { later: 1 }, after: { later: 2 } }), names).changes.map((c) => c.label), ["Other details"])

assert.equal(historyItem(row({ actor_side: "ligament", actor_id: null }), { record: null, person: null }).who, "Ligament")
assert.equal(historyItem(row({ actor_side: "vendor" }), { record: null, person: "Bo Test" }).who, "Bo Test, the vendor")
assert.equal(recordName("vendor_invoice", { invoice_number: " INV-1 " }), "INV-1")
assert.equal(recordName("ledger_entry", { payee_name: "" }), null)
console.log("history-view: all passed")
