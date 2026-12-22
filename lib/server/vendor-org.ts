import { createClient as createServiceClient } from "@supabase/supabase-js"
import { resolveOrgIdForUser, type OrgId, type OrgLookupClient } from "@/lib/entitlements"

/**
 * The organization of a vendor's person, for deciding whether that company is already in the pool.
 *
 * SERVICE ROLE: a person can read only their own membership row, so on the caller's client the
 * answer for anybody else is always null, and a vendor already in the pool looked new. Use it for
 * that decision only, for an account the caller was already able to match, and never return the id.
 * Falls back to `client` when the service role is not configured.
 */
export async function resolveVendorOrgId(profileId: string, client: OrgLookupClient): Promise<OrgId | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    console.error("[vendor-org] service role not configured; using the caller's own access")
    return resolveOrgIdForUser(profileId, client)
  }
  return resolveOrgIdForUser(profileId, createServiceClient(url, key, { auth: { persistSession: false } }))
}
