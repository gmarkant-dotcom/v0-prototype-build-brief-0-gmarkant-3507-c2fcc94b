"use client"

import { useState } from "react"
import useSWR from "swr"
import { CheckCircle, Clock, DollarSign, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatDateOnly } from "@/lib/budget/hooks"
import { isDemoMode } from "@/lib/demo-data"
import { isMilestoneOverdue, isMilestonePaid, isMilestoneSettled } from "@/lib/partner-payments"
import { confirmedAmountText, vendorReceiptNote, type ReceiptFields } from "@/lib/payment-receipt"
import { sayError } from "@/lib/say-error"
import { cn, formatDate } from "@/lib/utils"

/**
 * THE VENDOR'S PAYMENT SCHEDULE: what the agency planned to pay and when, and the vendor's own word that it
 * arrived. With a projectId it is one project's; without, every project's. Vendor portal (light).
 *
 * "Confirm receipt" never changes the agency's record: it is the vendor's confirmation beside it (128).
 */

const URL_BASE = "/api/partner/payments"

/** With the vendor's own confirmation (migration 128) and the amount it covered (131). */
type Milestone = ReceiptFields & {
  id: string
  title: string
  amount: number
  currency: string
  due_date: string
  status: string
  /** The agency's date. */
  paid_at: string | null
  partnership_id: string | null
  project_id: string
  project_name: string
}
type Payments = { milestones: Milestone[]; partnerships: { partnership_id: string; agency_name: string }[]; receipts_available: boolean }

/** The agency's own statuses, the only three payment_milestones allows. */
const STATUS_LABEL: Record<string, string> = { pending: "Pending", invoiced: "Invoiced", paid: "Marked paid by agency" }

async function load(url: string): Promise<Payments> {
  const res = await fetch(url, { credentials: "same-origin", cache: "no-store" })
  const body = await res.json().catch(() => null)
  if (!res.ok || !Array.isArray(body?.milestones)) throw new Error(typeof body?.error === "string" ? body.error : "")
  return body
}

export function PaymentSchedule({ projectId, className }: { projectId?: string; className?: string }) {
  const { data, error, isLoading, mutate } = useSWR(isDemoMode() ? null : URL_BASE, load, { revalidateOnFocus: false, shouldRetryOnError: false })
  const [saving, setSaving] = useState<string | null>(null)
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null)

  /** Saves the vendor's own word, never the agency's record. The screen shows what the server stored. */
  async function confirm(id: string, received: boolean) {
    setSaving(id)
    setFailed(null)
    try {
      const res = await fetch(`${URL_BASE}/${encodeURIComponent(id)}/receipt`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ received }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof d?.error === "string" ? d.error : "")
      await mutate((now) => now && { ...now, milestones: now.milestones.map((m) => (m.id === id ? { ...m, receipt_confirmed_at: d.receipt_confirmed_at ?? null, receipt_confirmed: d.receipt_confirmed ?? null } : m)) }, { revalidate: false })
    } catch (e) {
      setFailed({ id, text: sayError(e, "Failed to save your confirmation") })
    } finally {
      setSaving(null)
    }
  }

  const milestones = (data?.milestones ?? []).filter((m) => !projectId || m.project_id === projectId)
  const agency = new Map((data?.partnerships ?? []).map((p) => [p.partnership_id, p.agency_name]))

  return (
    <section className={cn("space-y-3", className)} aria-label="Payment schedule">
      <h3 className="font-display font-bold text-base text-vendor-foreground">Payment schedule</h3>
      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-vendor-muted">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading your payments
        </p>
      ) : error ? (
        <p role="alert" className="text-sm text-red-600">
          {sayError(error, "Failed to load your payments")}{" "}
          <button type="button" className="underline" onClick={() => void mutate()}>
            Try again
          </button>
        </p>
      ) : milestones.length === 0 ? (
        <p className="text-sm text-vendor-muted">No payments are scheduled yet. When an agency plans one, its amount and date appear here, and you confirm it when the money arrives.</p>
      ) : (
        <ul className="space-y-2">
          {milestones.map((m) => {
            const overdue = isMilestoneOverdue(m)
            const note = data?.receipts_available ? vendorReceiptNote(m.status, m.receipt_confirmed_at) : null
            return (
              <li key={m.id} className={cn("rounded-lg border p-3", isMilestoneSettled(m) ? "border-success/30 bg-success/15" : overdue ? "border-destructive/30 bg-destructive/15" : "border-vendor-border bg-vendor-surface")}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex-1 min-w-[12rem]">
                    <div className="font-display font-bold text-sm text-vendor-foreground break-words">{m.title}</div>
                    {!projectId && (
                      <div className="font-mono text-2xs text-vendor-muted mt-0.5 break-words">
                        {[m.project_name, m.partnership_id ? agency.get(m.partnership_id) : null].filter(Boolean).join(", ")}
                      </div>
                    )}
                    <div className="flex items-center gap-2 mt-0.5 font-mono text-2xs text-vendor-muted flex-wrap">
                      <span className="flex items-center gap-1">
                        <DollarSign className="w-3 h-3" />
                        {m.currency} {m.amount.toLocaleString("en-US")}
                      </span>
                      <span className={cn("flex items-center gap-1", overdue && "text-destructive")}>
                        <Clock className="w-3 h-3" />
                        Due {formatDateOnly(m.due_date)}
                      </span>
                      <span className={cn("px-1.5 py-0.5 rounded uppercase", isMilestonePaid(m.status) ? "bg-green-100 text-green-900" : overdue ? "bg-destructive/15 text-destructive" : "bg-gray-100 text-vendor-muted-strong")}>
                        {overdue ? "Overdue" : STATUS_LABEL[m.status] || m.status}
                      </span>
                    </div>
                    {m.paid_at && <p className="font-mono text-2xs text-green-900 mt-1">Marked paid by the agency {formatDate(m.paid_at)}</p>}
                    {m.receipt_confirmed_at && <p className="font-mono text-2xs text-green-900 mt-1">You confirmed receipt{confirmedAmountText(m.receipt_confirmed)}, {formatDate(m.receipt_confirmed_at)}</p>}
                    {note && <p className="text-xs text-vendor-muted-strong mt-1">{note}</p>}
                    {failed?.id === m.id && (
                      <p role="alert" className="text-xs text-red-600 mt-1">
                        {failed.text}
                      </p>
                    )}
                  </div>
                  {data?.receipts_available && (
                    <Button size="sm" variant="vendor-outline" className="h-7 shrink-0" disabled={saving !== null} onClick={() => void confirm(m.id, !m.receipt_confirmed_at)}>
                      {saving === m.id ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : m.receipt_confirmed_at ? null : <CheckCircle className="w-3 h-3 mr-1" />}
                      {m.receipt_confirmed_at ? "Take back" : "Confirm receipt"}
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
