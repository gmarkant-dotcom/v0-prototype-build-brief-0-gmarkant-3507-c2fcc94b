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

type UsageRow = {
  id: string
  org_id: string
  month_start: string
  ai_analyses_count: number
  plan_tier: string
  analyses_limit: number
}

/**
 * There is no persisted plan-tier field anywhere yet (profiles only has a boolean
 * is_paid) - usage_tracking.plan_tier is it, until a real billing/Stripe-driven tier
 * lookup exists. Tracking-only: never blocks the caller.
 */
export async function getOrCreateMonthlyUsage(
  agencyId: string,
  supabase: SupabaseServerClient
): Promise<UsageRow> {
  const monthStart = currentMonthStart()

  const { data: existing } = await supabase
    .from("usage_tracking")
    .select("id, org_id, month_start, ai_analyses_count, plan_tier, analyses_limit")
    .eq("org_id", agencyId)
    .eq("month_start", monthStart)
    .maybeSingle()
  if (existing) return existing as UsageRow

  // Carry forward the agency's most recent prior tier rather than resetting to Starter
  // every month - without this, an agency ever moved onto a paid tier would silently drop
  // back to Starter limits the moment next month's row gets created. Only a brand new
  // agency with no usage_tracking history at all falls back to the Starter default.
  const { data: priorRow } = await supabase
    .from("usage_tracking")
    .select("plan_tier")
    .eq("org_id", agencyId)
    .lt("month_start", monthStart)
    .order("month_start", { ascending: false })
    .limit(1)
    .maybeSingle()
  const tier: PlanTier = (priorRow?.plan_tier as PlanTier) || "starter"

  const { data: created, error } = await supabase
    .from("usage_tracking")
    .upsert(
      {
        org_id: agencyId,
        month_start: monthStart,
        ai_analyses_count: 0,
        plan_tier: tier,
        analyses_limit: analysesLimitColumnValue(tier),
      },
      { onConflict: "org_id,month_start" }
    )
    .select("id, org_id, month_start, ai_analyses_count, plan_tier, analyses_limit")
    .single()
  if (error || !created) {
    throw new Error(error?.message || "Failed to create monthly usage row")
  }
  return created as UsageRow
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
 * Puts a company on a plan from this month on; later months carry it forward (getOrCreateMonthlyUsage).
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

export async function incrementAiAnalysis(
  agencyId: string,
  supabase: SupabaseServerClient
): Promise<{ count: number; limit: number; remaining: number }> {
  const row = await getOrCreateMonthlyUsage(agencyId, supabase)
  const nextCount = row.ai_analyses_count + 1

  const { data: updated, error } = await supabase
    .from("usage_tracking")
    .update({ ai_analyses_count: nextCount, updated_at: new Date().toISOString() })
    .eq("id", row.id)
    .select("ai_analyses_count, analyses_limit")
    .single()
  if (error || !updated) {
    // Tracking-only: never throw back into an AI response path over a usage-counter write.
    console.error("[usage-tracking] failed to increment analysis count", { agencyId, message: error?.message })
    return { count: row.ai_analyses_count, limit: row.analyses_limit, remaining: Math.max(0, row.analyses_limit - row.ai_analyses_count) }
  }

  const limit = updated.analyses_limit as number
  const count = updated.ai_analyses_count as number
  return { count, limit, remaining: Number.isFinite(limit) ? Math.max(0, limit - count) : Infinity }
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

  const usage = await getOrCreateMonthlyUsage(agencyId, supabase)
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
  const usage = await getOrCreateMonthlyUsage(agencyId, supabase)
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
 * Not atomic with the corresponding increment (incrementAiAnalysis / the project insert
 * that follows this check) - both are a plain check-then-write, same as the rest of this
 * file. Two concurrent requests can both pass the check and both proceed, so the true count
 * can overshoot the limit by (at most, in practice) the number of concurrent requests in
 * flight at the boundary. Accepted for now per explicit product decision - fixing this
 * would mean an atomic SQL increment-with-limit (e.g. an UPDATE ... WHERE count < limit
 * RETURNING, or a Postgres function), which is a real schema-adjacent change, not a
 * pre-check.
 */
export async function checkUsageLimit(
  agencyId: string,
  supabase: SupabaseServerClient,
  metric: UsageMetric
): Promise<UsageLimitCheck> {
  if (metric === "ai_analyses") {
    const usage = await getOrCreateMonthlyUsage(agencyId, supabase)
    return buildUsageLimitCheck(metric, usage.ai_analyses_count, usage.analyses_limit, (usage.plan_tier as PlanTier) || "starter")
  }
  const usage = await getOrCreateMonthlyUsage(agencyId, supabase)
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
