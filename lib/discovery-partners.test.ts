/**
 * Which discovered people the caller works with. Run with: npx -y tsx lib/discovery-partners.test.ts
 */
import assert from "node:assert/strict"
import { counterpartOrgIds, partnerProfileIds } from "./discovery-partners"
import type { OrgId } from "./entitlements"

const ME = ["my-org"] as unknown as OrgId[]
const rows = [
  { lead_org_id: "my-org", vendor_org_id: "org-active", status: "active" },
  { lead_org_id: "my-org", vendor_org_id: "org-pending", status: "pending" },
  { lead_org_id: "org-lead", vendor_org_id: "my-org", status: "active" },
  { lead_org_id: "my-org", vendor_org_id: "org-no-contact", status: "active" },
  { lead_org_id: "my-org", vendor_org_id: null, status: "pending" },
]
const contacts = [
  { id: "org-active", primary_contact_user_id: "person-active" },
  { id: "org-pending", primary_contact_user_id: "person-pending" },
  { id: "org-lead", primary_contact_user_id: "person-lead" },
  { id: "org-no-contact", primary_contact_user_id: null },
]

assert.deepEqual(counterpartOrgIds(rows, ME), ["org-active", "org-pending", "org-lead", "org-no-contact"])
const { any, active } = partnerProfileIds(rows, ME, contacts)
assert.deepEqual([...any].sort(), ["person-active", "person-lead", "person-pending"])
assert.deepEqual([...active].sort(), ["person-active", "person-lead"], "a pending partner's email stays hidden")
assert.equal(any.has("org-active"), false, "an organization id is never treated as a person")

// If the organizations could not be read, nobody is matched and no email is shown.
assert.equal(partnerProfileIds(rows, ME, []).active.size, 0)

console.log("discovery-partners: all passed")
