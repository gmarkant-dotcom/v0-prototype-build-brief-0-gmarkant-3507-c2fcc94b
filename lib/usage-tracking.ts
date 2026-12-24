import { CLOSED_PROJECT_STATUSES } from "@/lib/project-status"
import { NextResponse } from "next/server"
import { getPlanLimits, type PlanLimits, type PlanTier } from "@/lib/plan-limits"
import { createClient } from "@/lib/supabase/server"

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>

/**
 * 079: every `agencyId` parameter in this file is an organization id, not a user id.
 *
 * The quota model already matches the ruling that billing is per organization and not per
 * seat - `usage_tracking` is keyed on `org_id`, one row per agency per month, and
 * nothing here counts seats. What has to change at 079 is only what gets passed in: the
 * column becomes `org_id`, and every caller already routes its argument through
 * `agencyEntitlementId()` in lib/entitlements.ts, which is where the user-to-organization
 * resolution lands. Call sites are listed in docs/m1-prework-report.md, Item 2.
 *
 * Do not reintroduce a raw `user.id` argument at a call site. A colleague passing their own
 * id would silently open a second usage_tracking row and get a second full quota, which is
 * exactly what "adding a colleague costs nothing, a member consumes the organization's
 * quota" rules out.
 */

export { getPlanLimits, type PlanLimits, type PlanTier }

function currentMonthStart(): string {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10)
}

type MonthlyUsage = { ai_analyses_count: number; plan_tier: string; analyses_limit: number }

/**
 * This month's record. When there is none yet it is answered without writing one: from 131 only the
 * database writes here. usage_tracking.plan_tier is the only place a plan is kept, so a month without a
 * record is on the plan of the last one, and a company without any is on Starter.
 */
async function readMonthlyUsage(agencyId: string, supabase: SupabaseServerClient): Promise<MonthlyUsage> {
  const { data, error } = await supabase
    .from("usage_tracking")
    .select("month_start, ai_analyses_count, plan_tier, analyses_limit")
    .eq("org_id", agencyId)
    .lte("month_start", currentMonthStart())
    .order("month_start", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`the monthly usage could not be read: ${error.code}`)
  if (data && data.month_start === currentMonthStart()) return data as MonthlyUsage
  const tier = ((data?.plan_tier as PlanTier | undefined) || "starter") as PlanTier
  return { ai_analyses_count: 0, plan_tier: tier, analyses_limit: analysesLimitColumnValue(tier) }
}

/** The plan of the newest monthly record, or null when this company never had one. */
export async function latestPlanTier(orgId: string, client: Pick<SupabaseServerClient, "from">): Promise<PlanTier | null> {
  const { data } = await client
    .from("usage_tracking")
    .select("plan_tier")
    .eq("org_id", orgId)
    .order("month_start", { ascending: false })
    .limit(1)
    .maybeSingle()
  return (data?.plan_tier as PlanTier | undefined) ?? null
}

/**
 * Puts a company on a plan from this month on; later months carry it forward (readMonthlyUsage, and reserve_ai_analysis in the database).
 * What it has used this month stays counted. Returns the database's code when it could not be written.
 */
export async function setPlanTier(orgId: string, tier: PlanTier, service: Pick<SupabaseServerClient, "from">): Promise<string | null> {
  const { error } = await service
    .from("usage_tracking")
    .upsert(
      { org_id: orgId, month_start: currentMonthStart(), plan_tier: tier, analyses_limit: analysesLimitColumnValue(tier), updated_at: new Date().toISOString() },
      { onConflict: "org_id,month_start" }
    )
  return error ? error.code || "unknown" : null
}

/**
 * analyses_limit is a NOT NULL integer column - Infinity would serialize to `null` over
 * the wire (JSON.stringify(Infinity) === "null") and violate that constraint, which would
 * make row creation fail outright for a fresh Enterprise agency. Postgres integer also has
 * no way to represent "unlimited" natively, so this stores int4's max value as a sentinel
 * instead. This value is never trusted as authoritative for Enterprise - every reader of
 * analyses_limit (checkUsageLimit, checkUsageLimits) checks plan_tier first and ignores
 * the column entirely once tier is "enterprise"; this is only what gets physically stored
 * so the row can exist at all.
 */
function analysesLimitColumnValue(tier: PlanTier): number {
  const limit = getPlanLimits(tier).analysesLimit
  return Number.isFinite(limit) ? limit : 2147483647
}

/**
 * ONLY BEFORE MIGRATION 131. Adds one with the person's own session, which 131 refuses. Called by
 * lib/server/ai-allowance.ts when the database cannot count yet; no route calls it. Never throws.
 */
export async function incrementAiAnalysis(agencyId: string, supabase: SupabaseServerClient): Promise<void> {
  try {
    const now = await readMonthlyUsage(agencyId, supabase)
    const { error } = await supabase.from("usage_tracking").upsert(
      {
        org_id: agencyId,
        month_start: currentMonthStart(),
        ai_analyses_count: now.ai_analyses_count + 1,
        plan_tier: now.plan_tier,
        analyses_limit: now.analyses_limit,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "org_id,month_start" }
    )
    if (error) console.error("[usage-tracking] failed to increment analysis count", { agencyId, code: error.code })
  } catch (e) {
    console.error("[usage-tracking] failed to increment analysis count", { agencyId, message: e instanceof Error ? e.message : "unknown" })
  }
}

export async function getActiveProjectsCount(
  agencyId: string,
  supabase: SupabaseServerClient
): Promise<{ count: number; limit: number }> {
  const { count } = await supabase
    .from("projects")
    .select("id", { count: "exact", head: true })
    .eq("org_id", agencyId)
    .not("status", "in", `(${CLOSED_PROJECT_STATUSES.join(",")})`)

  const usage = await readMonthlyUsage(agencyId, supabase)
  const limit = getPlanLimits(usage.plan_tier).projectsLimit
  return { count: count ?? 0, limit }
}

export type UsageLimitsSummary = {
  tier: PlanTier
  projects: { count: number; limit: number | null; percentage: number }
  analyses: { count: number; limit: number | null; percentage: number; resetDate: string }
  nearProjectLimit: boolean
  nearAnalysisLimit: boolean
  atProjectLimit: boolean
  atAnalysisLimit: boolean
}

function percentageOf(count: number, limit: number): number {
  if (!Number.isFinite(limit) || limit <= 0) return 0
  return Math.round((count / limit) * 100)
}

/** First of next calendar month (UTC) - usage_tracking rows are keyed by month_start, so
 *  this is when ai_analyses_count next resets to 0 for a fresh row. */
function nextMonthStartIso(): string {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString()
}

export async function checkUsageLimits(
  agencyId: string,
  supabase: SupabaseServerClient
): Promise<UsageLimitsSummary> {
  const usage = await readMonthlyUsage(agencyId, supabase)
  const tier: PlanTier = (usage.plan_tier as PlanTier) || "starter"
  const { count: projectsCount, limit: projectsLimitRaw } = await getActiveProjectsCount(agencyId, supabase)

  const analysesCount = usage.ai_analyses_count
  const analysesLimitRaw = usage.analyses_limit

  // plan_tier is authoritative - analyses_limit is a persisted column that can go stale
  // (e.g. an agency's tier changed without this row being touched again) while
  // projectsLimitRaw is derived live from getPlanLimits and could theoretically say
  // Infinity for reasons unrelated to the *current* tier if that ever changes shape. For
  // Enterprise, both metrics are forced to "unlimited" here regardless of what either raw
  // value says, so every consumer of this response - not just ones that happen to also
  // check tier themselves - gets the correct answer.
  const isEnterprise = tier === "enterprise"
  const projectsPct = isEnterprise ? 0 : percentageOf(projectsCount, projectsLimitRaw)
  const analysesPct = isEnterprise ? 0 : percentageOf(analysesCount, analysesLimitRaw)

  return {
    tier,
    projects: {
      count: projectsCount,
      limit: isEnterprise ? null : Number.isFinite(projectsLimitRaw) ? projectsLimitRaw : null,
      percentage: projectsPct,
    },
    analyses: {
      count: analysesCount,
      limit: isEnterprise ? null : Number.isFinite(analysesLimitRaw) ? analysesLimitRaw : null,
      percentage: analysesPct,
      resetDate: nextMonthStartIso(),
    },
    nearProjectLimit: !isEnterprise && projectsPct > 80,
    nearAnalysisLimit: !isEnterprise && analysesPct > 80,
    atProjectLimit: !isEnterprise && Number.isFinite(projectsLimitRaw) && projectsCount >= projectsLimitRaw,
    atAnalysisLimit: !isEnterprise && Number.isFinite(analysesLimitRaw) && analysesCount >= analysesLimitRaw,
  }
}

export type UsageMetric = "ai_analyses" | "projects"

export type UsageLimitCheck = {
  allowed: boolean
  metric: UsageMetric
  current: number
  limit: number | null
  percentage: number
  tier: PlanTier
}

/**
 * Single-metric check for gating a specific action (an AI call, a project create) before
 * it runs - distinct from checkUsageLimits' full dashboard summary. Enterprise's Infinity
 * limits make `allowed` always true and `percentage` always 0 here, so callers never need
 * a separate "is this agency on Enterprise" branch.
 *
 * A look, not a reservation. For an AI call use lib/server/ai-allowance.ts, which takes one from the
 * allowance in one step. For projects, two creations at the same moment can still both pass.
 */
export async function checkUsageLimit(
  agencyId: string,
  supabase: SupabaseServerClient,
  metric: UsageMetric
): Promise<UsageLimitCheck> {
  if (metric === "ai_analyses") {
    const usage = await readMonthlyUsage(agencyId, supabase)
    return buildUsageLimitCheck(metric, usage.ai_analyses_count, usage.analyses_limit, (usage.plan_tier as PlanTier) || "starter")
  }
  const usage = await readMonthlyUsage(agencyId, supabase)
  const { count, limit } = await getActiveProjectsCount(agencyId, supabase)
  return buildUsageLimitCheck(metric, count, limit, (usage.plan_tier as PlanTier) || "starter")
}

function buildUsageLimitCheck(metric: UsageMetric, current: number, limit: number, tier: PlanTier): UsageLimitCheck {
  // plan_tier is authoritative and checked first, before ever looking at `limit` - the
  // persisted analyses_limit column can be stale (e.g. carried over from before a tier
  // change) and, being a NOT NULL integer column, can never actually equal Infinity for
  // Enterprise even when it's supposed to represent "unlimited" - see
  // analysesLimitColumnValue. Relying on Number.isFinite(limit) alone to detect
  // "unlimited" was the bug: a stale-but-finite column value would incorrectly block a
  // real request.
  if (tier === "enterprise") {
    return { allowed: true, metric, current, limit: null, percentage: 0, tier }
  }
  const unlimited = !Number.isFinite(limit)
  return {
    allowed: unlimited || current < limit,
    metric,
    current,
    limit: unlimited ? null : limit,
    percentage: unlimited ? 0 : percentageOf(current, limit),
    tier,
  }
}

/** Shared 402 body shape for every route gated by checkUsageLimit - call with a check that
 *  already failed (allowed === false). One place for the exact response shape so all eight
 *  gated routes stay byte-for-byte identical. */
export function usageLimitResponse(check: UsageLimitCheck): NextResponse {
  return NextResponse.json(
    {
      error: "usage_limit_reached",
      metric: check.metric,
      current: check.current,
      limit: check.limit,
      tier: check.tier,
    },
    { status: 402 }
  )
}
