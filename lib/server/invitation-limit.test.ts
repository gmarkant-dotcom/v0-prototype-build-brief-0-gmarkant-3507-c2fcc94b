/**
 * Invitations are counted before they are sent, and what was not sent is given back. No network, no email.
 * Run with: npx -y tsx lib/server/invitation-limit.test.ts
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import type { SupabaseClient } from "@supabase/supabase-js"
import { invitationLimitMessage, reserveInvitations } from "./invitation-limit"

type Answer = { data?: unknown; error?: { code: string } | null }
function server(reserve: Answer) {
  const calls: string[] = []
  const later: (() => Promise<void>)[] = []
  const service = { rpc: async (name: string, a: Record<string, unknown>) => (calls.push(`${name} ${a.p_count}`), name.startsWith("reserve") ? reserve : { error: null }) }
  return { deps: { service: service as unknown as SupabaseClient, later: (w: () => Promise<void>) => void later.push(w) }, calls, end: async () => { for (const w of later) await w() } }
}
const yes = { data: { allowed: true, day: "2026-12-24", sent: 3, left: 97, max: 100 }, error: null }

async function main() {
  console.error = () => {}

  // All three went out: nothing is given back.
  const all = server(yes)
  const t = await reserveInvitations("o", 3, all.deps)
  assert.equal(t.refused, null)
  t.sent(); t.sent(); t.sent()
  await all.end()
  assert.deepEqual(all.calls, ["reserve_invitations 3"])

  // One of three went out: two are given back.
  const some = server(yes)
  ;(await reserveInvitations("o", 3, some.deps)).sent()
  await some.end()
  assert.deepEqual(some.calls, ["reserve_invitations 3", "release_invitations 2"])

  // Not enough left: refused with a message that says how many, and nothing to give back.
  const full = server({ data: { allowed: false, day: "2026-12-24", sent: 95, left: 5, max: 100 }, error: null })
  const no = await reserveInvitations("o", 8, full.deps)
  assert.equal(no.refused?.status, 429)
  assert.equal((await no.refused!.json()).error, invitationLimitMessage(8, 5, 100))
  assert.match(invitationLimitMessage(8, 5, 100), /You have 5 left today and this would send 8\./)
  assert.match(invitationLimitMessage(1, 0, 100), /used up for today/)
  await full.end()
  assert.equal(full.calls.length, 1)

  // Nothing to invite, before 131, no server key: goes on. An error of the database stops.
  const none = server(yes)
  assert.equal((await reserveInvitations("o", 0, none.deps)).refused, null)
  assert.equal(none.calls.length, 0)
  assert.equal((await reserveInvitations("o", 1, server({ error: { code: "PGRST202" } }).deps)).refused, null)
  assert.equal((await reserveInvitations("o", 1, { service: null, later: () => {} })).refused, null)
  await assert.rejects(reserveInvitations("o", 1, server({ error: { code: "57014" } }).deps))

  // EVERY file that sends email either counts invitations, or is named here with what it sends.
  const NOT_INVITATIONS: Record<string, string> = {
    "app/api/contact/route.ts": "a contact message, to Ligament",
    "app/api/admin/notify-new-user/route.ts": "a new account, to Ligament",
    "app/api/projects/[id]/assignments/route.ts": "a request to a vendor that already works with the agency",
    "app/api/projects/[id]/onboarding/deploy/route.ts": "onboarding papers to a vendor that works with the agency",
    "app/api/rfp/guest/[token]/route.ts": "a guest's own confirmation",
    "lib/relationship-notifications.ts": "a partnership that ended or resumed",
    "lib/server/rfp-closure-notices.ts": "a request that closed",
    "lib/server/reinvite-vendor.ts": "an invitation: both routes that call it count, checked below",
    "lib/email.ts": "the sender itself",
  }
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "app", "lib"], { encoding: "utf8" })
    .split("\n").filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts") && existsSync(f))
  let counted = 0
  for (const f of files) {
    const s = readFileSync(f, "utf8")
    const sends = /\bsendTransactionalEmail\(/.test(s) && !(f in NOT_INVITATIONS)
    const reinvites = /await reinviteVendor\(/.test(s)
    if (!sends && !reinvites) continue
    assert.match(s, /await reserveInvitations\(/, `${f} sends email and does not count invitations`)
    assert.match(s, /\.refused\) return /, `${f} does not stop when the day's invitations are used up`)
    assert.match(s, /\.sent\(\)/, `${f} never says that an invitation went out`)
    counted += 1
  }
  assert.equal(counted, 7)
  console.log(`invitation-limit: all passed (${counted} routes send invitations, all counted)`)
}
void main().catch((e) => {
  console.log(e)
  process.exit(1)
})
