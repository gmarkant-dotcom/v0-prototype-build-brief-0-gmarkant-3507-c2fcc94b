"use client"

import { useMemo, useState } from "react"
import { Ban, Check, Link2, Tags, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { BudgetDialog } from "./budget-dialog"
import { ActionMessage, BudgetErrorState, BudgetLoading, labelClass, QuietEmpty, selectClass } from "./budget-states"
import { formatDateOnly, isManualDocument, useChart, useDocuments, useLedger, useLines } from "@/lib/budget/hooks"
import { useRefreshProject } from "@/lib/budget/use-refresh"
import { budgetPost, errorMessage, projectBase } from "@/lib/budget/client-api"
import { centsToDecimalString, formatCents, parseMoneyToCents, toCentsFromApi } from "@/lib/budget/money"
import { summarizeActual } from "@/lib/budget/feeder/rules"
import type { LedgerEntry, SourceDocument } from "@/lib/server/budget/schema"

/**
 * THE LEDGER. R2: nothing here deletes. An entry is voided, optionally as a duplicate of the entry
 * kept, with a reason; voided entries stay listed, struck through, and are excluded from Actual.
 *
 * Every entry needs a source document (ledger_entries.source_document_id is NOT NULL in 104). A
 * manual entry records a manual document first (ruling 7: kind 'manual' after migration 123; the old
 * placeholder path before it, chosen by the server).
 *
 * THE REVIEW QUEUE (the actuals feeder, migration 123). Entries read from an upload that need a
 * person: confidence below 0.7 (ruling 2), refunds, other currencies, suggested new categories,
 * missing dates or payees, suspected duplicates. Lowest confidence first. Accept, change the
 * category (ruling 3: an accepted entry may be re-categorised too; the original category is kept),
 * or reject (an R2 void). Pending entries COUNT toward Actual (ruling 2b) and the total says how much
 * of it is pending. The model's reasoning is shown as plain text only.
 */

const MANUAL = "__manual__"
const th = "px-3 py-2 font-mono text-2xs uppercase tracking-wider text-foreground-muted"
const chip = "inline-flex rounded-full border px-2 py-0.5 font-mono text-2xs uppercase tracking-wider"

type Dialog =
  | { kind: "void"; entry: LedgerEntry }
  | { kind: "recategorise"; entry: LedgerEntry }
  | { kind: "reject"; entry: LedgerEntry }
  | { kind: "refund"; entry: LedgerEntry }
  | null

export function LedgerTab({ projectId }: { projectId: string }) {
  const ledger = useLedger(projectId)
  const chart = useChart(projectId, true)
  const lines = useLines(projectId, true)
  const documents = useDocuments(projectId, true)
  const refresh = useRefreshProject(projectId)
  const base = projectBase(projectId)

  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ date: "", payee: "", amount: "", categoryId: "", lineId: "", documentId: "" })
  const [dialog, setDialog] = useState<Dialog>(null)
  const [keepId, setKeepId] = useState("")
  const [reason, setReason] = useState("")
  const [moveTo, setMoveTo] = useState({ categoryId: "", lineId: "" })
  const [originalId, setOriginalId] = useState("")

  const feeder = ledger.data?.feeder === true

  const model = useMemo(() => {
    const entries = (() => {
      const m = new Map<string, LedgerEntry>()
      for (const e of ledger.data?.entries ?? []) m.set(e.id, e)
      return Array.from(m.values())
    })()
    const retired = new Set((chart.data?.merges ?? []).map((m) => m.from_category_id))
    const categories = chart.data?.categories ?? []
    const categoryName = new Map(categories.map((c) => [c.id, c.name]))
    const liveCategories = categories.filter((c) => !c.archived_at && !retired.has(c.id))
    const allLines = lines.data?.lines ?? []
    const lineName = new Map(allLines.map((l) => [l.id, l.name]))
    const docs = documents.data?.documents ?? []
    const docById = new Map(docs.map((d) => [d.id, d]))
    const active = entries.filter((e) => !e.voided_at)
    const actual = summarizeActual(entries.map((e) => ({ amountCents: toCentsFromApi(e.amount), voided: Boolean(e.voided_at), reviewState: e.review_state })))
    const queue = active
      .filter((e) => e.review_state === "needs_review")
      .sort((a, b) => (a.category_confidence ?? 1) - (b.category_confidence ?? 1) || a.created_at.localeCompare(b.created_at))
    const byId = new Map(entries.map((e) => [e.id, e]))
    return { entries, categoryName, liveCategories, allLines, lineName, docs, docById, active, actual, queue, byId }
  }, [ledger.data, chart.data, lines.data, documents.data])

  if (ledger.isLoading || chart.isLoading || lines.isLoading || documents.isLoading) return <BudgetLoading label="Loading ledger" />
  const error = ledger.error ?? chart.error ?? lines.error ?? documents.error
  if (error) return <BudgetErrorState error={error} onRetry={() => refresh()} feature="The ledger" />

  const entryLabel = (e: LedgerEntry) =>
    [formatDateOnly(e.entry_date), e.payee_name || "No payee", formatCents(toCentsFromApi(e.amount))].join(" · ")

  async function addEntry() {
    const money = parseMoneyToCents(form.amount)
    if (!money.ok) return setMessage({ tone: "error", text: `Amount: ${money.reason}` })
    if (!form.categoryId) return setMessage({ tone: "error", text: "Choose a category." })
    if (!form.documentId) return setMessage({ tone: "error", text: "Choose the document this entry comes from, or Manual entry." })
    setBusy(true)
    setMessage(null)
    let documentId = form.documentId
    let manualName: string | null = null
    try {
      if (documentId === MANUAL) {
        manualName = `Manual entry: ${form.payee.trim() || "no payee"}${form.date ? ` (${form.date})` : ""}`.slice(0, 300)
        const rec = await budgetPost<{ document: SourceDocument }>(`${base}/documents`, { action: "manual", fileName: manualName })
        documentId = rec.document.id
      }
    } catch (e) {
      setBusy(false)
      return setMessage({ tone: "error", text: `The manual reference could not be recorded: ${errorMessage(e)}` })
    }
    try {
      await budgetPost(`${base}/ledger`, {
        sourceDocumentId: documentId,
        categoryId: form.categoryId,
        budgetLineId: form.lineId || null,
        amount: centsToDecimalString(money.cents),
        payeeName: form.payee.trim() || undefined,
        entryDate: form.date || undefined,
      })
      setForm({ date: "", payee: "", amount: "", categoryId: form.categoryId, lineId: "", documentId: "" })
      setMessage({ tone: "ok", text: `Entry added: ${formatCents(money.cents)}.` })
    } catch (e) {
      setMessage({
        tone: "error",
        text: manualName
          ? `The manual reference "${manualName}" was recorded, but the entry was not saved: ${errorMessage(e)}. Try again and choose that reference as the document.`
          : `The entry was not saved: ${errorMessage(e)}`,
      })
    } finally {
      setBusy(false)
      await refresh()
    }
  }

  async function run(action: () => Promise<unknown>, ok: string) {
    setBusy(true)
    setMessage(null)
    try {
      await action()
      setMessage({ tone: "ok", text: ok })
      setDialog(null)
    } catch (e) {
      setMessage({ tone: "error", text: errorMessage(e) })
    } finally {
      setBusy(false)
      await refresh()
    }
  }

  const review = (entry: LedgerEntry, body: Record<string, unknown>) => budgetPost(`${base}/ledger/${entry.id}/review`, body)

  function openVoid(entry: LedgerEntry, keep = "") {
    setKeepId(keep)
    setReason(keep ? "Duplicate" : "")
    setDialog({ kind: "void", entry })
  }

  const linesForCategory = (categoryId: string) => model.allLines.filter((l) => !l.archived_at && l.category_id === categoryId)
  const refundCandidates = (refund: LedgerEntry) =>
    model.active.filter((x) => x.id !== refund.id && toCentsFromApi(x.amount) > 0 && !x.refund_of)

  const flags = (e: LedgerEntry) => {
    const out: string[] = []
    if (e.suspected_duplicate_of) out.push("Suspected duplicate")
    if (toCentsFromApi(e.amount) < 0) out.push(e.refund_of ? "Refund, linked" : "Refund or credit")
    return out
  }

  return (
    <div className="space-y-6">
      <div className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">
        {model.active.length} {model.active.length === 1 ? "entry" : "entries"} · {model.entries.length - model.active.length} voided · Actual{" "}
        {formatCents(model.actual.actualCents)}
        {model.actual.pendingCount > 0 ? `, including ${formatCents(model.actual.pendingCents)} pending review` : ""}
      </div>

      <ActionMessage message={message} />

      {feeder && model.queue.length > 0 ? (
        <section className="rounded-lg border border-warning/40 bg-warning/5 p-4 space-y-3">
          <div>
            <div className={labelClass}>Waiting for review · {model.queue.length}</div>
            <p className="text-xs text-foreground-muted mt-1">
              Read from uploaded files and not yet confirmed. They already count toward Actual. Lowest confidence first.
            </p>
          </div>
          <ul className="divide-y divide-border rounded-lg border border-border bg-background/40">
            {model.queue.map((e) => {
              const doc = model.docById.get(e.source_document_id)
              const dup = e.suspected_duplicate_of ? model.byId.get(e.suspected_duplicate_of) : undefined
              return (
                <li key={e.id} className="px-3 py-3 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm text-foreground">
                        {e.payee_name || "No payee"} · {formatDateOnly(e.entry_date)} ·{" "}
                        <span className="font-mono">{formatCents(toCentsFromApi(e.amount))}</span>
                      </div>
                      <div className="text-xs text-foreground-muted">
                        {model.categoryName.get(e.category_id) ?? "-"}
                        {e.budget_line_id ? ` · ${model.lineName.get(e.budget_line_id) ?? "a line"}` : " · not on a line"}
                        {e.category_confidence !== null ? ` · confidence ${Math.round(e.category_confidence * 100)}%` : ""}
                        {doc ? ` · from ${doc.file_name}` : ""}
                      </div>
                      {e.category_reasoning ? <p className="text-xs text-foreground-muted whitespace-pre-wrap break-words">{e.category_reasoning}</p> : null}
                      <div className="flex flex-wrap gap-2">
                        {flags(e).map((f) => (
                          <span key={f} className={`${chip} border-warning/40 bg-warning/10 text-warning`}>
                            {f}
                          </span>
                        ))}
                      </div>
                      {dup ? <p className="text-xs text-foreground-muted">Looks like: {entryLabel(dup)}</p> : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" size="sm" className="h-7 border-border font-mono" disabled={busy} onClick={() => run(() => review(e, { action: "accept" }), "Entry accepted.")}>
                        <Check className="w-3.5 h-3.5" /> Accept
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 border-border font-mono"
                        disabled={busy}
                        onClick={() => {
                          setMoveTo({ categoryId: e.category_id, lineId: e.budget_line_id ?? "" })
                          setDialog({ kind: "recategorise", entry: e })
                        }}
                      >
                        <Tags className="w-3.5 h-3.5" /> Change category
                      </Button>
                      {toCentsFromApi(e.amount) < 0 && !e.refund_of ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 border-border font-mono"
                          disabled={busy}
                          onClick={() => {
                            setOriginalId("")
                            setDialog({ kind: "refund", entry: e })
                          }}
                        >
                          <Link2 className="w-3.5 h-3.5" /> Link to original
                        </Button>
                      ) : null}
                      {e.suspected_duplicate_of ? (
                        <>
                          <Button variant="outline" size="sm" className="h-7 border-border font-mono" disabled={busy} onClick={() => run(() => review(e, { action: "keep_both" }), "Kept both entries.")}>
                            Keep both
                          </Button>
                          <Button variant="destructive-outline" size="sm" className="h-7" disabled={busy} onClick={() => openVoid(e, e.suspected_duplicate_of ?? "")}>
                            <Ban className="w-3.5 h-3.5" /> Void this one
                          </Button>
                        </>
                      ) : null}
                      <Button
                        variant="destructive-outline"
                        size="sm"
                        className="h-7"
                        disabled={busy}
                        onClick={() => {
                          setReason("")
                          setDialog({ kind: "reject", entry: e })
                        }}
                      >
                        <X className="w-3.5 h-3.5" /> Reject
                      </Button>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      <section className="rounded-lg border border-border bg-white/5 p-4 space-y-3">
        <div className={labelClass}>Add an entry</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className={labelClass}>Date</label>
            <Input aria-label="Date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="bg-background border-border text-foreground [color-scheme:dark]" />
          </div>
          <div>
            <label className={labelClass}>Payee</label>
            <Input aria-label="Payee" value={form.payee} maxLength={300} onChange={(e) => setForm({ ...form, payee: e.target.value })} className="bg-background border-border text-foreground" />
          </div>
          <div>
            <label className={labelClass}>Amount (a credit is negative)</label>
            <Input aria-label="Amount (a credit is negative)"
              value={form.amount}
              inputMode="decimal"
              placeholder="0.00"
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              className="bg-background border-border text-foreground text-right font-mono"
            />
          </div>
          <div>
            <label className={labelClass}>Category</label>
            <select aria-label="Category" className={`${selectClass} w-full`} value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value, lineId: "" })}>
              <option value="">Choose...</option>
              {model.liveCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass}>Line (optional)</label>
            <select aria-label="Line (optional)" className={`${selectClass} w-full`} value={form.lineId} disabled={!form.categoryId} onChange={(e) => setForm({ ...form, lineId: e.target.value })}>
              <option value="">Not on a line</option>
              {linesForCategory(form.categoryId).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass}>Document</label>
            <select aria-label="Document" className={`${selectClass} w-full`} value={form.documentId} onChange={(e) => setForm({ ...form, documentId: e.target.value })}>
              <option value="">Choose...</option>
              <option value={MANUAL}>Manual entry (no file)</option>
              {model.docs
                // A vendor's invoice makes its own entry when it is accepted (129), so it is not offered here.
                .filter((d) => !d.archived_at && d.uploader_side !== "vendor")
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.file_name}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <Button variant="outline" className="border-border font-mono" disabled={busy || model.liveCategories.length === 0} onClick={addEntry}>
          {busy ? "Saving..." : "Add entry"}
        </Button>
        {model.liveCategories.length === 0 ? <p className="text-xs text-foreground-muted">Add a category on the Budget tab first.</p> : null}
      </section>

      {model.entries.length === 0 ? (
        <QuietEmpty>No ledger entries yet. Entries you add appear here; nothing in the ledger can be deleted, only voided.</QuietEmpty>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className={th}>Date</th>
                <th className={th}>Payee</th>
                <th className={th}>Category</th>
                <th className={th}>Line</th>
                <th className={th}>Document</th>
                <th className={`${th} text-right`}>Amount</th>
                <th className={th}>Status</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {model.entries.map((e) => {
                const voided = Boolean(e.voided_at)
                const strike = voided ? "line-through text-foreground-muted" : "text-foreground"
                const doc = model.docById.get(e.source_document_id)
                const kept = e.duplicate_of ? model.byId.get(e.duplicate_of) : undefined
                const original = e.refund_of ? model.byId.get(e.refund_of) : undefined
                return (
                  <tr key={e.id} className="border-t border-border align-top">
                    <td className={`px-3 py-2 whitespace-nowrap ${strike}`}>{formatDateOnly(e.entry_date)}</td>
                    <td className={`px-3 py-2 ${strike}`}>{e.payee_name || "-"}</td>
                    <td className={`px-3 py-2 ${strike}`}>
                      {model.categoryName.get(e.category_id) ?? "-"}
                      {e.original_category_id !== e.category_id ? (
                        <div className="font-mono text-2xs text-foreground-muted no-underline">
                          Filed under {model.categoryName.get(e.original_category_id) ?? "another category"}
                        </div>
                      ) : null}
                    </td>
                    <td className={`px-3 py-2 ${strike}`}>{e.budget_line_id ? model.lineName.get(e.budget_line_id) ?? "-" : "-"}</td>
                    <td className={`px-3 py-2 ${strike}`}>{doc ? (isManualDocument(doc) ? "Manual entry" : doc.file_name) : "-"}</td>
                    <td className={`px-3 py-2 text-right font-mono whitespace-nowrap ${strike}`}>{formatCents(toCentsFromApi(e.amount))}</td>
                    <td className="px-3 py-2 text-xs">
                      {voided ? (
                        <div className="space-y-0.5">
                          <span className={`${chip} border-border bg-white/5 text-foreground-muted`}>{e.review_state === "rejected" ? "Rejected" : "Voided"}</span>
                          {e.void_reason ? <div className="text-foreground-muted">{e.void_reason}</div> : null}
                          {e.duplicate_of ? <div className="text-foreground-muted">Duplicate of {kept ? entryLabel(kept) : "another entry"}</div> : null}
                        </div>
                      ) : e.review_state === "needs_review" ? (
                        <span className="text-warning">Waiting for review; counts toward Actual</span>
                      ) : (
                        <div className="space-y-0.5">
                          <span className="text-success">Counts toward Actual</span>
                          {original ? <div className="text-foreground-muted">Refund of {entryLabel(original)}</div> : null}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {!voided ? (
                        <div className="flex flex-wrap gap-2">
                          {feeder && e.review_state === "accepted" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 border-border font-mono"
                              onClick={() => {
                                setMoveTo({ categoryId: e.category_id, lineId: e.budget_line_id ?? "" })
                                setDialog({ kind: "recategorise", entry: e })
                              }}
                            >
                              <Tags className="w-3.5 h-3.5" /> Category
                            </Button>
                          ) : null}
                          {feeder && e.review_state === "accepted" && toCentsFromApi(e.amount) < 0 && !e.refund_of ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 border-border font-mono"
                              onClick={() => {
                                setOriginalId("")
                                setDialog({ kind: "refund", entry: e })
                              }}
                            >
                              <Link2 className="w-3.5 h-3.5" /> Link
                            </Button>
                          ) : null}
                          <Button variant="destructive-outline" size="sm" className="h-7" onClick={() => openVoid(e)}>
                            <Ban className="w-3.5 h-3.5" /> Void
                          </Button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <BudgetDialog
        open={dialog?.kind === "void"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Void this entry"
        description={
          dialog?.kind === "void"
            ? `${entryLabel(dialog.entry)}. A voided entry is never deleted: it stays in the ledger, struck through, and stops counting toward Actual. This cannot be undone.`
            : undefined
        }
        confirmLabel="Void entry"
        destructive
        busy={busy}
        confirmDisabled={!reason.trim()}
        onConfirm={() =>
          dialog?.kind === "void" &&
          run(
            () => budgetPost(`${base}/ledger/${dialog.entry.id}/void`, { reason: reason.trim(), duplicateOf: keepId || null }),
            `Entry voided${keepId ? " as a duplicate" : ""}. It stays in the ledger and no longer counts toward Actual.`
          )
        }
      >
        <div className="space-y-3">
          <div>
            <label className={labelClass}>Duplicate of (the entry kept)</label>
            <select aria-label="Duplicate of (the entry kept)" className={`${selectClass} w-full`} value={keepId} onChange={(e) => setKeepId(e.target.value)}>
              <option value="">Not a duplicate (voided for another reason)</option>
              {model.active
                .filter((x) => x.id !== (dialog?.kind === "void" ? dialog.entry.id : ""))
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {entryLabel(x)}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className={labelClass}>Reason (required)</label>
            <Textarea aria-label="Reason (required)" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} className="bg-background border-border text-foreground" />
          </div>
        </div>
      </BudgetDialog>

      <BudgetDialog
        open={dialog?.kind === "recategorise"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Change category"
        description={
          dialog?.kind === "recategorise"
            ? `${entryLabel(dialog.entry)}. The category it was first filed under is kept on record. ${dialog.entry.review_state === "needs_review" ? "It stays in review until you accept it." : ""}`
            : undefined
        }
        confirmLabel="Save"
        busy={busy}
        confirmDisabled={!moveTo.categoryId}
        onConfirm={() =>
          dialog?.kind === "recategorise" &&
          run(() => review(dialog.entry, { action: "recategorise", categoryId: moveTo.categoryId, budgetLineId: moveTo.lineId || null }), "Category changed.")
        }
      >
        <div className="space-y-3">
          <div>
            <label className={labelClass}>Category</label>
            <select aria-label="Category" className={`${selectClass} w-full`} value={moveTo.categoryId} onChange={(e) => setMoveTo({ categoryId: e.target.value, lineId: "" })}>
              <option value="">Choose...</option>
              {model.liveCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass}>Line (optional)</label>
            <select aria-label="Line (optional)" className={`${selectClass} w-full`} value={moveTo.lineId} disabled={!moveTo.categoryId} onChange={(e) => setMoveTo({ ...moveTo, lineId: e.target.value })}>
              <option value="">Not on a line</option>
              {linesForCategory(moveTo.categoryId).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </BudgetDialog>

      <BudgetDialog
        open={dialog?.kind === "reject"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Reject this entry"
        description={
          dialog?.kind === "reject"
            ? `${entryLabel(dialog.entry)}. A rejected entry is kept in the ledger, struck through, and stops counting toward Actual. This cannot be undone.`
            : undefined
        }
        confirmLabel="Reject entry"
        destructive
        busy={busy}
        confirmDisabled={!reason.trim()}
        onConfirm={() => dialog?.kind === "reject" && run(() => review(dialog.entry, { action: "reject", reason: reason.trim() }), "Entry rejected. It no longer counts toward Actual.")}
      >
        <div>
          <label className={labelClass}>Reason (required)</label>
          <Textarea aria-label="Reason (required)" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} className="bg-background border-border text-foreground" />
        </div>
      </BudgetDialog>

      <BudgetDialog
        open={dialog?.kind === "refund"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Link a refund to its original"
        description={
          dialog?.kind === "refund"
            ? `${entryLabel(dialog.entry)}. A refund stays its own entry and lowers Actual on the original's category and line. Refunds never total more than the original. The link cannot be changed later.`
            : undefined
        }
        confirmLabel="Link refund"
        busy={busy}
        confirmDisabled={!originalId}
        onConfirm={() => dialog?.kind === "refund" && run(() => review(dialog.entry, { action: "link_refund", refundOf: originalId }), "Refund linked to its original entry.")}
      >
        <div>
          <label className={labelClass}>Original entry</label>
          <select aria-label="Original entry" className={`${selectClass} w-full`} value={originalId} onChange={(e) => setOriginalId(e.target.value)}>
            <option value="">Choose...</option>
            {dialog?.kind === "refund"
              ? refundCandidates(dialog.entry).map((x) => (
                  <option key={x.id} value={x.id}>
                    {entryLabel(x)}
                  </option>
                ))
              : null}
          </select>
        </div>
      </BudgetDialog>
    </div>
  )
}
