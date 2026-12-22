/**
 * THE RUN RECORD. Every id the tool creates or the app creates on its behalf is written here,
 * under .scenario/runs/<runId>/ (git-ignored). `pnpm scenario:clean` deletes by these ids and
 * nothing else: never by name, never by pattern.
 */
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"

export const SCENARIO_DIR = path.resolve(process.cwd(), ".scenario")

export type ActorRecord = {
  key: string
  email: string
  userId: string
  orgId: string
  /** The organization the account's own sign-up created (the member's personal one). */
  ownOrgId: string
}

export type Manifest = {
  runId: string
  createdAt: string
  supabaseRef: string
  appBaseUrl: string
  stageReached: string | null
  actors: ActorRecord[]
  /** Organizations created by sign-up for this run. Clean deletes these and their rows. */
  orgIds: string[]
  userIds: string[]
  projectIds: string[]
  /** Every row id the trace saw, by table, so clean can report what it removed. */
  rows: Record<string, string[]>
  /** Private Blob URLs written for this run. */
  blobUrls: string[]
  /** Notes the tool records about how a step was driven (for example a fallback). */
  notes: string[]
  /** Attacks the smoke test ran and the service-role repair it made afterwards. */
  repairs: string[]
  cleanedAt: string | null
  /** The scenario's named ids (project A, vendor 1's bid, ...), saved after every stage. */
  ids?: Record<string, string>
}

export function newRunId(): string {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, "")
  return `scn${d}${crypto.randomBytes(3).toString("hex")}`
}

export function runDir(runId: string): string {
  if (!/^scn\d{8}[0-9a-f]{6}$/.test(runId)) throw new Error(`Not a scenario run id: ${runId}`)
  return path.join(SCENARIO_DIR, "runs", runId)
}

export function newManifest(runId: string, supabaseRef: string, appBaseUrl: string): Manifest {
  return {
    runId,
    createdAt: new Date().toISOString(),
    supabaseRef,
    appBaseUrl,
    stageReached: null,
    actors: [],
    orgIds: [],
    userIds: [],
    projectIds: [],
    rows: {},
    blobUrls: [],
    notes: [],
    repairs: [],
    cleanedAt: null,
  }
}

export function saveManifest(m: Manifest, opts: { setLatest?: boolean } = {}): void {
  const dir = runDir(m.runId)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(m, null, 2) + "\n")
  if (opts.setLatest !== false) fs.writeFileSync(path.join(SCENARIO_DIR, "latest"), m.runId + "\n")
}

export function loadManifest(runId?: string): Manifest {
  const id = runId || readLatestRunId()
  if (!id) throw new Error("No run id given and no .scenario/latest. Pass --run <id>.")
  const file = path.join(runDir(id), "manifest.json")
  if (!fs.existsSync(file)) throw new Error(`No manifest for run ${id} at ${file}`)
  return JSON.parse(fs.readFileSync(file, "utf8")) as Manifest
}

export function readLatestRunId(): string | null {
  const file = path.join(SCENARIO_DIR, "latest")
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() || null : null
}

export function addIds(m: Manifest, table: string, ids: readonly string[]): void {
  const set = new Set(m.rows[table] || [])
  for (const id of ids) set.add(id)
  m.rows[table] = [...set]
}

/** Passwords live beside the manifest, never in it, and never in the repository. */
export function saveSecrets(runId: string, secrets: Record<string, string>): void {
  const file = path.join(runDir(runId), "secrets.json")
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(secrets, null, 2) + "\n", { mode: 0o600 })
}

export function loadSecrets(runId: string): Record<string, string> {
  const file = path.join(runDir(runId), "secrets.json")
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, string>) : {}
}
