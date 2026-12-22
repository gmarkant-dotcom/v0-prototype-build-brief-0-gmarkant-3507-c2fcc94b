/**
 * `pnpm scenario:show`. Lists the runs that still have data on staging: the stage, the project and
 * the address to sign in with for each role. Reads the local run records only: no network, and a
 * password is never printed, only the file that holds it.
 */
import fs from "node:fs"
import path from "node:path"
import { loadManifest, runDir, SCENARIO_DIR } from "./manifest"
import { ACTORS, fixtures } from "./scenario"

export function show(): void {
  const dir = path.join(SCENARIO_DIR, "runs")
  const runs = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    .filter((id) => fs.existsSync(path.join(dir, id, "manifest.json")))
    .map((id) => loadManifest(id))
    .filter((m) => !m.cleanedAt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  if (!runs.length) {
    console.log("no runs on staging. Make one with: pnpm scenario:create --stage delivery")
    return
  }
  for (const m of runs) {
    console.log(`\n${m.runId}  stage: ${m.stageReached ?? "none"}  made: ${m.createdAt.slice(0, 16).replace("T", " ")} UTC`)
    console.log(`  project:   ${fixtures(m.runId).projectA}`)
    console.log(`  sign in:   ${m.appBaseUrl}/auth/login`)
    for (const a of m.actors) {
      const def = ACTORS.find((d) => d.key === a.key)
      console.log(`  ${(def?.label ?? a.key).padEnd(16)} ${a.email}  (password: the "${a.key}" line in the file below)`)
    }
    console.log(`  passwords: ${path.relative(process.cwd(), path.join(runDir(m.runId), "secrets.json"))}`)
    console.log(`  remove it: pnpm scenario:clean --run ${m.runId}`)
  }
}
