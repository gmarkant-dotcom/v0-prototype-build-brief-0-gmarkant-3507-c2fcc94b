/** Shared by the setup and the specs: which run, which roles, where the saved sessions live. */
import fs from "node:fs"
import path from "node:path"
import type { Page } from "@playwright/test"
import { loadManifest, loadSecrets, SCENARIO_DIR, type Manifest } from "../manifest"

export const ROLES = ["agencyAdmin", "vendor1", "vendor2"] as const
export type Role = (typeof ROLES)[number]

export const SESSION_DIR = path.join(SCENARIO_DIR, "browser")

export function sessionFile(role: Role): string {
  return path.join(SESSION_DIR, `${role}.json`)
}

const order = ["draft", "broadcast", "bids", "awarded", "onboarding", "delivery"]
const ready = (m: Manifest) => !m.cleanedAt && order.indexOf(m.stageReached ?? "") >= order.indexOf("bids")

/**
 * The run the browser pass works on: SCENARIO_RUN, else the latest, else the newest one made here that
 * still exists and reached bids (a smoke of one group becomes the latest, and is no use in a browser).
 */
export function currentRun(): { m: Manifest; secrets: Record<string, string> } {
  let m = loadManifest(process.env.SCENARIO_RUN)
  if (!process.env.SCENARIO_RUN && !ready(m)) {
    const runs = fs.readdirSync(path.join(SCENARIO_DIR, "runs")).filter((id) => fs.existsSync(path.join(SCENARIO_DIR, "runs", id, "manifest.json")))
    m = runs.map((id) => loadManifest(id)).filter(ready).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? m
  }
  if (!ready(m)) {
    throw new Error(`Run ${m.runId} reached "${m.stageReached}". Run pnpm scenario:create --stage bids first.`)
  }
  fs.mkdirSync(SESSION_DIR, { recursive: true })
  return { m, secrets: loadSecrets(m.runId) }
}

/** Ids the specs need, read from the run record's trace of rows. */
export function runIds(m: Manifest) {
  const actor = (k: string) => m.actors.find((a) => a.key === k)!
  return { actor, projectA: m.projectIds[0], projectB: m.projectIds[1] }
}

/** AI routes answer with a stub unless the server runs --with-ai; their failures are reported, not counted. */
const AI_PATHS = [/\/api\/agency\/bids\/[^/]+\/(generate-summary|ai-score|decompose|evaluation)/, /\/api\/agency\/bids\/(compare|rank)/, /\/api\/ai\//, /\/api\/interpret\//]
const IGNORED_CONSOLE = [/_vercel\/(insights|speed-insights)/, /Download the React DevTools/]

export type Watch = { consoleErrors: string[]; serverErrors: string[]; aiErrors: string[] }

/** Records console errors and 5xx responses on a page. */
export function watch(page: Page): Watch {
  const w: Watch = { consoleErrors: [], serverErrors: [], aiErrors: [] }
  page.on("console", (msg) => {
    if (msg.type() !== "error") return
    const text = msg.text()
    if (IGNORED_CONSOLE.some((r) => r.test(text))) return
    w.consoleErrors.push(`${page.url()}: ${text.slice(0, 300)}`)
  })
  page.on("pageerror", (err) => w.consoleErrors.push(`${page.url()}: uncaught ${err.message.slice(0, 300)}`))
  page.on("response", (res) => {
    if (res.status() < 500) return
    const url = res.url()
    const line = `${res.status()} ${res.request().method()} ${url}`
    if (AI_PATHS.some((r) => r.test(url))) w.aiErrors.push(line)
    else w.serverErrors.push(line)
  })
  return w
}
