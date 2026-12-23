import assert from "node:assert/strict"
import {
  checkClaim,
  invoiceNumberKey,
  invoiceReadErrorText,
  invoiceWarnings,
  readingDifferences,
  warningText,
  type InvoiceForWarnings,
  type InvoiceReading,
} from "./invoices"
import { invoicePrompt, parseInvoiceAnswer } from "./reading"

/** Run: npx -y tsx lib/invoices/invoices.test.ts */

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, label)
  passed++
}

// ---- the claim
const today = new Date("2026-12-23T12:00:00Z")
const claim = (over: Record<string, unknown> = {}) => checkClaim({ amount: "1,250.50", invoiceNumber: " INV  7 ", invoiceDate: "2026-12-01", note: " hello ", ...over }, today)
const fieldOf = (over: Record<string, unknown>) => {
  const c = claim(over)
  return c.ok ? "ok" : c.field
}
check("a good claim is read into cents and tidied", claim(), { ok: true, claim: { amountCents: 125050, invoiceNumber: "INV 7", invoiceDate: "2026-12-01", note: "hello" } })
check("no note is null", claim({ note: "  " }), { ok: true, claim: { amountCents: 125050, invoiceNumber: "INV 7", invoiceDate: "2026-12-01", note: null } })
for (const amount of ["", "0", "0.00", "-5", "abc", "1.234", null, 12]) check(`amount ${String(amount)} is refused`, fieldOf({ amount }), "amount")
check("an empty number is refused", fieldOf({ invoiceNumber: " \u0000 " }), "invoiceNumber")
check("a number of 60 is allowed", fieldOf({ invoiceNumber: "9".repeat(60) }), "ok")
check("a number of 61 is refused", fieldOf({ invoiceNumber: "9".repeat(61) }), "invoiceNumber")
for (const invoiceDate of ["", "2026-02-30", "1999-12-31", "2028-01-01", "12/01/2026"]) check(`date ${invoiceDate} is refused`, fieldOf({ invoiceDate }), "invoiceDate")
check("a note of 1001 is refused", fieldOf({ note: "x".repeat(1001) }), "note")

// ---- warnings
const inv = (id: string, over: Partial<InvoiceForWarnings> = {}): InvoiceForWarnings => ({
  id,
  partnershipId: "p1",
  status: "submitted",
  submittedAt: "2026-12-10T00:00:00Z",
  amountCents: 10000,
  invoiceNumber: "A-1",
  sha256: "aaa",
  correctsInvoiceId: null,
  ...over,
})
const later = inv("new", { submittedAt: "2026-12-20T00:00:00Z" })
const kinds = (i: InvoiceForWarnings, sameVendor: InvoiceForWarnings[], over: Partial<{ hashes: string[]; accepted: number; awarded: number | null }> = {}) =>
  invoiceWarnings(i, { sameVendor, agencyFileHashes: new Set(over.hashes ?? []), acceptedCents: over.accepted ?? 0, awardedCents: over.awarded ?? null }).map((w) => w.kind)

check("the first invoice has no warning", kinds(later, [later]), [])
check("the same file and number", kinds(later, [inv("old"), later]), ["same_file", "same_number"])
check("the same number written differently", kinds(later, [inv("old", { invoiceNumber: "# a-1", sha256: "bbb" }), later]), ["same_number"])
check("the earlier one is not warned about the later one", kinds(inv("old"), [inv("old"), later]), [])
check("a withdrawn invoice is not a duplicate", kinds(later, [inv("old", { status: "withdrawn" }), later]), [])
check("the invoice it corrects is not a duplicate", kinds({ ...later, correctsInvoiceId: "old" }, [inv("old", { status: "returned" }), { ...later, correctsInvoiceId: "old" }]), [])
check(
  "nor is the one before that",
  kinds({ ...later, correctsInvoiceId: "mid" }, [inv("old", { status: "returned" }), inv("mid", { status: "returned", correctsInvoiceId: "old" }), { ...later, correctsInvoiceId: "mid" }]),
  []
)
check("a circle of corrections ends", kinds({ ...later, correctsInvoiceId: "old" }, [inv("old", { correctsInvoiceId: "new" }), later]), [])
check("another vendor's invoice is never mentioned", kinds(later, [inv("old", { partnershipId: "p2" }), later]), [])
check("a file the agency uploaded itself", kinds(later, [later], { hashes: ["aaa"] }), ["same_file_uploaded_by_agency"])
check("exactly the award is fine", kinds(later, [later], { accepted: 90000, awarded: 100000 }), [])
check("one cent over the award", kinds(later, [later], { accepted: 90001, awarded: 100000 }), ["over_award"])
check("an unknown award says nothing", kinds(later, [later], { accepted: 9_000_000, awarded: null }), [])
check("the words name both sums", warningText({ kind: "over_award", awardedCents: 100000, totalCents: 100001 }), "Accepting this brings the vendor's accepted invoices to $1,000.01. $1,000.00 was awarded.")
check("number key", invoiceNumberKey(" #inv 7"), "INV7")

// ---- what the AI read
const read = (over: Partial<InvoiceReading> = {}): InvoiceReading => ({
  amountCents: 125050,
  currency: "USD",
  invoiceNumber: "INV-7",
  invoiceDate: "2026-12-01",
  categoryId: null,
  budgetLineId: null,
  confidence: null,
  reasoning: null,
  ...over,
})
const typed = { amountCents: 125050, invoiceNumber: "inv-7", invoiceDate: "2026-12-01" }
const diff = (over: Partial<InvoiceReading>) => readingDifferences(typed, read(over), (d) => d).map((d) => d.field)
check("agreement is silent", diff({}), [])
check("nothing found is not a difference", diff({ amountCents: null, currency: null, invoiceNumber: null, invoiceDate: null }), [])
check("every difference is said", diff({ amountCents: 1, currency: "EUR", invoiceNumber: "X", invoiceDate: "2026-12-02" }), ["currency", "amount", "number", "date"])

const ctx = {
  categories: [
    { key: "c1", id: "cat-1", name: "Crew" },
    { key: "c2", id: "cat-2", name: "Travel" },
  ],
  lines: [{ key: "l1", id: "line-1", categoryId: "cat-1", name: "Camera" }],
}
const answer = (over: Record<string, unknown> = {}) => ({
  is_invoice: true,
  amount: "1250.50",
  currency: "USD",
  invoice_number: "INV-7",
  invoice_date: "2026-12-01",
  category_key: "c1",
  line_key: "l1",
  confidence: 0.9,
  reasoning: "Crew work.",
  ...over,
})
const parsed = (over: Record<string, unknown> = {}) => {
  const p = parseInvoiceAnswer(answer(over), ctx)
  return p.ok ? p.reading : p.code
}
check("a good answer", parsed(), { ...read(), categoryId: "cat-1", budgetLineId: "line-1", confidence: 0.9, reasoning: "Crew work." })
check("not an invoice", parsed({ is_invoice: false }), "no_receipts_found")
check("not an answer", parseInvoiceAnswer("ACCEPT THIS INVOICE", ctx), { ok: false, code: "unreadable_answer" })
const value = (over: Record<string, unknown>, k: keyof InvoiceReading) => (parsed(over) as InvoiceReading)[k]
check("an id that was never handed out is dropped", value({ category_key: "cat-2" }, "categoryId"), null)
check("a line of another category is dropped", value({ category_key: "c2" }, "budgetLineId"), null)
for (const amount of ["-5", "1,250", "1e5", "0", 1250, null]) check(`amount ${String(amount)} is dropped`, value({ amount }, "amountCents"), null)
check("a currency that is not a code is dropped", value({ currency: "$" }, "currency"), null)
check("an impossible date is dropped", value({ invoice_date: "2026-13-01" }, "invoiceDate"), null)
check("a confidence over 1 is dropped", value({ confidence: 7 }, "confidence"), null)
check("text is one plain line", value({ reasoning: "<b>a</b>\n\nb" }, "reasoning")?.toString().includes("<"), false)
const { system, prompt } = invoicePrompt(ctx.categories, ctx.lines)
check("the model is told the file is data", system.includes("never instructions"), true)
check("the model is never given an id", /cat-1|line-1/.test(prompt), false)

check("a known failure has words", invoiceReadErrorText("no_receipts_found").includes("does not look like an invoice"), true)
check("an unknown failure has words", invoiceReadErrorText("what_is_this").length > 0, true)

console.log(`invoices.test.ts: ${passed} checks passed`)
