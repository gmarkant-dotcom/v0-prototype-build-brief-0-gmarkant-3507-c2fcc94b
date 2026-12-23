/**
 * THE LEAD AGENCY WORKFLOW: SIX STEPS, IN ORDER. THE ONLY PLACE THE ORDER IS WRITTEN DOWN.
 *
 * The sidebar (components/agency-layout.tsx) and the "NN / 06" page headers
 * (components/stage-header.tsx) both read this list. A step's number is its position here, so
 * moving a step renumbers every place at once. Do not write a step number by hand anywhere else.
 *
 * The order is a suggested path, not a gate. Creative Analysis is optional: nothing checks that it
 * was done before Budgeting or any later step.
 *
 * The vendor portal has its own four steps (components/partner-layout.tsx) and does not use this.
 */
const STEPS = [
  {
    key: "creative-analysis",
    menuLabel: "Creative Analysis",
    href: "/agency/brief",
    tooltip: "Optional. Analyze a client brief for timeline, budget signals, comparable campaigns and director recommendations",
  },
  {
    key: "budgeting",
    menuLabel: "Budgeting",
    href: "/agency/budgeting",
    tooltip: "Build and track each project's budget: estimates, actuals, fee versus cost and margin.",
  },
  {
    key: "rfp-broadcast",
    menuLabel: "RFP Broadcast",
    href: "/agency",
    tooltip: "Turn a client brief into a request for proposal (RFP), and send it to vendors in your pool or to anyone by guest link",
  },
  {
    key: "bid-management",
    menuLabel: "Bid Management",
    href: "/agency/bids",
    tooltip: "Compare, evaluate, and score vendor bids with AI-powered analysis and side-by-side cost breakdowns",
  },
  {
    key: "onboarding",
    menuLabel: "Onboarding",
    href: "/agency/onboarding",
    tooltip: "Send kickoff packages and track vendor onboarding across active projects",
  },
  {
    key: "delivery-performance",
    menuLabel: "Delivery Performance",
    href: "/agency/project",
    tooltip: "Track project delivery, evaluate vendor performance, and build institutional intelligence",
  },
] as const

export type AgencyWorkflowStepKey = (typeof STEPS)[number]["key"]

export type AgencyWorkflowStep = {
  key: AgencyWorkflowStepKey
  /** Two digits, from the position in the list: "01" to "06". */
  number: string
  menuLabel: string
  href: string
  tooltip: string
}

const twoDigits = (n: number) => String(n).padStart(2, "0")

export const AGENCY_WORKFLOW_STEPS: readonly AgencyWorkflowStep[] = STEPS.map((step, index) => ({
  ...step,
  number: twoDigits(index + 1),
}))

/** The page header marker for a step, for example "03 / 06". */
export function agencyStepMarker(key: AgencyWorkflowStepKey): string {
  const index = STEPS.findIndex((step) => step.key === key)
  return `${twoDigits(index + 1)} / ${twoDigits(STEPS.length)}`
}
