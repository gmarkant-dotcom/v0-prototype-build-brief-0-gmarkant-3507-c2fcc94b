/**
 * Plain assertion test for lib/server/pool-membership.ts. Run from the repository root with:
 *   npx -y tsx lib/server/pool-membership.test.ts
 */
import assert from "node:assert/strict"
import type { OrgLookupClient } from "../entitlements"
import { findEmailsInPool, findFormerVendorEmails } from "./pool-membership"

type Row = Record<string, unknown>

const TABLES: Record<string, Row[]> = {
  org_members: [
    { user_id: "user-new", org_id: "org-new", role: "owner" },
    { user_id: "user-colleague", org_id: "org-new", role: "member" },
    // A company created before migration 079: its id is its founder's.
    { user_id: "user-old", org_id: "user-old", role: "owner" },
    { user_id: "user-stranger", org_id: "org-stranger", role: "owner" },
    { user_id: "user-former", org_id: "org-former", role: "owner" },
  ],
  partnerships: [
    // Newer company, invited under an address that is not the account's.
    { lead_org_id: "org-a", vendor_org_id: "org-new", partner_email: "billing@new.example", status: "active", accepted_at: "x" },
    { lead_org_id: "org-a", vendor_org_id: "user-old", partner_email: null, status: "active", accepted_at: "x" },
    { lead_org_id: "org-a", vendor_org_id: null, partner_email: "typed@contact.example", status: "pending", accepted_at: null },
    { lead_org_id: "org-a", vendor_org_id: null, partner_email: "gone@contact.example", status: "removed", accepted_at: null },
    { lead_org_id: "org-a", vendor_org_id: "org-former", partner_email: "f@former.example", status: "removed", accepted_at: "x" },
    // Another agency's vendor.
    { lead_org_id: "org-b", vendor_org_id: "org-stranger", partner_email: "s@stranger.example", status: "active", accepted_at: "x" },
  ],
}

const client: OrgLookupClient = {
  from: (table: string) => {
    let rows = TABLES[table] ?? []
    const query = {
      select: () => query,
      eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), query),
      in: (c: string, vs: unknown[]) => ((rows = rows.filter((r) => vs.includes(r[c]))), query),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
    }
    return query
  },
}

const PEOPLE = new Map([
  ["ana@new.example", "user-new"],
  ["col@new.example", "user-colleague"],
  ["old@old.example", "user-old"],
  ["s@stranger.example", "user-stranger"],
  ["owner@former.example", "user-former"],
])

async function main() {
  const emails = [...PEOPLE.keys(), "typed@contact.example", "gone@contact.example", "nobody@nowhere.example"]
  const found = await findEmailsInPool(client, "org-a", emails, PEOPLE)
  const expected: Record<string, boolean> = {
    "ana@new.example": true, // the bug: a newer company's person was offered again
    "col@new.example": true, // and so was a colleague
    "old@old.example": true,
    "typed@contact.example": true,
    "owner@former.example": true, // a former vendor is still badged, as before
    "s@stranger.example": false, // in another agency's pool only
    "gone@contact.example": false, // a removed contact is offered again, as before
    "nobody@nowhere.example": false,
  }
  for (const [email, inPool] of Object.entries(expected)) assert.equal(found.has(email), inPool, email)
  assert.equal((await findEmailsInPool(client, "org-a", [], new Map())).size, 0, "nothing to look up")

  // A former vendor is named as one: by their organization, or because the address has an account now.
  // A current row for the same address wins.
  const former = await findFormerVendorEmails(client, "org-a", emails, PEOPLE)
  assert.deepEqual([...former], ["owner@former.example"])
  const withAccount = new Map([["gone@contact.example", "user-without-organization"]])
  assert.deepEqual([...(await findFormerVendorEmails(client, "org-a", ["gone@contact.example"], withAccount))], ["gone@contact.example"])
  console.log(`pool-membership: ${Object.keys(expected).length + 3} checks passed`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
