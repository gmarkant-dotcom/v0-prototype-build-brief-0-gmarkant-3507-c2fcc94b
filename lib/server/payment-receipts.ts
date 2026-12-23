/**
 * The vendor's payment confirmations (payment_milestone_receipts, migration 128), read under the
 * caller's own policies: the milestone's agency and the vendor it is for.
 *
 * Before 128 the table does not exist. `available` is then false and no screen offers or shows a
 * confirmation; nothing else changes.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { isMissingTableOrFunction } from "@/lib/server/db-missing"

const CHUNK = 100

export type PaymentReceipts = {
  /** False when the table is not there yet, or could not be read. */
  available: boolean
  confirmedAt: Map<string, string>
  /** A real failure. A missing table is not one. */
  error: { code?: string; message: string } | null
}

export async function readPaymentReceipts(
  supabase: SupabaseClient,
  milestoneIds: readonly string[]
): Promise<PaymentReceipts> {
  const confirmedAt = new Map<string, string>()
  const ids = [...new Set(milestoneIds.filter(Boolean))]
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("payment_milestone_receipts")
      .select("milestone_id, confirmed_at")
      .in("milestone_id", ids.slice(i, i + CHUNK))
    if (error) {
      return {
        available: false,
        confirmedAt: new Map(),
        error: isMissingTableOrFunction(error) ? null : { code: error.code, message: error.message },
      }
    }
    for (const row of data ?? []) confirmedAt.set(String(row.milestone_id), String(row.confirmed_at))
  }
  return { available: true, confirmedAt, error: null }
}
