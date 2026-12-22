"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { ExternalLink, FileUp, RotateCw, ScanText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ActionMessage, QuietEmpty, labelClass } from "./budget-states"
import { FEEDER_POLL_MS, useDocuments, useFeeder } from "@/lib/budget/hooks"
import { openFetchedLink } from "@/lib/budget/open-tab"
import { useRefreshProject } from "@/lib/budget/use-refresh"
import { BudgetApiError, budgetFetch, budgetPost, budgetUpload, errorMessage, projectBase } from "@/lib/budget/client-api"
import { INGEST_ERROR_TEXT, MAX_ATTEMPTS, MAX_UPLOAD_BYTES, type IngestErrorCode } from "@/lib/budget/feeder/constants"
import { UPLOAD_TYPES_TEXT } from "@/lib/budget/feeder/file-type"
import { canOfferRead, isStaleExtraction } from "@/lib/budget/feeder/rules"
import { formatDateTime } from "@/lib/utils"
import type { DocumentIngest } from "@/lib/server/budget/schema"

/**
 * THE ACTUALS FEEDER, PHASE 1: upload an invoice or receipt, read it into ledger entries, see each
 * document's state. Agency only (every call goes through the gated budget API).
 *
 * Before migration 123 the feeder answers enabled: false and this panel says so; nothing else on the
 * Documents tab changes. Entries land on the Ledger tab; anything uncertain waits there for review.
 * No document text is rendered here: only the file name, the state and fixed messages.
 * A read that died on the server stays "extracting"; after STALE_EXTRACTION_MINUTES it is shown as
 * stopped, with Retry.
 */

const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.gif,application/pdf,image/jpeg,image/png,image/webp,image/gif"
const chip = "inline-flex rounded-full border px-2 py-0.5 font-mono text-2xs uppercase tracking-wider"

function StateChip({ ingest, stopped }: { ingest: DocumentIngest; stopped: boolean }) {
  if (stopped) return <span className={`${chip} border-warning/40 bg-warning/10 text-warning`}>Stopped</span>
  switch (ingest.state) {
    case "queued":
      return <span className={`${chip} border-border bg-white/5 text-foreground-muted`}>Queued</span>
    case "extracting":
      return <span className={`${chip} border-accent/40 bg-accent/10 text-accent`}>Reading</span>
    case "extracted":
      return (
        <span className={`${chip} border-success/40 bg-success/10 text-success`}>
          {ingest.entries_found ?? 0} {ingest.entries_found === 1 ? "entry" : "entries"}
        </span>
      )
    case "partial":
      return (
        <span className={`${chip} border-warning/40 bg-warning/10 text-warning`}>
          Partial: {ingest.entries_found ?? 0} {ingest.entries_found === 1 ? "entry" : "entries"}, {ingest.pages_failed} of {ingest.pages_total} pages unread
        </span>
      )
    case "failed":
      return <span className={`${chip} border-destructive/40 bg-destructive/10 text-destructive`}>Failed</span>
  }
}

function errorText(code: string | null): string | null {
  if (!code) return null
  return (INGEST_ERROR_TEXT as Record<string, string>)[code as IngestErrorCode] ?? "This document could not be read."
}

export function FeederPanel({ projectId }: { projectId: string }) {
  const feeder = useFeeder(projectId)
  const documents = useDocuments(projectId, true)
  const refresh = useRefreshProject(projectId)
  const base = projectBase(projectId)
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null)

  // The clock moves only while something is being read, so a read turns to "Stopped" on an open page.
  const [now, setNow] = useState(() => Date.now())
  const reading = (feeder.data?.ingests ?? []).some((i) => i.state === "extracting")
  useEffect(() => {
    if (!reading) return
    const timer = setInterval(() => setNow(Date.now()), FEEDER_POLL_MS)
    return () => clearInterval(timer)
  }, [reading])

  const rows = useMemo(() => {
    const names = new Map((documents.data?.documents ?? []).map((d) => [d.id, d.file_name]))
    const seen = new Set<string>()
    return (feeder.data?.ingests ?? [])
      .filter((i) => (seen.has(i.document_id) ? false : (seen.add(i.document_id), true)))
      .map((i) => ({ ingest: i, name: names.get(i.document_id) ?? "Document" }))
      .reverse()
  }, [feeder.data, documents.data])

  if (feeder.isLoading) return null
  if (feeder.error) {
    // The Documents tab shows the budget's own error state; a feeder fault must not hide the documents.
    return <p className="text-sm text-warning">Receipt reading could not be loaded: {errorMessage(feeder.error)}</p>
  }
  if (!feeder.data?.enabled) {
    return (
      <section className="rounded-lg border border-border bg-white/5 p-4">
        <div className={labelClass}>Read receipts and invoices</div>
        <p className="text-sm text-foreground-muted mt-1">Reading receipts and invoices into the ledger is not enabled yet. You can still add entries by hand on the Ledger tab.</p>
      </section>
    )
  }

  async function read(documentId: string, name: string) {
    setBusy(documentId)
    setMessage(null)
    try {
      const res = await budgetPost<{ created: number; needsReview: number; error?: string }>(`${base}/feeder/${documentId}/extract`, {})
      if (res.error) setMessage({ tone: "error", text: `${name}: ${res.error}` })
      else
        setMessage({
          tone: "ok",
          text: `${name}: ${res.created} ${res.created === 1 ? "entry" : "entries"} added to the ledger${res.needsReview ? `, ${res.needsReview} waiting for your review on the Ledger tab` : ""}.`,
        })
    } catch (e) {
      const text =
        e instanceof BudgetApiError && e.code === "usage_limit_reached"
          ? "You have used this month's AI analyses. The file is kept; read it next month or enter its receipts by hand."
          : errorMessage(e)
      setMessage({ tone: "error", text: `${name}: ${text}` })
    } finally {
      setBusy(null)
      await refresh()
    }
  }

  async function upload(file: File) {
    if (file.size > MAX_UPLOAD_BYTES) {
      setMessage({ tone: "error", text: `${file.name} is larger than ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.` })
      return
    }
    setBusy("upload")
    setMessage(null)
    try {
      const form = new FormData()
      form.append("file", file)
      const res = await budgetUpload<{ documentId: string; created: boolean }>(`${base}/feeder/upload`, form)
      await refresh()
      if (!res.created) {
        setMessage({ tone: "ok", text: `${file.name} was already uploaded to this project, so it was not added again.` })
        return
      }
      setBusy(null)
      await read(res.documentId, file.name)
    } catch (e) {
      setMessage({ tone: "error", text: `${file.name}: ${errorMessage(e)}` })
    } finally {
      setBusy(null)
      if (input.current) input.current.value = ""
    }
  }

  async function view(documentId: string) {
    setMessage(null)
    try {
      // Nothing may be awaited before this call: the tab has to open inside the click.
      await openFetchedLink(async () => (await budgetFetch<{ url: string }>(`${base}/feeder/${documentId}/link`)).url)
    } catch (e) {
      setMessage({ tone: "error", text: errorMessage(e) })
    }
  }

  return (
    <section className="rounded-lg border border-border bg-white/5 p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className={labelClass}>Read receipts and invoices</div>
          <p className="text-sm text-foreground-muted mt-1">
            Upload a {UPLOAD_TYPES_TEXT} file of up to {MAX_UPLOAD_BYTES / (1024 * 1024)} MB. Each receipt in it becomes a ledger entry; anything
            uncertain waits for your review on the Ledger tab. Pending entries count toward Actual.
          </p>
        </div>
        <div>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void upload(f)
            }}
          />
          <Button variant="outline" size="sm" className="border-border font-mono" disabled={busy !== null} onClick={() => input.current?.click()}>
            <FileUp className="w-4 h-4" /> {busy === "upload" ? "Uploading..." : "Upload a file"}
          </Button>
        </div>
      </div>

      <ActionMessage message={message} />

      {rows.length === 0 ? (
        <QuietEmpty>No files uploaded yet.</QuietEmpty>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {rows.map(({ ingest, name }) => {
            // While this tab retries it, the row says what is happening, not what stopped before.
            const retrying = busy === ingest.document_id
            const stopped = !retrying && isStaleExtraction(ingest, now)
            const canRead = canOfferRead(ingest, now)
            const retry = stopped || ingest.state === "failed"
            const err = ingest.state === "failed" ? errorText(ingest.error_code) : null
            return (
              <li key={ingest.document_id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <div className="text-sm text-foreground truncate">{name}</div>
                  <div className="flex flex-wrap items-center gap-2 mt-0.5">
                    <StateChip ingest={ingest} stopped={stopped} />
                    <span className="font-mono text-2xs text-foreground-muted">{formatDateTime(ingest.updated_at)}</span>
                  </div>
                  {err ? <p className="text-xs text-destructive mt-1">{err}</p> : null}
                  {stopped ? (
                    <p className="text-xs text-warning mt-1">
                      {canRead
                        ? "Reading stopped part way. Retry to read this file again."
                        : `Reading stopped part way, and this file has been tried ${MAX_ATTEMPTS} times. Check the Ledger tab, then enter anything missing by hand.`}
                    </p>
                  ) : null}
                  {ingest.state === "partial" ? <p className="text-xs text-warning mt-1">Some pages could not be read reliably. Enter anything missing by hand.</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" className="h-7 border-border font-mono" onClick={() => view(ingest.document_id)}>
                    <ExternalLink className="w-3.5 h-3.5" /> View
                  </Button>
                  {canRead ? (
                    <Button variant="outline" size="sm" className="h-7 border-border font-mono" disabled={busy !== null} onClick={() => read(ingest.document_id, name)}>
                      {retry ? <RotateCw className="w-3.5 h-3.5" /> : <ScanText className="w-3.5 h-3.5" />}
                      {retrying ? "Reading..." : retry ? "Retry" : "Read receipts"}
                    </Button>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
