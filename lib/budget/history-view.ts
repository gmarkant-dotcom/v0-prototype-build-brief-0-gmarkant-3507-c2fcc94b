/**
 * THE MONEY HISTORY IN WORDS (migration 131). The database writes one row for each change of a ledger
 * entry, a budget line, a payment, a payment confirmation or a vendor invoice, with the changed fields
 * before and after. This turns a row into what a person reads. No record's id is ever shown.
 */
import { formatCents, toCentsFromApi } from "./money"

export type HistoryKind = "ledger_entry" | "budget_line" | "payment_milestone" | "payment_confirmation" | "vendor_invoice"
export type HistoryFields = Record<string, unknown> | null

export type HistoryRow = {
  id: number
  kind: HistoryKind
  record_id: string
  action: "added" | "changed" | "deleted"
  actor_id: string | null
  actor_side: "agency" | "vendor" | "ligament"
  happened_at: string
  before: HistoryFields
  after: HistoryFields
}

export type HistoryItem = { id: number; at: string; who: string; what: string; removed: boolean; changes: { label: string; from: string | null; to: string | null }[] }

const KIND: Record<HistoryKind, string> = {
  ledger_entry: "Ledger entry",
  budget_line: "Budget line",
  payment_milestone: "Payment",
  payment_confirmation: "Payment confirmation",
  vendor_invoice: "Vendor invoice",
}
const ACTION = { added: "added", changed: "changed", deleted: "removed" } as const

type Shape = "money" | "text" | "date" | "yes"
/** The fields worth a line, in the order they are shown. "yes": only that it is set matters. */
const FIELDS: [name: string, label: string, shape: Shape][] = [
  ["amount", "Amount", "money"],
  ["estimate", "Estimate", "money"],
  ["confirmed_amount", "Amount confirmed", "money"],
  ["currency", "Currency", "text"],
  ["confirmed_currency", "Currency confirmed", "text"],
  ["quantity", "Quantity", "text"],
  ["unit_rate", "Rate", "money"],
  ["multiplier", "Multiplier", "text"],
  ["name", "Name", "text"],
  ["title", "Title", "text"],
  ["payee_name", "Paid to", "text"],
  ["invoice_number", "Invoice number", "text"],
  ["entry_date", "Date", "date"],
  ["invoice_date", "Invoice date", "date"],
  ["due_date", "Due", "date"],
  ["status", "Status", "text"],
  ["review_state", "Review", "text"],
  ["fee_or_cost", "Fee or cost", "text"],
  ["void_reason", "Reason for voiding", "text"],
  ["return_reason", "Reason for returning", "text"],
  ["voided_at", "Voided", "yes"],
  ["archived_at", "Archived", "yes"],
  ["paid_at", "Marked paid", "yes"],
]
/** Shown as "changed": the value is another record's id. */
const LINKS: [name: string, label: string][] = [
  ["category_id", "Category"],
  ["budget_line_id", "Budget line"],
  ["partnership_id", "Vendor"],
]

function show(value: unknown, shape: Shape): string | null {
  if (value === undefined || value === null || value === "") return shape === "yes" ? "no" : null
  if (shape === "yes") return "yes"
  if (shape === "money") return formatCents(toCentsFromApi(value))
  if (shape === "date") return String(value).slice(0, 10)
  return String(value).replaceAll("_", " ")
}

/** What the record is called, from a row that holds it whole. */
export function recordName(kind: HistoryKind, fields: HistoryFields): string | null {
  const key = { ledger_entry: "payee_name", budget_line: "name", payment_milestone: "title", payment_confirmation: "title", vendor_invoice: "invoice_number" }[kind]
  const value = fields?.[key]
  return typeof value === "string" && value.trim() ? value.trim() : null
}

export function historyItem(row: HistoryRow, names: { record: string | null; person: string | null }): HistoryItem {
  const before = row.before ?? {}
  const after = row.after ?? {}
  const changes: HistoryItem["changes"] = []
  for (const [name, label, shape] of FIELDS) {
    if (!(name in before) && !(name in after)) continue
    const from = row.action === "added" ? null : show(before[name], shape)
    const to = row.action === "deleted" ? null : show(after[name], shape)
    if (from !== to) changes.push({ label, from, to })
  }
  if (row.action === "changed") {
    for (const [name, label] of LINKS) if (name in before || name in after) changes.push({ label, from: null, to: "changed" })
    if (changes.length === 0) changes.push({ label: "Other details", from: null, to: "changed" })
  }
  const person = names.person?.trim()
  const side = row.actor_side === "ligament" ? "Ligament" : row.actor_side === "vendor" ? "the vendor" : "your agency"
  return {
    id: row.id,
    at: row.happened_at,
    who: row.actor_side === "ligament" ? "Ligament" : person ? `${person}, ${side}` : `Somebody at ${side}`,
    what: `${KIND[row.kind]}${names.record ? ` "${names.record}"` : ""} ${ACTION[row.action]}`,
    removed: row.action === "deleted",
    changes,
  }
}
