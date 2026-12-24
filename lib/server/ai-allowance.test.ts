/**
 * Every AI call is counted, and a failed one is not charged. No network, no model.
 * Run with: npx -y tsx lib/server/ai-allowance.test.ts
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import type { SupabaseClient } from "@supabase/supabase-js"
import { getPlanLimits } from "../plan-limits"
import { startAiAnalysis, startOtherAiCall } from "./ai-allowance"

const ORG = "00000000-0000-4000-8000-0000000000a1"
type Session = Parameters<typeof startAiAnalysis>[1]
type Answer = { data?: unknown; error?: { code: string } | null }

/** The person's session: one company, and this month's record. Every write is kept. */
function session(usage: Record<string, unknown> | null) {
  const writes: Record<string, unknown>[] = []
  const from = (table: string) => {
    const rows = table === "usage_tracking" ? (usage ? [usage] : []) : [{ org_id: ORG, id: ORG, active_org_id: ORG, is_lead_agency: true, created_at: "2026-01-01" }]
    const chain: Record<string, unknown> = {
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      single: async () => ({ data: rows[0] ?? null, error: null }),
      upsert: async (row: Record<string, unknown>) => (writes.push(row), { error: null }),
      then: (ok: (a: Answer) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok),
    }
    for (const n of ["select", "eq", "in", "lte", "order", "limit", "is", "not"]) chain[n] = () => chain
    return chain
  }
  return { client: { from } as unknown as Session, writes }
}
/** The server's client, and the work left for the end of the request. */
function server(reserve: Answer) {
  const calls: string[] = []
  const later: (() => Promise<void>)[] = []
  const service = { rpc: async (name: string, args: Record<string, unknown>) => (calls.push(`${name} ${args.p_counts}`), name.startsWith("reserve") ? reserve : { error: null }) }
  return { deps: { service: service as unknown as SupabaseClient, later: (w: () => Promise<void>) => void later.push(w) }, calls, end: async () => { for (const w of later) await w() } }
}
const month = `${new Date().toISOString().slice(0, 7)}-01`
const yes = { data: { allowed: true, month, count: 3, limit: 50, tier: "starter" }, error: null }

async function main() {
  const errors: unknown[] = []
  console.error = (...a: unknown[]) => void errors.push(a)

  // The model answered: counted once, nothing given back, and the person's session wrote nothing.
  const good = server(yes)
  const me = session(null)
  const a = await startAiAnalysis("u", me.client, good.deps)
  assert.equal(a.refused, null)
  await a.used()
  await good.end()
  assert.deepEqual([good.calls, me.writes], [["reserve_ai_analysis true"], []])

  // It failed, or the route was left early: given back.
  const bad = server(yes)
  await startAiAnalysis("u", me.client, bad.deps)
  await bad.end()
  assert.deepEqual(bad.calls, ["reserve_ai_analysis true", "release_ai_analysis true"])

  // Used up: refused with the numbers, and nothing to give back.
  const full = server({ data: { allowed: false, month, count: 50, limit: 50, tier: "starter" }, error: null })
  const refused = await startAiAnalysis("u", me.client, full.deps)
  assert.deepEqual([refused.refused?.allowed, refused.refused?.current, refused.refused?.limit], [false, 50, 50])
  await full.end()
  assert.equal(full.calls.length, 1)

  // The database is there and does not answer: a counted feature stops, the others go on.
  const down = { error: { code: "57014" } }
  await assert.rejects(startAiAnalysis("u", me.client, server(down).deps))
  errors.length = 0
  await (await startOtherAiCall("u", me.client, server(down).deps)).used()
  assert.equal(errors.length, 1)

  // The features nobody counted: counted apart, given back when they fail.
  const other = server(yes)
  await startOtherAiCall("u", me.client, other.deps)
  await other.end()
  assert.deepEqual(other.calls, ["reserve_ai_analysis false", "release_ai_analysis false"])

  // Before 131: the old way, and only an answer adds one.
  const missing = { error: { code: "PGRST202" } }
  const old = session({ month_start: month, ai_analyses_count: 7, plan_tier: "starter", analyses_limit: 50 })
  const before = await startAiAnalysis("u", old.client, server(missing).deps)
  assert.deepEqual([before.refused, old.writes.length], [null, 0])
  await before.used()
  assert.equal(old.writes[0].ai_analyses_count, 8)
  const oldFull = session({ month_start: month, ai_analyses_count: 50, plan_tier: "starter", analyses_limit: 50 })
  assert.equal((await startAiAnalysis("u", oldFull.client, server(missing).deps)).refused?.current, 50)
  await (await startOtherAiCall("u", old.client, server(missing).deps)).used()
  assert.equal(old.writes.length, 1)

  // The numbers in the migration are those of the price page.
  const sql = readFileSync("supabase/migrations/131_confidentiality.sql", "utf8")
  assert.ok(sql.includes(`WHEN 'professional' THEN ${getPlanLimits("professional").analysesLimit} ELSE ${getPlanLimits("starter").analysesLimit} END`))
  assert.equal(getPlanLimits("enterprise").analysesLimit, Infinity)

  // EVERY file that asks a model is a route that counts, or a helper whose every user is one.
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "app", "lib", "components"], { encoding: "utf8" })
    .split("\n").filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts") && existsSync(f))
  const text = new Map(files.map((f) => [f, readFileSync(f, "utf8")]))
  const asks = [...text].filter(([, t]) => /import \{[^}]*\b(generateText|streamText|generateObject|streamObject|embed|embedMany|generateImage)\b[^}]*\} from ['"]ai['"]/.test(t)).map(([f]) => f)
  const todo = [...asks]
  const seen = new Set<string>()
  const routes: string[] = []
  while (todo.length) {
    const f = todo.pop()!
    if (seen.has(f)) continue
    seen.add(f)
    if (f.startsWith("app/api/")) {
      assert.match(text.get(f)!, /await start(AiAnalysis|OtherAiCall)\(/, `${f} asks a model and does not count it`)
      assert.match(text.get(f)!, /\bai\.used\(\)/, `${f} never says that the model answered`)
      routes.push(f)
      continue
    }
    const users = [...text].filter(([, t]) => new RegExp(`import \\{([^}]*)\\} from ['"]@/${f.replace(/\.tsx?$/, "")}['"]`).test(t)).filter(([, t]) => {
      const names = new RegExp(`import \\{([^}]*)\\} from ['"]@/${f.replace(/\.tsx?$/, "")}['"]`).exec(t)![1]
      return /callAnthropicAnalysis|generateAndSaveBidSummary|extractReceipts|readInvoiceFile/.test(names)
    })
    assert.ok(users.length > 0, `${f} asks a model; its users were not found`)
    todo.push(...users.map(([u]) => u))
  }
  assert.ok(routes.length >= 21, `only ${routes.length} routes`)
  for (const [f, t] of text) {
    if (f !== "lib/usage-tracking.ts" && f !== "lib/server/ai-allowance.ts") assert.doesNotMatch(t, /await incrementAiAnalysis\(/, `${f} counts by itself`)
  }
  console.log(`ai-allowance: all passed (${routes.length} routes ask a model, all counted)`)
}
void main().catch((e) => {
  console.log(e)
  process.exit(1)
})
