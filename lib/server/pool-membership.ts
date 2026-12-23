import { resolveOrgIdsForUsers, type OrgLookupClient } from "@/lib/entitlements"
import { canRestoreRemovedContact } from "@/lib/partnership-state"

type PoolRow = {
  vendor_org_id: string | null
  partner_email: string | null
  status: string | null
  accepted_at: string | null
}

const POOL_COLUMNS = "vendor_org_id, partner_email, status, accepted_at"

/**
 * Which of these addresses are former vendors of this agency with no current row: removed, and not
 * simply put back by adding them again. The scan says so instead of "Already in pool".
 */
export async function findFormerVendorEmails(
  service: OrgLookupClient,
  agencyOrgId: string,
  emails: string[],
  profileIdByEmail: ReadonlyMap<string, string>
): Promise<Set<string>> {
  const { rows, orgIdByProfileId } = await readPoolRows(service, agencyOrgId, emails, profileIdByEmail)
  return new Set(
    emails
      .map((email) => email.toLowerCase())
      .filter((email) => {
        const profileId = profileIdByEmail.get(email)
        const orgId = profileId ? orgIdByProfileId.get(profileId) : undefined
        const mine = rows.filter(
          (r) => r.partner_email?.toLowerCase() === email || (orgId !== undefined && r.vendor_org_id === orgId)
        )
        return (
          mine.length > 0 &&
          mine.every((r) => r.status === "removed") &&
          mine.some((r) => !canRestoreRemovedContact(r, Boolean(profileId)))
        )
      })
  )
}

/** Two .in() reads, never one hand-built .or(): the addresses come from message headers. */
async function readPoolRows(
  service: OrgLookupClient,
  agencyOrgId: string,
  emails: string[],
  profileIdByEmail: ReadonlyMap<string, string>
) {
  const orgIdByProfileId = await resolveOrgIdsForUsers(Array.from(profileIdByEmail.values()), service)
  const orgIds = Array.from(new Set(orgIdByProfileId.values()))
  const read = (column: string, values: string[]) =>
    values.length > 0
      ? service.from("partnerships").select(POOL_COLUMNS).eq("lead_org_id", agencyOrgId).in(column, values)
      : Promise.resolve({ data: [] })
  const [byEmail, byOrg] = await Promise.all([read("partner_email", emails), read("vendor_org_id", orgIds)])
  return { rows: [...(byEmail.data ?? []), ...(byOrg.data ?? [])] as PoolRow[], orgIdByProfileId }
}

/**
 * Which of these addresses are already in this agency's vendor pool, lower-cased.
 *
 * An address is in the pool when a row carries it, or when a row belongs to the ORGANIZATION of
 * the account that holds it. `profileIdByEmail` holds people, and vendor_org_id is an organization:
 * the people are turned into their organizations first, never compared with it directly.
 *
 * SERVICE ROLE: nobody can read another person's membership row.
 */
export async function findEmailsInPool(
  service: OrgLookupClient,
  agencyOrgId: string,
  emails: string[],
  profileIdByEmail: ReadonlyMap<string, string>
): Promise<Set<string>> {
  const poolEmails = new Set<string>()
  const poolOrgIds = new Set<string>()
  const { rows, orgIdByProfileId } = await readPoolRows(service, agencyOrgId, emails, profileIdByEmail)

  for (const row of rows) {
    // A removed contact the import would bring back is offered, not badged "Already in pool".
    if (canRestoreRemovedContact(row)) continue
    if (row.vendor_org_id) poolOrgIds.add(row.vendor_org_id)
    if (row.partner_email) poolEmails.add(row.partner_email.toLowerCase())
  }

  return new Set(
    emails
      .map((email) => email.toLowerCase())
      .filter((email) => {
        const profileId = profileIdByEmail.get(email)
        const orgId = profileId ? orgIdByProfileId.get(profileId) : undefined
        return poolEmails.has(email) || (orgId !== undefined && poolOrgIds.has(orgId))
      })
  )
}
