/**
 * Plain assertion test for lib/vendor-message-assignment.ts - no test framework, run with:
 *   npx -y tsx lib/vendor-message-assignment.test.ts
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { vendorMessageAssignment } from "./vendor-message-assignment"

const refused = (status: number, error: string) => ({ ok: false, status, error })

assert.deepStrictEqual(vendorMessageAssignment(["a"], "a"), { ok: true, assignmentId: "a" })
assert.deepStrictEqual(vendorMessageAssignment(["a"], undefined), { ok: true, assignmentId: "a" }, "the only one is used")
assert.deepStrictEqual(vendorMessageAssignment(["a", "b"], "b"), { ok: true, assignmentId: "b" }, "two companies, one named")
assert.deepStrictEqual(vendorMessageAssignment(["a", "b"], null), refused(400, "Choose which assignment this message is about"))

// Still refused: not on the project, or somebody else's assignment.
assert.deepStrictEqual(vendorMessageAssignment([], undefined), refused(403, "Not assigned to this project"))
assert.deepStrictEqual(vendorMessageAssignment([], "a"), refused(403, "Not assigned to this project"))
assert.deepStrictEqual(vendorMessageAssignment(["a"], "x"), refused(404, "Assignment not found"))
assert.deepStrictEqual(vendorMessageAssignment(["a"], { id: "a" }), refused(404, "Assignment not found"))

// The defect: the join was renamed `partnership` while its filter still named `partnerships`.
const route = readFileSync(new URL("../app/api/projects/[id]/messages/route.ts", import.meta.url), "utf8")
assert.equal(/\bpartnership:partnerships/.test(route), false, "no renamed join in the messages route")

console.log("vendor-message-assignment: all passed")
