/**
 * Adding back a removed contact. Run with: npx -y tsx lib/partnership-state.test.ts
 */
import assert from "node:assert/strict"
import { importPartnerRows } from "./server/partner-pool-import"
import { canRestoreRemovedContact } from "./partnership-state"
import type { OrgId } from "./entitlements"

assert.equal(canRestoreRemovedContact({ status: "removed", vendor_org_id: null, accepted_at: null }), true)
assert.equal(canRestoreRemovedContact({ status: "removed", vendor_org_id: "org", accepted_at: null }), false)
assert.equal(canRestoreRemovedContact({ status: "removed", vendor_org_id: null, accepted_at: "2026-01-01" }), false)
for (const status of ["pending", "active", "suspended", "terminated", null]) {
  assert.equal(canRestoreRemovedContact({ status, vendor_org_id: null, accepted_at: null }), false, String(status))
}

// --- the importer, against a small in-memory stand-in for the database -----------------------------
type Row = Record<string, unknown>
function fakeDb(partnerships: Row[]) {
  const updates: Row[] = []
  const inserts: Row[] = []
  const from = (table: string) => {
    let rows = table === "partnerships" ? partnerships : []
    let patch: Row | null = null
    const run = () => {
      if (patch) {
        for (const r of rows) {
          updates.push(patch)
          Object.assign(r, patch)
        }
      }
      return { data: rows, error: null }
    }
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (c: string, v: unknown) => {
        rows = rows.filter((r) => r[c] === v)
        return q
      },
      in: () => q,
      limit: () => q,
      order: () => q,
      update: (p: Row) => {
        patch = p
        return q
      },
      insert: (p: Row[]) => {
        inserts.push(...p)
        rows = p
        return q
      },
      upsert: () => q,
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      single: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, bad),
    }
    return q
  }
  return { client: { from } as never, updates, inserts }
}
const LEAD = "lead-org" as unknown as OrgId
const add = (db: ReturnType<typeof fakeDb>, dryRun = false) =>
  importPartnerRows(db.client, LEAD, "caller", [{ email: "vendor@example.com" }], "manual", undefined, { dryRun })
const base = { id: "p1", lead_org_id: LEAD, partner_email: "vendor@example.com", vendor_org_id: null, accepted_at: null }

async function main() {
  const restored: Row = { ...base, status: "removed" }
  const a = fakeDb([restored])
  assert.equal((await add(a, true))[0].outcome, "added")
  assert.equal(restored.status, "removed", "a dry run writes nothing")
  assert.equal((await add(a))[0].outcome, "added")
  assert.equal(restored.status, "pending", "reported added, and is")
  assert.equal(a.inserts.length, 0, "no second row")

  for (const former of [{ accepted_at: "2026-01-01" }, { vendor_org_id: "vendor-org" }]) {
    const row: Row = { ...base, status: "removed", ...former }
    const b = fakeDb([row])
    for (const dryRun of [true, false]) {
      const [r] = await add(b, dryRun)
      assert.equal(r.outcome, "duplicate")
      assert.equal(r.flag, "removed")
    }
    assert.equal(row.status, "removed")
    assert.equal(b.updates.length, 0)
  }

  const c = fakeDb([{ ...base, status: "pending" }])
  assert.equal((await add(c))[0].outcome, "added")
  assert.equal("status" in c.updates[0], false, "a contact who was not removed keeps its status unwritten")

  // A removed row beside a current one: the current one is the match, whichever comes first.
  const live: Row = { ...base, id: "p2", status: "active" }
  const old: Row = { ...base, status: "removed" }
  for (const rows of [[live, old], [old, live]]) {
    assert.equal((await add(fakeDb(rows)))[0].reason, "Already in your pool")
    assert.equal(old.status, "removed")
  }
  console.log("partnership-state: all passed")
}
void main()
