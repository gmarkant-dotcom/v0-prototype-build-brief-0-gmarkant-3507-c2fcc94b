/**
 * Plain assertion test for the insert path of lib/milestone-events.ts - no test framework, run with:
 *   npx -y tsx lib/milestone-events.test.ts
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import type { OrgId } from "./entitlements"
import { recordMilestones, withoutForeignPartnerships, type MilestoneEvent } from "./milestone-events"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

type Row = { actor_side: string; org_id: string; partnership_id: string | null; vendor_org_id: string | null }
const row = (org_id: string, partnership_id: string | null, actor_side = "agency") => ({ org_id, partnership_id, actor_side })
const LEADS = new Map([["p-a", "A"], ["p-b", "B"]])

// --- the pure rule -----------------------------------------------------------------------------------
check("own partnership: nothing to remove", withoutForeignPartnerships([row("A", "p-a")], LEADS), null)
check("no partnership: nothing to remove", withoutForeignPartnerships([row("A", null)], LEADS), null)
check("no rows", withoutForeignPartnerships([], LEADS), null)
check("another agency's partnership is removed, the rest kept", withoutForeignPartnerships([row("A", "p-a"), row("A", "p-b")], LEADS), [row("A", "p-a"), row("A", null)])
check("an unreadable partnership is removed", withoutForeignPartnerships([row("A", "p-x")], LEADS), [row("A", null)])
check("a vendor row is never changed", withoutForeignPartnerships([row("A", "p-b", "vendor")], LEADS), null)

// --- the insert ---------------------------------------------------------------------------------------
/** Answers like the database: with `guarded`, an agency row naming a foreign partnership refuses the batch. */
function fakeClient(guarded: boolean, code = "42501") {
  const state = { inserts: [] as Row[][], stored: [] as Row[], lookups: 0 }
  const client = {
    from: (table: string) =>
      table === "partnerships"
        ? {
            select: () => ({
              in: async (_c: string, ids: string[]) => {
                state.lookups++
                return { data: ids.filter((i) => LEADS.has(i)).map((id) => ({ id, lead_org_id: LEADS.get(id) })), error: null }
              },
            }),
          }
        : {
            insert: async (rows: Row[]) => {
              state.inserts.push(rows)
              const refused = guarded && rows.some((r) => r.partnership_id && LEADS.get(r.partnership_id) !== r.org_id)
              if (refused) return { error: { code, message: "refused" } }
              state.stored.push(...rows)
              return { error: null }
            },
          },
  }
  return { client: client as unknown as Parameters<typeof recordMilestones>[0], state }
}
const event = (partnershipId: string | null, extra: Partial<MilestoneEvent> = {}): MilestoneEvent => ({
  eventType: "rfp.broadcast",
  orgId: "A" as OrgId,
  actorId: "u1",
  partnershipId,
  subjectType: "project",
  ...extra,
})

async function main() {
  // The refusals below are the point of the test; their log lines are not.
  console.warn = () => {}
  console.error = () => {}

  const before = fakeClient(false)
  await recordMilestones(before.client, [event("p-a"), event("p-b")])
  check("before 124: one insert, no lookup", [before.state.inserts.length, before.state.lookups], [1, 0])
  check("before 124: rows as sent", before.state.stored.map((r) => r.partnership_id), ["p-a", "p-b"])

  const clean = fakeClient(true)
  await recordMilestones(clean.client, [event("p-a"), event(null)])
  check("after 124: a clean batch is one insert, no lookup", [clean.state.inserts.length, clean.state.lookups], [1, 0])

  const mixed = fakeClient(true)
  await recordMilestones(mixed.client, [event("p-a"), event("p-b")])
  check("after 124: a mixed broadcast keeps every row", mixed.state.stored.map((r) => r.partnership_id), ["p-a", null])
  check("after 124: tried twice, looked up once", [mixed.state.inserts.length, mixed.state.lookups], [2, 1])

  const vendor = fakeClient(true)
  await recordMilestones(vendor.client, [event("p-b", { eventType: "bid.submit", actorSide: "vendor", subjectType: "bid" })])
  check("a refused vendor row is not retried", [vendor.state.inserts.length, vendor.state.stored.length], [1, 0])

  const other = fakeClient(true, "23503")
  await recordMilestones(other.client, [event("p-b")])
  check("another error is not retried", [other.state.inserts.length, other.state.stored.length], [1, 0])

  // --- project.create, as POST /api/projects sends it: an account, so no address and no error -----------
  let errors = 0
  console.error = () => { errors++ }
  const created = fakeClient(true)
  await recordMilestones(created.client, [event(null, { eventType: "project.create" })])
  check("project.create is recorded and logs no error", [created.state.stored.length, errors], [1, 0])
  await recordMilestones(created.client, [event(null, { eventType: "project.create", actorEmail: "person@example.invalid" })])
  check("an address beside an account is still reported", errors > 0, true)
  const route = readFileSync(new URL("../app/api/projects/route.ts", import.meta.url), "utf8")
  check("POST /api/projects sends no address", /^\s*actorEmail\s*:/m.test(route), false)

  console.log(`milestone-events: ${passed} assertions passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
