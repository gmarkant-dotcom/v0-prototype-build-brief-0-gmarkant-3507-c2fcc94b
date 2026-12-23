"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { PartnerLayout } from "@/components/partner-layout"
import { Button } from "@/components/ui/button"
import { cn, formatRelativeTime } from "@/lib/utils"
import { useFetch } from "@/hooks/useFetch"
import {
  isDemoMode,
  demoNeedsResponseItems,
  demoExpiredUnansweredCount,
  demoOnboardingPending,
  demoFunnelMetrics,
  demoReliability,
  demoPartnerActivity,
} from "@/lib/demo-data"
import { summarizePartnerMilestones, isMilestoneSettled, isMilestoneOverdue } from "@/lib/partner-payments"
import { getDeadlineUrgency } from "@/lib/deadline-urgency"
import { useLeadAgencyFilter } from "@/contexts/lead-agency-filter-context"
import { createClient } from "@/lib/supabase/client"
import { useSectionCollapse, useCappedList } from "@/lib/dashboard-section-state"
import { DashboardShowMoreToggle } from "@/components/dashboard-show-more"
import { HelpTerm } from "@/components/help-term"
import { usePaidUser } from "@/contexts/paid-user-context"
import {
  VENDOR_DASHBOARD_QUEUE_EMPTY,
  VENDOR_DASHBOARD_OVERDUE_EMPTY,
  vendorInboxEmptyDetail,
} from "@/lib/vendor-empty-copy"
import {
  AlertTriangle,
  Clock,
  ChevronRight,
  ChevronDown,
  Building2,
  Check,
  X,
  Clock3,
  Send,
  Award,
  Briefcase,
  DollarSign,
} from "lucide-react"

const SECTION_LIST_CAP = 5

function formatUsdWhole(amount: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(amount)
}

function formatDueDate(raw: string | null): string {
  if (!raw) return "No date set"
  const d = new Date(`${raw}T12:00:00`)
  if (isNaN(d.getTime())) return "No date set"
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
}

function formatDeadline(raw: string | null): string {
  if (!raw) return ""
  const d = new Date(raw)
  if (isNaN(d.getTime())) return ""
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
}

// ── Types ─────────────────────────────────────────────────────────────────────

type NeedsResponseItem = {
  id: string
  scopeItemName: string
  agencyName: string
  clientName: string | null
  deadline: string | null
  daysLeft: number | null
  ndaPending: boolean
}

type OnboardingPendingItem = { id: string; projectName: string; agencyName: string }

type BidsByStatus = {
  submitted: number
  under_review: number
  shortlisted: number
  meeting_requested: number
  awarded: number
  declined: number
}

type ActivityItem = { id: string; text: string; href: string; timestamp: string }

type DashboardData = {
  needsResponse: {
    items: NeedsResponseItem[]
    expiredCount: number
    onboardingPending: OnboardingPendingItem[]
  }
  funnel: {
    openRfps: number
    bidsSubmitted: number
    bidsByStatus: BidsByStatus
    winRate: { awarded: number; declined: number; rate: number | null }
    agencyRelationships: number
  }
  reliability: {
    hasCompletedReviews: boolean
    avgCompositeScore: number | null
    reviewCount: number
  }
  activity: ActivityItem[]
}

/** Needs Your Response renders two row kinds (RFP queue items and onboarding steps) as one
 *  capped list - this discriminated union lets useCappedList treat them uniformly while
 *  keeping each row's own render branch. */
/**
 * R5. OVERDUE MILESTONES ARE NOT IN THIS UNION ANY MORE.
 *
 * They were, and the header count included them while the empty-state condition
 * did not, so a vendor whose only outstanding item was an overdue payment read
 * "Needs your response (1)" directly above "Nothing is waiting on you." The one
 * thing costing that vendor money was the one thing the body denied existed.
 *
 * Merging the counts was the other available fix and is the wrong one. An RFP
 * request is an opportunity a vendor may decline; an overdue milestone is work
 * they have already won and not been paid for. Different obligations, different
 * actions, and one number over both is unreadable in either direction.
 */
type QueueRow =
  | { kind: "rfp"; key: string; item: NeedsResponseItem }
  | { kind: "onboarding"; key: string; item: OnboardingPendingItem }

type DashboardActiveProject = {
  id: string
  name: string
  client: string
  agencyName: string
  /** Live by end_date (lib/project-liveness), as tagged by /api/partner/projects. */
  isActive: boolean
}

type ProfileChecklist = {
  capabilities: boolean
  credentials: boolean
  reel: boolean
  legal: boolean
  payments: boolean
}

type MilestoneApiRow = {
  id: string
  title: string
  amount: number
  status: string
  due_date: string | null
  project_name: string
  receipt_confirmed_at?: string | null
}

const PROFILE_NEXT_STEP: Record<keyof ProfileChecklist, { label: string; href: string }> = {
  capabilities: { label: "Add your capabilities", href: "/partner/profile" },
  credentials: { label: "Add your credentials", href: "/partner/profile" },
  reel: { label: "Add a reel or portfolio link", href: "/partner/profile" },
  legal: { label: "Complete your legal & compliance details", href: "/partner/legal" },
  payments: { label: "Add your rate information", href: "/partner/payments" },
}

function SectionSkeleton({ className }: { className?: string }) {
  return <div className={cn("bg-gray-100 rounded-xl animate-pulse", className)} />
}

export default function PartnerDashboardPage() {
  const isDemo = isDemoMode()
  const { connections, acceptInvitation, declineInvitation } = useLeadAgencyFilter()

  // `role` is the SIGNUP role and never changes; anyone on this page is acting as a partner.
  // So `role === "agency"` means this account also runs a lead agency - the only population
  // for whom the extra empty-state sentence is true. See lib/vendor-empty-copy.ts.
  const { role: signupRole } = usePaidUser()
  const vendorEmptyDetail = vendorInboxEmptyDetail(signupRole)

  const { data: dashboardData, isLoading: dashboardLoading } = useFetch<DashboardData>(
    isDemo ? "" : "/api/partner/dashboard"
  )

  const [fetchedActiveProjects, setFetchedActiveProjects] = useState<DashboardActiveProject[]>([])
  const [activeProjectsLoading, setActiveProjectsLoading] = useState(!isDemo)
  const [paymentSummary, setPaymentSummary] = useState<{ paid: number; pending: number; overdue: number; count: number } | null>(null)
  const [paymentMilestones, setPaymentMilestones] = useState<MilestoneApiRow[]>([])
  const [paymentsLoading, setPaymentsLoading] = useState(!isDemo)
  const [profileChecklist, setProfileChecklist] = useState<ProfileChecklist>({
    capabilities: false,
    credentials: false,
    reel: false,
    legal: false,
    payments: false,
  })
  /**
   * >>> WHETHER THE FIVE BOOLEANS ABOVE ARE AN ANSWER OR A PLACEHOLDER. THE WHOLE OF THE
   * >>> "60% THEN 0%" DEFECT IS THAT NOTHING USED TO TELL THEM APART.
   *
   * The badge read "60% Complete - Add a reel or portfolio link" and then, the same evening
   * on the same account with no profile edit between, "0% Complete - Add your capabilities".
   * Both were rendered off this one state.
   *
   * ALL-FALSE HAS THREE PRODUCERS AND ONLY ONE OF THEM IS A MEASUREMENT:
   *
   *   1. THE INITIAL VALUE, before the effect below has resolved anything. Every vendor sees
   *      it on every load, for as long as a profile read plus up to two API round trips
   *      takes. A slow or stalled one holds it there.
   *   2. THE `if (!user) return` EARLY EXIT, which leaves the initial value standing.
   *   3. THE catch, which OVERWROTE a real answer with all-false on any throw - the
   *      partnerships fetch, the rate-info fetch, an auth hiccup.
   *
   * Only the success path is a statement about the profile. The other two were being
   * rendered as "0% Complete, add your capabilities", which is a specific and confident
   * claim about a vendor who may well have filled everything in. It is the same silent
   * failure class as the rest of this codebase's worst bugs: a refusal arriving as a fact.
   *
   * CLAUDE.md, verbatim: "Never show loading/empty states during hydration - wait for
   * isLoading to be false." This surface had no isLoading at all.
   *
   * "ready" IS THE ONLY STATE THAT RENDERS THE BAR. "loading" and "failed" render nothing,
   * because the honest thing to say about a number you do not have is nothing. A genuinely
   * empty profile still reaches "ready" through the success path and still reads 0%, which
   * is correct and is the case this must not suppress.
   *
   * >>> WHAT THIS DOES NOT DO, DELIBERATELY: it does not change what "complete" means. The
   * >>> five predicates below are untouched. Whether 60% was the right number for that
   * >>> account is a question about the profile row, not about this code, and it is Q1 in
   * >>> docs/closure-routing-report.md.
   */
  const [profileChecklistState, setProfileChecklistState] = useState<"loading" | "ready" | "failed">(
    isDemo ? "ready" : "loading"
  )

  useEffect(() => {
    if (isDemo) {
      setProfileChecklist({ capabilities: true, credentials: true, reel: true, legal: true, payments: true })
      setProfileChecklistState("ready")
      return
    }

    let cancelled = false
    ;(async () => {
      try {
        const supabase = createClient()
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (!user || cancelled) return

        const profileQuery = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle()
        // A REFUSED OR FAILED PROFILE READ IS NOT AN EMPTY PROFILE. `.maybeSingle()` returns
        // `{ data: null, error }` for both, and `profileQuery.data || {}` collapsed the two
        // into "this vendor has filled in nothing" - which is then rendered as a percentage.
        // Nothing here can distinguish a real empty row from an unreadable one, so it stops
        // rather than guesses.
        if (profileQuery.error) {
          console.error("[partner/dashboard] profile read failed, completion badge suppressed", {
            userId: user.id,
            code: profileQuery.error.code,
            message: profileQuery.error.message,
          })
          if (!cancelled) setProfileChecklistState("failed")
          return
        }
        const profileData = (profileQuery.data || {}) as {
          capabilities?: unknown
          credentials?: unknown
          reel_url?: string | null
          legal_entity_name?: string | null
          legal_entity_type?: string | null
          legal_ein?: string | null
          legal_address?: string | null
          legal_state_of_incorporation?: string | null
        }

        const partnershipsRes = await fetch("/api/partnerships", { credentials: "same-origin" })
        const partnershipsPayload = (await partnershipsRes.json().catch(() => ({}))) as {
          partnerships?: Array<{ id?: string; status?: string | null }>
        }
        const partnerships = Array.isArray(partnershipsPayload.partnerships) ? partnershipsPayload.partnerships : []
        const activePartnership = partnerships.find((p) => String(p.status || "").toLowerCase() === "active")

        let paymentInfoComplete = false
        if (activePartnership?.id) {
          const riRes = await fetch(
            `/api/partner/rate-info?partnershipId=${encodeURIComponent(String(activePartnership.id))}`,
            { credentials: "same-origin" },
          )
          const riData = (await riRes.json().catch(() => ({}))) as {
            rate_info?: { hourly_rate?: string; project_minimum?: string; payment_terms_custom?: string; notes?: string }
          }
          const ri = riData.rate_info || {}
          paymentInfoComplete = Boolean(
            String(ri.hourly_rate || "").trim() ||
              String(ri.project_minimum || "").trim() ||
              String(ri.payment_terms_custom || "").trim() ||
              String(ri.notes || "").trim(),
          )
        }

        const capabilities = Array.isArray(profileData.capabilities) ? profileData.capabilities : []
        const credentials = Array.isArray(profileData.credentials) ? profileData.credentials : []
        const reel = String(profileData.reel_url || "").trim()
        const legalComplete = Boolean(
          String(profileData.legal_entity_name || "").trim() &&
            String(profileData.legal_entity_type || "").trim() &&
            String(profileData.legal_ein || "").trim() &&
            String(profileData.legal_address || "").trim() &&
            String(profileData.legal_state_of_incorporation || "").trim(),
        )

        if (!cancelled) {
          setProfileChecklist({
            capabilities: capabilities.length > 0,
            credentials: credentials.length > 0,
            reel: reel.length > 0,
            legal: legalComplete,
            payments: paymentInfoComplete,
          })
          setProfileChecklistState("ready")
        }
      } catch (err) {
        // WAS: overwrite the checklist with all-false and say nothing. That turned any throw
        // on this path into a confident "0% Complete, add your capabilities" on the screen of
        // a vendor whose profile may be finished, and left no trace anywhere that it had
        // happened. The bar now hides and the reason is logged.
        console.error("[partner/dashboard] profile completion inputs failed, badge suppressed", {
          message: err instanceof Error ? err.message : String(err),
        })
        if (!cancelled) setProfileChecklistState("failed")
      }
    })()

    return () => {
      cancelled = true
    }
  }, [isDemo])

  useEffect(() => {
    if (isDemo) {
      setFetchedActiveProjects([
        {
          id: "demo-project-nwsl",
          name: "NWSL Creator Content Series",
          client: "NWSL",
          agencyName: "Electric Animal",
          isActive: true,
        },
      ])
      setActiveProjectsLoading(false)
      return
    }
    let cancelled = false
    ;(async () => {
      setActiveProjectsLoading(true)
      try {
        const res = await fetch("/api/partner/projects", { credentials: "same-origin", cache: "no-store" })
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
        const raw = data?.projects
        const list = Array.isArray(raw) ? raw : []
        if (!cancelled && res.ok) {
          const mapped: DashboardActiveProject[] = []
          const seenProjectIds = new Set<string>()
          for (const item of list) {
            if (!item || typeof item !== "object") continue
            const p = item as Record<string, unknown>
            const id = p.project_id != null ? String(p.project_id).trim() : p.id != null ? String(p.id).trim() : ""
            if (!id || seenProjectIds.has(id)) continue
            seenProjectIds.add(id)
            const nameRaw = p.project_name != null ? String(p.project_name).trim() : ""
            const clientRaw = typeof p.client_name === "string" ? p.client_name.trim() : ""
            const agencyRaw = typeof p.agency_name === "string" ? p.agency_name.trim() : ""
            mapped.push({
              id,
              name: nameRaw || "Project",
              client: clientRaw || "Client TBD",
              agencyName: agencyRaw || "Lead agency",
              // Absent is_active means an older payload, not a finished project: default
              // live so a deploy skew cannot silently zero a vendor's tile.
              isActive: p.is_active !== false,
            })
          }
          setFetchedActiveProjects(mapped)
        } else if (!cancelled) {
          setFetchedActiveProjects([])
        }
      } catch (e) {
        console.error("[partner/dashboard] /api/partner/projects", e)
        if (!cancelled) setFetchedActiveProjects([])
      } finally {
        if (!cancelled) setActiveProjectsLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isDemo])

  // Paid to Date / Pending tiles AND the Upcoming Payments table both derive from this
  // single fetch + summarizePartnerMilestones (lib/partner-payments.ts) - the same
  // derivation the payments page uses - so the two surfaces can never disagree.
  useEffect(() => {
    if (isDemo) {
      setPaymentSummary(null)
      setPaymentMilestones([])
      setPaymentsLoading(false)
      return
    }
    let cancelled = false
    ;(async () => {
      setPaymentsLoading(true)
      try {
        const res = await fetch("/api/partner/payments", { credentials: "same-origin", cache: "no-store" })
        const data = (await res.json().catch(() => ({}))) as { milestones?: unknown }
        const list = Array.isArray(data.milestones) ? (data.milestones as MilestoneApiRow[]) : []
        if (!cancelled && res.ok) {
          const summary = summarizePartnerMilestones(
            list.map((m) => ({
              amount: Number(m.amount) || 0,
              status: String(m.status || ""),
              due_date: m.due_date,
              receipt_confirmed_at: m.receipt_confirmed_at,
            }))
          )
          setPaymentSummary({ ...summary, count: list.length })
          setPaymentMilestones(list)
        } else if (!cancelled) {
          setPaymentSummary({ paid: 0, pending: 0, overdue: 0, count: 0 })
          setPaymentMilestones([])
        }
      } catch (e) {
        console.error("[partner/dashboard] /api/partner/payments", e)
        if (!cancelled) {
          setPaymentSummary({ paid: 0, pending: 0, overdue: 0, count: 0 })
          setPaymentMilestones([])
        }
      } finally {
        if (!cancelled) setPaymentsLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isDemo])

  const profileCompletion = {
    capabilities: profileChecklist.capabilities ? 100 : 0,
    credentials: profileChecklist.credentials ? 100 : 0,
    reel: profileChecklist.reel ? 100 : 0,
    legal: profileChecklist.legal ? 100 : 0,
    payments: profileChecklist.payments ? 100 : 0,
  }
  const totalCompletion = Math.round(
    Object.values(profileCompletion).reduce((a, b) => a + b, 0) / Object.keys(profileCompletion).length
  )
  const nextIncompleteKey = (Object.keys(profileChecklist) as (keyof ProfileChecklist)[]).find(
    (k) => !profileChecklist[k]
  )

  // "ready" AND ONLY "ready". See the note on profileChecklistState: "loading" and "failed"
  // both used to render as 0%, which is a claim about the vendor rather than about the read.
  const profileCompletionBar = profileChecklistState === "ready" && totalCompletion < 100 && (
    <div className="flex items-center justify-between gap-3 bg-vendor-foreground/5 border border-vendor-foreground/20 rounded-xl px-4 py-2.5">
      <div className="flex items-center gap-3 min-w-0">
        <span className="font-display font-bold text-sm text-vendor-foreground shrink-0">{totalCompletion}% Complete</span>
        <span className="text-sm text-vendor-muted-strong truncate">
          {nextIncompleteKey ? PROFILE_NEXT_STEP[nextIncompleteKey].label : "Finish setting up your profile"}
        </span>
      </div>
      <Link
        href={nextIncompleteKey ? PROFILE_NEXT_STEP[nextIncompleteKey].href : "/partner/profile"}
        className="shrink-0 font-mono text-xs text-vendor-foreground hover:underline whitespace-nowrap"
      >
        Complete Profile →
      </Link>
    </div>
  )

  /**
   * THE OPTIONAL CHAIN GUARDED dashboardData AND NOT needsResponse, AND THAT THREW IN
   * PRODUCTION. Sentry, 2026-08-25 20:50 UTC, vercel-production:
   * "TypeError: Cannot read properties of undefined (reading 'items')" on this line.
   *
   * `a?.b.c` short-circuits the ENTIRE chain when `a` is nullish, which is the case these
   * three were written for. It does NOT short-circuit when `a` is an object that merely
   * lacks `b`: `?.` proceeds, and `.c` is then read off undefined before `?? []` can ever
   * run. The `??` is not a guard here - it never got the chance to be one.
   *
   * WHAT PUT AN OBJECT WITHOUT needsResponse IN THERE. lib/fetcher.ts had no res.ok check,
   * so a 401/403/500 body - `{ error: "..." }` - arrived as `data`. That is fixed at the
   * source in the preceding commit, and these three would no longer throw even unchanged.
   * They are still corrected, because a guard that is only correct because of what some
   * other file does is not a guard.
   *
   * NOT THE ROUTE'S DOING. app/api/partner/dashboard/route.ts:468 always returns
   * `needsResponse: { items, expiredCount, onboardingPending }`, with empty children when
   * there are zero rows. There is no sparse response to widen against and nothing about the
   * route was changed.
   */
  const needsResponseItems: NeedsResponseItem[] = isDemo ? demoNeedsResponseItems : dashboardData?.needsResponse?.items ?? []
  const expiredCount = isDemo ? demoExpiredUnansweredCount : dashboardData?.needsResponse?.expiredCount ?? 0
  const onboardingPending: OnboardingPendingItem[] = isDemo
    ? demoOnboardingPending
    : dashboardData?.needsResponse?.onboardingPending ?? []

  const funnel = isDemo ? demoFunnelMetrics : dashboardData?.funnel
  const reliability = isDemo ? demoReliability : dashboardData?.reliability
  const activityItems: ActivityItem[] = isDemo ? demoPartnerActivity : dashboardData?.activity ?? []

  const { collapsed: needsResponseCollapsed, toggle: toggleNeedsResponse } = useSectionCollapse(
    "partner",
    "needs-response"
  )
  const { collapsed: overdueCollapsed, toggle: toggleOverdue } = useSectionCollapse("partner", "overdue-payments")
  const { collapsed: activityCollapsed, toggle: toggleActivity } = useSectionCollapse("partner", "recent-activity")

  // Derived strictly from the real paymentMilestones fetch (empty in demo mode, per the
  // effect above) - never fabricated, so this can never leak a fake overdue row.
  const overdueMilestones = useMemo(
    () => paymentMilestones.filter((m) => isMilestoneOverdue(m)),
    [paymentMilestones]
  )

  const queueRows: QueueRow[] = useMemo(
    () => [
      ...needsResponseItems.map((item): QueueRow => ({ kind: "rfp", key: `rfp:${item.id}`, item })),
      ...onboardingPending.map((item): QueueRow => ({ kind: "onboarding", key: `onboarding:${item.id}`, item })),
    ],
    [needsResponseItems, onboardingPending]
  )
  // The overdue-milestone arm is gone from this predicate with the kind itself. The
  // deadline half can now actually fire: R1 means new RFPs carry a deadline, so
  // `daysLeft` stops being null on every row and the <= 7 test starts doing work.
  const queueIsUrgent = (row: QueueRow) =>
    row.kind === "rfp" && ((row.item.daysLeft != null && row.item.daysLeft <= 7) || row.item.ndaPending)

  const {
    visible: visibleOverdueMilestones,
    hasMore: overdueHasMore,
    expanded: overdueExpanded,
    toggle: toggleOverdueExpanded,
    total: overdueTotal,
  } = useCappedList(overdueMilestones, SECTION_LIST_CAP)
  const {
    visible: visibleQueueRows,
    hasMore: queueHasMore,
    expanded: queueExpanded,
    toggle: toggleQueueExpanded,
    total: queueTotal,
  } = useCappedList(queueRows, SECTION_LIST_CAP, queueIsUrgent)

  const {
    visible: visibleActivity,
    hasMore: activityHasMore,
    expanded: activityExpanded,
    toggle: toggleActivityExpanded,
    total: activityTotal,
  } = useCappedList(activityItems, SECTION_LIST_CAP)

  const hasNoPayments = !isDemo && !paymentsLoading && (paymentSummary?.count ?? 0) === 0
  const paidTileValue = isDemo ? "$58,200" : paymentsLoading ? "-" : formatUsdWhole(paymentSummary?.paid ?? 0)
  const pendingTileValue = isDemo ? "$29,100" : paymentsLoading ? "-" : formatUsdWhole(paymentSummary?.pending ?? 0)

  const upcomingPaymentRows = useMemo(() => {
    if (isDemo) return []
    return paymentMilestones
      .filter((m) => !isMilestoneSettled(m))
      .sort((a, b) => String(a.due_date || "").localeCompare(String(b.due_date || "")))
  }, [isDemo, paymentMilestones])

  const bidsBreakdownParts: string[] = []
  if (funnel) {
    const b = funnel.bidsByStatus
    if (b.submitted > 0) bidsBreakdownParts.push(`${b.submitted} in review`)
    if (b.shortlisted > 0) bidsBreakdownParts.push(`${b.shortlisted} shortlisted`)
    if (b.meeting_requested > 0) bidsBreakdownParts.push(`${b.meeting_requested} meeting requested`)
  }

  // The tile and the list below it both count LIVE projects; `fetchedActiveProjects`
  // stays the full awarded set because `showEmptyState` asks a different question -
  // "has this vendor anything at all" - and a vendor whose only projects have finished
  // must not be shown the welcome screen.
  const liveProjects = useMemo(
    () => fetchedActiveProjects.filter((p) => p.isActive),
    [fetchedActiveProjects]
  )

  const showEmptyState =
    !isDemo &&
    !dashboardLoading &&
    !activeProjectsLoading &&
    // R5. ADDED WITH THE OVERDUE BLOCK, AND FOR THE SAME REASON THE BLOCK EXISTS.
    // This screen replaces the whole dashboard, so any condition it omits is a
    // section it can hide. An unpaid milestone on a project that has ended has no
    // active project to keep this false, and the vendor would have been shown
    // "Welcome to Ligament" while being owed money. `paymentsLoading` is in the
    // test too, so the welcome screen cannot flash before the milestones land.
    !paymentsLoading &&
    overdueMilestones.length === 0 &&
    fetchedActiveProjects.length === 0 &&
    needsResponseItems.length === 0 &&
    (funnel?.bidsSubmitted ?? 0) === 0

  if (showEmptyState) {
    return (
      <PartnerLayout>
        <div className="space-y-6">
          {profileCompletionBar}
          <div className="bg-vendor-surface rounded-xl border border-vendor-border p-12 text-center max-w-xl">
            <Briefcase className="w-12 h-12 mx-auto mb-4 text-vendor-muted/50" aria-hidden />
            <h3 className="font-display font-bold text-xl text-vendor-foreground mb-2">Welcome to Ligament</h3>
            <p className="text-vendor-muted-strong">
              You do not have any open requests or active projects yet. RFPs sent to your company by the
              agencies you work with will appear here as soon as they arrive.
            </p>
            {vendorEmptyDetail && (
              <p className="text-vendor-muted-strong mt-3">{vendorEmptyDetail}</p>
            )}
            <Button asChild variant="vendor-outline" className="mt-6 border-vendor-foreground/30 text-vendor-foreground hover:bg-vendor-foreground/5">
              <Link href="/partner/rfps">Go to open RFPs</Link>
            </Button>
          </div>
        </div>
      </PartnerLayout>
    )
  }

  return (
    <PartnerLayout>
      <div className="space-y-6">
        {profileCompletionBar}

        {/* Needs Your Response */}
        <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          <div className="flex items-center justify-between mb-4 gap-3">
            <button type="button" onClick={toggleNeedsResponse} className="flex items-center gap-2 min-w-0 group">
              <ChevronDown
                className={cn(
                  "w-4 h-4 text-vendor-muted/70 shrink-0 transition-transform",
                  needsResponseCollapsed && "-rotate-90"
                )}
              />
              <h2 className="font-display font-bold text-lg text-vendor-foreground truncate group-hover:text-vendor-foreground/80">
                Needs your response ({queueRows.length})
              </h2>
            </button>
            <Link href="/partner/rfps" className="font-mono text-xs text-vendor-foreground hover:underline shrink-0">
              View all RFPs →
            </Link>
          </div>

          {needsResponseCollapsed ? null : !isDemo && dashboardLoading ? (
            <div className="space-y-2">
              <SectionSkeleton className="h-16" />
              <SectionSkeleton className="h-16" />
            </div>
          ) : /* R5: THIS CONDITION AND THE COUNT ABOVE NOW TEST THE SAME SET.
                 queueRows is exactly needsResponseItems plus onboardingPending, so
                 the header can no longer say (1) over a body that says nothing is
                 waiting. That was only possible while milestones were counted here
                 and not tested here; they are now in neither. */
          needsResponseItems.length === 0 && onboardingPending.length === 0 ? (
            <div className="py-2 space-y-2">
              <p className="text-sm text-vendor-muted">{VENDOR_DASHBOARD_QUEUE_EMPTY}</p>
              {/* Conditional on the caller actually having a lead agency side - see
                  lib/vendor-empty-copy.ts and the 086 roster precedent it cites. */}
              {vendorEmptyDetail && <p className="text-sm text-vendor-muted">{vendorEmptyDetail}</p>}
            </div>
          ) : (
            <div className="space-y-2">
              {visibleQueueRows.map((row) => {
                if (row.kind === "onboarding") {
                  const item = row.item
                  return (
                    <Link
                      key={row.key}
                      href="/partner/onboarding"
                      className="flex items-center justify-between gap-4 p-4 rounded-lg border border-vendor-border hover:border-vendor-foreground/40 hover:shadow-sm transition-all"
                    >
                      <div className="min-w-0">
                        <div className="font-display font-bold text-sm text-vendor-foreground truncate">
                          Onboarding step pending - {item.projectName}
                        </div>
                        <div className="font-mono text-2xs text-vendor-muted mt-1">{item.agencyName}</div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-vendor-muted/70 shrink-0" />
                    </Link>
                  )
                }

                const item = row.item
                const urgency = getDeadlineUrgency(item.deadline)
                return (
                  <Link
                    key={row.key}
                    href={`/partner/rfps/${item.id}`}
                    className="flex items-start justify-between gap-4 p-4 rounded-lg border border-vendor-border hover:border-vendor-foreground/40 hover:shadow-sm transition-all"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-display font-bold text-sm text-vendor-foreground truncate">{item.scopeItemName}</span>
                        {item.ndaPending && (
                          <span className="flex items-center gap-1 font-mono text-2xs px-2 py-0.5 rounded-full border border-amber-300 bg-amber-50 text-amber-700 shrink-0">
                            <AlertTriangle className="w-2.5 h-2.5" />
                            NDA required
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-2xs text-vendor-muted mt-1 flex-wrap">
                        <span className="flex items-center gap-1">
                          <Building2 className="w-3 h-3" />
                          {item.agencyName}
                        </span>
                        {item.clientName && (
                          <>
                            <span className="text-vendor-muted/50">·</span>
                            <span>{item.clientName}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      {item.deadline ? (
                        <span
                          className={cn(
                            "flex items-center gap-1 font-mono text-xs",
                            urgency === "amber" && "text-amber-700 font-bold",
                            urgency === "red" && "text-red-600 font-bold",
                            urgency === "none" && "text-vendor-muted"
                          )}
                        >
                          <Clock className="w-3 h-3" />
                          {item.daysLeft != null && item.daysLeft >= 0
                            ? `${item.daysLeft} day${item.daysLeft === 1 ? "" : "s"} left`
                            : formatDeadline(item.deadline)}
                        </span>
                      ) : (
                        <span className="font-mono text-xs text-vendor-muted/70">No deadline set</span>
                      )}
                    </div>
                  </Link>
                )
              })}

              {queueHasMore && (
                <DashboardShowMoreToggle
                  hasMore={queueHasMore}
                  expanded={queueExpanded}
                  total={queueTotal}
                  onToggle={toggleQueueExpanded}
                  className="text-vendor-foreground pt-1"
                />
              )}
            </div>
          )}

          {!needsResponseCollapsed && expiredCount > 0 && (
            <div className="mt-3 pt-3 border-t border-vendor-border/50">
              <Link href="/partner/rfps" className="text-xs text-vendor-muted/70 hover:text-vendor-muted-strong hover:underline">
                {expiredCount} request{expiredCount === 1 ? "" : "s"} expired unanswered
              </Link>
            </div>
          )}
        </div>

        {/*
          OVERDUE PAYMENTS. R5.

          Its own block, out of the RFP queue entirely, because an overdue milestone
          is not a request. The vendor has already won this work and delivered against
          it; what is outstanding is the agency's side, not theirs. Putting it in
          "Needs your response" said the opposite, and putting it in the same COUNT as
          RFP invitations made both numbers unreadable.

          IT RENDERS EVEN WHEN EMPTY, DELIBERATELY. The all-clear is worth saying for
          money in a way it is not for an empty inbox, and a section that only exists
          when it has bad news in it is a section no vendor ever learns the location
          of. It sits directly under the response queue and above the funnel tiles, so
          the two obligations read in the order they cost the vendor.

          `paymentsLoading` gates the whole thing: this must never render "No payments
          are overdue" while the fetch is still in flight.
        */}
        <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          <div className="flex items-center justify-between mb-4 gap-3">
            <button type="button" onClick={toggleOverdue} className="flex items-center gap-2 min-w-0 group">
              <ChevronDown
                className={cn(
                  "w-4 h-4 text-vendor-muted/70 shrink-0 transition-transform",
                  overdueCollapsed && "-rotate-90"
                )}
              />
              <h2 className="font-display font-bold text-lg text-vendor-foreground truncate group-hover:text-vendor-foreground/80">
                Overdue payments ({overdueMilestones.length})
              </h2>
            </button>
            <Link href="/partner/payments" className="font-mono text-xs text-vendor-foreground hover:underline shrink-0">
              View all payments →
            </Link>
          </div>

          {overdueCollapsed ? null : !isDemo && paymentsLoading ? (
            <div className="space-y-2">
              <SectionSkeleton className="h-16" />
            </div>
          ) : overdueMilestones.length === 0 ? (
            <p className="py-2 text-sm text-vendor-muted">{VENDOR_DASHBOARD_OVERDUE_EMPTY}</p>
          ) : (
            <div className="space-y-2">
              {visibleOverdueMilestones.map((item) => (
                <Link
                  key={`overdue:${item.id}`}
                  href="/partner/payments"
                  className="flex items-center justify-between gap-4 p-4 rounded-lg border border-destructive/30 bg-destructive/5 hover:border-destructive/50 hover:shadow-sm transition-all"
                >
                  <div className="min-w-0 flex items-center gap-3">
                    <DollarSign className="w-4 h-4 text-destructive shrink-0" />
                    <div className="min-w-0">
                      <div className="font-display font-bold text-sm text-vendor-foreground truncate">
                        Overdue payment - {item.title}
                      </div>
                      <div className="font-mono text-2xs text-destructive mt-1">
                        {formatUsdWhole(item.amount)} - {item.project_name}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-vendor-muted/70 shrink-0" />
                </Link>
              ))}

              {overdueHasMore && (
                <DashboardShowMoreToggle
                  hasMore={overdueHasMore}
                  expanded={overdueExpanded}
                  total={overdueTotal}
                  onToggle={toggleOverdueExpanded}
                  className="text-vendor-foreground pt-1"
                />
              )}
            </div>
          )}
        </div>

        {/* Funnel metrics + payments pair */}
        {!isDemo && dashboardLoading ? (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <SectionSkeleton className="h-24" />
            <SectionSkeleton className="h-24" />
            <SectionSkeleton className="h-24" />
            <SectionSkeleton className="h-24" />
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Link href="/partner/rfps" className="bg-vendor-surface rounded-xl border border-vendor-border p-5 text-center hover:border-vendor-foreground/30 transition-colors">
              <div className="font-display font-bold text-3xl text-vendor-foreground">{funnel?.openRfps ?? 0}</div>
              <div className="font-mono text-2xs text-vendor-muted uppercase tracking-wider mt-1">Open RFPs</div>
            </Link>
            {/* PHASE 4: repointed from /partner/rfps to /partner/bids. Before the split these
                three tiles all landed on the same combined page, so where they pointed did
                not distinguish anything. Now stage 01 and stage 02 are separate pages and a
                bid count has a correct destination, which is stage 02. */}
            <Link href="/partner/bids" className="bg-vendor-surface rounded-xl border border-vendor-border p-5 text-center hover:border-vendor-foreground/30 transition-colors">
              <div className="font-display font-bold text-3xl text-vendor-foreground">{funnel?.bidsSubmitted ?? 0}</div>
              <div className="font-mono text-2xs text-vendor-muted uppercase tracking-wider mt-1">Bids Submitted</div>
              {bidsBreakdownParts.length > 0 && (
                <div className="text-2xs text-vendor-muted/70 mt-1 truncate">{bidsBreakdownParts.join(" · ")}</div>
              )}
            </Link>
            {/* Win rate is computed over awarded and declined bids, which is exactly the
                History view. Stage 02. */}
            <Link href="/partner/bids" className="bg-vendor-surface rounded-xl border border-vendor-border p-5 text-center hover:border-vendor-foreground/30 transition-colors">
              <div className="font-display font-bold text-3xl text-vendor-foreground">
                {funnel?.winRate.rate != null ? `${Math.round(funnel.winRate.rate * 100)}%` : "-"}
              </div>
              <div className="font-mono text-2xs text-vendor-muted uppercase tracking-wider mt-1">Win Rate</div>
              <div className="text-2xs text-vendor-muted/70 mt-1">
                {funnel && funnel.winRate.awarded + funnel.winRate.declined > 0
                  ? `${funnel.winRate.awarded} of ${funnel.winRate.awarded + funnel.winRate.declined} awarded`
                  : "No decided bids yet"}
              </div>
            </Link>
            <Link href="/partner/projects" className="bg-vendor-surface rounded-xl border border-vendor-border p-5 text-center hover:border-vendor-foreground/30 transition-colors">
              <div className="font-display font-bold text-3xl text-vendor-foreground">
                {activeProjectsLoading ? "-" : liveProjects.length}
              </div>
              <div className="font-mono text-2xs text-vendor-muted uppercase tracking-wider mt-1">Active Projects</div>
            </Link>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4 max-w-2xl">
          <div
            className={cn(
              "rounded-xl p-5 text-center border",
              hasNoPayments ? "border-vendor-border bg-vendor-surface" : "border-success/30 bg-success/15"
            )}
          >
            <div className={cn("font-display font-bold text-3xl", hasNoPayments ? "text-vendor-muted/70" : "text-success")}>
              {paidTileValue}
            </div>
            <Link
              href="/partner/payments"
              className={cn(
                "font-mono text-2xs uppercase tracking-wider mt-1 hover:underline block",
                hasNoPayments ? "text-vendor-muted/70" : "text-success"
              )}
            >
              Paid to Date
            </Link>
            {hasNoPayments && <div className="text-2xs text-vendor-muted/70 mt-0.5">No payments yet</div>}
          </div>
          <div
            className={cn(
              "rounded-xl p-5 text-center border",
              hasNoPayments ? "border-vendor-border bg-vendor-surface" : "border-yellow-200 bg-yellow-50"
            )}
          >
            <div className={cn("font-display font-bold text-3xl", hasNoPayments ? "text-vendor-muted/70" : "text-yellow-600")}>
              {pendingTileValue}
            </div>
            <Link
              href="/partner/payments"
              className={cn(
                "font-mono text-2xs uppercase tracking-wider mt-1 hover:underline block",
                hasNoPayments ? "text-vendor-muted/70" : "text-yellow-600"
              )}
            >
              Pending
            </Link>
            {hasNoPayments && <div className="text-2xs text-vendor-muted/70 mt-0.5">No payments yet</div>}
          </div>
        </div>

        {/* Reliability / Performance */}
        <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Award className="w-5 h-5 text-vendor-foreground" />
              <HelpTerm term="delivery_performance" theme="light" className="font-display font-bold text-lg text-vendor-foreground">
                Your Performance
              </HelpTerm>
            </div>
            {!isDemo && (funnel?.agencyRelationships ?? 0) > 0 && (
              <span className="font-mono text-2xs px-2 py-0.5 rounded-full bg-gray-100 text-vendor-muted-strong">
                {funnel?.agencyRelationships} agency relationship{funnel?.agencyRelationships === 1 ? "" : "s"}
              </span>
            )}
            {isDemo && (
              <span className="font-mono text-2xs px-2 py-0.5 rounded-full bg-gray-100 text-vendor-muted-strong">
                {demoFunnelMetrics.agencyRelationships} agency relationships
              </span>
            )}
          </div>

          {!isDemo && dashboardLoading ? (
            <SectionSkeleton className="h-20" />
          ) : !reliability?.hasCompletedReviews ? (
            <p className="text-sm text-vendor-muted">
              Your delivery performance scores will appear here after your first completed project review.
            </p>
          ) : (
            <div className="flex items-start gap-4 flex-wrap">
              {reliability.avgCompositeScore != null && (
                <div className="flex items-center justify-center w-16 h-16 rounded-full border-4 border-vendor-foreground/20 shrink-0">
                  <span className="font-display font-bold text-2xl text-vendor-foreground">
                    {Math.round(reliability.avgCompositeScore * 10) / 10}
                  </span>
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-sm text-vendor-muted-strong">
                  Average score across {reliability.reviewCount} completed review{reliability.reviewCount === 1 ? "" : "s"}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Upcoming Payments */}
        <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display font-bold text-lg text-vendor-foreground">Upcoming payments</h2>
            <Link href="/partner/payments" className="font-mono text-xs text-vendor-foreground hover:underline">
              Payment Settings →
            </Link>
          </div>
          {!isDemo && paymentsLoading ? (
            <SectionSkeleton className="h-24" />
          ) : upcomingPaymentRows.length === 0 ? (
            <p className="text-sm text-vendor-muted py-2">No payments currently pending.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-vendor-border">
                    <th className="text-left font-mono text-2xs text-vendor-muted uppercase tracking-wider py-3">Project</th>
                    <th className="text-left font-mono text-2xs text-vendor-muted uppercase tracking-wider py-3">Milestone</th>
                    <th className="text-right font-mono text-2xs text-vendor-muted uppercase tracking-wider py-3">Amount</th>
                    <th className="text-right font-mono text-2xs text-vendor-muted uppercase tracking-wider py-3">Due Date</th>
                    <th className="text-right font-mono text-2xs text-vendor-muted uppercase tracking-wider py-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {upcomingPaymentRows.map((payment) => {
                    const overdue = isMilestoneOverdue(payment)
                    return (
                    <tr key={payment.id} className="border-b border-vendor-border/50">
                      <td className="py-4 font-display font-bold text-sm text-vendor-foreground">{payment.project_name}</td>
                      <td className="py-4 text-sm text-vendor-muted-strong">{payment.title}</td>
                      <td className="py-4 text-right font-mono text-sm text-vendor-foreground">{formatUsdWhole(payment.amount)}</td>
                      <td className={cn("py-4 text-right font-mono text-xs", overdue ? "text-destructive" : "text-vendor-muted")}>{formatDueDate(payment.due_date)}</td>
                      <td className="py-4 text-right">
                        <span className={cn(
                          "font-mono text-2xs px-2 py-0.5 rounded-full capitalize",
                          overdue ? "bg-destructive/15 text-destructive" : "bg-yellow-100 text-yellow-700"
                        )}>
                          {overdue ? "Overdue" : payment.status}
                        </span>
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Lead Agency Connections */}
        {connections.length > 0 && (
          <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-3">
                <Building2 className="w-5 h-5 text-vendor-foreground" />
                <h2 className="font-display font-bold text-lg text-vendor-foreground">Lead agency connections</h2>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-2xs px-2 py-0.5 rounded-full bg-success/15 text-success">
                  {connections.filter((c) => c.status === "confirmed").length} Confirmed
                </span>
                {connections.filter((c) => c.status === "pending").length > 0 && (
                  <span className="font-mono text-2xs px-2 py-0.5 rounded-full bg-yellow-100 text-yellow-600">
                    {connections.filter((c) => c.status === "pending").length} Pending
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {connections.map((connection) => {
                const getStatusConfig = () => {
                  switch (connection.status) {
                    case "confirmed":
                      return {
                        bg: "bg-success/15",
                        border: "border-success/30",
                        icon: <Check className="w-4 h-4 text-success" />,
                        label: "Confirmed",
                        labelBg: "bg-success/15 text-success",
                      }
                    case "accepted":
                      return {
                        bg: "bg-blue-50",
                        border: "border-blue-200",
                        icon: <Clock3 className="w-4 h-4 text-blue-600" />,
                        label: "Awaiting Confirmation",
                        labelBg: "bg-blue-100 text-blue-700",
                      }
                    case "pending":
                      return {
                        bg: "bg-yellow-50",
                        border: "border-yellow-200",
                        icon: <Send className="w-4 h-4 text-yellow-600" />,
                        label: "Invitation Pending",
                        labelBg: "bg-yellow-100 text-yellow-700",
                      }
                    case "declined":
                      return {
                        bg: "bg-vendor-background",
                        border: "border-vendor-border",
                        icon: <X className="w-4 h-4 text-vendor-muted/70" />,
                        label: "Declined",
                        labelBg: "bg-gray-100 text-vendor-muted",
                      }
                    default:
                      return { bg: "bg-vendor-background", border: "border-vendor-border", icon: null, label: "Unknown", labelBg: "bg-gray-100 text-vendor-muted" }
                  }
                }

                const statusConfig = getStatusConfig()

                return (
                  <div key={connection.id} className={cn("p-4 rounded-lg border transition-colors", statusConfig.bg, statusConfig.border)}>
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-full bg-vendor-foreground flex items-center justify-center flex-shrink-0">
                        <span className="text-xs font-bold text-white">
                          {connection.agencyName.split(" ").map((w) => w[0]).join("").slice(0, 2)}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="font-display font-bold text-sm text-vendor-foreground truncate">{connection.agencyName}</h4>
                        <p className="font-mono text-2xs text-vendor-muted mt-0.5">{connection.agencyLocation}</p>
                        <div className="flex items-center gap-1.5 mt-2">
                          {statusConfig.icon}
                          <span className={cn("font-mono text-2xs px-1.5 py-0.5 rounded", statusConfig.labelBg)}>
                            {statusConfig.label}
                          </span>
                        </div>
                      </div>
                    </div>

                    {connection.invitationMessage && connection.status === "pending" && (
                      <p className="text-xs text-vendor-muted-strong mt-3 italic border-t border-vendor-border/50 pt-3">
                        &quot;{connection.invitationMessage}&quot;
                      </p>
                    )}

                    {connection.status === "pending" && (
                      <div className="flex items-center gap-2 mt-3 pt-3 border-t border-vendor-border/50">
                        <Button size="sm" onClick={() => acceptInvitation(connection.id)} className="flex-1 bg-vendor-foreground hover:bg-vendor-foreground/90 text-white text-xs">
                          Accept
                        </Button>
                        <Button size="sm" variant="vendor-outline" onClick={() => declineInvitation(connection.id)} className="flex-1 text-xs text-vendor-foreground border-vendor-border">
                          Decline
                        </Button>
                      </div>
                    )}

                    {connection.status === "confirmed" && (
                      <div className="mt-3 pt-3 border-t border-success/50">
                        <p className="font-mono text-2xs text-success">
                          Connected since{" "}
                          {connection.confirmedAt
                            ? new Date(connection.confirmedAt).toLocaleDateString("en-US", { month: "short", year: "numeric" })
                            : "N/A"}
                        </p>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Active Projects */}
        <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display font-bold text-lg text-vendor-foreground">Active projects</h2>
            <Link href="/partner/projects" className="font-mono text-xs text-vendor-foreground hover:underline">
              View All →
            </Link>
          </div>
          {activeProjectsLoading && !isDemo ? (
            <SectionSkeleton className="h-16" />
          ) : liveProjects.length === 0 ? (
            <p className="text-sm text-vendor-muted py-2">No active projects yet.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {liveProjects.map((project) => (
                <Link
                  key={project.id}
                  href={`/partner/projects/${encodeURIComponent(project.id)}`}
                  className="block p-4 rounded-lg border border-vendor-border hover:border-vendor-foreground/30 transition-colors"
                >
                  <h4 className="font-display font-bold text-sm text-vendor-foreground">{project.name}</h4>
                  <div className="font-mono text-2xs text-vendor-muted mt-0.5">
                    {project.client} · {project.agencyName}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Recent Activity */}
        <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          <div className="flex items-center justify-between mb-4">
            <button type="button" onClick={toggleActivity} className="flex items-center gap-2 min-w-0 group">
              <ChevronDown
                className={cn(
                  "w-4 h-4 text-vendor-muted/70 shrink-0 transition-transform",
                  activityCollapsed && "-rotate-90"
                )}
              />
              <h2 className="font-display font-bold text-lg text-vendor-foreground truncate group-hover:text-vendor-foreground/80">
                Recent Activity ({activityItems.length})
              </h2>
            </button>
          </div>

          {activityCollapsed ? null : !isDemo && dashboardLoading ? (
            <SectionSkeleton className="h-24" />
          ) : activityItems.length === 0 ? (
            <p className="text-sm text-vendor-muted py-2">No activity yet.</p>
          ) : (
            <div className="space-y-1">
              {visibleActivity.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  className="flex items-center justify-between gap-3 py-2 border-b border-vendor-border/50 last:border-0 hover:bg-vendor-background/60 -mx-2 px-2 rounded"
                >
                  <span className="text-sm text-vendor-foreground min-w-0 truncate">{item.text}</span>
                  <span className="font-mono text-2xs text-vendor-muted/70 shrink-0">{formatRelativeTime(item.timestamp)}</span>
                </Link>
              ))}
              {activityHasMore && (
                <DashboardShowMoreToggle
                  hasMore={activityHasMore}
                  expanded={activityExpanded}
                  total={activityTotal}
                  onToggle={toggleActivityExpanded}
                  className="text-vendor-foreground pt-2"
                />
              )}
            </div>
          )}
        </div>
      </div>
    </PartnerLayout>
  )
}
