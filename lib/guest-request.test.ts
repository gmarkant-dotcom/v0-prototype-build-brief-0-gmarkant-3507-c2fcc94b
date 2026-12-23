/** Run: npx -y tsx lib/guest-request.test.ts */
import assert from "node:assert/strict"
import { editUntil, guestMayEdit } from "./guest-request"

const now = Date.parse("2026-12-23T12:00:00Z")
const base = { vendor_email: "a@example.com", response_deadline: "2027-01-06T20:00:00Z", close_bidding_at_deadline: true }

// The link outlives the deadline: only the deadline is named.
const long = editUntil({ ...base, expires_at: "2027-02-01T12:00:00Z" }, "Harbor")
assert.match(long, /until the deadline, Jan 6, 2027\.$/)
assert.doesNotMatch(long, /link/)

// The link stops first: both times, and the way to keep access.
const short = editUntil({ ...base, expires_at: "2026-12-26T12:00:00Z" }, "Harbor")
assert.match(short, /here until Dec 26, 2026/)
assert.match(short, /account for a@example\.com you can change it until the deadline, Jan 6, 2027\.$/)

// No deadline: the agency's decision is the limit.
assert.equal(editUntil({ ...base, response_deadline: null }, "Harbor"), "You can change your bid until Harbor decides.")

// A decided bid, and one whose bidding closed at the deadline, cannot be changed.
assert.equal(guestMayEdit("submitted", base, now), true)
assert.equal(guestMayEdit("under_review", base, now), true)
assert.equal(guestMayEdit("awarded", base, now), false)
assert.equal(guestMayEdit("declined", base, now), false)
assert.equal(guestMayEdit("submitted", base, Date.parse("2027-01-07T00:00:00Z")), false)
assert.equal(guestMayEdit("submitted", { ...base, close_bidding_at_deadline: false }, Date.parse("2027-01-07T00:00:00Z")), true)

console.log("guest-request: all passed")
