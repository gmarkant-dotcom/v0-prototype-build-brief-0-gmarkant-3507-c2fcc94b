/** Tests for lib/server/email-link.ts. Run: npx -y tsx lib/server/email-link.test.ts */
import assert from "node:assert"
import { journeyDestination, readJourney } from "../auth-journey"
import { emailLinkParams, readEmailLink } from "./email-link"

const HASH = "pkce_0123456789abcdef0123456789abcdef"
let passed = 0
const check = (label: string, got: unknown, want: unknown) => {
  assert.deepStrictEqual(got, want, label)
  passed++
}
const at = (q: Record<string, string>) => emailLinkParams(`https://www.withligament.com/auth/callback?${new URLSearchParams(q)}`)

check("a link", readEmailLink(new URLSearchParams({ token_hash: HASH, type: "recovery" })), { tokenHash: HASH, type: "recovery" })
check("the cookie", readEmailLink(`recovery.${HASH}`), { tokenHash: HASH, type: "recovery" })
check("a change of address is not taken", readEmailLink(`email_change.${HASH}`), null)
for (const bad of [undefined, "", "recovery", "recovery.", `x.${HASH}`, "recovery.<script>", `recovery.${"a".repeat(300)}`]) check(`not a link: ${String(bad).slice(0, 20)}`, readEmailLink(bad), null)

const reset = at({ token_hash: HASH, type: "recovery", to: "https://www.withligament.com/auth/reset-password" })
check("a new password, asked for from the plain page", reset.get("next"), "/auth/reset-password")
const invited = at({ token_hash: HASH, type: "email", to: "https://www.withligament.com/auth/callback?invite=abcdefgh1234&email=a%40example.com&agency=Fern+%26+Co" })
check("an invitation survives", journeyDestination(readJourney(invited)), "/invitation/abcdefgh1234")
check("with its words", readJourney(invited).agency, "Fern & Co")
// Should the template ever hand the address over unescaped, it is still read whole.
const raw = emailLinkParams(`https://www.withligament.com/auth/callback?flow=recovery&token_hash=${HASH}&type=recovery&to=https://www.withligament.com/auth/callback?flow=recovery&next=%2Fauth%2Freset-password%3Finvite%3Dabcdefgh1234`)
check("an unescaped address", raw.get("next"), "/auth/reset-password?invite=abcdefgh1234")
check("the site's own address says nothing", at({ token_hash: HASH, type: "email", to: "https://www.withligament.com" }).get("next"), null)
check("another site is only ever a path of ours", readJourney(at({ type: "email", to: "https://evil.example/partner" })).next, "/partner")
check("the proof cannot come from inside", at({ token_hash: HASH, type: "email", to: "/auth/callback?token_hash=other_other_other&type=recovery" }).get("token_hash"), HASH)
check("the type neither", at({ token_hash: HASH, type: "email", to: "/auth/callback?type=recovery" }).get("type"), "email")
check("today's links are read as they are", at({ code: "c", flow: "recovery", next: "/auth/reset-password" }).toString(), "code=c&flow=recovery&next=%2Fauth%2Freset-password")
console.log(`email-link: ${passed} passed`)
