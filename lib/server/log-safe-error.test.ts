/** Tests for lib/server/log-safe-error.ts. Run: npx -y tsx lib/server/log-safe-error.test.ts */
import assert from "node:assert"
import { logSafeError, withoutGuestToken } from "./log-safe-error"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

const TOKEN = "fictional-token-0123456789"

for (const text of [
  `could not fetch https://store.example/rfp-guest-uploads/${TOKEN}/brief.pdf`,
  `could not fetch rfp-guest-uploads%2F${TOKEN}%2Fbrief.pdf`,
  `see https://site.example/rfp/${TOKEN}?x=1`,
  `see /api/rfp/guest/${TOKEN}`,
  `see /api/rfp/guest/${TOKEN}/attach-existing-account`,
  `see /api/rfp/guest/file?token=${TOKEN}&url=a`,
  `see /rfp/respond/${TOKEN}`,
  `see /auth/sign-up?next=%2Frfp%2Frespond%2F${TOKEN}&source=a`,
  `see /invitation/${TOKEN}`,
  `see /join/${TOKEN}`,
  `see /auth/login?next=%2Fjoin%2F${TOKEN}`,
  `see /auth/login?invite=${TOKEN}&email=a`,
  `see /auth/login?next=%2Finvitation%2F${TOKEN}`,
]) {
  check(`no token left in: ${text}`, withoutGuestToken(text).includes(TOKEN), false)
  check(`marked as removed: ${text}`, withoutGuestToken(text).includes("[removed]"), true)
}
check("ordinary text is unchanged", withoutGuestToken("Vercel Blob: the store is unavailable"), "Vercel Blob: the store is unavailable")
check("the route's own name is unchanged", withoutGuestToken("/api/rfp/guest/upload"), "/api/rfp/guest/upload")
check("a route's pattern is unchanged", withoutGuestToken("/rfp/respond/[token] and /join/[token]"), "/rfp/respond/[token] and /join/[token]")
check("the route that sends guest links is unchanged", withoutGuestToken("/api/agency/rfp/magic-link"), "/api/agency/rfp/magic-link")
check("an error keeps its name", logSafeError(new TypeError(`bad rfp-guest-uploads/${TOKEN}/a.pdf`)), {
  name: "TypeError",
  message: "bad rfp-guest-uploads/[removed]/a.pdf",
})
check("extra fields of an error are not carried", Object.keys(logSafeError(Object.assign(new Error("x"), { url: TOKEN }))), ["name", "message"])
check("something that is not an error", logSafeError("plain"), { name: "string", message: "plain" })

console.log(`log-safe-error: ${passed} passed`)
