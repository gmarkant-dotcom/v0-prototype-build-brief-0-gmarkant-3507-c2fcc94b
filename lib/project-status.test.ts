/**
 * Plain assertion test for lib/project-status.ts - no test framework, run with:
 *   npx -y tsx lib/project-status.test.ts
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { mapDbProjectToMaster } from "./project-mapper"
import { statusAfterAward } from "./project-status"

// --- an award ------------------------------------------------------------------------------------
for (const s of ["draft", "onboarding", "Draft"]) assert.equal(statusAfterAward(s), "active", s)
for (const s of ["active", "on_hold", "paused", "cancelled", "completed", null, undefined, ""]) assert.equal(statusAfterAward(s), null, String(s))

// The assignments route writes neither status the database refuses.
const assignments = readFileSync(new URL("../app/api/projects/[id]/assignments/route.ts", import.meta.url), "utf8")
assert.equal(/status:\s*['"](open|in_progress)['"]/.test(assignments), false, "assignments route writes a refused status")

// --- what the project switchers show ---------------------------------------------------------------
const shown = (status: string | null) => mapDbProjectToMaster({ id: "p", name: "Example", status }).status
assert.deepStrictEqual(
  ["draft", "onboarding", "active", "on_hold", "paused", "cancelled", "completed", null].map(shown),
  ["onboarding", "onboarding", "active", "on_hold", "on_hold", "cancelled", "completed", "onboarding"]
)

console.log("project-status: all passed")
