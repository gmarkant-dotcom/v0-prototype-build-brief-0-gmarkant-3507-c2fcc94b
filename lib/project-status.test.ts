/**
 * Plain assertion test for lib/project-status.ts - no test framework, run with:
 *   npx -y tsx lib/project-status.test.ts
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { mapDbProjectToMaster } from "./project-mapper"
import { isAcceptedProjectStatus, isStatusRefusal, projectStatusButtons, statusAfterAward, statusChange } from "./project-status"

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

// --- the edit screen -------------------------------------------------------------------------------
const CHOICES = ["draft", "onboarding", "active", "on_hold", "completed"]
assert.deepStrictEqual(projectStatusButtons("active"), CHOICES)
assert.deepStrictEqual(projectStatusButtons(null), CHOICES)
assert.deepStrictEqual(projectStatusButtons("paused"), ["paused", ...CHOICES], "the stored status is always shown")
assert.deepStrictEqual(projectStatusButtons("cancelled"), ["cancelled", ...CHOICES])
for (const s of ["draft", "active", "paused", "cancelled", "on_hold", null]) assert.deepStrictEqual(statusChange(s, s), {}, `untouched: ${s}`)
assert.deepStrictEqual(statusChange("paused", "active"), { status: "active" })
assert.deepStrictEqual(statusChange(null, "draft"), { status: "draft" })

// --- what the route accepts ------------------------------------------------------------------------
for (const s of [...CHOICES, "paused", "cancelled"]) assert.equal(isAcceptedProjectStatus(s), true, s)
for (const s of ["open", "in_progress", "Active", "archived", "", null, undefined, 1, ["active"]]) assert.equal(isAcceptedProjectStatus(s), false, String(s))
assert.equal(isAcceptedProjectStatus(statusAfterAward("draft")), true)
assert.equal(isStatusRefusal({ status: "paused" }, { code: "23514" }), true)
assert.equal(isStatusRefusal({ name: "x" }, { code: "23514" }), false)
assert.equal(isStatusRefusal({ status: "active" }, { code: "42501" }), false)
assert.equal(isStatusRefusal({ status: "active" }, null), false)

console.log("project-status: all passed")
