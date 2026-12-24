"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AgencyLayout } from "@/components/agency-layout"
import { useSelectedProject } from "@/contexts/selected-project-context"
import { cn, formatRelativeTime } from "@/lib/utils"
import { isDemoMode, demoMasterProjects } from "@/lib/demo-data"
import { useFetch } from "@/hooks/useFetch"
import { useAgencyUsage, getUsageSeverity, type UsageSeverity } from "@/hooks/use-agency-usage"
import { useSectionCollapse, useCappedList } from "@/lib/dashboard-section-state"
import { DashboardShowMoreToggle } from "@/components/dashboard-show-more"
import { NewProjectDialog } from "@/components/new-project-dialog"
import { AGENCY_WORKFLOW_STEPS, type AgencyWorkflowStepKey } from "@/lib/agency-workflow-steps"
import {
  Search,
  AlertTriangle,
  Users,
  Send,
  Gavel,
  Trophy,
  ClipboardCheck,
  FileWarning,
  Receipt,
  Plus,
  ChevronRight,
  ChevronDown,
  FolderOpen,
  Check,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command"

// ── Types (mirrors the GET /api/agency/dashboard response) ──────────────────────

type AttentionBidsRow = { projectId: string; projectName: string; clientName: string | null; count: number; href: string }
type AttentionInvoicesRow = AttentionBidsRow
type AttentionRfpRow = {
  projectId: string
  projectName: string
  clientName: string | null
  scopeItemName: string
  deadline: string
  invited: number
  pending: number
  href: string
}
type AttentionDeliveryRow = { projectId: string; projectName: string; clientName: string | null; count: number; href: string }
type AttentionAlertRow = { projectId: string; projectName: string; clientName: string | null; count: number; href: string }

/** The project first, then the six workflow steps. Every answer is read from real rows by the dashboard route. */
type ChecklistData = Record<"project" | AgencyWorkflowStepKey, boolean>

type DashboardData = {
  attention: {
    bidsAwaitingReview: AttentionBidsRow[]
    invoicesWaiting?: AttentionInvoicesRow[]
    rfpsClosingSoon: AttentionRfpRow[]
    pendingDeliveryEvaluations: AttentionDeliveryRow[]
    alerts: AttentionAlertRow[]
    isBrandNew: boolean
  }
  checklist: ChecklistData
  funnel: {
    activePartners: number
    openRfps: number
    bidsReceivedThisMonth: number
    awardedThisQuarter: number
    committedPartnerSpend: number
    totalClientBudget: number
  }
  projects: {
    id: string
    name: string
    client: string | null
    status: string
    stage: "active_engagements" | "bid_management" | "rfp_broadcast" | "setup"
    stageLabel: string
    committedSpend: number
    lastActivityAt: string
  }[]
  /**
   * Structurally the same declaration the route builds, kept in step by hand rather than
   * imported - see the note beside ActivityLine below for why that is deliberate here.
   *
   * `text` is a PREDICATE with no leading subject, except for kind "system", which has no
   * actor and whose predicate is the whole line. `actor.email` exists on guests only, is
   * agency-only, and is rendered as a hover title - never in the line.
   */
  activity: {
    id: string
    text: string
    href: string
    timestamp: string
    actor:
      | { kind: "self" }
      | { kind: "teammate"; name: string }
      | { kind: "counterparty"; name: string }
      | { kind: "guest"; name: string; email?: string | null }
      | { kind: "system" }
    count?: number
    countIsPartial?: boolean
    projectId?: string | null
    source: "milestone" | "derived"
  }[]
}

const STAGE_STYLES: Record<string, { color: string; bg: string }> = {
  active_engagements: { color: "text-teal-300", bg: "bg-teal-500/15 border-teal-500/35" },
  // Indigo: distinct from every other hue already in this map (emerald/sky/slate) and from
  // the reserved semantics (success/warning/destructive, role-identity purple, meeting-cyan).
  bid_management: { color: "text-indigo-300", bg: "bg-indigo-500/15 border-indigo-500/35" },
  rfp_broadcast: { color: "text-sky-300", bg: "bg-sky-500/15 border-sky-500/35" },
  setup: { color: "text-slate-300", bg: "bg-slate-500/15 border-slate-500/35" },
}

const RECENT_PROJECTS_PREVIEW_COUNT = 5
const SECTION_LIST_CAP = 5
const URGENT_DAYS_THRESHOLD = 3

function formatUsdWhole(amount: number): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 0,
    }).format(amount)
  } catch {
    return `$${Math.round(amount).toLocaleString()}`
  }
}

function formatDeadlineRelative(iso: string): string | null {
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return null
  const days = Math.ceil((t - Date.now()) / (24 * 60 * 60 * 1000))
  if (days <= 0) return "today"
  if (days === 1) return "in 1 day"
  return `in ${days} days`
}

// ── Project search (Cmd+K palette + inline trigger) ──────────────────────────────

function ProjectSearch({
  open,
  onOpenChange,
  projects,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projects: { id: string; name: string; client: string }[]
}) {
  const router = useRouter()

  const handleSelect = (id: string) => {
    onOpenChange(false)
    router.push(`/agency/projects/${id}`)
  }

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search projects" description="Jump to a project by name or client">
      <CommandInput placeholder="Search projects or clients..." />
      <CommandList>
        <CommandEmpty>No projects found.</CommandEmpty>
        <CommandGroup heading="Projects">
          {projects.map((p) => (
            <CommandItem
              key={p.id}
              value={`${p.name} ${p.client}`}
              onSelect={() => handleSelect(p.id)}
              className="flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="text-foreground truncate">{p.name}</div>
                <div className="text-xs text-foreground-muted truncate">{p.client || "Client TBD"}</div>
              </div>
              <ChevronRight className="w-3.5 h-3.5 text-foreground-muted shrink-0" />
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}

// ── Attention queue ───────────────────────────────────────────────────────────

type AttentionRow = { key: string; icon: typeof AlertTriangle; text: string; clientName?: string | null; timeframe?: string; href: string; urgent: boolean }

function AttentionQueue({ data }: { data: DashboardData["attention"] }) {
  const { collapsed, toggle } = useSectionCollapse("agency", "needs-attention")
  const rows: AttentionRow[] = []

  for (const r of data.bidsAwaitingReview) {
    rows.push({
      key: `bids:${r.projectId}`,
      icon: Gavel,
      clientName: r.clientName,
      text: `${r.count} bid${r.count === 1 ? "" : "s"} awaiting review on ${r.projectName}`,
      href: r.href,
      urgent: false,
    })
  }
  for (const r of data.invoicesWaiting ?? []) {
    rows.push({
      key: `invoices:${r.projectId}`,
      icon: Receipt,
      clientName: r.clientName,
      text: `${r.count} vendor invoice${r.count === 1 ? "" : "s"} waiting for review on ${r.projectName}`,
      href: r.href,
      urgent: false,
    })
  }
  for (const r of data.rfpsClosingSoon) {
    const daysLeft = Math.ceil((new Date(r.deadline).getTime() - Date.now()) / (24 * 60 * 60 * 1000))
    const relativeDeadline = formatDeadlineRelative(r.deadline)
    rows.push({
      key: `rfp:${r.projectId}:${r.scopeItemName}`,
      icon: Send,
      clientName: r.clientName,
      text: `RFP for ${r.scopeItemName} on ${r.projectName} - ${r.pending} of ${r.invited} vendor${r.invited === 1 ? "" : "s"} ${r.pending === 1 ? "hasn't" : "haven't"} responded`,
      timeframe: relativeDeadline ? `closes ${relativeDeadline}` : undefined,
      href: r.href,
      urgent: Number.isFinite(daysLeft) && daysLeft <= URGENT_DAYS_THRESHOLD,
    })
  }
  for (const r of data.pendingDeliveryEvaluations) {
    rows.push({
      key: `delivery:${r.projectId}`,
      icon: ClipboardCheck,
      clientName: r.clientName,
      text: `${r.count} delivery evaluation${r.count === 1 ? "" : "s"} pending on ${r.projectName}`,
      href: r.href,
      urgent: false,
    })
  }
  for (const r of data.alerts) {
    rows.push({
      key: `alert:${r.projectId}`,
      icon: FileWarning,
      clientName: r.clientName,
      text: `${r.count} vendor update${r.count === 1 ? "" : "s"} ${r.count === 1 ? "needs" : "need"} attention on ${r.projectName}`,
      href: r.href,
      urgent: false,
    })
  }

  const { visible, hasMore, expanded, toggle: toggleShowAll, total } = useCappedList(
    rows,
    SECTION_LIST_CAP,
    (r) => r.urgent
  )

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <button type="button" onClick={toggle} className="flex items-center gap-1.5 group">
          <ChevronDown
            className={cn("w-3.5 h-3.5 text-foreground-muted transition-transform", collapsed && "-rotate-90")}
          />
          <h2 className="font-mono text-2xs uppercase tracking-wider text-foreground-muted group-hover:text-foreground transition-colors">
            Needs your attention ({rows.length})
          </h2>
        </button>
      </div>
      {!collapsed && (
        <div className="glass rounded-xl divide-y divide-border/50 overflow-hidden">
          {rows.length === 0 ? (
            <div className="px-4 py-3 text-sm text-foreground-muted">You're all caught up.</div>
          ) : (
            <>
              {visible.map((row) => {
                const Icon = row.icon
                return (
                  <Link
                    key={row.key}
                    href={row.href}
                    className="flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors"
                  >
                    <Icon className="w-4 h-4 text-amber-400 shrink-0" />
                    <span className="flex-1 text-sm text-foreground min-w-0 truncate">{row.text}</span>
                    {row.clientName && (
                      <span className="font-mono text-2xs uppercase tracking-wider text-foreground-muted shrink-0">
                        {row.clientName}
                      </span>
                    )}
                    {row.timeframe && (
                      <span className="font-mono text-2xs uppercase tracking-wider text-foreground-muted shrink-0">
                        {row.timeframe}
                      </span>
                    )}
                    <ChevronRight className="w-4 h-4 text-foreground-muted shrink-0" />
                  </Link>
                )
              })}
              {hasMore && (
                <div className="px-4 py-2.5">
                  <DashboardShowMoreToggle
                    hasMore={hasMore}
                    expanded={expanded}
                    total={total}
                    onToggle={toggleShowAll}
                    className="text-accent"
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ── Getting started checklist ─────────────────────────────────────────────────

type ChecklistStep = {
  key: keyof ChecklistData
  done: boolean
  title: string
  description: string
  marker?: string
  href?: string
}

/** What finishing each step for the first time means. The names, numbers and order are the menu's. */
const FIRST_TIME: Record<AgencyWorkflowStepKey, string> = {
  "creative-analysis": "Optional. Have a client brief read for timing, budget signals and comparable campaigns.",
  budgeting: "Give the project a budget, so you know what you can spend before you ask for prices.",
  "rfp-broadcast": "Write a request for proposal and send it to vendors. They can answer without an account.",
  "bid-management": "Compare the bids that arrive, then award one and decline the others.",
  onboarding: "Send the vendor you chose what they need to start.",
  "delivery-performance": "Follow progress, record payments and rate the result.",
}
const OPTIONAL: AgencyWorkflowStepKey = "creative-analysis"

function GettingStartedChecklist({ checklist }: { checklist: ChecklistData }) {
  const { collapsed, toggle } = useSectionCollapse("agency", "getting-started")

  const steps: ChecklistStep[] = [
    {
      key: "project",
      done: checklist.project,
      title: "Create your first project",
      description: "One job for one client. The client is added in the same window.",
    },
    ...AGENCY_WORKFLOW_STEPS.map((step) => ({
      key: step.key,
      done: checklist[step.key],
      title: step.menuLabel,
      description: FIRST_TIME[step.key],
      marker: step.number,
      href: step.href,
    })),
  ]

  // The optional step is shown and ticked, and never keeps the list open or counts against it.
  const needed = steps.filter((s) => s.key !== OPTIONAL)
  const completedCount = needed.filter((s) => s.done).length
  // Completion is the only way this card fully leaves - collapsing is the escape valve,
  // there is no dismiss action.
  if (completedCount === needed.length) return null

  const renderRow = (step: ChecklistStep) => {
    return (
      <>
        <div
          className={cn(
            "w-6 h-6 rounded-full border flex items-center justify-center shrink-0",
            step.done ? "bg-accent/15 border-accent/40 text-accent" : "border-border text-foreground-muted"
          )}
        >
          {step.done ? (
            <Check className="w-3.5 h-3.5" aria-label="Done" />
          ) : step.marker ? (
            <span className="font-mono text-[10px]">{step.marker}</span>
          ) : (
            <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className={cn("text-sm", step.done ? "text-foreground-muted" : "text-foreground")}>{step.title}</div>
          {!step.done && <div className="text-xs text-foreground-muted mt-0.5">{step.description}</div>}
        </div>
        {!step.done && <ChevronRight className="w-4 h-4 text-foreground-muted shrink-0" />}
      </>
    )
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <button type="button" onClick={toggle} className="flex items-center gap-1.5 group">
          <ChevronDown
            className={cn("w-3.5 h-3.5 text-foreground-muted transition-transform", collapsed && "-rotate-90")}
          />
          <h2 className="font-mono text-2xs uppercase tracking-wider text-foreground-muted group-hover:text-foreground transition-colors">
            Getting started ({completedCount} of {needed.length})
          </h2>
        </button>
      </div>
      {!collapsed && (
        <div className="glass rounded-xl divide-y divide-border/50 overflow-hidden">
          {steps.map((step) => {
            if (step.done) {
              return (
                <div key={step.key} className="flex items-center gap-3 px-4 py-3 opacity-70">
                  {renderRow(step)}
                </div>
              )
            }
            if (step.key === "project") {
              return (
                <NewProjectDialog
                  key={step.key}
                  trigger={
                    <button
                      type="button"
                      className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-white/5 transition-colors"
                    >
                      {renderRow(step)}
                    </button>
                  }
                />
              )
            }
            return (
              <Link
                key={step.key}
                href={step.href!}
                className="flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors"
              >
                {renderRow(step)}
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── Funnel metrics ────────────────────────────────────────────────────────────

function FunnelMetrics({ funnel }: { funnel: DashboardData["funnel"] }) {
  /**
   * WHAT EACH OF THESE FOUR COUNTS. Established by reading app/api/agency/dashboard/route.ts
   * on 2026-09-15; the expression line is given for each so the next reader does not re-derive it.
   *
   *   Active Vendors        partnerships with status exactly 'active' (`route.ts:434`,
   *                         isActivePartnership). SAME UNIT as the pool page's "Active vendors"
   *                         tile, so the two agree by construction rather than by luck.
   *   Open RFPs             DISTINCT PROJECTS with at least one open scope item (`route.ts:464`),
   *                         NOT open scope items. A project broadcasting three open scopes reads 1.
   *                         >>> THIS NUMBER IS WRONG FOR TWO REASONS. See the block below.
   *   Bids Received         partner_rfp_responses received (lib/bids-received.ts) in the CALENDAR month to
   *                         date, UTC (`route.ts:467`, monthStartIso at `:98`).
   *   Awarded               project_assignments with status 'awarded' and awarded_at in the
   *                         CALENDAR quarter to date, UTC (`route.ts:470`, quarterStartIso at
   *                         `:103`). The unit is an ASSIGNMENT: one project awarded to three
   *                         vendors reads 3, and the same vendor winning two scope items reads 2.
   *                         It therefore does NOT share a unit with "Bids Received" beside it,
   *                         which counts responses.
   *
   *                         UNBLOCKED AND NAMED, 2026-09-15. Greg's ruling of 2026-09-15,
   *                         Option B: an engagement IS one awarded scope commitment, i.e. an
   *                         assignment. That is exactly what this tile already counted, so the
   *                         label became "Engagements Awarded (This Quarter)". NO EXPRESSION,
   *                         QUERY OR UNIT WAS TOUCHED - the number on screen is identical
   *                         before and after. The previous run left it unnamed pending this
   *                         ruling; the ruling is in section 6a of
   *                         docs/active-engagements-one-source.md.
   *
   *                         >>> THE DEMO PATH DOES NOT SHARE THIS UNIT, AND IS NOT FIXED HERE.
   *                         buildDemoDashboardData() at `:784` computes awardedThisQuarter as
   *                         demoMasterProjects.filter(p => p.workflowStageKey ===
   *                         "active_engagements").length - a count of PROJECTS, with no quarter
   *                         window at all. Under the new label that synthetic number is wrong
   *                         twice over: wrong unit and wrong window. Correcting it would CHANGE
   *                         A NUMBER, which is arithmetic and out of scope for a naming change,
   *                         so it is reported in docs/engagement-ruling-report.md and left
   *                         alone. It affects demo mode only (isDemoMode(), `:876`); no real
   *                         agency's tile is fed by it.
   *
   * "(This Month)" and "(This Quarter)" replaced "(Month)" and "(Quarter)" on 2026-09-15.
   * COPY ONLY - no expression, query or unit was touched. Both windows are calendar to date and
   * the bare noun read equally well as a trailing 30 or 90 days.
   *
   * >>> "Open RFPs" WAS DELIBERATELY NOT RELABELLED, because it is not in the ambiguous class.
   * >>> Two independent defects, both reported and neither fixed here (a number changing on a
   * >>> customer-visible tile gets its own change and its own walk):
   * >>>
   * >>> 1. IT IGNORES RFP CLOSURE ENTIRELY. Migration 099 added partner_rfp_inbox.closed_at and
   * >>>    the 'closed' / 'not_selected' statuses, and app/api/agency/rfp-closure/route.ts:190
   * >>>    writes them WITHOUT creating any partner_rfp_responses row. The inbox select at
   * >>>    `route.ts:154-157` fetches neither column, and the group test at `route.ts:431` is only
   * >>>    `g.responded < g.invited`, with no status and no deadline filter. So an RFP that was
   * >>>    closed with no bids stays in this count forever.
   * >>> 2. IT INHERITS A 500-ROW CEILING FROM A TABLE IT DOES NOT BOUND. inboxRows is
   * >>>    unbounded; partner_rfp_responses is `.limit(500)` newest-first (`route.ts:162`), and
   * >>>    `hasResponded` (`route.ts:410`) is derived from that capped array. Past 500 lifetime
   * >>>    responses, an old recipient whose response aged out of the window reads as invited
   * >>>    and not responded, and the tile climbs on its own.
   * >>>
   * >>> Relabelling a number that is wrong would have left it as wrong as before and more
   * >>> confidently so. Full evidence in docs/engagements-and-counts-report.md phase 3.
   */
  const stats: { label: string; value: number; href: string; icon: typeof Users }[] = [
    { label: "Active Vendors", value: funnel.activePartners, href: "/agency/pool", icon: Users },
    { label: "Open RFPs", value: funnel.openRfps, href: "/agency/bids", icon: Send },
    { label: "Bids Received (This Month)", value: funnel.bidsReceivedThisMonth, href: "/agency/bids", icon: Gavel },
    // Named by Greg's ruling of 2026-09-15, Option B. Unit unchanged: an assignment. See the
    // block comment above, including why the demo path's number does not match this label.
    { label: "Engagements Awarded (This Quarter)", value: funnel.awardedThisQuarter, href: "/agency/bids", icon: Trophy },
  ]

  const spendPct =
    funnel.totalClientBudget > 0 ? Math.min(100, Math.round((funnel.committedPartnerSpend / funnel.totalClientBudget) * 100)) : 0

  return (
    <div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {stats.map((stat) => {
          const Icon = stat.icon
          return (
            <Link key={stat.label} href={stat.href} className="glass rounded-xl p-4 hover:bg-white/10 transition-colors">
              <div className="w-8 h-8 rounded-lg bg-accent/10 flex items-center justify-center mb-3">
                <Icon className="w-4 h-4 text-accent" />
              </div>
              <div className="font-display font-bold text-2xl text-foreground">{stat.value}</div>
              <div className="font-mono text-2xs text-foreground-muted uppercase tracking-wider mt-1">{stat.label}</div>
            </Link>
          )
        })}
      </div>
      <div className="glass rounded-xl p-4 mt-3">
        <div className="flex items-center justify-between mb-2 text-sm">
          <span className="text-foreground-muted">
            Committed vendor spend{" "}
            <span className="text-foreground font-medium">{formatUsdWhole(funnel.committedPartnerSpend)}</span> of{" "}
            <span className="text-foreground font-medium">{formatUsdWhole(funnel.totalClientBudget)}</span> client budget
          </span>
        </div>
        <Progress value={spendPct} className="h-1.5" />
      </div>
    </div>
  )
}

// ── Usage card ────────────────────────────────────────────────────────────────

function indicatorClass(severity: UsageSeverity): string {
  if (severity === "blocked") return "[&>[data-slot=progress-indicator]]:bg-red-500"
  if (severity === "warning") return "[&>[data-slot=progress-indicator]]:bg-amber-500"
  return "[&>[data-slot=progress-indicator]]:bg-success"
}

function UsageCard() {
  const { usage, isLoading } = useAgencyUsage()

  return (
    <Link href="/agency/usage" className="glass rounded-xl p-4 flex flex-col justify-between hover:bg-white/10 transition-colors">
      <div className="flex items-center justify-between mb-3">
        <span className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">
          {isLoading || !usage ? "Plan" : `${usage.tier.charAt(0).toUpperCase()}${usage.tier.slice(1)} plan`}
        </span>
        <ChevronRight className="w-3.5 h-3.5 text-foreground-muted" />
      </div>
      {isLoading || !usage ? (
        <Skeleton className="h-8 w-full bg-white/10" />
      ) : usage.tier === "enterprise" ? (
        <div className="text-sm text-foreground">Unlimited</div>
      ) : (
        <div className="space-y-3">
          <div>
            <div className="flex items-center justify-between text-2xs mb-1">
              <span className="text-foreground-muted">AI analyses</span>
              <span className="text-foreground-muted">
                {usage.analyses.count} / {usage.analyses.limit ?? "∞"}
              </span>
            </div>
            <Progress
              value={usage.analyses.percentage}
              className={cn("h-1.5", indicatorClass(getUsageSeverity(usage.analyses.limit, usage.analyses.percentage)))}
            />
          </div>
          <div>
            <div className="flex items-center justify-between text-2xs mb-1">
              <span className="text-foreground-muted">Projects</span>
              <span className="text-foreground-muted">
                {usage.projects.count} / {usage.projects.limit ?? "∞"}
              </span>
            </div>
            <Progress
              value={usage.projects.percentage}
              className={cn("h-1.5", indicatorClass(getUsageSeverity(usage.projects.limit, usage.projects.percentage)))}
            />
          </div>
        </div>
      )}
    </Link>
  )
}

// ── Activity feed ─────────────────────────────────────────────────────────────

/**
 * One line = actor + predicate.
 *
 * The actor kinds are named by RELATION TO THE VIEWER - self / teammate / counterparty /
 * guest / system - and not by side, so this renderer serves the vendor dashboard unchanged
 * whenever that feed is built. Kinds named agency/vendor would invert their meaning the
 * moment the same component was pointed at the other portal, and the branch that
 * de-emphasises "your own action" would silently de-emphasise the counterparty's instead.
 *
 * The visual ranking is the ruling made visible:
 *   teammate      strongest - this is the line the whole feature exists to produce
 *   self          muted     - a receipt, not news
 *   counterparty  unchanged from before the merge
 *   system        no actor at all; the predicate is the line
 *
 * A grouped batch says "to 49 vendors" INSIDE the predicate rather than in a badge beside
 * it. A "49" pill next to a line reading "broadcast the RFP" invites the reading that it
 * happened 49 times.
 *
 * The guest email is a `title` - available on hover, never in the line. It is the one piece
 * of identity the agency may see that the line itself will not show.
 */
function ActivityLine({ item }: { item: DashboardData["activity"][number] }) {
  const actor = item.actor
  if (actor.kind === "system") {
    return <>{item.text.charAt(0).toUpperCase() + item.text.slice(1)}</>
  }
  const label = actor.kind === "self" ? "You" : actor.name
  return (
    <>
      <span
        className={cn(
          actor.kind === "teammate" && "font-medium text-foreground",
          actor.kind === "self" && "text-foreground-muted"
        )}
        title={actor.kind === "guest" && actor.email ? actor.email : undefined}
      >
        {label}
      </span>{" "}
      <span className={cn((actor.kind === "teammate" || actor.kind === "self") && "text-foreground-muted")}>
        {item.text}
      </span>
    </>
  )
}

function ActivityFeed({ items }: { items: DashboardData["activity"] }) {
  const { collapsed, toggle } = useSectionCollapse("agency", "recent-activity")
  const { visible, hasMore, expanded, toggle: toggleShowAll, total } = useCappedList(items, SECTION_LIST_CAP)

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <button type="button" onClick={toggle} className="flex items-center gap-1.5 group">
          <ChevronDown
            className={cn("w-3.5 h-3.5 text-foreground-muted transition-transform", collapsed && "-rotate-90")}
          />
          {/* THE COUNT IS A CLAIM, AND IT CAN BE SHORT. NOT CHANGED HERE.
              `items` is the merge of four derived timestamp sources and milestone_events.
              A milestone insert refused by RLS is dropped by lib/milestone-events.ts, which
              never throws and never tells the route, so this number is silently one lower
              than the truth whenever that happens. Live today for a vendor with no
              partnership row (docs/emitter-rulings-owed.md ruling 6): bid.revise and
              nda.acknowledge have no derived fallback and go missing entirely.
              The drop is now reported to Sentry, so the shortfall is countable. Whether this
              heading should stop asserting an exact count is a product decision and is
              written up in docs/silent-failures-report.md Phase 2d rather than decided here. */}
          <h2 className="font-mono text-2xs uppercase tracking-wider text-foreground-muted group-hover:text-foreground transition-colors">
            Recent activity ({items.length})
          </h2>
        </button>
      </div>
      {!collapsed && (
        <div className="glass rounded-xl divide-y divide-border/50 overflow-hidden">
          {items.length === 0 ? (
            <div className="px-4 py-3 text-sm text-foreground-muted">No activity yet.</div>
          ) : (
            <>
              {visible.map((item) => (
                <Link key={item.id} href={item.href} className="flex items-center gap-3 px-4 py-2.5 hover:bg-white/5 transition-colors">
                  {/* truncate stays on the COMBINED run, not on either span - a long
                      project name inside the predicate must eat the ellipsis rather than
                      push the timestamp off the row. */}
                  <span className="flex-1 text-sm text-foreground min-w-0 truncate">
                    <ActivityLine item={item} />
                  </span>
                  <span className="font-mono text-2xs text-foreground-muted shrink-0">{formatRelativeTime(item.timestamp)}</span>
                </Link>
              ))}
              {hasMore && (
                <div className="px-4 py-2.5">
                  <DashboardShowMoreToggle
                    hasMore={hasMore}
                    expanded={expanded}
                    total={total}
                    onToggle={toggleShowAll}
                    className="text-accent"
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ── Recent projects (slim) ────────────────────────────────────────────────────

function RecentProjectsList({ projects: all }: { projects: DashboardData["projects"] }) {
  const [showAll, setShowAll] = useState(false)
  const [showCancelled, setShowCancelled] = useState(false)
  const projects = all.filter((p) => p.status !== "cancelled")
  const cancelled = all.filter((p) => p.status === "cancelled")
  const visible = showAll ? projects : projects.slice(0, RECENT_PROJECTS_PREVIEW_COUNT)

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">Recent projects</h2>
        {projects.length > RECENT_PROJECTS_PREVIEW_COUNT && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="text-xs text-accent hover:underline"
          >
            {showAll ? "Show less" : "View all projects"}
          </button>
        )}
      </div>
      <div className="glass rounded-xl divide-y divide-border/50 overflow-hidden">
        {visible.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <FolderOpen className="w-6 h-6 text-foreground-muted mx-auto mb-2" />
            <p className="text-sm text-foreground-muted">No projects yet.</p>
          </div>
        ) : (
          visible.map((p) => {
            // A project that is over has no step any more: say so instead of naming its last one.
            const over = p.status === "completed" ? "Completed" : p.status === "cancelled" ? "Cancelled" : null
            const stageStyle = (!over && STAGE_STYLES[p.stage]) || STAGE_STYLES.setup
            return (
              <Link
                key={p.id}
                href={`/agency/projects/${p.id}`}
                title={p.name}
                className="flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  {/* The labels never shrink, so beside them the name was cut to one letter in a narrow
                      column. They wrap below it instead, and a long name takes up to two lines. */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-medium text-foreground line-clamp-2 break-words">{p.name}</span>
                    <span
                      className={cn(
                        "font-mono text-2xs px-2 py-0.5 rounded-full border uppercase tracking-wider shrink-0",
                        stageStyle.bg,
                        stageStyle.color
                      )}
                    >
                      {over ?? p.stageLabel}
                    </span>
                    {p.status === "on_hold" && (
                      <span className="font-mono text-2xs px-2 py-0.5 rounded-full border uppercase tracking-wider shrink-0 bg-amber-500/15 border-amber-500/40 text-amber-200">
                        Project on hold
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-foreground-muted truncate">{p.client || "Client TBD"}</div>
                </div>
                {p.committedSpend > 0 && (
                  <span className="font-mono text-xs text-foreground-muted shrink-0">{formatUsdWhole(p.committedSpend)}</span>
                )}
                <span className="font-mono text-2xs text-foreground-muted shrink-0 w-16 text-right">
                  {formatRelativeTime(p.lastActivityAt)}
                </span>
                <ChevronRight className="w-4 h-4 text-foreground-muted shrink-0" />
              </Link>
            )
          })
        )}
      </div>
      {cancelled.length > 0 && (
        <div className="mt-4">
          <button
            type="button"
            aria-expanded={showCancelled}
            onClick={() => setShowCancelled((v) => !v)}
            className="font-mono text-2xs uppercase tracking-wider text-foreground-muted hover:text-foreground"
          >
            Cancelled ({cancelled.length}) {showCancelled ? "Hide" : "Show"}
          </button>
          {showCancelled && (
            <div className="glass rounded-xl divide-y divide-border/50 overflow-hidden mt-2">
              {cancelled.map((p) => (
                <Link
                  key={p.id}
                  href={`/agency/projects/${p.id}`}
                  title={p.name}
                  className="block px-4 py-3 hover:bg-white/5 transition-colors"
                >
                  <span className="block text-sm font-medium text-foreground truncate">{p.name}</span>
                  <span className="block text-xs text-foreground-muted truncate">{p.client || "Client TBD"}</span>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Demo mode - no fetch happens (useFetch is passed an empty URL), so this builds a
// synthetic DashboardData from lib/demo-data.ts's static fixtures instead of hitting the
// API. Demo data has no real timestamps, so lastActivityAt/activity fall back to "now" /
// empty rather than fabricating history.
function buildDemoDashboardData(): DashboardData {
  const nowIso = new Date().toISOString()
  return {
    attention: { bidsAwaitingReview: [], rfpsClosingSoon: [], pendingDeliveryEvaluations: [], alerts: [], isBrandNew: false },
    // Derived from the same demo fixtures as the funnel metrics below, not hardcoded true -
    // if a future demo fixture ever drops to zero partners/RFPs/bids, this checklist card
    // should genuinely reappear rather than silently claiming a step is done.
    checklist: {
      project: demoMasterProjects.length > 0,
      "creative-analysis": true,
      budgeting: true,
      "rfp-broadcast": demoMasterProjects.some((p) => p.activeRfps > 0),
      "bid-management": demoMasterProjects.some((p) => p.pendingBids > 0),
      onboarding: true,
      "delivery-performance": demoMasterProjects.some((p) => p.partnerCount > 0),
    },
    funnel: {
      activePartners: demoMasterProjects.reduce((sum, p) => sum + p.partnerCount, 0),
      openRfps: demoMasterProjects.reduce((sum, p) => sum + p.activeRfps, 0),
      bidsReceivedThisMonth: demoMasterProjects.reduce((sum, p) => sum + p.pendingBids, 0),
      // WRONG UNIT AND WRONG WINDOW AGAINST ITS OWN LABEL, AND KNOWN. The tile now reads
      // "Engagements Awarded (This Quarter)" (Greg's ruling of 2026-09-15, Option B: an
      // engagement is an assignment). This line counts PROJECTS sitting in the
      // active_engagements stage, with no quarter window, which the live route at
      // app/api/agency/dashboard/route.ts:470 does not do - it counts assignments awarded
      // since quarterStartIso(). Fixing this CHANGES A NUMBER, so the 2026-09-15 naming run
      // deliberately left it: see docs/engagement-ruling-report.md. Demo mode only.
      awardedThisQuarter: demoMasterProjects.filter((p) => p.workflowStageKey === "active_engagements").length,
      committedPartnerSpend: demoMasterProjects.reduce((sum, p) => sum + p.spent, 0),
      totalClientBudget: demoMasterProjects.reduce((sum, p) => sum + p.budget, 0),
    },
    projects: demoMasterProjects.map((p) => ({
      id: p.id,
      name: p.name,
      client: p.client,
      status: p.status,
      stage: p.workflowStageKey,
      stageLabel: p.workflowStageLabel,
      committedSpend: p.spent,
      lastActivityAt: nowIso,
    })),
    activity: [],
  }
}

// ── Skeletons ─────────────────────────────────────────────────────────────────

function DashboardSkeleton() {
  return (
    <div className="space-y-8">
      <Skeleton className="h-20 w-full bg-white/10 rounded-xl" />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full bg-white/10 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-40 w-full bg-white/10 rounded-xl" />
      <Skeleton className="h-64 w-full bg-white/10 rounded-xl" />
    </div>
  )
}

/**
 * EVERY VALUE THE FIVE SECTION COMPONENTS ITERATE OR READ, CHECKED ONCE.
 *
 * THE DEFECT THIS CLOSES. The guard below used to be `if (!dashboardData) return
 * <DashboardSkeleton />`, and that is a TRUTHINESS check. An error body - `{ error:
 * "Unauthorized" }` - is an object, so it passed, and `dashboardData.attention` was then
 * undefined. AttentionQueue does `for (const r of data.bidsAwaitingReview)` at line 205,
 * which throws DURING RENDER and takes out the whole dashboard body, not one row.
 *
 * IT WAS LATENT, NEVER OBSERVED, and that is worth writing down rather than inferring from
 * the absence of a Sentry event: it fires only on 401/403/500, and the dashboard renders
 * correctly the rest of the time. The partner side had the same root cause and produced a
 * milder, CAUGHT error, which is the only reason that one was seen first.
 *
 * ONE CHECK, NOT FIVE COMPONENT GUARDS. There are five sibling consumers - attention,
 * checklist, funnel, activity, projects - and pushing a guard into each would be five places
 * to forget when a sixth section is added. This is the single site where the payload crosses
 * from the page into the components, so it is the single place the shape has to hold.
 *
 * IT REACHES ONE LEVEL INTO `attention` AND STOPS THERE, DELIBERATELY. The other four
 * sections are iterated or read at their top level, so their own key is the right depth.
 * AttentionQueue is different: it receives `attention` and iterates FOUR SEPARATE ARRAYS
 * inside it (lines 205, 215, 228, 238), so a present-but-partial `attention` would still
 * throw. The rule that decides the depth is "every value a component actually iterates or
 * reads", not "validate the payload exhaustively" - going deeper would put this page in the
 * business of checking the internals of five components' props.
 *
 * Array.isArray rather than a null check, because a null and a non-array both break a
 * for...of and both are worth catching if a route ever sends one.
 */
const DASHBOARD_PAYLOAD_GAP_LOG = "[agency/dashboard] payload arrived without sections the page renders"

function dashboardPayloadGaps(d: DashboardData): string[] {
  const gaps: string[] = []

  const attention = d.attention
  if (!attention) {
    gaps.push("attention")
  } else {
    if (!Array.isArray(attention.bidsAwaitingReview)) gaps.push("attention.bidsAwaitingReview")
    if (!Array.isArray(attention.rfpsClosingSoon)) gaps.push("attention.rfpsClosingSoon")
    if (!Array.isArray(attention.pendingDeliveryEvaluations)) gaps.push("attention.pendingDeliveryEvaluations")
    if (!Array.isArray(attention.alerts)) gaps.push("attention.alerts")
  }

  if (!d.checklist) gaps.push("checklist")
  if (!d.funnel) gaps.push("funnel")
  if (!Array.isArray(d.activity)) gaps.push("activity")
  if (!Array.isArray(d.projects)) gaps.push("projects")

  return gaps
}

// ── Page ──────────────────────────────────────────────────────────────────────

function DashboardContent() {
  const { projects: contextProjects } = useSelectedProject()
  const isDemo = isDemoMode()

  const { data, isLoading } = useFetch<DashboardData>(isDemo ? "" : "/api/agency/dashboard")

  const [searchOpen, setSearchOpen] = useState(false)

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setSearchOpen((v) => !v)
      }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [])

  const searchableProjects = useMemo(
    () => contextProjects.map((p) => ({ id: p.id, name: p.name, client: p.client })),
    [contextProjects]
  )

  const newProjectDialog = (
    <NewProjectDialog
      trigger={
        <Button className="bg-accent text-accent-foreground hover:bg-accent/90 font-mono">
          <Plus className="w-4 h-4 mr-2" />
          New project
        </Button>
      }
    />
  )

  return (
    <div className="p-4 sm:p-8 max-w-7xl">
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 justify-between mb-8">
        <div>
          <h1 className="font-display font-black text-3xl sm:text-4xl text-foreground tracking-tight">Dashboard</h1>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white/5 border border-border text-foreground-muted hover:bg-white/10 transition-colors sm:w-64"
          >
            <Search className="w-4 h-4 shrink-0" />
            <span className="text-sm flex-1 text-left">Search projects...</span>
            <kbd className="hidden sm:inline font-mono text-2xs px-1.5 py-0.5 rounded border border-border/70 text-foreground-muted/70">
              ⌘K
            </kbd>
          </button>
          {newProjectDialog}
        </div>
      </div>

      <ProjectSearch open={searchOpen} onOpenChange={setSearchOpen} projects={searchableProjects} />

      {(() => {
        const dashboardData = isDemo ? buildDemoDashboardData() : data
        if (!isDemo && (isLoading || !dashboardData)) return <DashboardSkeleton />
        if (!dashboardData) return <DashboardSkeleton />

        /**
         * WHAT A GENUINELY PARTIAL 200 DOES NOW, STATED RATHER THAN DISCOVERED LATER.
         *
         * It renders the SKELETON, indefinitely, and logs which sections were missing.
         * There is no path out of it until the payload is whole.
         *
         * THAT IS THE LESSER OF THE TWO EVILS AND THE CHOICE IS DELIBERATE. The alternative
         * was to default the missing sections to empty arrays so the page renders. On THIS
         * page that would print "Needs your attention (0)" - an all-clear - for a response
         * that never carried the attention data. A false all-clear on an attention queue is
         * read as fact and never reported. A skeleton that will not resolve is visibly
         * unfinished and gets reported within the hour.
         *
         * IT IS NOT REACHABLE FROM ANY CURRENT RESPONSE. The route returns one complete
         * object literal or an error, and as of the fetcher fix an error body no longer
         * arrives here as data at all. So this branch is a backstop against a FUTURE route
         * that learns to answer partially - which is exactly when a silent all-clear would
         * be most expensive and hardest to trace.
         *
         * THE console.error IS THE HALF THAT MAKES THE SKELETON DIAGNOSABLE. A hang with no
         * explanation is the failure mode this codebase has spent the month removing.
         */
        const payloadGaps = dashboardPayloadGaps(dashboardData)
        if (payloadGaps.length > 0) {
          console.error(DASHBOARD_PAYLOAD_GAP_LOG, { missing: payloadGaps })
          return <DashboardSkeleton />
        }

        return (
          <div className="space-y-8">
            <GettingStartedChecklist checklist={dashboardData.checklist} />
            <AttentionQueue data={dashboardData.attention} />

            <div className="grid grid-cols-1 lg:grid-cols-[1fr_14rem] gap-3 items-start">
              <FunnelMetrics funnel={dashboardData.funnel} />
              <UsageCard />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              <ActivityFeed items={dashboardData.activity} />
              <RecentProjectsList projects={dashboardData.projects} />
            </div>
          </div>
        )
      })()}
    </div>
  )
}

export default function AgencyDashboardPage() {
  return (
    <AgencyLayout>
      <DashboardContent />
    </AgencyLayout>
  )
}
