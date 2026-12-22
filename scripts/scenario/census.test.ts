/**
 * Plain assertion test for the clean proof - no test framework, no network, run with:
 *   npx -y tsx scripts/scenario/census.test.ts
 *
 * Proves that proveClean() can fail: a row of someone else's removed or changed, a row of the run
 * left behind, and a row that appeared in the meantime are each reported.
 */
import assert from "node:assert/strict"
import { canonical, proveClean, tablesFromDescription, type Census } from "./census"
import { TABLES } from "./trace"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

const RUN = "scn20260101aaaaaa"
const PROJECT = "11111111-1111-4111-8111-111111111111"
const mine = canonical({ id: PROJECT, name: `Film ${RUN}` })
const child = canonical({ id: "22222222-2222-4222-8222-222222222222", project_id: PROJECT })
const other = canonical({ id: "33333333-3333-4333-8333-333333333333", name: "Someone else's" })
const census = (projects: string[], lines: string[] = []): Census => new Map([["projects", projects], ["budget_lines", lines]])
const problems = (before: Census, after: Census) => proveClean(before, after, [RUN, PROJECT, "short"]).problems.length

const good = proveClean(census([mine, other], [child]), census([other]), [RUN, PROJECT])
check("a clean run has no problems", good.problems, [])
check("other rows are counted as unchanged", good.untouched, 1)
check("removed rows are counted by table", good.removed.map((r) => `${r.table} ${r.before} ${r.after}`), ["projects 2 1", "budget_lines 1 0"])
check("someone else's row removed", problems(census([mine, other]), census([])), 1)
check("someone else's row changed", problems(census([mine, other]), census([other.replace("else's", "changed")])), 2)
check("a row of the run left behind", problems(census([mine, other], [child]), census([other], [child])), 1)
check("a row that appeared meanwhile", problems(census([mine]), census([other])), 1)

check("key order does not matter", canonical({ a: 1, b: { d: 2, c: null } }), canonical({ b: { c: null, d: 2 }, a: 1 }))
check(
  "functions are not tables, and the primary key is found",
  tablesFromDescription({ paths: { "/": {}, "/rpc/f": {}, "/projects": {} }, definitions: { projects: { properties: { name: {}, id: { description: "Note: This is a Primary Key.<pk/>" } } } } }),
  [{ table: "projects", order: ["id"] }]
)

// The trace reads a table after the one that scopes it, and lists it after it, so clean deletes it before.
const at = (t: string) => TABLES.findIndex((x) => x.table === t)
check("every scoping table is listed first", TABLES.filter((t) => t.after && !(at(t.after) >= 0 && at(t.after) < at(t.table))).map((t) => t.table), [])
check("no table is listed twice", new Set(TABLES.map((t) => t.table)).size, TABLES.length)

console.log(`scenario clean proof: ${passed} assertions passed`)
