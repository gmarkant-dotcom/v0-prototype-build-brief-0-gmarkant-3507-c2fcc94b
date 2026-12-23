import { createClient as createServiceClient, type SupabaseClient } from "@supabase/supabase-js"

/**
 * A COMPANY AND ITS CONTACT PERSON, from the id in a link. Both company pages use it
 * (/api/agency/pool/[partnerId] and /api/partner/network/[agencyId]).
 *
 * A company page is opened with an organization id. The name is the organization's; the logo, text
 * and contact details are on the profile of its designated contact. Older links, and the
 * marketplace, pass that person's profile id instead, so an id that is not a company is tried as one.
 *
 * GRANTS NOTHING. The first two reads use the caller's session, so a name comes back only for a
 * company the caller may already see. When that finds nothing, the service role answers one question
 * only: who is this company's contact. The caller still has to be allowed to read that person's
 * profile, by its own session or because the profile is listed in the marketplace.
 */
export type CompanyContact = {
  /** Null when the caller may not see the company, or the id is a person's. */
  orgId: string | null
  orgName: string | null
  /** Null only when the company has no designated contact. */
  contactUserId: string | null
}

type OrgRow = { id: string; name: string | null; primary_contact_user_id: string | null }

const COLUMNS = "id, name, primary_contact_user_id"

const toContact = (row: OrgRow): CompanyContact => ({
  orgId: row.id,
  orgName: row.name?.trim() || null,
  contactUserId: row.primary_contact_user_id,
})

async function contactOfUnseenCompany(id: string): Promise<string | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  const service = createServiceClient(url, key, { auth: { persistSession: false } })
  const { data, error } = await service.from("organizations").select("primary_contact_user_id").eq("id", id).maybeSingle()
  if (error) console.error("[company-contact] contact lookup failed", { code: error.code })
  return (data?.primary_contact_user_id as string | null | undefined) ?? null
}

export async function readCompanyContact(client: SupabaseClient, id: string): Promise<CompanyContact> {
  const byId = await client.from("organizations").select(COLUMNS).eq("id", id).maybeSingle<OrgRow>()
  if (byId.data) return toContact(byId.data)

  const byContact = await client
    .from("organizations")
    .select(COLUMNS)
    .eq("primary_contact_user_id", id)
    .limit(1)
    .maybeSingle<OrgRow>()
  if (byContact.data) return toContact(byContact.data)

  return { orgId: null, orgName: null, contactUserId: (await contactOfUnseenCompany(id)) ?? id }
}
