/**
 * Plain assertion test for lib/agency-workflow-steps.ts. No framework:
 *   npx -y tsx lib/agency-workflow-steps.test.ts
 */
import assert from "node:assert/strict"
import { AGENCY_WORKFLOW_STEPS, agencyStepMarker } from "./agency-workflow-steps"

// The ruled order and the unchanged URLs, written out in full on purpose.
assert.deepStrictEqual(
  AGENCY_WORKFLOW_STEPS.map((s) => `${s.number} ${s.menuLabel} ${s.href}`),
  [
    "01 Creative Analysis /agency/brief",
    "02 Budgeting /agency/budgeting",
    "03 RFP Broadcast /agency",
    "04 Bid Management /agency/bids",
    "05 Onboarding /agency/onboarding",
    "06 Delivery Performance /agency/project",
  ]
)

// A page header and the sidebar always agree.
for (const step of AGENCY_WORKFLOW_STEPS) {
  assert.equal(agencyStepMarker(step.key), `${step.number} / 06`)
}

console.log("agency-workflow-steps: all passed")
