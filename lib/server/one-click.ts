import { createClient as createServiceClient } from "@supabase/supabase-js"

/** Two identical rows made within this time are one click made twice. */
const DOUBLE_CLICK_MS = 15_000

/**
 * True when another row like this one was made a moment earlier. The row just made is then deleted, and
 * the caller stops before it tells anybody. Both of two simultaneous requests have written by now, so
 * the later one sees the earlier one; checking before the write would let both through.
 *
 * The delete uses the service role, because an agency has no delete policy on some of these tables. It
 * can only reach `row.id`, which the caller has just created itself.
 */
export async function withdrawSecondClick(
  table: "partnerships" | "onboarding_packages",
  row: { id: string; created_at: string },
  sameAs: Record<string, string>
): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return false
  const service = createServiceClient(url, key, { auth: { persistSession: false } })
  const since = new Date(new Date(row.created_at).getTime() - DOUBLE_CLICK_MS).toISOString()
  const { data, error } = await service
    .from(table)
    .select("id")
    .match(sameAs)
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(1)
  if (error || !data?.[0] || data[0].id === row.id) return false
  const { error: deleteError } = await service.from(table).delete().eq("id", row.id)
  if (deleteError) console.error("[one-click] the second row could not be withdrawn", { table, code: deleteError.code })
  return true
}
