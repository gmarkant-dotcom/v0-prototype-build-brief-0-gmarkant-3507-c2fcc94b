/**
 * Runs the scenario for `create`, `trace` and `smoke`. Order of work:
 *
 *   1. preflight()  - configuration, the target gate, the email allow-list. NO NETWORK.
 *   2. accounts     - service role: create five accounts, mark the two founding agencies paid,
 *                     sign each one in with its password. (Service role use #1: test accounts.)
 *   3. stages       - every step through the app's routes as a signed-in user.
 *      trace: service-role readings before and after each stage (use #2: reading), diffed,
 *             with each actor's own session asked whether it can see each row.
 *      smoke: each stage's expectations and checks; exit code 1 on any FAIL.
 */
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { Actor, Api, type ApiResult } from "./actors"
import { loadConfig, type ScenarioConfig } from "./config"
import { decideRecipient } from "./email-policy"
import { addIds, loadManifest, loadSecrets, newManifest, newRunId, runDir, saveManifest, saveSecrets, SCENARIO_DIR, type Manifest } from "./manifest"
import { checkBlobStore, checkTarget, oldKindRefusal } from "./safety"
import { ACTORS, fixtures, LATE_GROUPS, ONLY_GROUPS, STRANGER, stagesUpTo, type ActorKey, type Ctx, type Expectation, type Ids, type StageName } from "./scenario"
import type { CheckResult } from "./checks"
import { diffReadings, printDiff, readAll, TABLES, type Reading } from "./trace"

export type Mode = "create" | "trace" | "smoke"

export type Preflight = {
  cfg: ScenarioConfig
  ref: string
  local: boolean
  captureDir: string | null
  notes: string[]
}

export const CAPTURE_DIR = path.join(SCENARIO_DIR, "capture")
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"])

/** Test address for an actor: base+<run>-<actor>@domain. */
export function actorEmail(base: string, runId: string, key: string): string {
  const at = base.lastIndexOf("@")
  const local = base.slice(0, at).split("+")[0]
  return `${local}+${runId}-${key.toLowerCase()}@${base.slice(at + 1)}`.toLowerCase()
}

/**
 * Everything that must hold before the first network call. Throws with every reason at once.
 * Reads only .env.scenario and the local capture marker; makes no request of any kind.
 */
export function preflight(cfg: ScenarioConfig, opts: { forClean?: boolean } = {}): Preflight {
  const decision = checkTarget(cfg)
  if (!decision.ok) throw new Error(`Refusing to start:\n  - ${decision.reasons.join("\n  - ")}`)
  const reasons: string[] = []
  const runIdForEmailCheck = "scn20260101000000"

  const blob = checkBlobStore(cfg.blobToken, cfg.blobStoreId)
  if (blob) reasons.push(blob)
  if (opts.forClean) {
    if (reasons.length) throw new Error(`Refusing to start:\n  - ${reasons.join("\n  - ")}`)
    return { cfg, ref: decision.ref, local: false, captureDir: null, notes: decision.notes }
  }

  if (!cfg.testEmailBase || !/^[^\s@+]+(\+[^\s@]*)?@[^\s@]+\.[^\s@]+$/.test(cfg.testEmailBase)) {
    reasons.push("SCENARIO_TEST_EMAIL_BASE must be a test inbox address such as qa@example.com.")
  } else {
    for (const a of ACTORS) {
      const addr = actorEmail(cfg.testEmailBase, runIdForEmailCheck, a.key)
      if (decideRecipient(addr, cfg.emailAllow, []) !== "allow") {
        reasons.push(`Test address ${addr} is not on SCENARIO_EMAIL_ALLOW. Add a pattern such as ${cfg.testEmailBase.replace("@", "+*@")}.`)
        break
      }
    }
  }

  const host = new URL(cfg.appBaseUrl!).hostname
  const local = LOCAL_HOSTS.has(host)
  let captureDir: string | null = null
  if (local) {
    const marker = path.join(CAPTURE_DIR, "server.json")
    if (!fs.existsSync(marker)) {
      reasons.push(`No scenario server marker at ${marker}. Start the app with pnpm scenario:serve so email and AI are intercepted.`)
    } else {
      const s = JSON.parse(fs.readFileSync(marker, "utf8")) as { port?: number }
      if (String(s.port) !== new URL(cfg.appBaseUrl!).port) reasons.push(`The scenario server listens on ${s.port}, SCENARIO_APP_URL says ${cfg.appBaseUrl}.`)
      captureDir = CAPTURE_DIR
    }
  } else if (process.env.SCENARIO_REMOTE_EMAIL_DISABLED !== "yes" && cfg.remoteEmailDisabled !== true) {
    reasons.push(
      `SCENARIO_APP_URL ${cfg.appBaseUrl} is not the local scenario server, so the tool cannot intercept the app's emails. ` +
        "Remove RESEND_API_KEY from that deployment, then set SCENARIO_REMOTE_EMAIL_DISABLED=yes (docs/staging-setup.md step 8)."
    )
  }

  if (reasons.length) throw new Error(`Refusing to start:\n  - ${reasons.join("\n  - ")}`)
  return { cfg, ref: decision.ref, local, captureDir, notes: decision.notes }
}

function serviceClient(cfg: ScenarioConfig): SupabaseClient {
  return createClient(cfg.supabaseUrl!, cfg.serviceRoleKey!, { auth: { persistSession: false, autoRefreshToken: false } })
}

class StopRun extends Error {}

function mustBeNewKind(actor: Actor): void {
  const refusal = oldKindRefusal(actor.label, actor.userId, actor.ownOrgId)
  if (refusal) throw new StopRun(refusal)
}

type Captured = { subject: string | null; html?: string | null; text?: string | null; reply_to?: unknown; recipients: { field: string; address: string; decision: string }[]; decision?: string }

function readCaptured(dir: string | null, runId: string): Captured[] | null {
  if (!dir) return null
  const file = path.join(dir, "emails.jsonl")
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Captured)
    .filter((e) => e.recipients.some((r) => r.address.includes(runId)))
}

type PersonDef = { key: string; label: string; side: "agency" | "vendor"; fullName: string; company: string }

/** One account, made as sign-up makes it (service role use #1). Its ids are recorded the moment they exist. */
async function createAccount(service: SupabaseClient, m: Manifest, def: PersonDef, email: string): Promise<{ actor: Actor; password: string }> {
  const password = crypto.randomBytes(18).toString("base64url")
  const { data, error } = await service.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { role: def.side === "vendor" ? "partner" : "agency", full_name: def.fullName, company_name: def.company },
  })
  if (error || !data.user) throw new Error(`Could not create ${def.label}: ${error?.message}`)
  m.userIds.push(data.user.id)
  saveManifest(m)
  const actor = new Actor({ key: def.key, label: def.label, side: def.side, email, password })
  actor.userId = data.user.id
  const { data: mem, error: memErr } = await service.from("org_members").select("org_id, role").eq("user_id", data.user.id)
  if (memErr || !mem?.length) throw new Error(`${def.label} has no organization after sign-up: handle_new_user() did not run (${memErr?.message ?? "no row"})`)
  actor.ownOrgId = mem[0].org_id as string
  actor.orgId = actor.ownOrgId
  m.orgIds.push(actor.ownOrgId)
  saveManifest(m)
  return { actor, password }
}

/**
 * One account through the sign-up form: the same call to the authentication service with the same answers,
 * except that the confirmation link is handed to us instead of being emailed (service role use #1). The
 * account is not confirmed and cannot be used until somebody opens that link.
 */
async function signUpAccount(service: SupabaseClient, m: Manifest, def: PersonDef, email: string, journey: string): Promise<{ actor: Actor; password: string; confirm: string }> {
  const password = crypto.randomBytes(18).toString("base64url")
  const now = new Date().toISOString()
  const { data, error } = await service.auth.admin.generateLink({
    type: "signup",
    email,
    password,
    options: { data: { full_name: def.fullName, company_name: def.company, company_linkedin_url: null, role: def.side === "vendor" ? "partner" : "agency", terms_accepted_at: now, privacy_accepted_at: now } },
  })
  if (error || !data.user) throw new Error(`${def.label} could not sign up: ${error?.message}`)
  m.userIds.push(data.user.id)
  saveManifest(m)
  const actor = new Actor({ key: def.key, label: def.label, side: def.side, email, password })
  actor.userId = data.user.id
  const { data: mem } = await service.from("org_members").select("org_id").eq("user_id", data.user.id)
  if (!mem?.length) throw new Error(`${def.label} has no company after sign-up`)
  actor.ownOrgId = mem[0].org_id as string
  actor.orgId = actor.ownOrgId
  m.orgIds.push(actor.ownOrgId)
  m.actors.push({ key: actor.key, email, userId: actor.userId, orgId: actor.orgId, ownOrgId: actor.ownOrgId })
  saveManifest(m)
  mustBeNewKind(actor)
  const carried = new URLSearchParams(journey)
  carried.set("token_hash", data.properties.hashed_token)
  carried.set("type", "signup")
  return { actor, password, confirm: `/auth/callback?${carried}` }
}

/** The five accounts of the scenario. */
async function createAccounts(service: SupabaseClient, cfg: ScenarioConfig, m: Manifest): Promise<Record<ActorKey, Actor>> {
  const actors = {} as Record<ActorKey, Actor>
  const secrets: Record<string, string> = {}
  // All five at once. Every id is recorded the moment it exists, and all five are waited for even
  // when one fails, so clean can always find what was made.
  const createOne = async (def: (typeof ACTORS)[number]): Promise<void> => {
    const { actor, password } = await createAccount(service, m, def, actorEmail(cfg.testEmailBase!, m.runId, def.key))
    secrets[def.key] = password
    actors[def.key] = actor
    saveSecrets(m.runId, secrets)
  }
  const made = await Promise.allSettled(ACTORS.map(createOne))
  for (const r of made) if (r.status === "rejected") throw r.reason
  // The founding agencies' organizations must be paid lead agencies (gate G1).
  for (const key of ["agencyAdmin", "agencyB"] as const) {
    const { error } = await service.from("organizations").update({ is_paid: true }).eq("id", actors[key].ownOrgId)
    if (error) throw new Error(`Could not mark ${key}'s organization paid: ${error.message}`)
  }
  // The colleague joins agency A through the app (draft stage); for expectations, A is their org.
  actors.agencyMember.orgId = actors.agencyAdmin.ownOrgId
  await Promise.all(Object.values(actors).map((a) => a.signIn(cfg)))
  m.actors = ACTORS.map((d) => actors[d.key]).map((a) => ({ key: a.key, email: a.email, userId: a.userId, orgId: a.orgId, ownOrgId: a.ownOrgId }))
  saveManifest(m)
  return actors
}

export type RunOutcome = { runId: string; results: CheckResult[]; failed: boolean; stoppedAt: string | null; error: string | null }

/** `only` runs one group of checks after the stage's steps, and none of the stage's own. */
export async function runScenario(mode: Mode, stage: StageName, only?: string): Promise<RunOutcome> {
  const cfg = loadConfig()
  const pre = preflight(cfg)
  for (const n of pre.notes) console.log(`note: ${n}`)

  const story = only === "stranger"
  const runId = newRunId()
  const m = newManifest(runId, pre.ref, cfg.appBaseUrl!)
  saveManifest(m)
  console.log(`run ${runId} against Supabase project ${pre.ref} and ${cfg.appBaseUrl} (${mode}, ${story ? "the stranger scenario" : `up to stage "${stage}"`})`)

  // A STOP left by an earlier run is archived so it cannot stop this one by mistake.
  if (pre.captureDir) {
    const stop = path.join(pre.captureDir, "STOP")
    if (fs.existsSync(stop)) fs.renameSync(stop, path.join(pre.captureDir, `STOP.${Date.now()}`))
  }

  const service = serviceClient(cfg)
  const api = new Api(cfg.appBaseUrl!, cfg.vercelBypass)
  const results: CheckResult[] = []
  const trace: string[] = []
  let stoppedAt: string | null = null
  let error: string | null = null

  const checkStop = () => {
    if (!pre.captureDir) return
    const stop = path.join(pre.captureDir, "STOP")
    if (fs.existsSync(stop)) throw new StopRun(`Email allow-list stop: ${fs.readFileSync(stop, "utf8").trim()}`)
  }

  let actors: Record<ActorKey, Actor>
  const scope = () => ({ orgIds: m.orgIds, userIds: m.userIds, projectIds: m.projectIds })
  let before: Reading = await readAll(service, scope())
  try {
    // The stranger scenario has nobody prepared for it: everyone in it signs up.
    actors = story ? ({} as Record<ActorKey, Actor>) : await createAccounts(service, cfg, m)
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
    console.error(`ACCOUNT SETUP FAILED: ${error}`)
    saveManifest(m)
    return { runId, results, failed: true, stoppedAt: "accounts", error }
  }
  const actorList = ACTORS.map((d) => actors[d.key]).filter(Boolean)

  const ids: Ids = {}
  const addPerson = async (def: PersonDef): Promise<Actor> => {
    const { actor, password } = await createAccount(service, m, def, ctx.testAddress(def.key))
    saveSecrets(runId, { ...loadSecrets(runId), [def.key]: password })
    await actor.signIn(cfg)
    if (story) mustBeNewKind(actor)
    return actor
  }
  const ctx: Ctx = {
    runId,
    f: fixtures(runId),
    ids,
    actors,
    manifest: m,
    service,
    async call(actor, method, p, body, expect = [200, 201]) {
      const res: ApiResult = await api.call(actors[actor], method, p, body)
      checkStop()
      if (!expect.includes(res.status)) {
        throw new Error(`${actors[actor].label}: ${method} ${p} answered ${res.status} (expected ${expect.join("/")}): ${res.text.slice(0, 400)}`)
      }
      return res
    },
    async attempt(actor, method, p, body) {
      const res = await api.call(actors[actor], method, p, body)
      checkStop()
      return res
    },
    async find(table, filters, columns = "*") {
      let q = service.from(table).select(columns)
      for (const [c, v] of Object.entries(filters)) q = v === null ? q.is(c, null) : q.eq(c, v)
      const { data, error: e } = await q.limit(200)
      if (e) throw new Error(`service read of ${table} failed: ${e.code ?? ""} ${e.message}`)
      return (data as any[]) ?? []
    },
    note(text) {
      m.notes.push(text)
      console.log(`  note: ${text}`)
    },
    repair(text) {
      m.repairs.push(text)
      console.log(`  repair: ${text}`)
    },
    emails: () => readCaptured(pre.captureDir, runId),
    testAddress(suffix) {
      const address = actorEmail(cfg.testEmailBase!, runId, suffix)
      if (decideRecipient(address, cfg.emailAllow, []) !== "allow") throw new Error(`Test address ${address} is not on SCENARIO_EMAIL_ALLOW.`)
      return address
    },
    addVendor: (suffix, fullName, company) => addPerson({ key: suffix, label: `Vendor ${suffix}`, side: "vendor", fullName, company }),
    addAgency: (suffix, fullName, company) => addPerson({ key: suffix, label: `Agency ${suffix}`, side: "agency", fullName, company }),
    async signUp({ key, side, fullName, company, journey = "" }) {
      const { actor, password, confirm } = await signUpAccount(service, m, { key, label: company, side, fullName, company }, ctx.testAddress(key), journey)
      saveSecrets(runId, { ...loadSecrets(runId), [key]: password })
      return { person: actor, confirm }
    },
    signIn: (person) => person.signIn(cfg),
    async attemptAs(actor, method, p, body, opts) {
      const res = await api.call(actor, method, p, body, opts)
      checkStop()
      return res
    },
  }

  for (const s of story ? [STRANGER] : stagesUpTo(stage)) {
    console.log(`\n--- stage ${s.name}: ${s.title}`)
    try {
      for (const step of s.steps) {
        console.log(`  step ${step.id}: ${step.does}`)
        await step.run(ctx)
      }
    } catch (e) {
      stoppedAt = s.name
      error = e instanceof Error ? e.message : String(e)
      console.error(`  STAGE ${s.name} STOPPED: ${error}`)
      results.push({ id: `${s.name}.steps`, stage: s.name, title: "every step of the stage ran through the app's routes", status: "FAIL", detail: error })
    }
    m.stageReached = stoppedAt ? m.stageReached : s.name

    // Trace reading after the stage (also records ids for clean, in every mode).
    const after = await readAll(service, scope())
    for (const spec of TABLES) {
      const keys = [...(after.get(spec.table)?.rows.keys() ?? [])]
      if (keys.length) addIds(m, spec.table, keys)
    }
    m.ids = Object.fromEntries(Object.entries(ids).filter(([, v]) => typeof v === "string")) as Record<string, string>
    if (mode === "trace") trace.push(...(await printDiff(s.name, diffReadings(before, after), actorList)))
    before = after
    saveManifest(m)

    if (mode === "smoke" && !stoppedAt) {
      const evaluate = async (x: Expectation): Promise<Pick<CheckResult, "status" | "detail">> => {
        try {
          return await x.check(ctx)
        } catch (e) {
          if (e instanceof StopRun) throw e
          return { status: "FAIL", detail: `check threw: ${e instanceof Error ? e.message : String(e)}` }
        }
      }
      // Expectations only read, so they run together. Checks attack and repair, so they run in order.
      const expect = only ? [] : s.expect
      const checks = only && !story ? (s.name === stage ? (ONLY_GROUPS[only] ?? LATE_GROUPS[only]) : []) : s.checks
      // A group run with --only is written so that its checks do not touch each other: at the same time.
      const expected = await Promise.all((only && ONLY_GROUPS[only] ? checks : expect).map(evaluate))
      for (const [n, x] of [...expect, ...checks].entries()) {
        const r = n < expected.length ? expected[n] : await evaluate(x)
        results.push({ id: x.id, stage: s.name, title: x.says, ...r, knownBug: x.knownBug })
        console.log(`  ${r.status.padEnd(7)} ${x.id}: ${x.says}${r.detail ? ` (${r.detail})` : ""}`)
      }
      // The stranger makes everything in its checks, so the record of what was made is read after them.
      if (story) for (const [table, reading] of await readAll(service, scope())) if (reading.rows.size) addIds(m, table, [...reading.rows.keys()])
      saveManifest(m)
    }
    if (stoppedAt) break
  }

  const dir = runDir(runId)
  fs.writeFileSync(path.join(dir, "api-calls.json"), JSON.stringify(api.log, null, 2) + "\n")
  if (trace.length) fs.writeFileSync(path.join(dir, "trace.txt"), trace.join("\n") + "\n")
  if (results.length) fs.writeFileSync(path.join(dir, "smoke.json"), JSON.stringify(results, null, 2) + "\n")
  saveManifest(m)

  const failed = results.some((r) => r.status === "FAIL") || stoppedAt !== null
  return { runId, results, failed, stoppedAt, error }
}

export function printSummary(outcome: RunOutcome, mode: Mode): void {
  const by = (s: string) => outcome.results.filter((r) => r.status === s)
  console.log(`\n=== ${mode.toUpperCase()} SUMMARY for run ${outcome.runId} ===`)
  if (outcome.stoppedAt) console.log(`stopped at stage "${outcome.stoppedAt}": ${outcome.error}`)
  const made = Object.entries(loadManifest(outcome.runId).rows).filter(([, ids]) => ids.length)
  console.log(`rows on staging: ${made.reduce((n, [, ids]) => n + ids.length, 0)} (${made.map(([t, ids]) => `${t} ${ids.length}`).join(", ")})`)
  if (mode === "smoke") {
    console.log(`PASS ${by("PASS").length}, FAIL ${by("FAIL").length}, NOT RUN ${by("NOT RUN").length}, INFO ${by("INFO").length}`)
    const known = by("FAIL").filter((r) => r.knownBug)
    const unknown = by("FAIL").filter((r) => !r.knownBug)
    if (known.length) {
      console.log("failing on a known defect (left failing on purpose):")
      for (const r of known) console.log(`  ${r.id}: ${r.knownBug}`)
    }
    if (unknown.length) {
      console.log("failing with no known cause:")
      for (const r of unknown) console.log(`  ${r.id}: ${r.detail}`)
    }
  }
  console.log(`run record: .scenario/runs/${outcome.runId}/  (clean with: pnpm scenario:clean --run ${outcome.runId})`)
}
