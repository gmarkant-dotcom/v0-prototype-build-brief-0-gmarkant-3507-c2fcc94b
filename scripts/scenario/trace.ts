/**
 * THE TRACE. Before and after every stage, read (service role, read-only) every table a stage can
 * write, scoped to this run's own organizations, users and projects. Diff the two readings, then
 * ask each actor's own signed-in client whether it can see each new or changed row.
 *
 * TABLES is also the clean command's list: clean walks it in reverse.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Actor } from "./actors"
import { isMissingTableOrFunction } from "../../lib/server/db-missing"

export type RunScope = {
  orgIds: string[]
  userIds: string[]
  projectIds: string[]
  /** Ids learned from earlier tables in this same reading, keyed by table name. */
  found: Record<string, string[]>
}

export type TableSpec = {
  table: string
  /** Column used for the row key; a list for composite keys. */
  key: string | string[]
  /** Which recorded ids this table is scoped by. Null means "skip, nothing to scope by yet". */
  scope: (s: RunScope) => { column: string; values: string[] } | null
  /** A table that must be read first, because this one is scoped by the ids found there. */
  after?: string
  /** Plain-language note printed with the table. */
  about: string
}

const byOrg = (column: string) => (s: RunScope) => (s.orgIds.length ? { column, values: s.orgIds } : null)
const byProject = (s: RunScope) => (s.projectIds.length ? { column: "project_id", values: s.projectIds } : null)
const byFound = (column: string, table: string) => (s: RunScope) =>
  s.found[table]?.length ? { column, values: s.found[table] } : null

/** Parents before children. */
export const TABLES: TableSpec[] = [
  { table: "organizations", key: "id", scope: byOrg("id"), about: "companies" },
  { table: "org_members", key: ["org_id", "user_id"], scope: byOrg("org_id"), about: "who belongs to which company" },
  { table: "profiles", key: "id", scope: (s) => (s.userIds.length ? { column: "id", values: s.userIds } : null), about: "people" },
  { table: "org_invitations", key: "id", scope: byOrg("org_id"), about: "colleague invitations" },
  { table: "usage_tracking", key: "id", scope: byOrg("org_id"), about: "monthly quota counters" },
  // The tags stand before the partnerships so that clean, walking backwards, removes the partnerships
  // first: that clears the assignments, and a tag still in use cannot be deleted (migration 125).
  { table: "vendor_expertise_tags", key: "id", scope: byOrg("lead_org_id"), about: "agency-only expertise vocabulary" },
  { table: "partnerships", key: "id", scope: byOrg("lead_org_id"), about: "agency and vendor relationships" },
  { table: "partner_access_requests", key: "id", scope: byOrg("vendor_org_id"), about: "a vendor asking to join an agency's network" },
  { table: "vendor_expertise_assignments", key: ["partnership_id", "tag_id"], scope: byOrg("lead_org_id"), about: "agency-only expertise on a vendor" },
  { table: "partnership_owners", key: "id", scope: byFound("partnership_id", "partnerships"), after: "partnerships", about: "which colleague owns a vendor relationship" },
  { table: "partnership_private_notes", key: "partnership_id", scope: byOrg("lead_org_id"), about: "agency-only notes on a vendor" },
  { table: "partnership_private_reliability", key: "partnership_id", scope: byOrg("lead_org_id"), about: "agency-only reliability summary" },
  { table: "clients", key: "id", scope: byOrg("org_id"), about: "client profiles" },
  { table: "projects", key: "id", scope: byOrg("org_id"), about: "projects" },
  { table: "project_leads", key: "id", scope: byProject, about: "project point person" },
  { table: "budget_template_categories", key: "id", scope: byOrg("org_id"), about: "agency budget template" },
  { table: "budget_project_categories", key: "id", scope: byProject, about: "project budget categories" },
  { table: "budget_lines", key: "id", scope: byProject, about: "project budget lines" },
  { table: "budget_category_merges", key: "id", scope: byProject, about: "budget category merge history" },
  { table: "source_documents", key: "id", scope: byProject, about: "budget receipts and invoices" },
  { table: "budget_document_ingests", key: "document_id", scope: byProject, about: "receipt reading progress" },
  { table: "ledger_entries", key: "id", scope: byProject, about: "actual spend" },
  { table: "rfp_records", key: "id", scope: byOrg("lead_org_id"), about: "agency's full RFP copy" },
  { table: "rfp_record_lines", key: "id", scope: byFound("rfp_id", "rfp_records"), after: "rfp_records", about: "agency's RFP scope lines" },
  { table: "rfp_magic_tokens", key: "id", scope: byOrg("org_id"), about: "magic-link invitations" },
  { table: "partner_rfp_inbox", key: "id", scope: byOrg("lead_org_id"), about: "vendor's copy of the RFP" },
  { table: "partner_rfp_responses", key: "id", scope: byOrg("lead_org_id"), about: "bids" },
  { table: "partner_rfp_response_private", key: "response_id", scope: byOrg("lead_org_id"), about: "agency-only bid scores and summaries" },
  { table: "partner_rfp_response_versions", key: "id", scope: byOrg("lead_org_id"), about: "bid version history" },
  { table: "bid_scoring_criteria", key: "id", scope: byOrg("org_id"), about: "agency scoring criteria" },
  { table: "bid_scoring_templates", key: "id", scope: byOrg("org_id"), about: "agency scoring templates" },
  { table: "bid_evaluations", key: "id", scope: byOrg("org_id"), about: "agency bid evaluations" },
  { table: "bid_evaluation_scores", key: "id", scope: byFound("evaluation_id", "bid_evaluations"), after: "bid_evaluations", about: "scores inside an evaluation" },
  { table: "bid_decompositions", key: "id", scope: byOrg("org_id"), about: "agency bid breakdowns" },
  { table: "bid_comparisons", key: "id", scope: byOrg("org_id"), about: "agency bid comparisons" },
  { table: "msa_agreements", key: "id", scope: byOrg("org_id"), about: "master service agreements" },
  { table: "client_cash_flow", key: "id", scope: byOrg("org_id"), about: "expected client payments" },
  { table: "agency_library_documents", key: "id", scope: byOrg("org_id"), about: "agency document library" },
  { table: "project_assignments", key: "id", scope: byProject, about: "awarded work" },
  { table: "assignment_agreements", key: "id", scope: byFound("assignment_id", "project_assignments"), after: "project_assignments", about: "NDA and SOW per assignment" },
  { table: "payment_milestones", key: "id", scope: byProject, about: "payment schedule" },
  { table: "payment_milestone_receipts", key: "milestone_id", scope: byFound("milestone_id", "payment_milestones"), after: "payment_milestones", about: "vendor's payment confirmations (128)" },
  // Before their documents, milestones and partnerships when clean walks backwards (129).
  { table: "vendor_invoices", key: "id", scope: byProject, about: "vendor invoices" },
  { table: "vendor_invoice_readings", key: "invoice_id", scope: byFound("invoice_id", "vendor_invoices"), after: "vendor_invoices", about: "what the AI read on a vendor invoice, agency only" },
  { table: "onboarding_packages", key: "id", scope: byProject, about: "onboarding sent to a vendor" },
  { table: "onboarding_package_documents", key: "id", scope: byFound("package_id", "onboarding_packages"), after: "onboarding_packages", about: "documents in an onboarding package" },
  { table: "project_documents", key: "id", scope: byProject, about: "uploaded project files (row; the file is in Blob)" },
  { table: "project_messages", key: "id", scope: byProject, about: "project messages" },
  { table: "partner_status_updates", key: "id", scope: byProject, about: "vendor delivery status" },
  { table: "delivery_reviews", key: "id", scope: byProject, about: "agency delivery reviews" },
  { table: "delivery_review_private", key: "review_id", scope: byOrg("org_id"), about: "agency-only review notes" },
  { table: "delivery_review_scores", key: "id", scope: byFound("review_id", "delivery_reviews"), after: "delivery_reviews", about: "scores inside a delivery review" },
  { table: "milestone_events", key: "id", scope: byOrg("org_id"), about: "activity feed events" },
  { table: "notifications", key: "id", scope: (s) => (s.userIds.length ? { column: "user_id", values: s.userIds } : null), about: "in-app notifications" },
]

export type Row = Record<string, unknown>
export type TableReading = { rows: Map<string, Row>; error: string | null }
export type Reading = Map<string, TableReading>

export function rowKey(spec: TableSpec, row: Row): string {
  const cols = Array.isArray(spec.key) ? spec.key : [spec.key]
  return cols.map((c) => String(row[c] ?? "")).join("|")
}

/**
 * One service-role reading of every table, scoped to this run. Read-only. Tables are read together,
 * in as many rounds as their `after` links need (two today).
 */
export async function readAll(service: SupabaseClient, base: Omit<RunScope, "found">): Promise<Reading> {
  const scope: RunScope = { ...base, found: {} }
  const done = new Map<string, TableReading>()
  const readOne = async (spec: TableSpec): Promise<void> => {
    const s = spec.scope(scope)
    if (!s) {
      done.set(spec.table, { rows: new Map(), error: null })
      return
    }
    const { data, error } = await service.from(spec.table).select("*").in(s.column, s.values).limit(5000)
    const rows = new Map<string, Row>()
    for (const r of (data as Row[] | null) ?? []) rows.set(rowKey(spec, r), r)
    // A table whose migration is not on this database yet holds nothing; that is not a read error.
    done.set(spec.table, { rows, error: error && !isMissingTableOrFunction(error) ? `${error.code ?? ""} ${error.message}`.trim() : null })
    if (typeof spec.key === "string") scope.found[spec.table] = [...rows.keys()]
  }
  let left = [...TABLES]
  while (left.length) {
    const ready = left.filter((t) => !t.after || done.has(t.after))
    if (!ready.length) throw new Error(`trace: no table can be read next (${left.map((t) => t.table).join(", ")})`)
    await Promise.all(ready.map(readOne))
    left = left.filter((t) => !done.has(t.table))
  }
  return new Map(TABLES.map((t) => [t.table, done.get(t.table)!]))
}

export type TableDiff = {
  table: string
  about: string
  added: Row[]
  updated: { before: Row; after: Row; columns: string[] }[]
  removed: Row[]
  error: string | null
}

export function diffReadings(before: Reading, after: Reading): TableDiff[] {
  const out: TableDiff[] = []
  for (const spec of TABLES) {
    const b = before.get(spec.table)?.rows ?? new Map()
    const a = after.get(spec.table)
    const rowsAfter = a?.rows ?? new Map()
    const added: Row[] = []
    const updated: TableDiff["updated"] = []
    const removed: Row[] = []
    for (const [k, row] of rowsAfter) {
      const prev = b.get(k)
      if (!prev) {
        added.push(row)
        continue
      }
      const columns = Object.keys(row).filter((c) => JSON.stringify(row[c]) !== JSON.stringify(prev[c]))
      if (columns.length) updated.push({ before: prev, after: row, columns })
    }
    for (const [k, row] of b) if (!rowsAfter.has(k)) removed.push(row)
    if (added.length || updated.length || removed.length || a?.error) {
      out.push({ table: spec.table, about: spec.about, added, updated, removed, error: a?.error ?? null })
    }
  }
  return out
}

/** Can this actor's own session read this exact row? */
export async function canSee(actor: Actor, spec: TableSpec, row: Row): Promise<boolean | "error"> {
  const cols = Array.isArray(spec.key) ? spec.key : [spec.key]
  let q = actor.db.from(spec.table).select(cols.join(","))
  for (const c of cols) q = q.eq(c, row[c] as string)
  const { data, error } = await q.limit(1)
  if (error) return error.code === "42501" ? false : "error"
  return Array.isArray(data) && data.length > 0
}

export function specFor(table: string): TableSpec {
  const spec = TABLES.find((t) => t.table === table)
  if (!spec) throw new Error(`No trace spec for ${table}`)
  return spec
}

/** Prints a stage's diff in plain language, with who can see each row. */
export async function printDiff(stage: string, diffs: TableDiff[], actors: Actor[], maxRowsPerTable = 6): Promise<string[]> {
  const lines: string[] = []
  lines.push(``, `=== TRACE after stage "${stage}" ===`)
  if (diffs.length === 0) lines.push("  no rows added or changed")
  for (const d of diffs) {
    const spec = specFor(d.table)
    lines.push(`  ${d.table} (${d.about}): ${d.added.length} added, ${d.updated.length} updated, ${d.removed.length} removed${d.error ? `, READ ERROR ${d.error}` : ""}`)
    const sample = [
      ...d.added.map((r) => ({ kind: "added", row: r, cols: [] as string[] })),
      ...d.updated.map((u) => ({ kind: "updated", row: u.after, cols: u.columns })),
    ].slice(0, maxRowsPerTable)
    const visibility = await Promise.all(sample.map((s) => Promise.all(actors.map((a) => canSee(a, spec, s.row)))))
    for (const [n, s] of sample.entries()) {
      const seen = actors.map((a, i) => {
        const v = visibility[n][i]
        return `${a.key}:${v === "error" ? "?" : v ? "yes" : "no"}`
      })
      const what = s.kind === "updated" ? ` changed [${s.cols.join(", ")}]` : ""
      lines.push(`    ${s.kind} ${rowKey(spec, s.row).slice(0, 36)}${what}  visible to ${seen.join(" ")}`)
    }
    const more = d.added.length + d.updated.length - sample.length
    if (more > 0) lines.push(`    (${more} more not shown)`)
  }
  for (const l of lines) console.log(l)
  return lines
}
