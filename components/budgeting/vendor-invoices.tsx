"use client"

import { useMemo, useState } from "react"
import { AlertTriangle, ExternalLink, ScanText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BudgetDialog } from "./budget-dialog"
import { ActionMessage, labelClass, QuietEmpty, selectClass } from "./budget-states"
import { formatDateOnly, useChart, useLines, useVendorInvoices } from "@/lib/budget/hooks"
import { useRefreshProject } from "@/lib/budget/use-refresh"
import { BudgetApiError, budgetPost, errorMessage, projectBase } from "@/lib/budget/client-api"
import { centsToDecimalString } from "@/lib/budget/money"
import {
  formatInvoiceAmount,
  INVOICE_STATUS_LABEL,
  invoiceReadErrorText,
  MAX_RETURN_REASON,
  readingDifferences,
  warningText,
  type InvoiceStatus,
} from "@/lib/invoices/invoices"
import type { AgencyInvoice } from "@/lib/invoices/api-types"
import { formatDateTime } from "@/lib/utils"
import { useShowSection } from "@/lib/use-show-section"

/**
 * INVOICES VENDORS SENT (migration 129). Agency portal, on the project's Documents tab.
 *
 * A waiting invoice is in no total: it is shown apart, with its own sum. A person accepts it, which makes
 * one ledger entry, or returns it with a reason the vendor reads. Reading the file with the AI is a click,
 * never automatic, and only fills in suggestions. Every vendor text is rendered as plain text.
 */

const chip = "inline-flex rounded-full border px-2 py-0.5 font-mono text-2xs uppercase tracking-wider"
const TONE: Record<InvoiceStatus, string> = {
  submitted: "border-warning/40 bg-warning/10 text-warning",
  accepted: "border-success/40 bg-success/10 text-success",
  returned: "border-destructive/40 bg-destructive/10 text-destructive",
  withdrawn: "border-border bg-white/5 text-foreground-muted",
}

const countText = (n: number) => `${n} vendor ${n === 1 ? "invoice" : "invoices"} waiting for review`

/** Above the tabs, whichever tab is open. Nothing when nothing waits. */
export function WaitingInvoicesBanner({ projectId, onReview }: { projectId: string; onReview: () => void }) {
  const { data } = useVendorInvoices(projectId)
  if (!data?.waitingCount) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3">
      <p className="text-sm text-foreground">
        {countText(data.waitingCount)}, {formatInvoiceAmount(data.waitingCents)}.{" "}
        <span className="text-foreground-muted">Not in any total until accepted.</span>
      </p>
      <Button variant="outline" size="sm" className="border-border font-mono" onClick={onReview}>
        Review
      </Button>
    </div>
  )
}

export function VendorInvoicesPanel({ projectId }: { projectId: string }) {
  const invoices = useVendorInvoices(projectId)
  const refresh = useRefreshProject(projectId)
  const section = useShowSection<HTMLElement>("invoices", !invoices.isLoading)
  const base = `${projectBase(projectId)}/invoices`
  const [reading, setReading] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null)
  const [accepting, setAccepting] = useState<AgencyInvoice | null>(null)
  const [returning, setReturning] = useState<AgencyInvoice | null>(null)
  const [showDecided, setShowDecided] = useState(false)

  const { waiting, decided } = useMemo(() => {
    const byId = new Map<string, AgencyInvoice>()
    for (const i of invoices.data?.invoices ?? []) byId.set(i.id, i)
    const all = [...byId.values()]
    return { waiting: all.filter((i) => i.status === "submitted").reverse(), decided: all.filter((i) => i.status !== "submitted") }
  }, [invoices.data])

  if (invoices.isLoading) return null
  if (invoices.error) {
    // A fault here must not hide the project's documents.
    return (
      <p role="alert" className="text-sm text-warning">
        Vendor invoices could not be loaded: {errorMessage(invoices.error)}{" "}
        <button type="button" className="underline" onClick={() => void invoices.mutate()}>
          Try again
        </button>
      </p>
    )
  }
  if (!invoices.data?.enabled) {
    return (
      <section className="rounded-lg border border-border bg-white/5 p-4">
        <div className={labelClass}>Vendor invoices</div>
        <p className="text-sm text-foreground-muted">Receiving invoices from vendors is not switched on yet.</p>
      </section>
    )
  }

  async function read(invoice: AgencyInvoice) {
    setReading(invoice.id)
    setMessage(null)
    try {
      await budgetPost(`${base}/${invoice.id}/read`, {})
      setMessage({ tone: "ok", text: `Invoice ${invoice.invoiceNumber} was read. Check what it found before you accept.` })
    } catch (e) {
      const code = e instanceof BudgetApiError ? e.code : null
      const text =
        code === "usage_limit_reached"
          ? "You have used this month's AI analyses. You can still accept the invoice without the AI."
          : e instanceof BudgetApiError && e.status >= 422 && code
            ? invoiceReadErrorText(code)
            : errorMessage(e)
      setMessage({ tone: "error", text })
    } finally {
      setReading(null)
      await refresh()
    }
  }

  async function finished(text: string) {
    setAccepting(null)
    setReturning(null)
    setMessage({ tone: "ok", text })
    await refresh()
  }

  const view = (i: AgencyInvoice) => (
    <Button variant="outline" size="sm" className="h-7 border-border font-mono" asChild>
      <a href={`${base}/${encodeURIComponent(i.id)}/file`} target="_blank" rel="noopener noreferrer">
        <ExternalLink className="w-3.5 h-3.5" /> View
      </a>
    </Button>
  )

  return (
    <section ref={section} className="scroll-mt-6 rounded-lg border border-border bg-white/5 p-4 space-y-4" aria-label="Vendor invoices">
      <div>
        <div className={labelClass}>Vendor invoices</div>
        <p className="text-sm text-foreground-muted">
          {waiting.length > 0
            ? `${countText(waiting.length)}, ${formatInvoiceAmount(invoices.data.waitingCents)}. They are in no total until you accept them.`
            : "Invoices your vendors send for awarded work are reviewed here. Accepting one adds it to the ledger."}
        </p>
      </div>
      <ActionMessage message={message} />

      {waiting.length === 0 ? (
        <QuietEmpty>No invoices are waiting for review.</QuietEmpty>
      ) : (
        <ul className="space-y-3">
          {waiting.map((i) => {
            const busy = reading === i.id || i.reading?.state === "reading"
            const values = i.reading?.values
            const differences = values ? readingDifferences(i, values, formatDateOnly) : []
            return (
              <li key={i.id} className="rounded-lg border border-border p-3 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm text-foreground break-words">
                      <span className="font-display font-bold">{i.vendorName}</span> · {formatInvoiceAmount(i.amountCents)}
                    </div>
                    <div className="font-mono text-2xs text-foreground-muted mt-0.5 break-words">
                      {[
                        `Number ${i.invoiceNumber}`,
                        `Dated ${formatDateOnly(i.invoiceDate)}`,
                        `Sent ${formatDateTime(i.submittedAt)}`,
                        i.milestoneTitle ? `For ${i.milestoneTitle}` : null,
                        i.correctsNumber ? `Corrects ${i.correctsNumber}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  <span className={`${chip} ${TONE.submitted}`}>{INVOICE_STATUS_LABEL.submitted}</span>
                </div>
                {i.note ? <p className="text-sm text-foreground-muted whitespace-pre-wrap break-words">Vendor&apos;s note: {i.note}</p> : null}

                {i.warnings.map((w) => (
                  <p key={w.kind} className="flex items-start gap-2 text-sm text-warning">
                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {warningText(w)}
                  </p>
                ))}

                {values ? (
                  <div className="rounded-md border border-border px-3 py-2 space-y-1">
                    <div className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">What the AI read. A suggestion only.</div>
                    {differences.length > 0 ? (
                      differences.map((d) => (
                        <p key={d.field} className="text-sm text-warning break-words">
                          {d.text}
                        </p>
                      ))
                    ) : (
                      <p className="text-sm text-foreground">
                        {values.amountCents === null ? "No total was found in the file. Open it and check the amount." : "The file agrees with what the vendor typed, where it could be read."}
                      </p>
                    )}
                    {values.reasoning ? <p className="text-xs text-foreground-muted break-words">{values.reasoning}</p> : null}
                  </div>
                ) : null}
                {!busy && i.reading?.state === "failed" ? <p className="text-xs text-destructive">{invoiceReadErrorText(i.reading.errorCode)}</p> : null}

                <div className="flex flex-wrap items-center gap-2">
                  {view(i)}
                  {!values ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 border-border font-mono"
                      title="Uses one of your AI analyses"
                      disabled={reading !== null || busy}
                      onClick={() => void read(i)}
                    >
                      <ScanText className="w-3.5 h-3.5" /> {busy ? "Reading..." : i.reading?.state === "failed" ? "Try reading again" : "Read with AI"}
                    </Button>
                  ) : null}
                  <Button size="sm" className="h-7 bg-accent text-accent-foreground hover:bg-accent/90 font-mono" onClick={() => setAccepting(i)}>
                    Accept
                  </Button>
                  <Button variant="outline" size="sm" className="h-7 border-border font-mono" onClick={() => setReturning(i)}>
                    Return
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {decided.length > 0 ? (
        <div className="space-y-2">
          <button type="button" className="font-mono text-2xs uppercase tracking-wider text-foreground-muted hover:text-foreground" aria-expanded={showDecided} onClick={() => setShowDecided((v) => !v)}>
            {showDecided ? "Hide" : "Show"} {decided.length} reviewed or withdrawn
          </button>
          {showDecided ? (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {decided.map((i) => (
                <li key={i.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-sm text-foreground break-words">
                      {i.vendorName} · {i.invoiceNumber} · {formatInvoiceAmount(i.amountCents)}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-2xs text-foreground-muted">
                      <span className={`${chip} ${TONE[i.status]}`}>{INVOICE_STATUS_LABEL[i.status]}</span>
                      {formatDateTime(i.decidedAt ?? i.withdrawnAt ?? i.submittedAt)}
                    </div>
                    {i.removedFromBudget ? <p className="text-xs text-warning">Its ledger entry was voided, so it no longer counts. The vendor still sees it as accepted.</p> : null}
                    {i.returnReason ? <p className="text-xs text-foreground-muted whitespace-pre-wrap break-words">Reason given: {i.returnReason}</p> : null}
                  </div>
                  {view(i)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {accepting ? <AcceptDialog key={accepting.id} projectId={projectId} invoice={accepting} onClose={() => setAccepting(null)} onDone={finished} /> : null}
      {returning ? <ReturnDialog key={returning.id} projectId={projectId} invoice={returning} onClose={() => setReturning(null)} onDone={finished} /> : null}
    </section>
  )
}

type DialogProps = { projectId: string; invoice: AgencyInvoice; onClose: () => void; onDone: (text: string) => Promise<void> }

function AcceptDialog({ projectId, invoice, onClose, onDone }: DialogProps) {
  const chart = useChart(projectId, false)
  const lines = useLines(projectId, false)
  const read = invoice.reading?.values
  const [chosenCategory, setChosenCategory] = useState<string | null>(null)
  const [chosenLine, setChosenLine] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const categories = useMemo(() => {
    const merged = new Set((chart.data?.merges ?? []).map((m) => m.from_category_id))
    return (chart.data?.categories ?? []).filter((c) => !c.archived_at && !merged.has(c.id))
  }, [chart.data])
  // The AI's suggestion fills the box until the person chooses. One that is no longer live is ignored.
  const categoryId = chosenCategory ?? (categories.some((c) => c.id === read?.categoryId) ? (read?.categoryId as string) : "")
  const categoryLines = (lines.data?.lines ?? []).filter((l) => l.category_id === categoryId && !l.archived_at)
  const lineId = chosenLine ?? (categoryLines.some((l) => l.id === read?.budgetLineId) ? (read?.budgetLineId as string) : "")
  const loadError = chart.error ?? lines.error

  async function accept() {
    setBusy(true)
    setError(null)
    try {
      const res = await budgetPost<{ already: boolean; milestoneMoved: boolean }>(`${projectBase(projectId)}/invoices/${invoice.id}/decision`, {
        action: "accept",
        categoryId,
        budgetLineId: lineId || null,
        amount: centsToDecimalString(invoice.amountCents),
      })
      await onDone(
        res.already
          ? `Invoice ${invoice.invoiceNumber} was already accepted. It counts once.`
          : `Invoice ${invoice.invoiceNumber} was accepted and added to the ledger.${res.milestoneMoved ? ` ${invoice.milestoneTitle ?? "Its milestone"} is now marked invoiced.` : ""}`
      )
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <BudgetDialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={`Accept invoice ${invoice.invoiceNumber}?`}
      description={`${invoice.vendorName}. Accepting adds one entry to the ledger, and it then counts toward Actual. The vendor is told it was accepted, not where you filed it.`}
      confirmLabel="Accept"
      confirmDisabled={!categoryId || !confirmed}
      busy={busy}
      onConfirm={() => void accept()}
    >
      <div className="space-y-4">
        {loadError ? <p className="text-sm text-destructive">The budget&apos;s categories could not be loaded: {errorMessage(loadError)}</p> : null}
        {!chart.isLoading && !loadError && categories.length === 0 ? (
          <p className="text-sm text-warning">This project has no budget categories yet. Add one on the Budget tab first.</p>
        ) : null}
        <div>
          <label className={labelClass} htmlFor="invoice-category">
            Category{read?.categoryId && chosenCategory === null && categoryId ? ", suggested by the AI" : ""}
          </label>
          <select
            id="invoice-category"
            className={`${selectClass} w-full`}
            value={categoryId}
            disabled={busy || chart.isLoading}
            onChange={(e) => {
              setChosenCategory(e.target.value)
              setChosenLine("")
            }}
          >
            <option value="">Choose...</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        {categoryLines.length > 0 ? (
          <div>
            <label className={labelClass} htmlFor="invoice-line">
              Budget line (optional)
            </label>
            <select id="invoice-line" className={`${selectClass} w-full`} value={lineId} disabled={busy} onChange={(e) => setChosenLine(e.target.value)}>
              <option value="">No line</option>
              {categoryLines.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {read ? readingDifferences(invoice, read, formatDateOnly).map((d) => <p key={d.field} className="text-sm text-warning break-words">{d.text}</p>) : null}
        {invoice.warnings.map((w) => (
          <p key={w.kind} className="text-sm text-warning">
            {warningText(w)}
          </p>
        ))}
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" className="mt-1 accent-[var(--accent)]" checked={confirmed} disabled={busy} onChange={(e) => setConfirmed(e.target.checked)} />
          <span>
            I confirm the amount: <strong>{formatInvoiceAmount(invoice.amountCents)}</strong>
            <span className="block text-xs text-foreground-muted">If the amount is wrong, return the invoice so the vendor can correct it.</span>
          </span>
        </label>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </BudgetDialog>
  )
}

function ReturnDialog({ projectId, invoice, onClose, onDone }: DialogProps) {
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function send() {
    setBusy(true)
    setError(null)
    try {
      const res = await budgetPost<{ already: boolean }>(`${projectBase(projectId)}/invoices/${invoice.id}/decision`, { action: "return", reason })
      await onDone(
        res.already
          ? `Invoice ${invoice.invoiceNumber} was already returned. The vendor has the first reason that was given.`
          : `Invoice ${invoice.invoiceNumber} was returned. ${invoice.vendorName} can send a corrected one.`
      )
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <BudgetDialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={`Return invoice ${invoice.invoiceNumber}?`}
      description={`${invoice.vendorName} reads your reason and can send a corrected invoice. Nothing is added to the budget.`}
      confirmLabel="Return it"
      confirmDisabled={!reason.trim()}
      busy={busy}
      onConfirm={() => void send()}
    >
      <div>
        <label className={labelClass} htmlFor="invoice-reason">
          Reason, sent to the vendor
        </label>
        <textarea
          id="invoice-reason"
          rows={4}
          maxLength={MAX_RETURN_REASON}
          value={reason}
          disabled={busy}
          onChange={(e) => setReason(e.target.value)}
          className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        />
        {error ? (
          <p role="alert" className="text-sm text-destructive mt-2">
            {error}
          </p>
        ) : null}
      </div>
    </BudgetDialog>
  )
}
