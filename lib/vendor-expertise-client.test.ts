/**
 * Plain assertion test for lib/vendor-expertise-client.ts against a fake browser client - no test
 * framework, no database, run with:
 *   npx -y tsx lib/vendor-expertise-client.test.ts
 */
import assert from "node:assert/strict"
import {
  deleteExpertiseTag,
  loadVendorExpertise,
  mergeExpertiseTags,
  renameExpertiseTag,
  VENDOR_EXPERTISE_UNAVAILABLE,
} from "./vendor-expertise-client"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

type Reply = { data?: unknown; error?: { code: string; message: string } | null; count?: number | null }
/** One finished request: the table, what was done to it, and every filter in order. */
type Call = { table: string; op: string; payload?: unknown; options?: unknown; filters: string[]; range?: [number, number] }
type Client = Parameters<typeof loadVendorExpertise>[0]

/** Records every request and answers it with `answer`. */
function fakeClient(answer: (call: Call) => Reply, userId: string | null = "user-1") {
  const calls: Call[] = []
  const finish = (call: Call) => {
    calls.push(call)
    return { data: null, error: null, count: null, ...answer(call) }
  }
  const from = (table: string) => {
    const call: Call = { table, op: "select", filters: [] }
    const q: Record<string, unknown> = {
      select: () => q,
      order: () => q,
      eq: (c: string, v: unknown) => (call.filters.push(`${c}=${v}`), q),
      in: (c: string, v: unknown[]) => (call.filters.push(`${c} in ${v.join(",")}`), q),
      range: (a: number, b: number) => ((call.range = [a, b]), q),
      insert: (payload: unknown) => ((call.op = "insert"), (call.payload = payload), q),
      upsert: (payload: unknown, options: unknown) => ((call.op = "upsert"), (call.payload = payload), (call.options = options), q),
      update: (payload: unknown) => ((call.op = "update"), (call.payload = payload), q),
      delete: () => ((call.op = "delete"), q),
      single: async () => finish(call),
      maybeSingle: async () => finish(call),
      then: (ok: (r: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve(finish(call)).then(ok, no),
    }
    return q
  }
  const client = {
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
    from,
    rpc: async (name: string, args: unknown) => finish({ table: name, op: "rpc", payload: args, filters: [] }),
  }
  return { client: client as unknown as Client, calls }
}

/** What was printed to console.error while `run` ran: the page must be silent before 125. */
async function errorsDuring<T>(run: () => Promise<T>): Promise<{ result: T; errors: number }> {
  const original = console.error
  let errors = 0
  console.error = () => void errors++
  try {
    return { result: await run(), errors }
  } finally {
    console.error = original
  }
}

const tagRow = (id: string, label: string) => ({ id, label, normalized_label: label.toLowerCase() })
/** A signed-in member of one organization, with 125 applied. */
function agency(role: string, rows: { tags: unknown[]; assignments: unknown[] }) {
  return fakeClient((c) => {
    if (c.table === "org_members") return c.filters.includes("org_id=org-1") ? { data: { role } } : { data: [{ org_id: "org-1" }] }
    if (c.table === "vendor_expertise_tags") return { data: rows.tags, count: rows.tags.length }
    if (c.table === "vendor_expertise_assignments") return { data: rows.assignments, count: rows.assignments.length }
    return {}
  })
}

async function main() {
  // --- Who manages the vocabulary (ruling 3), and what is read (ruling 1) ------------------------------
  const rows = {
    tags: [tagRow("t2", "Rigging"), tagRow("t1", "Lighting")],
    assignments: [
      { partnership_id: "p1", tag_id: "t1" },
      { partnership_id: "p1", tag_id: "t2" },
      { partnership_id: "p1", tag_id: "t1" },
      { partnership_id: "p2", tag_id: "t9" },
    ],
  }
  for (const [role, isAdmin] of [["owner", true], ["admin", true], ["member", false]] as const) {
    const { client } = agency(role, rows)
    const state = await loadVendorExpertise(client)
    check(`${role} sees the tags`, [state.available, state.tags.map((t) => t.label)], [true, ["Lighting", "Rigging"]])
    check(`${role} manages the vocabulary`, state.isAdmin, isAdmin)
  }
  const loaded = agency("member", rows)
  check("several tags on one vendor, once each; an unknown tag is dropped", (await loadVendorExpertise(loaded.client)).byPartnership, { p1: ["t1", "t2"] })
  check(
    "every expertise read names the acting organization",
    loaded.calls.filter((c) => c.table.startsWith("vendor_expertise")).every((c) => c.filters.includes("lead_org_id=org-1")),
    true
  )
  check("signed out reads nothing", await loadVendorExpertise(fakeClient(() => ({}), null).client), VENDOR_EXPERTISE_UNAVAILABLE)

  // --- Delete, rename, merge (ruling 3) --------------------------------------------------------------
  const del = fakeClient(() => ({ data: [{ id: "t1" }] }))
  check("delete an unused tag", await deleteExpertiseTag(del.client, "t1"), { ok: true })
  check("delete touches that one tag and nothing else", del.calls.map((c) => [c.table, c.op, c.filters]), [["vendor_expertise_tags", "delete", ["id=t1"]]])
  const inUse = await deleteExpertiseTag(fakeClient(() => ({ error: { code: "23503", message: "fk" } })).client, "t1")
  check("a tag in use is refused", "error" in inUse && inUse.error.startsWith("A vendor still has this expertise."), true)
  const memberDelete = await deleteExpertiseTag(fakeClient(() => ({ data: [] })).client, "t1")
  check("a member's delete is reported, never a success", "error" in memberDelete && memberDelete.error.includes("owner or admin"), true)
  const memberRename = await renameExpertiseTag(fakeClient(() => ({ data: [] })).client, "t1", "Lights")
  check("a member's rename is reported", "error" in memberRename && memberRename.error.includes("owner or admin"), true)
  const memberMerge = await mergeExpertiseTags(fakeClient(() => ({ error: { code: "42501", message: "no" } })).client, "t1", "t2")
  check("a member's merge is reported", "error" in memberMerge && memberMerge.error.includes("owner or admin"), true)
  const failed = await errorsDuring(() => deleteExpertiseTag(fakeClient(() => ({ error: { code: "57014", message: "timeout" } })).client, "t1"))
  check("another failure is logged and reported", ["error" in failed.result, failed.errors], [true, 1])

  console.log(`vendor-expertise-client: ${passed} assertions passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
