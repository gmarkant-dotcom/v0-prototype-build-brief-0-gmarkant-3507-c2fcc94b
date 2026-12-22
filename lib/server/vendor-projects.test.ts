/**
 * Plain assertion test for lib/server/vendor-projects.ts - no test framework, run with:
 *   npx -y tsx lib/server/vendor-projects.test.ts
 */
import assert from "node:assert/strict"
import { VENDOR_PROJECT_COLUMNS, isAwardedAssignment, mayOpenSharedDocument, readVendorProjects } from "./vendor-projects"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

type Reply = { data: unknown; error: { code?: string; message: string } | null }
type ReadArgs = Parameters<typeof readVendorProjects>

/** Answers the function call and each table with a fixed reply, and records what was asked. */
function fakeClient(rpc: Reply, tables: Record<string, Reply> = {}) {
  const calls: string[] = []
  const client = {
    rpc: async (name: string, args: unknown) => {
      calls.push(`rpc ${name} ${JSON.stringify(args)}`)
      return rpc
    },
    from: (table: string) => {
      const query = {
        select: (columns: string) => {
          calls.push(`select ${table} ${columns}`)
          return query
        },
        in: (column: string, values: string[]) => {
          calls.push(`in ${table}.${column} ${values.join(",")}`)
          return query
        },
        then: (resolve: (r: Reply) => unknown) => Promise.resolve(tables[table] ?? { data: [], error: null }).then(resolve),
      }
      return query
    },
  }
  return { client: client as unknown as ReadArgs[0], calls }
}

const ORGS = ["vendor-org"] as unknown as ReadArgs[1]
const MISSING: Reply = { data: null, error: { code: "PGRST202", message: "function not found" } }
const project = (id: string, org: string) => ({
  id, org_id: org, name: `Project ${id}`, client_name: "Example Client", status: "active",
  start_date: null, end_date: "2026-06-01", updated_at: "2026-02-01T00:00:00+00:00",
})
const leaky = (id: string, org: string) => ({ ...project(id, org), budget_range: "$100k", description: "internal", client_id: "c1" })
const award = (project_id: string, status: string, awarded_at: string | null, lead: string) => ({ project_id, status, awarded_at, partnerships: { lead_org_id: lead } })

async function main() {
  // --- the award rule ------------------------------------------------------------------------------
  check("awarded", isAwardedAssignment({ status: "awarded", awarded_at: null }), true)
  check("completed after an award", isAwardedAssignment({ status: "completed", awarded_at: "2026-01-01" }), true)
  check("completed with no award", isAwardedAssignment({ status: "completed", awarded_at: null }), false)
  for (const status of ["invited", "accepted", "declined", null]) {
    check(`${status} is not an award`, isAwardedAssignment({ status, awarded_at: "2026-01-01" }), false)
  }
  check("the columns never name the budget or description", /budget_range|description|client_id|\*/.test(VENDOR_PROJECT_COLUMNS), false)

  // --- 126 applied ---------------------------------------------------------------------------------
  const applied = fakeClient({ data: [leaky("p1", "lead-a")], error: null })
  const r1 = await readVendorProjects(applied.client, ORGS, ["p1", "p1"])
  check("function result, unknown keys dropped", r1, { data: [project("p1", "lead-a")], error: null, via: "rpc" })
  check("only the function is asked, ids deduplicated", applied.calls, ['rpc vendor_awarded_projects {"p_project_ids":["p1"]}'])

  // --- 126 not applied -----------------------------------------------------------------------------
  const fallback = fakeClient(MISSING, {
    project_assignments: {
      data: [award("p1", "awarded", null, "lead-a"), award("p2", "completed", null, "lead-a"), award("p3", "awarded", null, "lead-a")],
      error: null,
    },
    projects: { data: [leaky("p1", "lead-a"), leaky("p3", "lead-b")], error: null },
  })
  const r2 = await readVendorProjects(fallback.client, ORGS)
  check("fallback: awarded by the owner only, safe keys only", r2, { data: [project("p1", "lead-a")], error: null, via: "fallback" })
  check("fallback: never reads a project that is not awarded", fallback.calls.includes("in projects.id p1,p3"), true)
  check("fallback: limited to the caller's organizations", fallback.calls.includes("in project_assignments.partnerships.vendor_org_id vendor-org"), true)

  // --- nothing to ask, and failures ----------------------------------------------------------------
  const none = fakeClient(MISSING)
  check("no organization: empty", (await readVendorProjects(none.client, [])).data, [])
  check("no projects: empty", (await readVendorProjects(none.client, ORGS, [])).data, [])
  check("neither asked the database", none.calls, [])
  const refused = fakeClient({ data: null, error: { code: "42501", message: "refused" } }, { projects: { data: [leaky("p1", "lead-a")], error: null } })
  const r3 = await readVendorProjects(refused.client, ORGS)
  check("a refusal is reported and never falls back", [r3.data, r3.error?.code, refused.calls.length], [[], "42501", 1])

  // --- a document shared with all vendors ------------------------------------------------------------
  const shared = { project_id: "p1", visibility: "all_partners" }
  const awarded = () => fakeClient({ data: [leaky("p1", "lead-a")], error: null })
  const asked = awarded()
  check("shared document: awarded on its project", await mayOpenSharedDocument(asked.client, ORGS, shared), { allowed: true, error: null })
  check("shared document: asks about its own project only", asked.calls, ['rpc vendor_awarded_projects {"p_project_ids":["p1"]}'])
  check("shared document: awarded on another project only", (await mayOpenSharedDocument(awarded().client, ORGS, { ...shared, project_id: "p2" })).allowed, false)
  check("shared document: not awarded", (await mayOpenSharedDocument(fakeClient({ data: [], error: null }).client, ORGS, shared)).allowed, false)
  check("shared document: no organization", (await mayOpenSharedDocument(awarded().client, [], shared)).allowed, false)
  for (const visibility of ["assignment", "agency_only", null, undefined]) {
    const other = awarded()
    check(`${visibility} is not decided here`, [(await mayOpenSharedDocument(other.client, ORGS, { ...shared, visibility })).allowed, other.calls], [false, []])
  }
  const failed = await mayOpenSharedDocument(refused.client, ORGS, shared)
  check("shared document: a failed lookup never allows", [failed.allowed, failed.error?.code], [false, "42501"])

  console.log(`vendor-projects: ${passed} assertions passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
