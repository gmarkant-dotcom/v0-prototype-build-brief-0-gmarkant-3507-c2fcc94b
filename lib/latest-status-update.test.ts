/**
 * Plain assertion test for lib/latest-status-update.ts and lib/server/read-status-updates.ts - no test
 * framework, run with:
 *   npx -y tsx lib/latest-status-update.test.ts
 */
import assert from "node:assert/strict"
import { isAgencyOverrideNote, latestUpdateByAssignment, updatesNeedingAttention } from "./latest-status-update"
import { readStatusUpdates, type StatusUpdateRow } from "./server/read-status-updates"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

let nextId = 0
/** One update. `day` orders them: a higher day is newer. */
function update(assignment: string, day: number, status: string, is_resolved = false, extra: Partial<StatusUpdateRow> = {}): StatusUpdateRow {
  nextId++
  return {
    id: `u${String(nextId).padStart(5, "0")}`,
    project_assignment_id: assignment,
    project_id: "p1",
    partnership_id: "s1",
    status,
    budget_status: "on_budget",
    completion_pct: 50,
    notes: null,
    is_resolved,
    created_at: `2026-03-${String(day).padStart(2, "0")}T10:00:00+00:00`,
    ...extra,
  }
}
const alertCount = (rows: StatusUpdateRow[]) => updatesNeedingAttention(rows).length

// --- needs attention ---------------------------------------------------------------------------------
check("no updates", alertCount([]), 0)
check("newest on_track over older delayed and blocked", alertCount([update("a", 1, "delayed"), update("a", 2, "blocked"), update("a", 3, "on_track")]), 0)
check("newest complete over an older blocked", alertCount([update("a", 1, "blocked"), update("a", 2, "complete")]), 0)
check("newest blocked", alertCount([update("a", 1, "on_track"), update("a", 2, "blocked")]), 1)
check("three unresolved problems on one assignment are one alert", alertCount([update("a", 1, "at_risk"), update("a", 2, "delayed"), update("a", 3, "blocked")]), 1)
check("newest resolved over an older unresolved", alertCount([update("a", 1, "delayed"), update("a", 2, "blocked", true)]), 0)
check("older resolved, newest unresolved", alertCount([update("a", 1, "delayed", true), update("a", 2, "delayed")]), 1)
check("two assignments are counted separately", alertCount([update("a", 1, "blocked"), update("b", 1, "delayed")]), 2)
check("one assignment recovering does not clear the other", alertCount([update("a", 1, "blocked"), update("b", 1, "delayed"), update("a", 2, "on_track")]), 1)
for (const [status, expected] of [["on_track", 0], ["complete", 0], ["at_risk", 1], ["delayed", 1], ["blocked", 1]] as const) {
  check(`${status} alone`, alertCount([update("a", 1, status)]), expected)
}
check("an agency override counts as the latest", alertCount([update("a", 1, "blocked"), update("a", 2, "on_track", false, { notes: "[Agency override] Spoke with the vendor" })]), 0)

// --- latest ------------------------------------------------------------------------------------------
const latestStatus = (rows: StatusUpdateRow[]) => latestUpdateByAssignment(rows).get("a")?.status
const ordered = [update("a", 1, "delayed"), update("a", 2, "blocked"), update("a", 3, "on_track")]
check("oldest first", latestStatus(ordered), "on_track")
check("newest first", latestStatus([...ordered].reverse()), "on_track")
check("no updates has no latest", latestStatus([]), undefined)
const at = (created_at: string, status: string) => update("a", 1, status, false, { created_at })
const micro = [at("2026-03-01T10:00:00.123457+00:00", "on_track"), at("2026-03-01T10:00:00.123456+00:00", "blocked")]
check("microseconds decide", latestStatus(micro), "on_track")
check("microseconds decide, reversed", latestStatus([...micro].reverse()), "on_track")
const tie = [at("2026-03-01T10:00:00+00:00", "blocked"), at("2026-03-01T10:00:00+00:00", "on_track")]
check("a tie gives the same row in either order", latestStatus(tie), latestStatus([...tie].reverse()))

// --- agency override ---------------------------------------------------------------------------------
check("override with a note", isAgencyOverrideNote("[Agency override] Spoke with the vendor"), true)
check("override without a note", isAgencyOverrideNote("[Agency override]"), true)
check("a vendor note", isAgencyOverrideNote("Waiting on the [Agency override]"), false)
check("no note", isAgencyOverrideNote(null), false)

// --- the paged read ----------------------------------------------------------------------------------
/** Answers like the database API: newest first, never more than `cap` rows, no sign of a cut. */
function fakeClient(rows: StatusUpdateRow[], cap: number, failOnRequest = 0) {
  const sorted = [...rows].sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1))
  const state = { requests: 0, orders: [] as string[] }
  const query = {
    select: () => query,
    in: () => query,
    order: (column: string) => {
      state.orders.push(column)
      return query
    },
    range: async (from: number, to: number) => {
      state.requests++
      if (state.requests === failOnRequest) return { data: null, error: { message: "read failed" }, count: null }
      return { data: sorted.slice(from, Math.min(to + 1, from + cap)), error: null, count: sorted.length }
    },
  }
  return { client: { from: () => query } as unknown as Parameters<typeof readStatusUpdates>[0], state }
}

async function main() {
  // A busy assignment posts 2500 updates, all newer than the only update on a quiet one.
  const busy = Array.from({ length: 2500 }, () => update("busy", 20, "on_track"))
  const rows = [...busy, update("quiet", 1, "blocked")]

  const paged = fakeClient(rows, 1000)
  const read = await readStatusUpdates(paged.client, "project_id", ["p1"])
  check("reads every row past 1000", [read.error, read.data.length, new Set(read.data.map((r) => r.id)).size], [null, 2501, 2501])
  check("in three requests", paged.state.requests, 3)
  check("ordered by time, then id", paged.state.orders.slice(0, 2), ["created_at", "id"])
  check("the quiet assignment is not missed", updatesNeedingAttention(read.data).map((r) => r.project_assignment_id), ["quiet"])

  const lowCap = await readStatusUpdates(fakeClient(rows, 400).client, "project_id", ["p1"])
  check("a lower server cap does not cut the list", lowCap.data.length, 2501)

  const small = fakeClient([update("a", 1, "on_track")], 1000)
  await readStatusUpdates(small.client, "project_id", ["p1"])
  check("a short list takes one request", small.state.requests, 1)

  const failed = await readStatusUpdates(fakeClient(rows, 1000, 2).client, "project_id", ["p1"])
  check("a failed page is an error, not a part", [failed.data.length, failed.error?.message], [0, "read failed"])

  const none = fakeClient(rows, 1000)
  check("no ids", (await readStatusUpdates(none.client, "partnership_id", [])).data, [])
  check("no ids makes no request", none.state.requests, 0)

  console.log(`latest-status-update: ${passed} assertions passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
