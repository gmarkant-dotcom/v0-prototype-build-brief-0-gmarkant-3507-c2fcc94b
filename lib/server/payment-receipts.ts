/**
 * The vendor's payment confirmations (payment_milestone_receipts, migration 128), read under the
 * caller's own policies: the milestone's agency and the vendor it is for.
 *
 * Before 128 the table does not exist. `available` is then false and no screen offers or shows a
 * confirmation; nothing else changes. Between 128 and 131 a confirmation has a date and no amount:
 * `amountsKept` is then false, and nothing is said about the amount.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import type { ReceiptFields } from "@/lib/payment-receipt"
import { isMissingColumn, isMissingTableOrFunction } from "@/lib/server/db-missing"

const CHUNK = 100

export type PaymentReceipts = {
  /** False when the table is not there yet, or could not be read. */
  available: boolean
  confirmedAt: Map<string, string>
  /** What was confirmed (131). Null for a confirmation older than 131 whose amount could not be proved. */
  confirmedMoney: Map<string, { amount: number; currency: string } | null>
  amountsKept: boolean
  /** A real failure. A missing table is not one. */
  error: { code?: string; message: string } | null
}

export async function readPaymentReceipts(
  supabase: SupabaseClient,
  milestoneIds: readonly string[]
): Promise<PaymentReceipts> {
  const confirmedAt = new Map<string, string>()
  const confirmedMoney: PaymentReceipts["confirmedMoney"] = new Map()
  let amountsKept = true
  const ids = [...new Set(milestoneIds.filter(Boolean))]
  for (let i = 0; i < ids.length; i += CHUNK) {
    const read = (columns: string) =>
      supabase.from("payment_milestone_receipts").select(columns).in("milestone_id", ids.slice(i, i + CHUNK))
    let { data, error } = await read(amountsKept ? "milestone_id, confirmed_at, confirmed_amount, confirmed_currency" : "milestone_id, confirmed_at")
    if (amountsKept && isMissingColumn(error)) {
      amountsKept = false
      ;({ data, error } = await read("milestone_id, confirmed_at"))
    }
    if (error) {
      return {
        available: false,
        confirmedAt: new Map(),
        confirmedMoney: new Map(),
        amountsKept: false,
        error: isMissingTableOrFunction(error) ? null : { code: error.code, message: error.message },
      }
    }
    for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
      const id = String(row.milestone_id)
      confirmedAt.set(id, String(row.confirmed_at))
      confirmedMoney.set(
        id,
        row.confirmed_amount == null || row.confirmed_currency == null
          ? null
          : { amount: Number(row.confirmed_amount), currency: String(row.confirmed_currency) }
      )
    }
  }
  return { available: true, confirmedAt, confirmedMoney, amountsKept, error: null }
}

/** One payment's confirmation, as both payment routes return it. */
export function receiptFields(receipts: PaymentReceipts, milestoneId: string): ReceiptFields {
  const at = receipts.confirmedAt.get(milestoneId) ?? null
  return { receipt_confirmed_at: at, receipt_confirmed: at && receipts.amountsKept ? (receipts.confirmedMoney.get(milestoneId) ?? "not recorded") : null }
}

/** The database's refusal to change or delete a payment the vendor confirmed (131, confirmed_payment_guard). */
export function isConfirmedPaymentRefusal(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "LG13P"
}
