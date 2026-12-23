"use client"

import { useId, useRef, useState } from "react"
import useSWR, { useSWRConfig } from "swr"
import { FileText, Loader2, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MAX_UPLOAD_BYTES } from "@/lib/budget/feeder/constants"
import { UPLOAD_TYPES_TEXT } from "@/lib/budget/feeder/file-type"
import { centsToDecimalString } from "@/lib/budget/money"
import { formatDateOnly } from "@/lib/budget/hooks"
import { isDemoMode } from "@/lib/demo-data"
import { checkClaim, formatInvoiceAmount, INVOICE_STATUS_LABEL, INVOICES_NOT_ENABLED, MAX_INVOICE_NOTE, MAX_INVOICE_NUMBER, type InvoiceStatus } from "@/lib/invoices/invoices"
import type { InvoiceableProject, VendorInvoice, VendorInvoices } from "@/lib/invoices/api-types"
import { cn, formatDateTime } from "@/lib/utils"

/**
 * THE VENDOR'S INVOICES: send one, see where each stands, take one back, answer a returned one.
 * With a projectId it is one project's; without, every project's.
 *
 * It shows only what the vendor sent and what the agency answered. The route never sends it a budget, a
 * category, a warning or what the AI read. A sent invoice cannot be edited: it is withdrawn, or corrected
 * after a return. Vendor portal (light).
 */

const URL_BASE = "/api/partner/invoices"
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.gif,application/pdf,image/jpeg,image/png,image/webp,image/gif"
const FIRST_ROWS = 10
const label = "font-mono text-2xs uppercase tracking-wider text-vendor-muted block mb-1.5"
const field = "w-full rounded-lg border border-vendor-border bg-vendor-surface px-3 py-2 text-sm text-vendor-foreground placeholder:text-vendor-muted/70"

const BADGE: Record<InvoiceStatus, string> = {
  submitted: "bg-amber-100 text-amber-900 border-amber-300",
  accepted: "bg-green-100 text-green-900 border-green-300",
  returned: "bg-red-100 text-red-900 border-red-300",
  withdrawn: "bg-gray-100 text-gray-700 border-gray-300",
}

class LoadError extends Error {}

async function load(url: string): Promise<VendorInvoices> {
  const res = await fetch(url, { credentials: "same-origin", cache: "no-store" })
  if (!res.ok) throw new LoadError(res.status === 401 ? "Your session has ended. Sign in again." : "Your invoices could not be loaded.")
  return res.json()
}

const keyOf = (p: InvoiceableProject) => `${p.projectId}:${p.partnershipId}`

export function VendorInvoicesPanel({ projectId, className }: { projectId?: string; className?: string }) {
  const demo = isDemoMode()
  const { data, error, isLoading, mutate: reload } = useSWR(demo ? null : projectId ? `${URL_BASE}?projectId=${encodeURIComponent(projectId)}` : URL_BASE, load, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  })
  const { mutate } = useSWRConfig()
  const refresh = () => mutate((key) => typeof key === "string" && key.startsWith(URL_BASE))

  const [form, setForm] = useState<{ corrects: VendorInvoice | null } | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  if (demo) return null
  const shell = (children: React.ReactNode) => (
    <section className={cn("space-y-3", className)} aria-label="Invoices">
      {children}
    </section>
  )
  const heading = <h3 className="font-display font-bold text-base text-vendor-foreground">Invoices</h3>

  if (isLoading) {
    return shell(
      <>
        {heading}
        <p className="flex items-center gap-2 text-sm text-vendor-muted">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading your invoices
        </p>
      </>
    )
  }
  if (error || !data) {
    return shell(
      <>
        {heading}
        <p role="alert" className="text-sm text-red-600">
          {error instanceof LoadError ? error.message : "Your invoices could not be loaded."}{" "}
          <button type="button" className="underline" onClick={() => void reload()}>
            Try again
          </button>
        </p>
      </>
    )
  }
  if (!data.enabled) {
    return shell(
      <>
        {heading}
        <p className="text-sm text-vendor-muted">{INVOICES_NOT_ENABLED}</p>
      </>
    )
  }
  // The list of every project says nothing until there is something to invoice or to show.
  if (!projectId && data.projects.length === 0 && data.invoices.length === 0) return null

  async function withdraw(invoice: VendorInvoice) {
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch(`${URL_BASE}/${encodeURIComponent(invoice.id)}/withdraw`, { method: "POST", credentials: "same-origin" })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new LoadError(typeof body?.error === "string" ? body.error : "That was not saved. Please try again.")
      setMessage({ ok: true, text: `Invoice ${invoice.invoiceNumber} was withdrawn. You can send a new one.` })
    } catch (e) {
      setMessage({ ok: false, text: e instanceof LoadError ? e.message : "Could not reach the server. Check your connection and try again." })
    } finally {
      setConfirming(null)
      setBusy(false)
      await refresh()
    }
  }

  const rows = showAll ? data.invoices : data.invoices.slice(0, FIRST_ROWS)

  return shell(
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {heading}
        {!form && data.projects.length > 0 && (
          <Button
            size="sm"
            className="bg-vendor-foreground text-white hover:bg-vendor-foreground/90"
            onClick={() => {
              setMessage(null)
              setForm({ corrects: null })
            }}
          >
            <Send className="w-3.5 h-3.5 mr-1" /> Send an invoice
          </Button>
        )}
      </div>

      {form && (
        <InvoiceForm
          key={form.corrects?.id ?? "new"}
          projects={data.projects}
          corrects={form.corrects}
          showProject={!projectId}
          onCancel={() => setForm(null)}
          onSent={async (text) => {
            setForm(null)
            setMessage({ ok: true, text })
            await refresh()
          }}
        />
      )}

      {message && (
        <p role="status" className={cn("text-sm", message.ok ? "text-green-900" : "text-red-600")}>
          {message.text}
        </p>
      )}

      {data.invoices.length === 0 ? (
        <p className="text-sm text-vendor-muted">
          {data.projects.length > 0 ? "No invoices sent yet." : "You can send an invoice once work on this project is awarded to your company."}
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((i) => (
            <li key={i.id} className="rounded-lg border border-vendor-border bg-vendor-surface p-3 space-y-1.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-display font-bold text-sm text-vendor-foreground break-words">
                    {i.invoiceNumber} · {formatInvoiceAmount(i.amountCents)}
                  </div>
                  <div className="font-mono text-2xs text-vendor-muted mt-0.5 break-words">
                    {[
                      projectId ? null : `${i.projectName}, ${i.agencyName}`,
                      `Dated ${formatDateOnly(i.invoiceDate)}`,
                      `Sent ${formatDateTime(i.submittedAt)}`,
                      i.milestoneTitle ? `For ${i.milestoneTitle}` : null,
                      i.correctsNumber ? `Corrects ${i.correctsNumber}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                <span className={cn("px-2 py-0.5 rounded-full border font-mono text-2xs uppercase tracking-wider shrink-0", BADGE[i.status])}>
                  {INVOICE_STATUS_LABEL[i.status]}
                </span>
              </div>

              {i.note && <p className="text-xs text-vendor-muted-strong whitespace-pre-wrap break-words">{i.note}</p>}
              {i.status === "accepted" && i.decidedAt && (
                <p className="text-xs text-vendor-muted-strong">Accepted by the agency on {formatDateTime(i.decidedAt)}. This does not mean it has been paid.</p>
              )}
              {i.status === "returned" && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2">
                  <p className="font-mono text-2xs uppercase tracking-wider text-red-800">Returned{i.decidedAt ? ` ${formatDateTime(i.decidedAt)}` : ""}. Reason</p>
                  <p className="text-sm text-red-900 whitespace-pre-wrap break-words">{i.returnReason}</p>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-0.5">
                <a
                  href={`${URL_BASE}/${encodeURIComponent(i.id)}/file`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-vendor-foreground underline min-w-0"
                >
                  <FileText className="w-3 h-3 shrink-0" /> <span className="truncate max-w-[16rem]">{i.fileName}</span>
                </a>
                {i.status === "submitted" &&
                  (confirming === i.id ? (
                    <span className="flex items-center gap-2 text-xs text-vendor-foreground">
                      Withdraw this invoice?
                      <Button size="sm" variant="vendor-outline" className="h-7" disabled={busy} onClick={() => void withdraw(i)}>
                        {busy ? "Withdrawing..." : "Yes, withdraw"}
                      </Button>
                      <button type="button" className="underline" disabled={busy} onClick={() => setConfirming(null)}>
                        Keep it
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="text-xs text-vendor-foreground underline" disabled={busy} onClick={() => setConfirming(i.id)}>
                      Withdraw
                    </button>
                  ))}
                {i.status === "returned" &&
                  (i.corrected ? (
                    <span className="text-xs text-vendor-muted">You sent a corrected invoice.</span>
                  ) : data.projects.some((p) => p.projectId === i.projectId && p.partnershipId === i.partnershipId) ? (
                    <Button
                      size="sm"
                      variant="vendor-outline"
                      className="h-7"
                      onClick={() => {
                        setMessage(null)
                        setForm({ corrects: i })
                      }}
                    >
                      Send a corrected invoice
                    </Button>
                  ) : null)}
              </div>
            </li>
          ))}
        </ul>
      )}
      {data.invoices.length > FIRST_ROWS && (
        <button type="button" className="text-xs text-vendor-foreground underline" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show fewer" : `Show all ${data.invoices.length} invoices`}
        </button>
      )}
    </>
  )
}

function InvoiceForm({
  projects,
  corrects,
  showProject,
  onCancel,
  onSent,
}: {
  projects: InvoiceableProject[]
  corrects: VendorInvoice | null
  showProject: boolean
  onCancel: () => void
  onSent: (text: string) => Promise<void>
}) {
  const id = useId()
  const file = useRef<HTMLInputElement>(null)
  const [project, setProject] = useState(corrects ? `${corrects.projectId}:${corrects.partnershipId}` : projects.length === 1 ? keyOf(projects[0]) : "")
  const [amount, setAmount] = useState(corrects ? centsToDecimalString(corrects.amountCents) : "")
  const [number, setNumber] = useState(corrects?.invoiceNumber ?? "")
  const [date, setDate] = useState(corrects?.invoiceDate ?? "")
  const [note, setNote] = useState(corrects?.note ?? "")
  const [milestone, setMilestone] = useState(corrects?.milestoneId ?? "")
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const selected = projects.find((p) => keyOf(p) === project)

  async function send(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!selected) return setError("Choose the project this invoice is for.")
    const claim = checkClaim({ amount, invoiceNumber: number, invoiceDate: date, note })
    if (!claim.ok) return setError(claim.message)
    const chosen = file.current?.files?.[0]
    if (!chosen) return setError("Choose the invoice file.")
    if (chosen.size > MAX_UPLOAD_BYTES) return setError(`The file is larger than ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`)

    const body = new FormData()
    body.append("file", chosen)
    body.append("projectId", selected.projectId)
    body.append("partnershipId", selected.partnershipId)
    body.append("amount", amount)
    body.append("invoiceNumber", number)
    body.append("invoiceDate", date)
    body.append("note", note)
    if (milestone) body.append("milestoneId", milestone)
    if (corrects) body.append("correctsInvoiceId", corrects.id)
    setSending(true)
    try {
      const res = await fetch(URL_BASE, { method: "POST", body, credentials: "same-origin" })
      const answer = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(typeof answer?.error === "string" ? answer.error : "The invoice was not sent. Please try again.")
        return
      }
      await onSent(`Invoice ${claim.claim.invoiceNumber} was sent to ${selected.agencyName}. It is waiting for review.`)
    } catch {
      setError("Could not reach the server. Check the list below before you send it again.")
    } finally {
      setSending(false)
    }
  }

  return (
    <form onSubmit={send} className="rounded-lg border border-vendor-border bg-vendor-surface p-4 space-y-3">
      <p className="text-sm text-vendor-muted-strong">
        {corrects
          ? `This replaces invoice ${corrects.invoiceNumber}, which was returned. Attach the corrected file.`
          : "The agency reviews your invoice before it counts. You cannot edit it after sending, but you can withdraw it until it is reviewed."}
      </p>

      {(showProject || projects.length > 1) && !corrects && (
        <div>
          <label className={label} htmlFor={`${id}-project`}>
            Project
          </label>
          <select
            id={`${id}-project`}
            className={field}
            value={project}
            onChange={(e) => {
              setProject(e.target.value)
              setMilestone("")
            }}
          >
            <option value="">Choose...</option>
            {projects.map((p) => (
              <option key={keyOf(p)} value={keyOf(p)}>
                {p.projectName}, {p.agencyName}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label className={label} htmlFor={`${id}-file`}>
          Invoice file
        </label>
        <input id={`${id}-file`} ref={file} type="file" accept={ACCEPT} className="block w-full text-sm text-vendor-foreground file:mr-3 file:rounded-md file:border file:border-solid file:border-vendor-border file:bg-vendor-surface file:px-3 file:py-1.5 file:text-sm file:text-vendor-foreground" />
        <p className="text-xs text-vendor-muted mt-1">
          One {UPLOAD_TYPES_TEXT} file, up to {MAX_UPLOAD_BYTES / (1024 * 1024)} MB.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className={label} htmlFor={`${id}-amount`}>
            Amount, US dollars
          </label>
          <Input id={`${id}-amount`} inputMode="decimal" placeholder="1,250.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="bg-vendor-surface border-vendor-border text-vendor-foreground" />
        </div>
        <div>
          <label className={label} htmlFor={`${id}-number`}>
            Invoice number
          </label>
          <Input id={`${id}-number`} maxLength={MAX_INVOICE_NUMBER} value={number} onChange={(e) => setNumber(e.target.value)} className="bg-vendor-surface border-vendor-border text-vendor-foreground" />
        </div>
        <div>
          <label className={label} htmlFor={`${id}-date`}>
            Invoice date
          </label>
          <Input id={`${id}-date`} type="date" value={date} onChange={(e) => setDate(e.target.value)} className="bg-vendor-surface border-vendor-border text-vendor-foreground" />
        </div>
      </div>

      {selected && selected.milestones.length > 0 && (
        <div>
          <label className={label} htmlFor={`${id}-milestone`}>
            Payment milestone (optional)
          </label>
          <select id={`${id}-milestone`} className={field} value={milestone} onChange={(e) => setMilestone(e.target.value)}>
            <option value="">Not for a milestone</option>
            {selected.milestones.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}, {m.currency === "USD" ? formatInvoiceAmount(m.amountCents) : `${m.currency} ${centsToDecimalString(m.amountCents)}`}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label className={label} htmlFor={`${id}-note`}>
          Note to the agency (optional)
        </label>
        <textarea id={`${id}-note`} rows={2} maxLength={MAX_INVOICE_NOTE} value={note} onChange={(e) => setNote(e.target.value)} className={cn(field, "resize-none")} />
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="vendor-outline" onClick={onCancel} disabled={sending}>
          Cancel
        </Button>
        <Button type="submit" className="bg-vendor-foreground text-white hover:bg-vendor-foreground/90" disabled={sending}>
          {sending && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
          {sending ? "Sending..." : corrects ? "Send corrected invoice" : "Send invoice"}
        </Button>
      </div>
    </form>
  )
}
