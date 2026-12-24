import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * WHAT A COMPANY IS CALLED WHEN IT WRITES TO ANOTHER ONE.
 *
 * The name is organizations.name. It used to be read from the profile of the PERSON who pressed the
 * button (profiles.company_name). That is the same text for a founder, and wrong for everybody else: a
 * colleague's own profile holds nothing, or the name of a company they had before, and the vendor got an
 * email from a company it has never heard of.
 *
 * `orgId` must be the caller's own company on this record. Its members can read its row, so the caller's
 * session is enough. The profile is a last resort, for a company whose name is empty.
 */
type NamedPerson = { company_name?: string | null; full_name?: string | null } | null | undefined

export async function companyNameOf(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: SupabaseClient<any, any, any> | { from: (table: string) => any },
  orgId: string | null | undefined,
  fallback: string,
  person?: NamedPerson
): Promise<string> {
  if (orgId) {
    const { data, error } = await client.from("organizations").select("name").eq("id", orgId).maybeSingle()
    if (error) console.error("[company-name] could not read the company's name", { orgId, code: error.code })
    const name = (data?.name as string | null | undefined)?.trim()
    if (name) return name
  }
  return person?.company_name?.trim() || person?.full_name?.trim() || fallback
}
