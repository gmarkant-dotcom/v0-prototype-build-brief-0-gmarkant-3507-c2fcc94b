// Run: npx -y tsx lib/own-profile.test.ts
// The closed profile columns and the legal details, on a database before and after migration 131.
import assert from "node:assert/strict"
import { forgetWhatWorked, readCommercialTerms, readOwnProfile } from "./own-profile"
import { readLegalDetails, saveLegalDetails } from "./legal-details"

type Answer = { data: unknown; error: { message: string; code?: string } | null }
const MISSING_FUNCTION: Answer = { data: null, error: { message: "Could not find the function", code: "PGRST202" } }
const CLOSED: Answer = { data: null, error: { message: "permission denied for table profiles", code: "42501" } }
const MISSING_TABLE: Answer = { data: null, error: { message: "Could not find the table", code: "PGRST205" } }

/** Records every call and answers with what `reply` says for "rpc my_profile", "profiles select", "profiles update"... */
function fake(reply: (what: string, sent?: unknown) => Answer) {
  const calls: string[] = []
  const chain = (what: string, sent?: unknown) => {
    const ask = async () => { calls.push(what); return reply(what, sent) }
    const c: Record<string, unknown> = { maybeSingle: ask, then: (ok: (a: Answer) => unknown, no: (e: unknown) => unknown) => ask().then(ok, no) }
    for (const m of ["select", "eq", "order"]) c[m] = () => c
    return c
  }
  const client = {
    rpc: (name: string) => chain(`rpc ${name}`),
    from: (t: string) => ({ select: () => chain(`${t} select`), update: (v: unknown) => chain(`${t} update`, v), upsert: (v: unknown) => chain(`${t} upsert`, v) }),
  }
  return { calls, client: client as never }
}
let n = 0
const test = async (name: string, f: () => Promise<void>) => { forgetWhatWorked(); await f(); n++; console.log(`ok ${name}`) }

async function main() {
  await test("after 131 the function answers and the table is never asked", async () => {
    const { calls, client } = fake(() => ({ data: { is_admin: true }, error: null }))
    assert.deepEqual(await readOwnProfile(client, "u", "is_admin"), { data: { is_admin: true }, error: null })
    assert.deepEqual(calls, ["rpc my_profile"])
  })
  await test("before 131 the table answers, and the missing function is asked only once", async () => {
    const { calls, client } = fake((w) => (w.startsWith("rpc") ? MISSING_FUNCTION : { data: { is_admin: false }, error: null }))
    await readOwnProfile(client, "u", "is_admin")
    assert.deepEqual((await readOwnProfile(client, "u", "is_admin")).data, { is_admin: false })
    assert.deepEqual(calls, ["rpc my_profile", "profiles select", "profiles select"])
  })
  await test("131 arriving while the server runs is noticed", async () => {
    let applied = false
    const { client } = fake((w) => (w.startsWith("rpc") ? (applied ? { data: { is_admin: true }, error: null } : MISSING_FUNCTION) : applied ? CLOSED : { data: { is_admin: true }, error: null }))
    await readOwnProfile(client, "u", "is_admin")
    applied = true
    assert.deepEqual(await readOwnProfile(client, "u", "is_admin"), { data: { is_admin: true }, error: null })
  })
  await test("131 taken away again is noticed", async () => {
    let applied = true
    const { client } = fake((w) => (w.startsWith("rpc") ? (applied ? { data: { a: 1 }, error: null } : MISSING_FUNCTION) : { data: { a: 1 }, error: null }))
    await readOwnProfile(client, "u", "a")
    applied = false
    assert.equal((await readOwnProfile(client, "u", "a")).error, null)
  })
  await test("a failed read is an error, never an empty profile", async () => {
    const { calls, client } = fake(() => ({ data: null, error: { message: "timeout", code: "57014" } }))
    assert.equal((await readOwnProfile(client, "u", "a")).error?.code, "57014")
    assert.deepEqual(calls, ["rpc my_profile"])
  })
  await test("no row for a counterpart is nothing, and the table is not tried behind the database's back", async () => {
    const { calls, client } = fake(() => ({ data: null, error: null }))
    assert.deepEqual(await readCommercialTerms(client, "p"), { data: null, error: null })
    assert.deepEqual(calls, ["rpc profile_commercial_terms"])
  })

  const members = [{ org_id: "first", role: "member" }, { org_id: "own", role: "owner" }, { org_id: "active", role: "member" }]
  const company = (active: string | null, rest: (w: string, sent?: unknown) => Answer) => (w: string, sent?: unknown): Answer =>
    w === "org_members select" ? { data: members, error: null } : w === "profiles select" ? { data: { active_org_id: active }, error: null } : rest(w, sent)
  const details = { legal_entity_name: "Example", legal_entity_type: null, legal_ein: "00", legal_address: null, legal_state_of_incorporation: null }

  await test("legal details are saved for the company the person works as, else the one they own", async () => {
    for (const [active, want] of [["active", "active"], [null, "own"], ["left-it", "own"]] as const) {
      let sent: Record<string, unknown> = {}
      const { client } = fake(company(active, (_w, s) => { sent = s as Record<string, unknown>; return { data: null, error: null } }))
      assert.equal((await saveLegalDetails(client, "u", details)).error, null)
      assert.equal(sent.org_id, want)
      assert.equal(sent.updated_by, "u")
    }
  })
  await test("before 131 they are read from and saved on the person's profile", async () => {
    const { calls, client } = fake(company("active", (w) => (w.startsWith("organization_legal") ? MISSING_TABLE : w.startsWith("rpc") ? MISSING_FUNCTION : { data: null, error: null })))
    assert.equal((await readLegalDetails(client, "u")).error, null)
    assert.equal((await saveLegalDetails(client, "u", details)).error, null)
    assert.equal(calls.at(-1), "profiles update")
  })
  await test("a refusal is not taken for an old database", async () => {
    const { calls, client } = fake(company("active", () => ({ data: null, error: { message: "refused", code: "42501" } })))
    assert.equal((await saveLegalDetails(client, "u", details)).error?.code, "42501")
    assert.ok(!calls.includes("profiles update"))
  })
  console.log(`${n} passed`)
}
main().catch((e) => { console.error(e); process.exit(1) })
