/**
 * EVERY AI CALL IS COUNTED BY THE DATABASE, BEFORE THE MODEL IS ASKED (migration 131).
 *
 * A route starts a call, asks the model, and says used() once it has an answer worth charging. Anything
 * else, an error, an early return, a reader that closed the page, gives the call back when the request
 * ends. So a failed call is never charged, whichever way the route is left. Taking one call from the
 * allowance is a single statement in the database, so two requests at once cannot share the last one.
 *
 *   startAiAnalysis   the features that were counted before 131. The monthly limit applies: check `refused`.
 *   startOtherAiCall  the features nobody counted before 131. Counted apart (usage_tracking.other_ai_calls)
 *                     and never refused, until the owner decides otherwise. It never throws.
 *
 * Only the server's key may count. Before 131 the old way still runs: look, then add one with the person's
 * own session. The other features are then not counted, as before.
 */
import { after } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { agencyEntitlementId } from "@/lib/entitlements"
import type { PlanTier } from "@/lib/plan-limits"
import { isMissingTableOrFunction } from "@/lib/server/db-missing"
import { serviceClient } from "@/lib/server/service-client"
import { checkUsageLimit, incrementAiAnalysis, type UsageLimitCheck } from "@/lib/usage-tracking"

type Session = Parameters<typeof checkUsageLimit>[1]
type Reserved = { allowed: boolean; month: string; count: number; limit: number; tier: PlanTier }
export type AiCall = {
  /** Set when this month's allowance is used up: answer with usageLimitResponse(). */
  refused: UsageLimitCheck | null
  /** The model answered: the call stays counted. */
  used: () => Promise<void>
}
type Deps = { service: SupabaseClient | null; later: (work: () => Promise<void>) => void }
const real = (): Deps => ({ service: serviceClient(), later: after })

/** Takes one call. Null when the database cannot do that yet, or this server has no key to ask with. */
async function reserve(orgId: string, counts: boolean, { service, later }: Deps): Promise<AiCall | null> {
  if (!service) {
    console.error("[ai-allowance] no server key, so AI calls are not counted by the database")
    return null
  }
  const { data, error } = await service.rpc("reserve_ai_analysis", { p_org_id: orgId, p_counts: counts })
  if (isMissingTableOrFunction(error)) return null
  if (error || !data) throw new Error(`the AI allowance could not be read: ${error?.code ?? "no answer"}`)
  const got = data as Reserved
  if (!got.allowed) {
    return { refused: { allowed: false, metric: "ai_analyses", current: got.count, limit: got.limit, percentage: 100, tier: got.tier }, used: async () => {} }
  }
  let kept = false
  later(async () => {
    if (kept) return
    const back = await service.rpc("release_ai_analysis", { p_org_id: orgId, p_month: got.month, p_counts: counts })
    if (back.error) console.error("[ai-allowance] a failed call was not given back", { code: back.error.code })
  })
  return { refused: null, used: async () => void (kept = true) }
}

export async function startAiAnalysis(userId: string, session: Session, deps: Deps = real()): Promise<AiCall> {
  const orgId = await agencyEntitlementId(userId, session)
  const call = await reserve(orgId, true, deps)
  if (call) return call
  const check = await checkUsageLimit(orgId, session, "ai_analyses")
  return { refused: check.allowed ? null : check, used: async () => void (await incrementAiAnalysis(orgId, session)) }
}

export async function startOtherAiCall(userId: string, session: Session, deps: Deps = real()): Promise<Pick<AiCall, "used">> {
  try {
    const call = await reserve(await agencyEntitlementId(userId, session), false, deps)
    if (call) return call
  } catch (e) {
    console.error("[ai-allowance] an AI call was not counted", { reason: e instanceof Error ? e.message : "unknown" })
  }
  return { used: async () => {} }
}
