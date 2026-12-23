/** What each plan includes. Pure, so a page in the browser and the check on the server read the same numbers. */
export type PlanTier = "starter" | "professional" | "enterprise"

export type PlanLimits = {
  projectsLimit: number
  analysesLimit: number
}

const PLAN_LIMITS: Record<PlanTier, PlanLimits> = {
  starter: { projectsLimit: 5, analysesLimit: 50 },
  professional: { projectsLimit: 20, analysesLimit: 250 },
  enterprise: { projectsLimit: Infinity, analysesLimit: Infinity },
}

export function getPlanLimits(tier: string | null | undefined): PlanLimits {
  const key = (tier || "starter") as PlanTier
  return PLAN_LIMITS[key] ?? PLAN_LIMITS.starter
}
