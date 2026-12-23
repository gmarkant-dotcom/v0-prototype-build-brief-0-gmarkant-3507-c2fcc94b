/**
 * Plain assertion test for lib/pool-invite.ts. Run from the repository root with:
 *   npx -y tsx lib/pool-invite.test.ts
 */
import assert from "node:assert/strict"
import { decidePoolInvite, type PoolInviteRow } from "./pool-invite"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

const row = (status: string, over: Partial<PoolInviteRow> = {}): PoolInviteRow => ({
  id: status,
  status,
  vendor_org_id: "org-1",
  invitation_sent_at: null,
  ...over,
})
const act = (rows: PoolInviteRow[], matched = true) => {
  const d = decidePoolInvite(rows, matched)
  return d.action === "create" ? "create" : `${d.action} ${d.row.id}`
}

check("nobody yet", act([]), "create")
for (const matched of [true, false]) {
  for (const status of ["active", "pending", "suspended"]) {
    check(`${status} is refused, account matched ${matched}`, act([row(status)], matched), `refuse ${status}`)
  }
  check("declined or ended is invited again", act([row("terminated")], matched), "reinvite terminated")
  check("a removed vendor is invited again on the same row", act([row("removed")], matched), "reinvite removed")
  check("so is one who once accepted, account or not", act([row("removed", { vendor_org_id: null, accepted_at: "2026-01-01" })], matched), "reinvite removed")
}
check("a removed contact with no account who never accepted", act([row("removed", { vendor_org_id: null })], false), "refuse removed")
check("a removed contact who has an account by now", act([row("removed", { vendor_org_id: null })], true), "reinvite removed")
check("the row that names their organization is the one used", act([row("removed", { id: "by-email", vendor_org_id: null, accepted_at: "x" }), row("removed")]), "reinvite removed")

// Two rows for one vendor: the live one decides, whatever the order.
check("ended then active", act([row("terminated"), row("active")]), "refuse active")
check("removed then ended", act([row("removed"), row("terminated")]), "reinvite terminated")
check("removed vendor, then their new invitation", act([row("removed"), row("pending")]), "refuse pending")

// The wording says which of the four it is, and what to do.
const said = (r: PoolInviteRow) => {
  const d = decidePoolInvite([r], false)
  return d.action === "refuse" ? d.message : ""
}
const messages = [
  said(row("active")),
  said(row("suspended")),
  said(row("pending")),
  said(row("pending", { invitation_sent_at: "2026-12-01T00:00:00Z" })),
  said(row("removed", { vendor_org_id: null })),
]
check("each state has its own message", new Set(messages).size, messages.length)
for (const m of messages) {
  assert.ok(/already exists/i.test(m), m)
  assert.ok(!/\u2014/.test(m), "no em dash")
}
assert.ok(/resend/i.test(messages[3]) && !/resend/i.test(messages[2]), "only a sent invitation is resent")

console.log(`pool-invite: ${passed} checks passed`)
