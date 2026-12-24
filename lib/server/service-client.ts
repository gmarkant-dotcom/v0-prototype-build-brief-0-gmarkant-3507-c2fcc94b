/**
 * The server's own database client, which row security does not limit. Only for what a person must not be
 * able to do themselves: counting, and recording who opened a file. Null when the key is not configured.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js"

export function serviceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  return url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null
}
