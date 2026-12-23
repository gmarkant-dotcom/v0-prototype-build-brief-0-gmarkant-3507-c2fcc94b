/**
 * Run with: npx -y tsx lib/bids-received.test.ts
 */
import assert from "node:assert/strict"
import { bidsNeedingVersionDate, countBidsReceivedSince } from "./bids-received"

const SINCE = "2026-12-01T00:00:00.000Z"
const today = "2026-12-22T09:00:00+00:00"
const november = "2026-11-20T09:00:00+00:00"

// The reported case: two signed-in bids today, one then awarded. Neither has a submitted_at.
const reported = [
  { id: "a", status: "submitted", submitted_at: null, created_at: today, updated_at: today },
  { id: "b", status: "awarded", submitted_at: null, created_at: today, updated_at: today },
]
assert.deepEqual(bidsNeedingVersionDate(reported, SINCE), ["a", "b"])
assert.equal(countBidsReceivedSince(reported, new Map([["a", today], ["b", today]]), SINCE), 2)
assert.equal(countBidsReceivedSince(reported, new Map(), SINCE), 2, "versions not readable: created_at decides")

for (const status of ["under_review", "shortlisted", "meeting_requested", "awarded", "declined"]) {
  assert.equal(countBidsReceivedSince([{ id: "x", status, submitted_at: today }], new Map(), SINCE), 1, status)
}
assert.equal(countBidsReceivedSince([{ id: "d", status: "draft", created_at: today, updated_at: today }], new Map(), SINCE), 0, "a draft was not received")

// Received in November, awarded in December.
const old = [{ id: "o", status: "awarded", submitted_at: null, created_at: november, updated_at: today }]
assert.equal(countBidsReceivedSince(old, new Map([["o", november]]), SINCE), 0)
// Started as a draft in November, submitted in December.
assert.equal(countBidsReceivedSince(old, new Map([["o", today]]), SINCE), 1)
// Not touched this month: no version read.
assert.deepEqual(bidsNeedingVersionDate([{ id: "z", status: "awarded", created_at: november, updated_at: november }], SINCE), [])
// The first instant of the month, in the format the database returns.
assert.equal(countBidsReceivedSince([{ id: "m", status: "submitted", submitted_at: "2026-12-01T00:00:00+00:00" }], new Map(), SINCE), 1)

console.log("bids-received: all passed")
