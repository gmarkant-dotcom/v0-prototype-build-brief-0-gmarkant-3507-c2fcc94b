# Lead agency navigation: six workflow steps

Branch `fix/nav-six-steps`, 2026-12-22. No URL, permission, plan limit or migration changed. The vendor
navigation was not touched.

## What changed

- `lib/agency-workflow-steps.ts` is the one list of steps. The sidebar and the page headers read it, and
  a step's number is its position. Test: `npx -y tsx lib/agency-workflow-steps.test.ts`.
- Creative Analysis is step 01 with the same link style, tooltip and active state as the others. It was a
  sub-link of Budgeting. It stays optional.
- Budgeting still shows "Coming soon" until migration 103 answers. Once enabled it now uses the same link
  code as every other item.
- `components/stage-header.tsx` takes a step name, not a number. A page with no step shows no "/ 06".
- "Step 00" wording in the RFP builder and on `/agency/brief` now names Creative Treatment Analysis.
- Lead agency FAQ: Onboarding now comes before Delivery Performance.

There is one sidebar for all screen sizes and no collapsed version. No agency breadcrumb, dashboard link,
glossary entry or onboarding tip shows a step number.

## Page headers

| Page | Before | Now |
|------|--------|-----|
| Creative Treatment Analysis `/agency/brief` | 00 / 06 | 01 / 06 |
| Budgeting `/agency/budgeting` | none | none |
| RFP Broadcast `/agency` | 01 / 06 | 03 / 06 |
| Bid Management `/agency/bids` | none | none |
| Onboarding + Ways of Working `/agency/onboarding` | 03 / 06 | 05 / 06 |
| Delivery Performance `/agency/project` | none | none |
| Vendor Pool, Master Documents | ◈ / 06 | ◈ |
| MSA + Payments `/agency/payments` | 06 / 06 | no number |

## Open questions for the owner

1. Budgeting, Bid Management and Delivery Performance have never shown a header number. Add one?
2. The public homepage (`app/page.tsx`) still says "5 stages", 00 Vendor Pool to 04 Delivery Performance.
   Vendors read it too, and changing it needs new marketing copy, so it was left.
3. An earlier ruling had both portals share numbers. The vendor side is still 01 to 04, so RFPs are 03 for
   the agency and 01 for the vendor. Comments in the vendor files still describe the old match.
4. A project's detail page (`/agency/projects/<id>`) highlights Delivery Performance in the sidebar,
   because its address starts the same way. It did this before.

## From commit 5e5fe57

Reused: the "Step 00" wording changes. Left out: its numbering, the icons in place of numbers, the vendor
file edits and the Recent bids work.

## Checks

`pnpm exec tsc --noEmit` and `pnpm build` passed. Tests passed: agency-workflow-steps, bid-status,
rfp-vendor-text-check, open-tab. Lint reports existing problems in the touched files and no new ones. No
browser was run.
