/** Tests for lib/invitation-resend.ts. Run: npx -y tsx lib/invitation-resend.test.ts */
import assert from "node:assert/strict"
import { canSendNow, invitationEnd, requestSendState, sendStateFrom } from "./invitation-resend"

const now = Date.parse("2026-12-23T12:00:00Z")
const hoursAgo = (h: number) => now - h * 60 * 60 * 1000
const row = (over: Parameters<typeof requestSendState>[0]) => ({ invite_token: "t", claimed_at: null, vendor_org_id: null, ...over })

const fresh = requestSendState(row({ invite_token_expires_at: invitationEnd(hoursAgo(1)) }))
assert.deepEqual(fresh, { kind: "sent", lastSentAt: "2026-12-23T11:00:00.000Z", nextSendAt: "2026-12-24T11:00:00.000Z" })
assert.equal(canSendNow(fresh, now), false, "an hour later: not yet")

const dayOld = requestSendState(row({ invite_token_expires_at: invitationEnd(hoursAgo(24)) }))
assert.equal(canSendNow(dayOld, now), true, "24 hours later: yes")

const lapsed = requestSendState(row({ invite_token_expires_at: invitationEnd(hoursAgo(24 * 40)) }))
assert.equal(canSendNow(lapsed, now), true, "an expired link can be sent again")

assert.equal(canSendNow(requestSendState(row({ invite_token_expires_at: null })), now), true, "never emailed: at once")
assert.deepEqual(requestSendState(row({ invite_token_expires_at: null, vendor_org_id: "o" })), { kind: "not-sent" }, "a vendor in the pool whose email failed")
assert.deepEqual(requestSendState(row({ invite_token_expires_at: invitationEnd(now), vendor_org_id: "o" })), { kind: "none" }, "already in their account")
assert.deepEqual(requestSendState(row({ invite_token_expires_at: invitationEnd(now), claimed_at: "x" })), { kind: "none" })
assert.deepEqual(requestSendState({ invite_token: null, invite_token_expires_at: null }), { kind: "none" }, "sent inside Ligament, no link")
assert.equal(canSendNow({ kind: "none" }, now), false)
assert.deepEqual(sendStateFrom(null), { kind: "not-sent" })
assert.equal(canSendNow(sendStateFrom(new Date(hoursAgo(23)).toISOString()), now), false)

console.log("invitation-resend: all checks passed")
