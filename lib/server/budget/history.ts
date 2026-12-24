import type { SupabaseClient } from "@supabase/supabase-js"
import { historyItem, recordName, type HistoryItem, type HistoryKind, type HistoryRow } from "@/lib/budget/history-view"
import { fail, fromDbError, ok, type BudgetResult } from "./result"
import type { AgencyProject } from "./scope"

/**
 * THE MONEY HISTORY OF ONE PROJECT (131). Read with the caller's own session: the database shows it to
 * members of the paid agency that owns the project and to nobody else. Written by the database only.
 *
 * Before 131 the table is missing and the result is `disabled`, as for the rest of the budget.
 */
const PAGE = 50
/** Where each kind's current name is. */
const NAMED: Record<Exclude<HistoryKind, "payment_confirmation">, [table: string, column: string]> = {
  ledger_entry: ["ledger_entries", "payee_name"],
  budget_line: ["budget_lines", "name"],
  payment_milestone: ["payment_milestones", "title"],
  vendor_invoice: ["vendor_invoices", "invoice_number"],
}

export type MoneyHistoryPage = { items: HistoryItem[]; nextBefore: number | null }

export async function listMoneyHistory(client: SupabaseClient, project: AgencyProject, before: number | null): Promise<BudgetResult<MoneyHistoryPage>> {
  if (before !== null && (!Number.isSafeInteger(before) || before < 1)) return fail("invalid", "That page does not exist.")
  let query = client
    .from("money_history")
    .select("id, kind, record_id, action, actor_id, actor_side, happened_at, before, after")
    .eq("org_id", project.orgId)
    .eq("project_id", project.projectId)
    .order("id", { ascending: false })
    .limit(PAGE + 1)
  if (before !== null) query = query.lt("id", before)
  const { data, error } = await query
  if (error) return fromDbError(error)

  const all = (data ?? []) as unknown as HistoryRow[]
  const rows = all.slice(0, PAGE)

  // Names make it readable. A name that cannot be read is left out; the row is still shown.
  const records = new Map<string, string>()
  for (const r of rows) {
    const name = recordName(r.kind, r.after) ?? recordName(r.kind, r.before)
    if (name && !records.has(r.record_id)) records.set(r.record_id, name)
  }
  const people = new Map<string, string>()
  const ids = (kinds: HistoryKind[]) => [...new Set(rows.filter((r) => kinds.includes(r.kind) && !records.has(r.record_id)).map((r) => r.record_id))]
  await Promise.all([
    ...(Object.keys(NAMED) as (keyof typeof NAMED)[]).map(async (kind) => {
      // A confirmation is named after its payment.
      const wanted = ids(kind === "payment_milestone" ? [kind, "payment_confirmation"] : [kind])
      if (wanted.length === 0) return
      const [table, column] = NAMED[kind]
      const { data: found } = await client.from(table).select(`id, ${column}`).in("id", wanted)
      for (const f of (found ?? []) as unknown as Record<string, unknown>[]) {
        const name = recordName(kind, f)
        if (name) records.set(String(f.id), name)
      }
    }),
    (async () => {
      const wanted = [...new Set(rows.map((r) => r.actor_id).filter((id): id is string => Boolean(id)))]
      if (wanted.length === 0) return
      const { data: found } = await client.from("profiles").select("id, full_name").in("id", wanted)
      for (const p of (found ?? []) as { id: string; full_name: string | null }[]) if (p.full_name) people.set(p.id, p.full_name)
    })(),
  ])

  return ok({
    items: rows.map((r) => historyItem(r, { record: records.get(r.record_id) ?? null, person: r.actor_id ? (people.get(r.actor_id) ?? null) : null })),
    nextBefore: all.length > PAGE ? rows[rows.length - 1].id : null,
  })
}
