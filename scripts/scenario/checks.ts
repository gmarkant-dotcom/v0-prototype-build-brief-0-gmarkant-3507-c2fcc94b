/** Small helpers the scenario's expectations and checks are written with. */
import type { Actor, ApiResult } from "./actors"

export type CheckStatus = "PASS" | "FAIL" | "NOT RUN" | "INFO"

export type CheckResult = {
  id: string
  stage: string
  title: string
  status: CheckStatus
  detail: string
  /** Set when a failure is a known defect: the finding id and where it is written up. */
  knownBug?: string
}

export function pass(detail = ""): Pick<CheckResult, "status" | "detail"> {
  return { status: "PASS", detail }
}
export function fail(detail: string): Pick<CheckResult, "status" | "detail"> {
  return { status: "FAIL", detail }
}
export function notRun(detail: string): Pick<CheckResult, "status" | "detail"> {
  return { status: "NOT RUN", detail }
}
export function info(detail: string): Pick<CheckResult, "status" | "detail"> {
  return { status: "INFO", detail }
}

/** Rows this actor's own session can read with the given equality filters. */
export async function visibleRows(actor: Actor, table: string, filters: Record<string, string>, columns = "*"): Promise<{ rows: any[]; error: string | null }> {
  let q = actor.db.from(table).select(columns)
  for (const [c, v] of Object.entries(filters)) q = q.eq(c, v)
  const { data, error } = await q.limit(50)
  return { rows: (data as any[]) ?? [], error: error ? `${error.code ?? ""} ${error.message}`.trim() : null }
}

/** PASS when the actor reads nothing. A permission error also counts as nothing. */
export async function expectNothingVisible(actor: Actor, table: string, filters: Record<string, string>): Promise<Pick<CheckResult, "status" | "detail">> {
  const { rows, error } = await visibleRows(actor, table, filters, "*")
  if (rows.length === 0) return pass(error ? `refused (${error})` : "0 rows")
  return fail(`${actor.label} read ${rows.length} row(s) of ${table} where ${JSON.stringify(filters)}`)
}

export function statusIs(res: ApiResult, allowed: number[]): boolean {
  return allowed.includes(res.status)
}

/** Case-insensitive search for any needle in a body. Returns the needles found. */
export function containsAny(haystack: string, needles: readonly string[]): string[] {
  const h = haystack.toLowerCase()
  return needles.filter((n) => n && h.includes(n.toLowerCase()))
}
