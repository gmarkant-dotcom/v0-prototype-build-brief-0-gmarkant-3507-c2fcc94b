/**
 * Plain assertion test for lib/server/mailbox-connect.ts: who a mailbox can be connected for.
 * No test framework, no network, run with:
 *   npx -y tsx lib/server/mailbox-connect.test.ts
 */
import assert from "node:assert/strict"
import { GOOGLE_MAILBOX } from "../google-email"
import { MICROSOFT_MAILBOX } from "../microsoft-email"
import { mailboxConnectErrorMessage } from "../mailbox-connect-messages"
import { checkMailboxReturn, decodeMailboxState, encodeMailboxState, mailboxCookieValue } from "./mailbox-connect"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

const ANNA = "11111111-1111-4111-8111-111111111111"
const BEN = "22222222-2222-4222-8222-222222222222"
const NONCE = "n".repeat(43)
const OTHER_NONCE = "m".repeat(43)
const state = encodeMailboxState({ nonce: NONCE, returnUrl: "/agency/pool?import=email" })
const good = { cookie: mailboxCookieValue(NONCE, ANNA), state, sessionUserId: ANNA, code: "code", providerError: null }

check("the person who started it, in the same browser", checkMailboxReturn(good), { ok: true, code: "code", returnUrl: "/agency/pool?import=email" })

const refused = (label: string, change: Partial<Parameters<typeof checkMailboxReturn>[0]>, error: string) => {
  const result = checkMailboxReturn({ ...good, ...change })
  check(`refused: ${label}`, result.ok ? "accepted" : result.error, error)
}
refused("no cookie (another browser, or a second use)", { cookie: undefined }, "not_matched")
refused("an empty cookie", { cookie: "" }, "not_matched")
refused("another person is signed in", { sessionUserId: BEN }, "not_matched")
refused("nobody is signed in", { sessionUserId: null }, "not_matched")
refused("the link of another connection", { state: encodeMailboxState({ nonce: OTHER_NONCE, returnUrl: "/agency/pool" }) }, "not_matched")
refused("the cookie of another person", { cookie: mailboxCookieValue(NONCE, BEN) }, "not_matched")
refused("the one-time value itself as the cookie", { cookie: NONCE }, "not_matched")
refused("no state", { state: null }, "not_matched")
refused("a state that is not ours", { state: "not-a-state" }, "not_matched")
refused("a short one-time value", { state: encodeMailboxState({ nonce: "", returnUrl: "/" }), cookie: mailboxCookieValue("", ANNA) }, "not_matched")
refused("no code", { code: null }, "connection_failed")
refused("the person pressed cancel", { providerError: "access_denied", code: null }, "cancelled")
refused("a provider error", { providerError: "server_error" }, "connection_failed")
// A mismatch is reported as a mismatch even when the provider also sent an error.
refused("a mismatch with a provider error", { cookie: undefined, providerError: "access_denied" }, "not_matched")

// A person id placed in the state is ignored, and is never written into one.
const named = Buffer.from(JSON.stringify({ userId: BEN, nonce: NONCE, returnUrl: "/agency/pool" })).toString("base64url")
check("a person id in the link is ignored", decodeMailboxState(named), { nonce: NONCE, returnUrl: "/agency/pool" })
check("our own link names nobody", Object.keys(JSON.parse(Buffer.from(state, "base64url").toString("utf8"))).sort(), ["nonce", "returnUrl"])

for (const returnUrl of ["https://example.test/", "//example.test", "/\\example.test", "/%2fexample.test"]) {
  check(`return page kept inside the site: ${returnUrl}`, decodeMailboxState(encodeMailboxState({ nonce: NONCE, returnUrl }))?.returnUrl, "/agency/pool")
}

const cookie = mailboxCookieValue(NONCE, ANNA)
check("the cookie does not carry the one-time value or the person", cookie.includes(NONCE) || cookie.includes(ANNA), false)

// The addresses registered with Google and Microsoft do not change.
process.env.GOOGLE_EMAIL_CLIENT_ID = "fictional-google"
process.env.MICROSOFT_EMAIL_CLIENT_ID = "fictional-microsoft"
const redirectOf = (url: string) => new URL(new URL(url).searchParams.get("redirect_uri") ?? "").pathname
check("Google return address", redirectOf(GOOGLE_MAILBOX.authUrl(state)), "/api/auth/google-email/callback")
check("Microsoft return address", redirectOf(MICROSOFT_MAILBOX.authUrl(state)), "/api/auth/microsoft-email/callback")
check("Google carries the state", new URL(GOOGLE_MAILBOX.authUrl(state)).searchParams.get("state"), state)
check("Microsoft carries the state", new URL(MICROSOFT_MAILBOX.authUrl(state)).searchParams.get("state"), state)
check("scopes saved as before", [GOOGLE_MAILBOX.scopes, MICROSOFT_MAILBOX.scopes], ["https://www.googleapis.com/auth/gmail.readonly", "Mail.Read offline_access"])

check("every refusal has a message", ["connection_failed", "not_matched", "cancelled"].every((e) => Boolean(mailboxConnectErrorMessage(e))), true)
check("text from the address is never shown", [mailboxConnectErrorMessage("hello"), mailboxConnectErrorMessage("toString"), mailboxConnectErrorMessage(null)], [null, null, null])

console.log(`mailbox-connect: ${passed} assertions passed`)
