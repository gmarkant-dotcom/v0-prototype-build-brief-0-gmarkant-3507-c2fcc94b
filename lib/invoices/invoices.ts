import { formatCents, parseMoneyToCents } from "@/lib/budget/money"
import { INGEST_ERROR_TEXT, MAX_PDF_PAGES, type IngestErrorCode } from "@/lib/budget/feeder/constants"
import { isCalendarDate, plainText } from "@/lib/budget/feeder/extraction"

/**
 * VENDOR INVOICES (migration 129). The rules both sides of the screen and the server share. Nothing
 * here reads or writes: the database decides who may do what.
 *
 * THE VENDOR'S CLAIM is what the vendor typed. It never changes after it is sent. What the AI read is a
 * suggestion for the agency, kept apart, and only the agency ever sees it.
 */

export const INVOICE_STATUSES = ["submitted", "accepted", "returned", "withdrawn"] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  submitted: "Waiting for review",
  accepted: "Accepted",
  returned: "Returned",
  withdrawn: "Withdrawn",
}

export const INVOICES_NOT_ENABLED = "Sending invoices is not switched on yet."

/** 129: vendor_invoices and submit_vendor_invoice(). The two must change together. */
export const MAX_INVOICE_NUMBER = 60
export const MAX_INVOICE_NOTE = 1000
export const MAX_RETURN_REASON = 1000

/** US dollars only, as the feeder does today. */
export const formatInvoiceAmount = (cents: number) => `$${formatCents(cents)}`

/** Where each side sees its invoices: the page, and on it the section (lib/use-show-section.ts). */
export const agencyInvoicePath = (projectId: string) => `/agency/budgeting/${encodeURIComponent(projectId)}?tab=documents&show=invoices`
export const vendorInvoicePath = (projectId: string) => `/partner/projects/${encodeURIComponent(projectId)}?show=invoices`

export type InvoiceClaim = { amountCents: number; invoiceNumber: string; invoiceDate: string; note: string | null }
export type InvoiceField = "amount" | "invoiceNumber" | "invoiceDate" | "note"
export type ClaimCheck = { ok: true; claim: InvoiceClaim } | { ok: false; field: InvoiceField; message: string }

/** What the vendor typed, checked. The same check runs in the form and in the route. */
export function checkClaim(input: { amount: unknown; invoiceNumber: unknown; invoiceDate: unknown; note?: unknown }, today = new Date()): ClaimCheck {
  const refuse = (field: InvoiceField, message: string): ClaimCheck => ({ ok: false, field, message })
  const money = parseMoneyToCents(typeof input.amount === "string" ? input.amount : "")
  if (!money.ok) return refuse("amount", "Enter the invoice amount, for example 1,250.00.")
  if (money.cents <= 0) return refuse("amount", "The amount must be more than zero.")

  const rawNumber = typeof input.invoiceNumber === "string" ? input.invoiceNumber : ""
  const invoiceNumber = rawNumber.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()
  if (!invoiceNumber) return refuse("invoiceNumber", "Enter the invoice number.")
  if (invoiceNumber.length > MAX_INVOICE_NUMBER) return refuse("invoiceNumber", `The invoice number can be up to ${MAX_INVOICE_NUMBER} characters.`)

  const invoiceDate = typeof input.invoiceDate === "string" ? input.invoiceDate.trim() : ""
  if (!isCalendarDate(invoiceDate)) return refuse("invoiceDate", "Enter the invoice date.")
  if (invoiceDate < "2000-01-01") return refuse("invoiceDate", "Check the year of the invoice date.")
  if (Date.parse(`${invoiceDate}T00:00:00Z`) > today.getTime() + 365 * 86_400_000) return refuse("invoiceDate", "That date is more than a year away.")

  const note = typeof input.note === "string" ? input.note.replace(/\u0000/g, "").trim() : ""
  if (note.length > MAX_INVOICE_NOTE) return refuse("note", `The note can be up to ${MAX_INVOICE_NOTE} characters.`)
  return { ok: true, claim: { amountCents: money.cents, invoiceNumber, invoiceDate, note: note || null } }
}

// ---------------------------------------------------------------------------------------------
// WARNINGS. For the agency, never a block (rule 7).
// ---------------------------------------------------------------------------------------------

export type InvoiceForWarnings = {
  id: string
  partnershipId: string
  status: InvoiceStatus
  submittedAt: string
  amountCents: number
  invoiceNumber: string
  sha256: string
  correctsInvoiceId: string | null
}

export type InvoiceWarning =
  | { kind: "same_file"; otherInvoiceNumber: string }
  | { kind: "same_number"; otherStatus: InvoiceStatus }
  | { kind: "same_file_uploaded_by_agency" }
  | { kind: "over_award"; awardedCents: number; totalCents: number }

export const invoiceNumberKey = (n: string) => n.toUpperCase().replace(/[\s#]+/g, "")

/** The invoice, the one it corrects, the one that one corrects, and so on. */
function ownChain(invoice: InvoiceForWarnings, byId: Map<string, InvoiceForWarnings>): Set<string> {
  const chain = new Set([invoice.id])
  let next = invoice.correctsInvoiceId
  while (next && !chain.has(next)) {
    chain.add(next)
    next = byId.get(next)?.correctsInvoiceId ?? null
  }
  return chain
}

/**
 * What to say about one waiting invoice.
 *   sameVendor     every invoice of this vendor to this agency, on any project.
 *   acceptedCents  what this vendor's accepted invoices on this project add up to, voided entries left out.
 *   awardedCents   what was awarded to it on this project, or null when that is not known.
 * A withdrawn invoice, and one this invoice corrects, is not a duplicate.
 */
export function invoiceWarnings(
  invoice: InvoiceForWarnings,
  ctx: { sameVendor: InvoiceForWarnings[]; agencyFileHashes: ReadonlySet<string>; acceptedCents: number; awardedCents: number | null }
): InvoiceWarning[] {
  const out: InvoiceWarning[] = []
  const chain = ownChain(invoice, new Map(ctx.sameVendor.map((i) => [i.id, i])))
  const before = ctx.sameVendor.filter(
    (i) =>
      i.partnershipId === invoice.partnershipId &&
      !chain.has(i.id) &&
      i.status !== "withdrawn" &&
      (i.submittedAt < invoice.submittedAt || (i.submittedAt === invoice.submittedAt && i.id < invoice.id))
  )
  const file = before.find((i) => i.sha256 === invoice.sha256)
  if (file) out.push({ kind: "same_file", otherInvoiceNumber: file.invoiceNumber })
  const number = before.find((i) => invoiceNumberKey(i.invoiceNumber) === invoiceNumberKey(invoice.invoiceNumber))
  if (number) out.push({ kind: "same_number", otherStatus: number.status })
  if (ctx.agencyFileHashes.has(invoice.sha256)) out.push({ kind: "same_file_uploaded_by_agency" })
  const total = ctx.acceptedCents + invoice.amountCents
  if (ctx.awardedCents !== null && total > ctx.awardedCents) out.push({ kind: "over_award", awardedCents: ctx.awardedCents, totalCents: total })
  return out
}

export function warningText(w: InvoiceWarning): string {
  switch (w.kind) {
    case "same_file":
      return `This vendor already sent this same file, as invoice ${w.otherInvoiceNumber}.`
    case "same_number":
      return `This vendor already sent an invoice with this number. That one is ${INVOICE_STATUS_LABEL[w.otherStatus].toLowerCase()}.`
    case "same_file_uploaded_by_agency":
      return "Your team already uploaded this same file to this project, so it may already be in the ledger."
    case "over_award":
      return `Accepting this brings the vendor's accepted invoices to ${formatInvoiceAmount(w.totalCents)}. ${formatInvoiceAmount(w.awardedCents)} was awarded.`
  }
}

// ---------------------------------------------------------------------------------------------
// THE AI'S READING. A suggestion for the agency.
// ---------------------------------------------------------------------------------------------

export type InvoiceReading = {
  amountCents: number | null
  currency: string | null
  invoiceNumber: string | null
  invoiceDate: string | null
  categoryId: string | null
  budgetLineId: string | null
  confidence: number | null
  reasoning: string | null
}

const READ_ERROR_TEXT: Partial<Record<string, string>> = {
  ai_unavailable: "Reading an invoice is unavailable right now. Try again, or fill it in yourself.",
  unreadable_answer: "The invoice could not be read reliably. Try again, or fill it in yourself.",
  no_receipts_found: "This file does not look like an invoice. Open it and check.",
  too_many_pages: `The file has more than ${MAX_PDF_PAGES} pages, so it was not read. Open it and fill it in yourself.`,
  pages_not_counted: "This PDF is password protected or damaged, so it was not read. Open it and check, or return it.",
  save_failed: "The invoice was read, but the result could not be saved. Try again.",
  interrupted: "The last reading stopped part way. Try again.",
}

/** Why a reading failed, in words for the agency. The codes are the feeder's. */
export const invoiceReadErrorText = (code: string | null): string =>
  READ_ERROR_TEXT[code ?? ""] ?? INGEST_ERROR_TEXT[code as IngestErrorCode] ?? "The invoice could not be read. Try again, or fill it in yourself."

export type ReadingDifference = { field: "amount" | "number" | "date" | "currency"; text: string }

/**
 * Where the file and the vendor's words do not agree. A value the AI did not find is not a difference.
 * `showDate` writes a date the way the page does.
 */
export function readingDifferences(claim: Pick<InvoiceClaim, "amountCents" | "invoiceNumber" | "invoiceDate">, read: InvoiceReading, showDate: (iso: string) => string): ReadingDifference[] {
  const out: ReadingDifference[] = []
  if (read.currency && read.currency !== "USD") {
    out.push({ field: "currency", text: `The file is in ${read.currency}, not US dollars. The vendor's amount is counted as US dollars.` })
  }
  if (read.amountCents !== null && read.amountCents !== claim.amountCents) {
    out.push({ field: "amount", text: `The vendor typed ${formatInvoiceAmount(claim.amountCents)}. The file says ${formatCents(read.amountCents)}.` })
  }
  if (read.invoiceNumber && invoiceNumberKey(read.invoiceNumber) !== invoiceNumberKey(claim.invoiceNumber)) {
    out.push({ field: "number", text: `The vendor typed number ${claim.invoiceNumber}. The file says ${read.invoiceNumber}.` })
  }
  if (read.invoiceDate && read.invoiceDate !== claim.invoiceDate) {
    out.push({ field: "date", text: `The vendor typed ${showDate(claim.invoiceDate)}. The file says ${showDate(read.invoiceDate)}.` })
  }
  return out
}

/** A vendor's text on an agency screen or in an email: one line, no control characters or angle brackets. */
export const oneLine = (s: string, max = 200) => plainText(s, max)
