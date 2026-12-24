"use client"

import { useState, useMemo, useCallback, useEffect, useRef, Suspense } from "react"
import { useSearchParams } from "next/navigation"
import { AgencyLayout } from "@/components/agency-layout"
import { StageStepMarker } from "@/components/stage-header"
import { InlineProjectSelector } from "@/components/agency-project-selector"
import { useSelectedProject } from "@/contexts/selected-project-context"
import { GlassCard } from "@/components/glass-card"
import { cn } from "@/lib/utils"
import { sayError } from "@/lib/say-error"
import { useFetch } from "@/hooks/useFetch"
import { AgencyCashFlowContent } from "@/app/agency/msa/page"
import { DeliveryReviewSheet } from "@/components/delivery-review-sheet"
import { PARTNER_BUDGET_STATUSES, PARTNER_WORKFLOW_STATUSES, budgetStatusLabel } from "@/lib/partner-status"
import { isAgencyOverrideNote, statusNoteText } from "@/lib/latest-status-update"
import { OVERRIDE_NOTES_NOTICE } from "@/lib/agency-status-override"
import {
  AlertTriangle, CheckCircle, Loader2, Users, Shield,
  X, ChevronDown, ChevronRight, DollarSign, Activity,
  Search, TrendingUp, TrendingDown, Building2, ClipboardList,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

// ── Types ─────────────────────────────────────────────────────────────────────

type LatestAlert = {
  id: string; status: string; budget_status: string
  completion_pct: number; notes: string | null; created_at: string
}

type AlertSummary = {
  id: string; status: string; budget_status: string
  completion_pct: number; notes_preview: string; notes: string | null; created_at: string
}

type PartnerRow = {
  assignmentId: string
  awardedResponseId?: string | null
  partnershipId: string
  awardedAt: string | null
  vendorOrg: { name: string | null; contactName: string | null; contactEmail: string | null }
  scopeItemName: string | null
  budgetProposal: string
  current_status: string | null
  completion_pct: number
  alert_count: number
  latest_alert: LatestAlert | null
  alert_summaries: AlertSummary[]
  latest_partner_update: {
    status: string; budget_status: string; completion_pct: number
    notes: string | null; created_at: string
  } | null
}

type ProjectEngagement = {
  id: string; title: string
  clientName?: string | null; budgetRange?: string | null
  startDate?: string | null; endDate?: string | null; status?: string | null
  // dashboardWorkflowStage / dashboardWorkflowLabel were DECLARED here and never read. The
  // route that emitted them (app/api/agency/active-engagements) stopped doing so on
  // 2026-09-15 when its dead third stage classifier was deleted. The route itself is live and
  // still feeds everything else on this page.
  partners: PartnerRow[]
}

type GroupBy = "client" | "partner"
type SlideTab = "status" | "cashflow"

type ReviewSummary = { id: string; partnership_id: string; status: "draft" | "in_progress" | "complete"; composite_score: number | null }

// ── Status config ──────────────────────────────────────────────────────────────

const PARTNER_STATUSES = [
  { key: "all",       label: "All" },
  { key: "no_update", label: "No Update" },
  { key: "on_track",  label: "On Track" },
  { key: "at_risk",   label: "At Risk" },
  { key: "delayed",   label: "Delayed" },
  { key: "blocked",   label: "Blocked" },
  { key: "complete",  label: "Complete" },
] as const
type StatusKey = (typeof PARTNER_STATUSES)[number]["key"]

const STATUS_BADGE: Record<string, { bg: string; text: string; border: string }> = {
  on_track:  { bg: "bg-success/15", text: "text-success", border: "border-success/40" },
  at_risk:   { bg: "bg-amber-500/15",   text: "text-amber-200",   border: "border-amber-500/40" },
  delayed:   { bg: "bg-red-500/15",     text: "text-red-300",     border: "border-red-500/40" },
  blocked:   { bg: "bg-red-500/15",     text: "text-red-300",     border: "border-red-500/40" },
  complete:  { bg: "bg-cyan-500/15",    text: "text-cyan-200",    border: "border-cyan-500/40" },
  no_update: { bg: "bg-white/10",       text: "text-foreground-muted", border: "border-border/40" },
}
const STATUS_LABEL: Record<string, string> = {
  on_track: "On Track", at_risk: "At Risk", delayed: "Delayed",
  blocked: "Blocked", complete: "Complete", no_update: "No Update",
}

// ── Pure helpers ───────────────────────────────────────────────────────────────

function partnerDisplayName(p: PartnerRow): string {
  return p.vendorOrg.name || p.vendorOrg.contactName || p.vendorOrg.contactEmail || "Vendor"
}
function statusKey(row: PartnerRow): StatusKey {
  return (row.current_status as StatusKey) || "no_update"
}
function parseBudgetAmount(raw: string): number | null {
  if (!raw) return null
  try {
    let v: unknown = JSON.parse(raw)
    if (typeof v === "string") v = JSON.parse(v)
    if (v && typeof v === "object" && "amount" in (v as object)) {
      const n = Number((v as { amount?: unknown }).amount)
      return isNaN(n) ? null : n
    }
  } catch {}
  return null
}
function parseBudgetCurrency(raw: string): string {
  if (!raw) return "USD"
  try {
    let v: unknown = JSON.parse(raw)
    if (typeof v === "string") v = JSON.parse(v)
    if (v && typeof v === "object" && "currency" in (v as object))
      return String((v as { currency?: unknown }).currency || "USD")
  } catch {}
  return "USD"
}
function formatMoney(n: number, currency = "USD"): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(n)
  } catch { return `$${n.toLocaleString("en-US")}` }
}
function parseProjectBudget(raw: string | null | undefined): number | null {
  if (!raw) return null
  const n = parseFloat(String(raw).replace(/[$,\s]/g, "").trim())
  return isNaN(n) ? null : n
}
function fmtTime(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
}

// ── Summary bar ────────────────────────────────────────────────────────────────

function SummaryBar({ partners, project, loading }: {
  partners: PartnerRow[]; project: ProjectEngagement | null; loading: boolean
}) {
  if (loading) {
    return (
      <div className="flex gap-0 rounded-xl border border-border/40 bg-white/5 overflow-hidden animate-pulse">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex-1 p-4 border-r border-border/30 last:border-0">
            <div className="h-2 bg-white/10 rounded w-3/4 mb-2" />
            <div className="h-5 bg-white/10 rounded w-1/2" />
          </div>
        ))}
      </div>
    )
  }

  const totalPartners = new Set(partners.map(p => p.partnershipId)).size
  const avgCompletion = partners.length
    ? Math.round(partners.reduce((s, p) => s + p.completion_pct, 0) / partners.length) : 0
  const totalAlerts = partners.reduce((s, p) => s + p.alert_count, 0)
  const onTrack = partners.filter(p => p.current_status === "on_track").length
  const atRisk = partners.filter(p => ["at_risk","delayed","blocked"].includes(p.current_status || "")).length
  const totalVendorSpend = partners.reduce((s, p) => s + (parseBudgetAmount(p.budgetProposal) ?? 0), 0)
  const clientBudget = parseProjectBudget(project?.budgetRange)
  const margin = clientBudget != null ? clientBudget - totalVendorSpend : null

  const stats = [
    { label: "Client Budget", value: clientBudget != null ? formatMoney(clientBudget) : "-", icon: <TrendingUp className="w-3.5 h-3.5 text-sky-400" />, highlight: false },
    { label: "Vendor Spend",  value: totalVendorSpend > 0 ? formatMoney(totalVendorSpend) : "$0", icon: <TrendingDown className="w-3.5 h-3.5 text-accent" />, highlight: false },
    {
      label: "Margin",
      value: margin != null ? formatMoney(margin) : "-",
      icon: <DollarSign className={cn("w-3.5 h-3.5", margin == null ? "text-foreground-muted" : margin >= 0 ? "text-success" : "text-red-400")} />,
      highlight: false,
    },
    { label: "Vendors",       value: String(totalPartners), icon: <Users className="w-3.5 h-3.5 text-sky-400" />, highlight: false },
    { label: "Avg Completion",value: `${avgCompletion}%`,  icon: <Activity className="w-3.5 h-3.5 text-accent" />, highlight: false },
    { label: "Open Alerts",   value: String(totalAlerts),  icon: <AlertTriangle className={cn("w-3.5 h-3.5", totalAlerts > 0 ? "text-amber-400" : "text-foreground-muted")} />, highlight: totalAlerts > 0 },
    { label: "On Track",      value: String(onTrack),      icon: <CheckCircle className="w-3.5 h-3.5 text-success" />, highlight: false },
    { label: "At Risk",       value: String(atRisk),       icon: <AlertTriangle className={cn("w-3.5 h-3.5", atRisk > 0 ? "text-red-400" : "text-foreground-muted")} />, highlight: atRisk > 0 },
  ]

  return (
    <div className="flex rounded-xl border border-border/40 bg-white/5 overflow-hidden flex-wrap">
      {stats.map((s, i) => (
        <div key={s.label} className={cn(
          "flex-1 min-w-[100px] p-4 border-r border-border/30 last:border-r-0",
          s.highlight && "bg-amber-500/5"
        )}>
          <div className="w-6 h-6 rounded-md bg-white/5 flex items-center justify-center mb-2">
            {s.icon}
          </div>
          <div className={cn("font-display font-bold text-base tabular-nums", s.highlight ? "text-amber-200" : "text-foreground")}>{s.value}</div>
          <span className="font-mono text-2xs uppercase tracking-wider text-foreground-muted whitespace-nowrap mt-1 block">{s.label}</span>
        </div>
      ))}
    </div>
  )
}

// ── Override form (inside slide-over Tab 1) ────────────────────────────────────

function OverrideForm({ row, projectId, onSaved }: {
  row: PartnerRow; projectId: string; onSaved: () => void
}) {
  const [status, setStatus] = useState(row.current_status || "on_track")
  // Starts from what is recorded now, so saving without touching it changes nothing about the budget.
  const [budgetStatus, setBudgetStatus] = useState(
    (PARTNER_BUDGET_STATUSES as readonly string[]).includes(row.latest_partner_update?.budget_status ?? "")
      ? row.latest_partner_update!.budget_status
      : "on_budget"
  )
  const [pct, setPct] = useState(row.completion_pct)
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  const handleSave = useCallback(async () => {
    setSaving(true); setErr(null)
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/status-updates`, {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          partnershipId: row.partnershipId,
          projectAssignmentId: row.assignmentId,
          status,
          budgetStatus,
          completionPct: pct,
          note,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setErr(sayError(d?.error, "Failed to save the status")); return }
      setOpen(false); setNote(""); onSaved()
    } catch { setErr("Failed to save") }
    finally { setSaving(false) }
  }, [projectId, row, status, budgetStatus, pct, note, onSaved])

  return (
    <div className="rounded-lg border border-border/40 bg-white/5">
      <button type="button" onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-white/5 transition-colors">
        <span className="font-mono text-xs text-foreground-muted uppercase tracking-wider">Override Status</span>
        <ChevronDown className={cn("w-4 h-4 text-foreground-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="border-t border-border/30 p-4 space-y-4">
          <p className="text-xs text-foreground-muted">This becomes the current status, recorded as set by the agency.</p>
          <div className="space-y-2">
            <label className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">Status</label>
            <div className="flex flex-wrap gap-2">
              {PARTNER_WORKFLOW_STATUSES.map(s => (
                <button key={s} type="button" onClick={() => setStatus(s)}
                  className={cn("px-2.5 py-1.5 rounded-lg font-mono text-2xs uppercase tracking-wider border transition-colors",
                    status === s ? "bg-accent text-accent-foreground border-accent" : "bg-white/5 text-foreground-muted border-border hover:bg-white/10")}>
                  {STATUS_LABEL[s] || s}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <label className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">Budget</label>
            <div className="flex flex-wrap gap-2">
              {PARTNER_BUDGET_STATUSES.map(s => (
                <button key={s} type="button" onClick={() => setBudgetStatus(s)} aria-pressed={budgetStatus === s}
                  className={cn("px-2.5 py-1.5 rounded-lg font-mono text-2xs uppercase tracking-wider border transition-colors",
                    budgetStatus === s ? "bg-accent text-accent-foreground border-accent" : "bg-white/5 text-foreground-muted border-border hover:bg-white/10")}>
                  {budgetStatusLabel(s)}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex justify-between">
              <label className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">Completion</label>
              <span className="font-mono text-xs text-foreground">{pct}%</span>
            </div>
            <input type="range" min={0} max={100} value={pct} onChange={e => setPct(Number(e.target.value))} className="w-full accent-accent" />
          </div>
          <div className="space-y-2">
            <label htmlFor="override-notes" className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">Notes</label>
            <textarea id="override-notes" aria-describedby="override-notes-notice" value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="Reason for override…"
              className="w-full bg-white/5 border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-foreground-muted/50 resize-none" />
            <p id="override-notes-notice" className="text-xs text-foreground">{OVERRIDE_NOTES_NOTICE}</p>
          </div>
          {err && <p className="text-xs text-red-300">{err}</p>}
          <Button className="w-full bg-accent text-accent-foreground" onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
            {saving ? "Saving…" : "Save Override"}
          </Button>
        </div>
      )}
    </div>
  )
}

// ── Slide-over panel ───────────────────────────────────────────────────────────

function SlideOverPanel({ row, projectId, currentProject, resolving, onResolve, onRefresh, onClose }: {
  row: PartnerRow
  projectId: string
  currentProject: ProjectEngagement | null
  resolving: string | null
  onResolve: (alertId: string) => void
  onRefresh: () => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<SlideTab>("status")
  const name = partnerDisplayName(row)
  const sk = statusKey(row)
  const badge = STATUS_BADGE[sk]
  const agencySet = isAgencyOverrideNote(row.latest_partner_update?.notes)

  const tabs: { key: SlideTab; label: string }[] = [
    { key: "status", label: "Status & Alerts" },
    { key: "cashflow", label: "Cash Flow" },
  ]

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      {/* Panel */}
      <div className="relative w-full md:w-1/2 max-w-2xl h-full bg-background border-l border-border flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between p-6 border-b border-border shrink-0">
          <div>
            <h2 className="font-display font-bold text-xl text-foreground">{name}</h2>
            {row.scopeItemName && (
              <p className="text-sm text-foreground-muted mt-0.5">{row.scopeItemName}</p>
            )}
          </div>
          <button type="button" onClick={onClose} className="text-foreground-muted hover:text-foreground mt-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab bar */}
        <div className="flex border-b border-border shrink-0">
          {tabs.map(t => (
            <button key={t.key} type="button" onClick={() => setTab(t.key)}
              className={cn("px-5 py-3 font-mono text-2xs uppercase tracking-wider transition-colors border-b-2 -mb-px",
                tab === t.key ? "border-accent text-accent" : "border-transparent text-foreground-muted hover:text-foreground")}>
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab content */}
        <div className="flex-1 overflow-y-auto">
          {tab === "status" && (
            <div className="p-6 space-y-6">
                            {/* Scope Overview */}
              {currentProject && (
                <div className="space-y-2">
                  <label className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">Scope Overview</label>
                  <div className="rounded-lg border border-border/40 bg-white/5 p-3">
                    {row.scopeItemName && (
                      <p className="font-mono text-2xs text-foreground-muted mb-2">{row.scopeItemName}</p>
                    )}
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div>
                        <div className="font-mono text-2xs text-foreground-muted uppercase mb-1">Completion</div>
                        <div className="font-display font-bold text-base text-foreground">{row.completion_pct}%</div>
                      </div>
                      <div>
                        <div className="font-mono text-2xs text-foreground-muted uppercase mb-1">Awarded</div>
                        <div className="font-display font-bold text-base text-accent">
                          {(() => {
                            const amt = parseBudgetAmount(row.budgetProposal)
                            const cur = parseBudgetCurrency(row.budgetProposal)
                            return amt != null ? formatMoney(amt, cur) : "-"
                          })()}
                        </div>
                      </div>
                      <div>
                        <div className="font-mono text-2xs text-foreground-muted uppercase mb-1">Timeframe</div>
                        <div className="font-display font-bold text-base text-foreground">
                          {(() => {
                            const s = currentProject.startDate
                            const e = currentProject.endDate
                            if (!s || !e) return "-"
                            const span = new Date(e).getTime() - new Date(s).getTime()
                            if (span <= 0) return "-"
                            const today = new Date(); today.setHours(0,0,0,0)
                            const pct = Math.round(Math.min(100, Math.max(0, (today.getTime() - new Date(s).getTime()) / span * 100)))
                            return `${pct}%`
                          })()}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Current status */}
              <div className="space-y-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <span className={cn("font-mono text-2xs px-2.5 py-1 rounded-full border uppercase tracking-wider", badge.bg, badge.text, badge.border)}>
                    {STATUS_LABEL[sk] || sk}
                  </span>
                  {agencySet && (
                    <span className="flex items-center gap-1 font-mono text-2xs px-2 py-0.5 rounded-full border border-sky-500/40 bg-sky-500/15 text-sky-300">
                      <Shield className="w-2.5 h-2.5" />Agency set
                    </span>
                  )}
                </div>
                <div>
                  <div className="flex justify-between text-2xs font-mono text-foreground-muted mb-1">
                    <span>Completion</span><span>{row.completion_pct}%</span>
                  </div>
                  <div className="h-2 bg-white/10 rounded-full overflow-hidden">
                    <div className={cn("h-full rounded-full", sk === "complete" ? "bg-cyan-400/80" : "bg-accent/80")}
                      style={{ width: `${row.completion_pct}%` }} />
                  </div>
                </div>
                <p className="font-mono text-2xs text-foreground-muted/70 italic">
                  {agencySet
                    ? "This status was set by your agency. The vendor sees it too."
                    : "Status comes from the vendor's own updates."}
                </p>
              </div>

              {/* The note on the latest status, whoever wrote it */}
              {row.latest_partner_update && statusNoteText(row.latest_partner_update.notes) && (
                <div className="space-y-1">
                  <label className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">
                    {agencySet ? "Agency note" : "Latest vendor note"}
                  </label>
                  <p className="text-sm text-foreground leading-relaxed italic">
                    &ldquo;{statusNoteText(row.latest_partner_update.notes)}&rdquo;
                  </p>
                  <p className="font-mono text-2xs text-foreground-muted">{fmtTime(row.latest_partner_update.created_at)}</p>
                </div>
              )}

              {/* Unresolved alerts */}
              {row.alert_summaries.length > 0 && (
                <div className="space-y-2">
                  <label className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">
                    Unresolved Alerts ({row.alert_summaries.length})
                  </label>
                  {row.alert_summaries.map(a => (
                    <div key={a.id} className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className={cn("font-mono text-2xs px-1.5 py-0.5 rounded-full border uppercase", STATUS_BADGE[a.status]?.bg, STATUS_BADGE[a.status]?.text, STATUS_BADGE[a.status]?.border)}>
                            {STATUS_LABEL[a.status] || a.status}
                          </span>
                          <span className="font-mono text-2xs text-foreground-muted">{fmtTime(a.created_at)}</span>
                        </div>
                        <Button size="sm" variant="outline"
                          className="h-6 px-2 text-2xs border-amber-500/40 text-amber-200 hover:bg-amber-500/10 shrink-0"
                          disabled={resolving === a.id}
                          onClick={() => onResolve(a.id)}>
                          {resolving === a.id ? <Loader2 className="w-2.5 h-2.5 animate-spin mr-1" /> : null}
                          Resolve
                        </Button>
                      </div>
                      {statusNoteText(a.notes) && (
                        <p className="text-xs text-foreground-muted leading-relaxed">
                          {isAgencyOverrideNote(a.notes) ? "Set by the agency: " : ""}{statusNoteText(a.notes)}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Override form */}
              <OverrideForm row={row} projectId={projectId} onSaved={onRefresh} />
            </div>
          )}

{tab === "cashflow" && (
            <div className="p-6">
              <AgencyCashFlowContent hideProjectHeader />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Engagement row (compact, clickable) ────────────────────────────────────────

function EngagementRow({ row, onClick, review, onReview }: {
  row: PartnerRow; onClick: () => void; review: ReviewSummary | null; onReview: () => void
}) {
  const name = partnerDisplayName(row)
  const sk = statusKey(row)
  const badge = STATUS_BADGE[sk]
  const badgeLabel = STATUS_LABEL[sk] || sk
  const budgetAmt = parseBudgetAmount(row.budgetProposal)
  const budgetCur = parseBudgetCurrency(row.budgetProposal)
  const agencySet = isAgencyOverrideNote(row.latest_partner_update?.notes)
  const lastTs = row.latest_partner_update?.created_at

  return (
    <div className="w-full flex flex-col sm:flex-row sm:items-center gap-3 p-4 rounded-lg border border-border/40 bg-white/5 hover:bg-white/10 transition-colors group">
      <button type="button" onClick={onClick} className="w-full sm:w-auto sm:flex-1 min-w-0 flex items-center gap-4 text-left">
        <div className="flex-1 min-w-0">
          {/* Line 1: name + badges */}
          <div className="flex items-center gap-2 flex-wrap mb-1.5">
            <span className="font-display font-bold text-sm text-foreground truncate">{name}</span>
            {row.scopeItemName && (
              <span className="font-mono text-2xs text-foreground-muted px-1.5 py-0.5 rounded bg-white/5 border border-border/40 shrink-0">
                {row.scopeItemName}
              </span>
            )}
            <span className={cn("font-mono text-2xs px-2 py-0.5 rounded-full border uppercase tracking-wider shrink-0", badge.bg, badge.text, badge.border)}>
              {badgeLabel}
            </span>
            {agencySet && (
              <span className="flex items-center gap-1 font-mono text-2xs px-1.5 py-0.5 rounded-full border border-sky-500/40 bg-sky-500/15 text-sky-300 shrink-0">
                <Shield className="w-2.5 h-2.5" />Agency
              </span>
            )}
            {row.alert_count > 0 && (
              <span className="flex items-center gap-1 font-mono text-2xs px-1.5 py-0.5 rounded-full border border-amber-500/40 bg-amber-500/15 text-amber-200 shrink-0">
                <AlertTriangle className="w-2.5 h-2.5" />{row.alert_count}
              </span>
            )}
          </div>
          {/* Line 2: completion bar + meta */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <div className="flex items-center gap-2 sm:flex-1 min-w-0">
              <div className="w-20 h-1.5 bg-white/10 rounded-full overflow-hidden shrink-0">
                <div className={cn("h-full rounded-full", sk === "complete" ? "bg-cyan-400/80" : "bg-accent/80")}
                  style={{ width: `${row.completion_pct}%` }} />
              </div>
              <span className="font-mono text-2xs text-foreground-muted shrink-0">{row.completion_pct}%</span>
            </div>
            <div className="flex items-center gap-3 font-mono text-2xs text-foreground-muted shrink-0">
              {budgetAmt != null && <span className="text-accent">{formatMoney(budgetAmt, budgetCur)}</span>}
              {lastTs && <span>{fmtTime(lastTs)}</span>}
            </div>
          </div>
        </div>
        <ChevronRight className="w-4 h-4 text-foreground-muted group-hover:text-accent transition-colors shrink-0" />
      </button>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onReview() }}
        className="shrink-0 self-start sm:self-auto flex items-center gap-1.5 font-mono text-2xs uppercase tracking-wider px-2.5 py-1.5 rounded-lg border border-accent/30 text-accent hover:bg-accent/10 transition-colors"
      >
        <ClipboardList className="w-3 h-3" />
        {review ? (review.status === "complete" ? "View Review" : "Edit Review") : "Write Review"}
      </button>
    </div>
  )
}

// ── Group section ──────────────────────────────────────────────────────────────

function GroupSection({ label, rows, defaultOpen, onRowClick, reviewsByPartnership, onReviewClick }: {
  label: string; rows: PartnerRow[]; defaultOpen: boolean; onRowClick: (row: PartnerRow) => void
  reviewsByPartnership: Map<string, ReviewSummary>; onReviewClick: (row: PartnerRow) => void
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [activeStatus, setActiveStatus] = useState<StatusKey>("all")

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: rows.length }
    for (const r of rows) { const k = statusKey(r); map[k] = (map[k] || 0) + 1 }
    return map
  }, [rows])

  const filtered = useMemo(
    () => activeStatus === "all" ? rows : rows.filter(r => statusKey(r) === activeStatus),
    [rows, activeStatus]
  )

  const totalAlerts = rows.reduce((s, r) => s + r.alert_count, 0)

  return (
    <div className="rounded-xl border border-border/40 bg-white/[0.02] overflow-hidden">
      <button type="button" onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-4 p-5 hover:bg-white/5 transition-colors text-left">
        <div className="w-10 h-10 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
          <Building2 className="w-5 h-5 text-foreground-muted" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-display font-bold text-xl text-foreground">{label}</div>
          <div className="flex items-center gap-3 mt-0.5 font-mono text-2xs text-foreground-muted">
            {/* THE FINEST GRAIN OF THE PHRASE, AND THE ONLY LIVE COUNT THAT USES THE WORD.
                One row is one (assignmentId, awardedResponseId) pair - an awarded scope
                commitment. One project with three awarded vendors reads 3; the SAME vendor
                awarded two scope items reads 2. The pool tile "Vendors with active
                engagements" counts DISTINCT PARTNERSHIPS over the same work and so reads 1
                for both of those cases, and it is not wrong: its label says "Vendors".

                THE UNIT IS RULED AND THIS SURFACE ALREADY HELD IT. Greg's ruling of
                2026-09-15, Option B: an engagement is one awarded scope commitment, which is
                exactly the (assignmentId, awardedResponseId) pair counted here. NOTHING
                CHANGED ON THIS LINE as a result - no relabel, no recount. The word
                "engagement" on this header is now the defined term rather than one of five
                competing uses. Primary record: section 6a of
                docs/active-engagements-one-source.md.

                NO LIVENESS FILTER IS APPLIED HERE, AND THE RULING DID NOT SETTLE THAT. A
                completed assignment still counts in this header, even though the status
                filter directly below can hide it from the list, so the header and its own
                body can disagree. Option B fixed the UNIT, not WHERE liveness applies - that
                is the separate second question in section 6c, still open. Adding the filter
                is a NUMBER change on a customer-visible surface and is deliberately not
                touched here. */}
            <span>{rows.length} engagement{rows.length !== 1 ? "s" : ""}</span>
            {totalAlerts > 0 && (
              <span className="flex items-center gap-1 text-amber-400">
                <AlertTriangle className="w-3 h-3" />{totalAlerts} alert{totalAlerts > 1 ? "s" : ""}
              </span>
            )}
          </div>
        </div>
        <ChevronDown className={cn("w-5 h-5 text-foreground-muted shrink-0 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="border-t border-border/30">
          <div className="flex gap-1 flex-wrap px-4 pt-3 pb-2 overflow-x-auto">
            {PARTNER_STATUSES.map(({ key, label: tl }) => {
              const count = key === "all" ? rows.length : (counts[key] ?? 0)
              return (
                <button key={key} type="button" onClick={() => setActiveStatus(key)}
                  className={cn("shrink-0 px-2.5 py-1 rounded-lg font-mono text-2xs transition-colors whitespace-nowrap",
                    activeStatus === key ? "bg-accent text-accent-foreground" : "bg-white/5 text-foreground-muted hover:bg-white/10")}>
                  {tl} ({count})
                </button>
              )
            })}
          </div>
          <div className="px-4 pb-4 space-y-2">
            {filtered.length === 0 ? (
              <p className="text-sm text-foreground-muted py-4 text-center">No engagements match this filter.</p>
            ) : (
              filtered.map(row => (
                <EngagementRow
                  key={`${row.assignmentId}-${row.awardedResponseId ?? ""}`}
                  row={row}
                  onClick={() => onRowClick(row)}
                  review={reviewsByPartnership.get(row.partnershipId) ?? null}
                  onReview={() => onReviewClick(row)}
                />
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Main inner content ─────────────────────────────────────────────────────────

function ActiveEngagementsContent() {
  const { selectedProject, setSelectedProject, projects, isLoadingProjects } = useSelectedProject()
  const projectId = selectedProject?.id ?? null

  const searchParams = useSearchParams()
  const highlightProjectId = searchParams.get("projectId")
  const highlightResponseId = searchParams.get("responseId")
  const highlightHandled = useRef(false)

  const [refreshKey, setRefreshKey] = useState(0)
  const refresh = useCallback(() => setRefreshKey(k => k + 1), [])

  const [groupBy, setGroupBy] = useState<GroupBy>("client")
  const [search, setSearch] = useState("")
  const [activeRow, setActiveRow] = useState<PartnerRow | null>(null)
  const [reviewRow, setReviewRow] = useState<PartnerRow | null>(null)
  const [resolving, setResolving] = useState<string | null>(null)

  // Deep link from the bid pipeline's "Review Delivery" action: select the target
  // project, then once its engagements load, jump straight into that bid's review.
  useEffect(() => {
    if (!highlightProjectId || isLoadingProjects) return
    if (selectedProject?.id === highlightProjectId) return
    const match = projects.find(p => p.id === highlightProjectId)
    if (match) setSelectedProject(match)
  }, [highlightProjectId, isLoadingProjects, projects, selectedProject, setSelectedProject])

  const engUrl = projectId
    ? `/api/agency/active-engagements?projectId=${encodeURIComponent(projectId)}&_k=${refreshKey}`
    : ""
  const { data: engData, isLoading: engLoading } = useFetch<{ projects: ProjectEngagement[] }>(engUrl)

  const reviewsUrl = projectId
    ? `/api/agency/delivery-reviews?project_id=${encodeURIComponent(projectId)}&_k=${refreshKey}`
    : ""
  const { data: reviewsData } = useFetch<{ reviews: ReviewSummary[] }>(reviewsUrl)
  const reviewsByPartnership = useMemo(() => {
    const map = new Map<string, ReviewSummary>()
    for (const r of reviewsData?.reviews ?? []) map.set(r.partnership_id, r)
    return map
  }, [reviewsData])

  const currentProject = useMemo(
    () => engData?.projects?.find(p => p.id === projectId) ?? null,
    [engData, projectId]
  )
  const partners = useMemo(() => currentProject?.partners ?? [], [currentProject])

  useEffect(() => {
    if (!highlightResponseId || highlightHandled.current || partners.length === 0) return
    const match = partners.find(p => p.awardedResponseId === highlightResponseId)
    if (match) {
      highlightHandled.current = true
      setReviewRow(match)
    }
  }, [highlightResponseId, partners])

  // Resolve: preserved exactly
  const handleResolve = useCallback(async (alertId: string) => {
    setResolving(alertId)
    try {
      await fetch(`/api/agency/projects/${projectId}/status-updates`, {
        method: "PATCH", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updateId: alertId }),
      })
      refresh()
    } catch { /* silent */ }
    finally { setResolving(null) }
  }, [projectId, refresh])

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = q
      ? partners.filter(r => [partnerDisplayName(r), r.scopeItemName, currentProject?.clientName]
          .join(" ").toLowerCase().includes(q))
      : partners

    const map = new Map<string, PartnerRow[]>()
    for (const r of filtered) {
      const key = groupBy === "client"
        ? (currentProject?.clientName || "No Client").trim()
        : partnerDisplayName(r)
      const list = map.get(key) ?? []; list.push(r); map.set(key, list)
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, rows]) => ({ label, rows }))
  }, [partners, groupBy, search, currentProject])

  return (
    <div className="p-4 md:p-8 max-w-6xl space-y-6">
      {/* Page header */}
      <div>
        <StageStepMarker step="delivery-performance" />
        <h1 className="font-display font-bold text-3xl text-foreground">Delivery Performance</h1>
        <p className="text-foreground-muted mt-1">Follow awarded work, pay vendors and rate the result</p>
      </div>

      {/* Project selector */}
      <InlineProjectSelector
        selectedProject={selectedProject}
        projects={projects}
        isLoadingProjects={isLoadingProjects}
        onSelect={p => { setSelectedProject(p); setActiveRow(null) }}
        label="Select Project"
      />

      {!selectedProject && !isLoadingProjects && (
        <div className="rounded-xl border border-border/40 bg-white/5 p-12 text-center">
          <p className="text-foreground-muted max-w-lg mx-auto">
            After you award a job, this is where you follow its progress, set up and record payments, and rate the vendor.
            {projects.length > 0 && " Choose a project above."}
          </p>
        </div>
      )}

      {selectedProject && (
        <>
          {/* Summary bar */}
          <SummaryBar partners={partners} project={currentProject} loading={engLoading} />

          {/* Controls: search + group-by */}
          <div className="flex items-center gap-3 flex-wrap">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-foreground-muted" />
              <Input aria-label="Search client, vendor, or scope" placeholder="Search client, vendor, or scope…" value={search} onChange={e => setSearch(e.target.value)}
                className="pl-9 h-9 bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50 text-sm" />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-2xs text-foreground-muted uppercase tracking-wider">Group by</span>
              <div className="flex rounded-lg overflow-hidden border border-border">
                {(["client", "partner"] as GroupBy[]).map(g => (
                  <button key={g} type="button" onClick={() => setGroupBy(g)}
                    className={cn("px-3 py-1.5 font-mono text-2xs uppercase tracking-wider transition-colors",
                      groupBy === g ? "bg-accent text-accent-foreground" : "bg-white/5 text-foreground-muted hover:bg-white/10")}>
                    {g === "client" ? "Client" : "Vendor"}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Groups */}
          {engLoading && (
            <div className="flex items-center gap-2 text-foreground-muted py-8">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span className="font-mono text-sm">Loading vendor data…</span>
            </div>
          )}
          {!engLoading && partners.length === 0 && (
            <div className="rounded-xl border border-border/40 bg-white/5 p-10 text-center">
              <p className="text-foreground-muted text-sm">No awarded vendors for this project yet.</p>
            </div>
          )}
          {!engLoading && groups.length === 0 && partners.length > 0 && (
            <p className="text-sm text-foreground-muted text-center py-4">No results match your search.</p>
          )}
          {!engLoading && groups.length > 0 && (
            <div className="space-y-4">
              {groups.map((g, i) => (
                <GroupSection
                  key={g.label} label={g.label} rows={g.rows}
                  defaultOpen={i === 0} onRowClick={setActiveRow}
                  reviewsByPartnership={reviewsByPartnership}
                  onReviewClick={setReviewRow}
                />
              ))}
            </div>
          )}
        </>
      )}

      {/* Slide-over panel */}
      {activeRow && projectId && (
        <SlideOverPanel
          row={activeRow}
          projectId={projectId}
          currentProject={currentProject}
          resolving={resolving}
          onResolve={handleResolve}
          onRefresh={refresh}
          onClose={() => setActiveRow(null)}
        />
      )}

      {/* Delivery review sheet */}
      {reviewRow && projectId && (
        <DeliveryReviewSheet
          projectId={projectId}
          partnershipId={reviewRow.partnershipId}
          responseId={reviewRow.awardedResponseId ?? null}
          projectName={currentProject?.title || "Project"}
          partnerName={partnerDisplayName(reviewRow)}
          scopeItemName={reviewRow.scopeItemName}
          onClose={() => setReviewRow(null)}
          onSaved={refresh}
        />
      )}
    </div>
  )
}

export default function ActiveEngagementsPage() {
  return (
    <AgencyLayout>
      <Suspense fallback={<div className="p-8 flex items-center gap-2 text-foreground-muted"><Loader2 className="w-5 h-5 animate-spin" />Loading…</div>}>
        <ActiveEngagementsContent />
      </Suspense>
    </AgencyLayout>
  )
}
