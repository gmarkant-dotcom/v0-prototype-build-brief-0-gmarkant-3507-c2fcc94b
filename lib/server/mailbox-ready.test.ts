/** Tests for lib/server/mailbox-ready.ts. Run: npx -y tsx lib/server/mailbox-ready.test.ts */
import assert from "node:assert"
import { readyMailboxes } from "./mailbox-ready"

const google = { GOOGLE_EMAIL_CLIENT_ID: "a", GOOGLE_EMAIL_CLIENT_SECRET: "b" }
const microsoft = { MICROSOFT_EMAIL_CLIENT_ID: "a", MICROSOFT_EMAIL_CLIENT_SECRET: "b" }
const key = { TOKEN_ENCRYPTION_KEY: "k" }

assert.deepStrictEqual(readyMailboxes({}), [], "no keys")
assert.deepStrictEqual(readyMailboxes({ ...google, ...microsoft }), [], "nowhere to keep the connection safely")
assert.deepStrictEqual(readyMailboxes({ ...key, ...google }), ["google"], "one of two")
assert.deepStrictEqual(readyMailboxes({ ...key, ...google, ...microsoft }), ["google", "microsoft"], "both")
assert.deepStrictEqual(readyMailboxes({ ...key, ...google, GOOGLE_EMAIL_CLIENT_SECRET: "" }), [], "half of a pair is not ready")

console.log("mailbox-ready: 5 passed")
