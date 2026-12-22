/**
 * THE CENSUS. Reads every row of every public table (service role, read-only) plus the accounts and,
 * when a staging Blob store is configured, the files. The table list comes from the database's own
 * API description, never from a list in this repository, so a table the tool does not know about is
 * counted too.
 *
 *   pnpm scenario:count              prints the row count of every table that holds anything
 *   pnpm scenario:clean              takes a census before and after, and proves with it that
 *                                      1. every row that went away belonged to the run,
 *                                      2. every other row is still there, unchanged,
 *                                      3. no row that is left mentions the run.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { createClient } from "@supabase/supabase-js"
import { list } from "@vercel/blob"
import { loadConfig, type ScenarioConfig } from "./config"
import { preflight } from "./runner"

/** Every row as canonical text, by table. `auth.users` and `(files)` stand beside the tables. */
export type Census = Map<string, string[]>

const PAGE = 1000

/** Same object, same text, whatever order the keys arrive in. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

type ApiDescription = {
  paths?: Record<string, unknown>
  definitions?: Record<string, { properties?: Record<string, { description?: string }> }>
}

/** Table names and their primary key columns, from the database's API description. */
export function tablesFromDescription(spec: ApiDescription): { table: string; order: string[] }[] {
  return Object.keys(spec.paths ?? {})
    .map((p) => p.replace(/^\//, ""))
    .filter((p) => p && !p.startsWith("rpc/"))
    .sort()
    .map((table) => {
      const props = spec.definitions?.[table]?.properties ?? {}
      const keys = Object.keys(props).filter((c) => /<pk\/>/.test(props[c].description ?? ""))
      return { table, order: keys.length ? keys : Object.keys(props).slice(0, 1) }
    })
}

async function readTable(service: SupabaseClient, table: string, order: string[]): Promise<string[]> {
  const rows: string[] = []
  for (let from = 0; ; from += PAGE) {
    let q = service.from(table).select("*")
    for (const c of order) q = q.order(c)
    const { data, error } = await q.range(from, from + PAGE - 1)
    if (error) throw new Error(`census could not read ${table}: ${error.code ?? ""} ${error.message}`)
    const page = (data as unknown[]) ?? []
    rows.push(...page.map(canonical))
    if (page.length < PAGE) return rows
  }
}

async function readUsers(service: SupabaseClient): Promise<string[]> {
  const out: string[] = []
  for (let page = 1; ; page++) {
    const { data, error } = await service.auth.admin.listUsers({ page, perPage: PAGE })
    if (error) throw new Error(`census could not list accounts: ${error.message}`)
    // Id and address only: sign-in times move by themselves and prove nothing.
    out.push(...data.users.map((u) => canonical({ id: u.id, email: u.email ?? null })))
    if (data.users.length < PAGE) return out
  }
}

async function readFiles(token: string): Promise<string[]> {
  const out: string[] = []
  let cursor: string | undefined
  do {
    const page = await list({ token, cursor, limit: 1000 })
    out.push(...page.blobs.map((b) => canonical({ pathname: b.pathname, url: b.url })))
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor)
  return out
}

export async function takeCensus(service: SupabaseClient, cfg: ScenarioConfig): Promise<Census> {
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/`, {
    headers: { apikey: cfg.serviceRoleKey!, Authorization: `Bearer ${cfg.serviceRoleKey}`, Accept: "application/openapi+json" },
  })
  if (!res.ok) throw new Error(`census could not read the table list: HTTP ${res.status}`)
  const tables = tablesFromDescription((await res.json()) as ApiDescription)
  if (tables.length === 0) throw new Error("census found no tables: the API description is empty")

  const census: Census = new Map()
  // Eight at a time: quick, and light on a small staging database.
  for (let i = 0; i < tables.length; i += 8) {
    const batch = tables.slice(i, i + 8)
    const read = await Promise.all(batch.map((t) => readTable(service, t.table, t.order)))
    batch.forEach((t, n) => census.set(t.table, read[n]))
  }
  census.set("auth.users", await readUsers(service))
  if (cfg.blobToken) census.set("(files)", await readFiles(cfg.blobToken))
  return census
}

export function censusTotal(c: Census): number {
  return [...c.values()].reduce((n, rows) => n + rows.length, 0)
}

export type CensusProof = {
  removed: { table: string; before: number; after: number; removed: number }[]
  problems: string[]
  untouched: number
}

/**
 * Compares two censuses. `runIds` is every id the run recorded, plus the run id itself, which is
 * inside every address and project name the run made.
 */
export function proveClean(before: Census, after: Census, runIds: readonly string[]): CensusProof {
  const needles = runIds.filter((s) => s.length >= 12)
  const mentionsRun = (row: string) => needles.some((n) => row.includes(n))
  const removed: CensusProof["removed"] = []
  const problems: string[] = []
  let untouched = 0
  for (const table of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(table) ?? []
    const a = after.get(table) ?? []
    const left = new Set(a)
    const was = new Set(b)
    const gone = b.filter((r) => !left.has(r))
    const arrived = a.filter((r) => !was.has(r))
    const foreign = gone.filter((r) => !mentionsRun(r))
    const residue = a.filter(mentionsRun)
    if (foreign.length) problems.push(`${table}: ${foreign.length} row(s) that do not belong to this run were removed or changed`)
    if (arrived.length) problems.push(`${table}: ${arrived.length} row(s) appeared or changed during the clean`)
    if (residue.length) problems.push(`${table}: ${residue.length} row(s) left behind that mention this run`)
    if (b.length !== a.length) removed.push({ table, before: b.length, after: a.length, removed: b.length - a.length })
    untouched += a.filter((r) => was.has(r)).length
  }
  return { removed, problems, untouched }
}

/** `pnpm scenario:count`. */
export async function printCounts(): Promise<void> {
  const cfg = loadConfig()
  const pre = preflight(cfg, { forClean: true })
  const service = createClient(cfg.supabaseUrl!, cfg.serviceRoleKey!, { auth: { persistSession: false, autoRefreshToken: false } })
  const c = await takeCensus(service, cfg)
  console.log(`census of Supabase project ${pre.ref}: ${[...c.keys()].filter((t) => t !== "auth.users" && t !== "(files)").length} tables, ${censusTotal(c)} rows in all`)
  for (const [table, rows] of c) if (rows.length) console.log(`  ${table}: ${rows.length}`)
  if (!cfg.blobToken) console.log("  (files): not read, no staging Blob store is configured")
}
