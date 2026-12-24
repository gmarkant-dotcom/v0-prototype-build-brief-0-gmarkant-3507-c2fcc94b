/**
 * A company's tax number, legal name and address. Since migration 131 they belong to the COMPANY
 * (organization_legal_details): its members read and write them, an active partner reads them, nobody else. On a
 * database without 131 they are still five columns on the person's own profile.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { readOwnProfile, type ReadError } from "@/lib/own-profile"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = SupabaseClient<any, any, any>

export type LegalDetails = {
  legal_entity_name: string | null
  legal_entity_type: string | null
  legal_ein: string | null
  legal_address: string | null
  legal_state_of_incorporation: string | null
}
const COLUMNS = "legal_entity_name, legal_entity_type, legal_ein, legal_address, legal_state_of_incorporation"
const NO_COMPANY: ReadError = { message: "Your account is not linked to a company yet.", code: "no_company" }

/** The table is not on this database. PostgREST says PGRST205; the database itself says 42P01. */
const isMissingTable = (error: ReadError | null | undefined) => error?.code === "PGRST205" || error?.code === "42P01"

/** The company the person works as, else the one they own, else the first: the rule 131 used to move the details. */
async function companyOf(client: Client, userId: string): Promise<{ orgId: string | null; error: ReadError | null }> {
  const [person, memberships] = await Promise.all([
    client.from("profiles").select("active_org_id").eq("id", userId).maybeSingle(),
    client.from("org_members").select("org_id, role, created_at").eq("user_id", userId).order("created_at", { ascending: true }),
  ])
  const error = person.error ?? memberships.error
  if (error) return { orgId: null, error }
  const rows = (memberships.data ?? []) as { org_id: string; role: string }[]
  const mine = rows.find((m) => m.org_id === person.data?.active_org_id) ?? rows.find((m) => m.role === "owner") ?? rows[0]
  return { orgId: mine?.org_id ?? null, error: null }
}

/** Null data with no error: nothing filled in yet. */
export async function readLegalDetails(client: Client, userId: string): Promise<{ data: LegalDetails | null; error: ReadError | null }> {
  const company = await companyOf(client, userId)
  if (company.error) return { data: null, error: company.error }
  if (!company.orgId) return { data: null, error: null }
  const { data, error } = await client.from("organization_legal_details").select(COLUMNS).eq("org_id", company.orgId).maybeSingle()
  if (isMissingTable(error)) return readOwnProfile<LegalDetails>(client, userId, COLUMNS)
  return { data: data as LegalDetails | null, error }
}

export async function saveLegalDetails(client: Client, userId: string, details: LegalDetails): Promise<{ error: ReadError | null }> {
  const company = await companyOf(client, userId)
  if (company.error) return { error: company.error }
  if (!company.orgId) return { error: NO_COMPANY }
  const now = new Date().toISOString()
  const { error } = await client
    .from("organization_legal_details")
    .upsert({ org_id: company.orgId, ...details, updated_by: userId, updated_at: now }, { onConflict: "org_id" })
  if (!isMissingTable(error)) return { error }
  const old = await client.from("profiles").update({ ...details, updated_at: now }).eq("id", userId)
  return { error: old.error }
}
