/**
 * Plain assertion test for lib/vendor-expertise-client.ts against a fake browser client - no test
 * framework, no database, run with:
 *   npx -y tsx lib/vendor-expertise-client.test.ts
 */
import assert from "node:assert/strict"
import {
  deleteExpertiseTag,
  findLedPartnershipId,
  loadVendorExpertise,
  mergeExpertiseTags,
  renameExpertiseTag,
  saveVendorExpertise,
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

  // --- Before 125 is applied: hidden, and nothing in the console --------------------------------------
  for (const code of ["PGRST205", "42P01"]) {
    const { client } = fakeClient((c) => {
      if (c.table === "org_members") return c.filters.includes("org_id=org-1") ? { data: { role: "owner" } } : { data: [{ org_id: "org-1" }] }
      return { error: { code, message: "no such table" } }
    })
    const { result, errors } = await errorsDuring(() => loadVendorExpertise(client))
    check(`table missing (${code}): unavailable, no error printed`, [result, errors], [VENDOR_EXPERTISE_UNAVAILABLE, 0])
  }
  const denied = await errorsDuring(() =>
    loadVendorExpertise(
      fakeClient((c) => (c.table === "org_members" ? { data: [{ org_id: "org-1" }] } : { error: { code: "42501", message: "denied" } })).client
    )
  )
  check("any other failure is hidden from the page but logged", [denied.result.available, denied.errors], [false, 1])

  // --- More rows than one request returns ------------------------------------------------------------
  const many = Array.from({ length: 2300 }, (_, i) => ({ partnership_id: `p${i}`, tag_id: "t1" }))
  const big = fakeClient((c) => {
    if (c.table === "org_members") return c.filters.includes("org_id=org-1") ? { data: { role: "member" } } : { data: [{ org_id: "org-1" }] }
    if (c.table === "vendor_expertise_tags") return { data: [tagRow("t1", "Lighting")], count: 1 }
    const [from, to] = c.range ?? [0, many.length]
    return { data: many.slice(from, to + 1), count: many.length }
  })
  check("2300 tagged vendors all load", Object.keys((await loadVendorExpertise(big.client)).byPartnership).length, 2300)
  check("in three requests", big.calls.filter((c) => c.table === "vendor_expertise_assignments").map((c) => c.range), [[0, 999], [1000, 1999], [2000, 2999]])

  // --- Tagging a vendor (ruling 2) --------------------------------------------------------------------
  const save = fakeClient((c) => (c.table === "vendor_expertise_tags" ? { data: tagRow("t3", "Sound") } : {}))
  check("save: one new term, one kept, one removed", await saveVendorExpertise(save.client, "org-1", "p1", { tagIds: ["t1"], newLabels: ["Sound"] }, ["t1", "t2"]), { tagIds: ["t1", "t3"] })
  check("save writes only the difference", save.calls.map((c) => [c.table, c.op, c.payload ?? c.filters]), [
    ["vendor_expertise_tags", "insert", { lead_org_id: "org-1", label: "Sound" }],
    ["vendor_expertise_assignments", "upsert", [{ partnership_id: "p1", tag_id: "t3", lead_org_id: "org-1" }]],
    ["vendor_expertise_assignments", "delete", ["partnership_id=p1", "tag_id in t2"]],
  ])
  check("a tag already on the vendor is skipped, not refused", save.calls[1].options, { onConflict: "partnership_id,tag_id", ignoreDuplicates: true })

  // --- The vendor profile's pool row ----------------------------------------------------------------
  const led = fakeClient(() => ({ data: { id: "p1" } }))
  check("the profile finds the row", await findLedPartnershipId(led.client, "org-1", "vendor-1"), "p1")
  check("only a row this organization leads with this vendor", led.calls.map((c) => [c.table, c.filters]), [["partnerships", ["lead_org_id=org-1", "vendor_org_id=vendor-1"]]])
  check("no row, no section", await findLedPartnershipId(fakeClient(() => ({ data: null })).client, "org-1", "vendor-1"), null)
  const lookupFailed = await errorsDuring(() => findLedPartnershipId(fakeClient(() => ({ error: { code: "57014", message: "timeout" } })).client, "org-1", "vendor-1"))
  check("a failed lookup is logged and hides the section", [lookupFailed.result, lookupFailed.errors], [null, 1])

  // --- Delete, rename, merge (ruling 3)--------------------------------------------------------------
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
