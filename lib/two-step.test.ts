/** Tests for lib/two-step.ts. Run: npx -y tsx lib/two-step.test.ts */
import assert from "node:assert"
import { readFileSync } from "node:fs"
import { codePage, owesCode, sessionOwesCode } from "./two-step"

const token = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`
const person = { id: "p1", factors: [{ status: "verified" }] }
let passed = 0
const check = (label: string, got: unknown, want: unknown) => {
  assert.deepStrictEqual(got, want, label)
  passed++
}

check("no factor", owesCode({ id: "p1" }, token({ aal: "aal1", sub: "p1" })), false)
check("a factor that was never finished", owesCode({ id: "p1", factors: [{ status: "unverified" }] }, token({ aal: "aal1", sub: "p1" })), false)
check("the password only", owesCode(person, token({ aal: "aal1", sub: "p1" })), true)
check("the code was given", owesCode(person, token({ aal: "aal2", sub: "p1" })), false)
check("a name with letters outside ASCII in the token", owesCode(person, token({ aal: "aal2", sub: "p1", user_metadata: { full_name: "Zoë Åkesson" } })), false)
check("another person's token", owesCode(person, token({ aal: "aal2", sub: "p2" })), true)
for (const bad of [null, undefined, "", "x", "a.b.c"]) check(`an unreadable token: ${bad}`, owesCode(person, bad), true)
check("the way back", codePage("/partner/rfps/1?tab=bid"), "/auth/mfa-verify?next=%2Fpartner%2Frfps%2F1%3Ftab%3Dbid")

async function main() {
  let asked = 0
  const client = { auth: { getSession: async () => (asked++, { data: { session: { access_token: token({ aal: "aal1", sub: "p1" }) } } }) } }
  check("no factor", await sessionOwesCode(client, { id: "p1", factors: [] }), false)
  check("and nothing more was asked", asked, 0)
  check("a factor", await sessionOwesCode(client, person), true)

  // Every server session goes through one of the two guarded places.
  check("server.ts guards", /sessionOwesCode\(/.test(readFileSync("lib/supabase/server.ts", "utf8")), true)
  check("middleware guards", /owesCode/.test(readFileSync("middleware.ts", "utf8")), true)
  console.log(`two-step: ${passed} passed`)
}
main()
