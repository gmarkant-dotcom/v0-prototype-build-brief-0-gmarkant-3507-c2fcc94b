/** Run with: npx -y tsx lib/guest-link-time.test.ts */
import assert from "node:assert/strict"
import { guestLinkExpiry, guestLinkLasts } from "./guest-link-time"

const NOW = Date.parse("2026-12-24T12:00:00.000Z")
const later = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString()
let passed = 0
const check = (label: string, actual: unknown, expected: unknown) => {
  assert.deepEqual(actual, expected, label)
  passed++
}
const rows: [string, string | null | undefined, string, string][] = [
  ["no bid date", null, later(72), "for 72 hours"],
  ["not a date", "soon", later(72), "for 72 hours"],
  ["a date that has passed", later(-5), later(72), "for 72 hours"],
  ["tomorrow", later(24), later(72), "for 72 hours"],
  ["exactly 72 hours", later(72), later(72), "for 72 hours"],
  ["two weeks", later(336), later(336), "until the bids are due, on January 7, 2027"],
  ["89 days", later(89 * 24), later(89 * 24), "until the bids are due, on January 7, 2027"],
  ["half a year", later(180 * 24), later(90 * 24), "for 90 days"],
]
for (const [label, deadline, expiry, words] of rows) {
  check(label, guestLinkExpiry(deadline, NOW), expiry)
  check(`${label}, in words`, guestLinkLasts(deadline, "January 7, 2027", NOW), words)
}
console.log(`guest-link-time: ${passed} passed`)
