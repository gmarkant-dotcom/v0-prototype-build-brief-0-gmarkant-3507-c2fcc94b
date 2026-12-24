/**
 * Plain assertion test for lib/project-status.ts - no test framework, run with:
 *   npx -y tsx lib/project-status.test.ts
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { mapDbProjectToMaster } from "./project-mapper"
import { projectIsActive } from "./project-liveness"
import { CANCEL_NOT_ENABLED, PROJECT_STATUS_REFUSED, isAcceptedProjectStatus, isCancelling, isStatusRefusal, projectStatusButtons, statusAfterAward, statusChange, statusRefusalMessage } from "./project-status"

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
const CHOICES = ["draft", "onboarding", "active", "on_hold", "completed", "cancelled"]
assert.deepStrictEqual(projectStatusButtons("active"), CHOICES)
assert.deepStrictEqual(projectStatusButtons(null), CHOICES)
assert.deepStrictEqual(projectStatusButtons("paused"), ["paused", ...CHOICES], "the stored status is always shown")
assert.deepStrictEqual(projectStatusButtons("cancelled"), CHOICES, "cancelled is offered, once")
assert.deepStrictEqual(statusChange("cancelled", "active"), { status: "active" }, "cancelling can be undone")
assert.deepStrictEqual(
  [["active", "cancelled"], [null, "cancelled"], ["cancelled", "cancelled"], ["cancelled", "active"], ["active", "completed"]].map(([a, b]) => isCancelling(a, b)),
  [true, true, false, false, false],
  "the confirmation is for cancelling and nothing else"
)
for (const s of ["draft", "active", "paused", "cancelled", "on_hold", null]) assert.deepStrictEqual(statusChange(s, s), {}, `untouched: ${s}`)
assert.deepStrictEqual(statusChange("paused", "active"), { status: "active" })
assert.deepStrictEqual(statusChange(null, "draft"), { status: "draft" })

// --- what the route accepts ------------------------------------------------------------------------
for (const s of CHOICES) assert.equal(isAcceptedProjectStatus(s), true, s)
for (const s of ["paused", "open", "in_progress", "Active", "archived", "", null, undefined, 1, ["active"]]) assert.equal(isAcceptedProjectStatus(s), false, String(s))
assert.equal(isAcceptedProjectStatus(statusAfterAward("draft")), true)
assert.equal(isStatusRefusal({ status: "paused" }, { code: "23514" }), true)
assert.equal(isStatusRefusal({ name: "x" }, { code: "23514" }), false)
assert.equal(isStatusRefusal({ status: "active" }, { code: "42501" }), false)
assert.equal(isStatusRefusal({ status: "active" }, null), false)

assert.equal(statusRefusalMessage("cancelled"), CANCEL_NOT_ENABLED)
assert.equal(statusRefusalMessage("draft"), PROJECT_STATUS_REFUSED)

// --- active counts -----------------------------------------------------------------------------------
assert.equal(projectIsActive(null, "cancelled"), false, "cancelled work is not active, end date or not")
assert.equal(projectIsActive("2999-01-01", "cancelled"), false)
assert.equal(projectIsActive(null, "completed"), false, "nor is completed work")
assert.equal(projectIsActive("2999-01-01", "completed"), false)
for (const s of ["draft", "onboarding", "active", "on_hold"]) assert.equal(projectIsActive(null, s), true, `${s} counts`)
assert.equal(projectIsActive(null, "active"), true)
assert.equal(projectIsActive("2020-01-01", "active"), false)

console.log("project-status: all passed")
