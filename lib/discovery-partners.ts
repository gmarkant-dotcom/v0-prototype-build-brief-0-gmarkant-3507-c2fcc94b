import { callerOwnsOrg, type OrgId } from "@/lib/entitlements"
import { isActivePartnership } from "@/lib/partnership-state"

/**
 * Which discovered people the caller already works with.
 *
 * Partnerships name ORGANIZATIONS and discovery returns PEOPLE. The two ids match only for accounts
 * older than migration 079, so each organization is turned into its primary contact here. An
 * organization with no known contact is left out: the email stays hidden.
 */
export type DiscoveryPartnership = { lead_org_id: string | null; vendor_org_id: string | null; status: string | null }

export function counterpartOrgIds(rows: readonly DiscoveryPartnership[], callerOrgIds: readonly OrgId[]): string[] {
  const ids = rows.map((p) => (callerOwnsOrg(callerOrgIds, p.lead_org_id) ? p.vendor_org_id : p.lead_org_id))
  return Array.from(new Set(ids.filter((id): id is string => Boolean(id))))
}

export function partnerProfileIds(
  rows: readonly DiscoveryPartnership[],
  callerOrgIds: readonly OrgId[],
  contacts: readonly { id: string; primary_contact_user_id: string | null }[]
): { any: Set<string>; active: Set<string> } {
  const profileByOrg = new Map(contacts.map((o) => [o.id, o.primary_contact_user_id]))
  const profilesFor = (subset: readonly DiscoveryPartnership[]) =>
    new Set(
      counterpartOrgIds(subset, callerOrgIds)
        .map((id) => profileByOrg.get(id))
        .filter((id): id is string => Boolean(id))
    )
  return { any: profilesFor(rows), active: profilesFor(rows.filter((p) => isActivePartnership(p))) }
}
