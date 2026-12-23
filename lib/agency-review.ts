/**
 * What an agency is told about access: on the page after sign-up, on the page after the address is confirmed,
 * and on the page it meets while it waits or is paused. One text, so they can never disagree.
 *
 * Access is given by a person at Ligament (app/admin/users), who also picks the plan.
 */
export const LIGAMENT_CONTACT_EMAIL = "hello@withligament.com"

export const AGENCY_REVIEW = {
  title: "We are reviewing your agency",
  what: "A person reviews each new agency, normally within one business day. We will email you as soon as you can start.",
  justSignedUp: "If you just signed up, a person is reviewing your agency, normally within one business day, and we will email you.",
  /** The company profile and logo sit behind the same wall, so the wait is for gathering, not for clicking. */
  haveReady: ["The brief for one real job, as a PDF or Word file", "The email addresses of two or three vendors you would ask", "Your logo as a PNG or JPG file"],
} as const

export const AGENCY_PAUSED = {
  title: "Your agency's access is paused",
  what: "Nothing has been deleted. Your projects, vendors, bids and documents are all still there, and they come back exactly as they were when access is restored.",
} as const

/** The answer of every agency route to a caller without access. The page a person sees says more. */
export const NO_AGENCY_ACCESS = `Your agency does not have access to Ligament at the moment, so nothing was changed. ${AGENCY_REVIEW.justSignedUp} Questions: ${LIGAMENT_CONTACT_EMAIL}.`

/** The plans a person can be given. The limits are in lib/usage-tracking.ts and nowhere else. */
export const GIVEN_PLANS = ["starter", "professional"] as const
export type GivenPlan = (typeof GIVEN_PLANS)[number]
export const PLAN_NAMES: Record<GivenPlan, string> = { starter: "Starter", professional: "Professional" }

export function isGivenPlan(value: unknown): value is GivenPlan {
  return typeof value === "string" && (GIVEN_PLANS as readonly string[]).includes(value)
}

export type AgencyAccess = "active" | "waiting" | "paused"

/**
 * Both a new agency and one whose access was taken away are "not paid" in the database. What tells them
 * apart is the monthly usage record: it is made when access is given, and by using the agency side, which
 * nobody can do before that.
 */
export function agencyAccess(isPaid: boolean, hasUsageRecord: boolean): AgencyAccess {
  return isPaid ? "active" : hasUsageRecord ? "paused" : "waiting"
}

/** "3 hours", "2 days": how long somebody has been waiting. */
export function waitingFor(sinceIso: string, now = Date.now()): string {
  const hours = Math.max(0, Math.floor((now - new Date(sinceIso).getTime()) / 3_600_000))
  if (hours < 1) return "less than an hour"
  if (hours < 48) return hours === 1 ? "1 hour" : `${hours} hours`
  return `${Math.floor(hours / 24)} days`
}
