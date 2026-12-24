# Migration 131 and the code around it: confidentiality

Branch `feat/131-confidentiality`, written 2026-12-24, not pushed. Migration 131 is **not applied anywhere**. It was run only in a local copy of the production structure.

## Release order

1. Release this branch's code. It works before and after 131. The code that is live today does **not** work after 131.
2. Follow the APPLY SEQUENCE in the header of `supabase/migrations/131_confidentiality.sql`: P1 to P5, the pre-apply test, a dry run, the real run, V1 to V5. Staging first, then production.
3. To go back: take 131 down first, then the code. 131 goes down before 128, 129 or 130.

The pre-apply test's first line must start with `SAFE TO APPLY 131`. It makes 108 assertions. On a database without the photo bucket it says 107 passed and 1 was not needed.

## What each part does

| Item | Before | Now | Enforced by |
|---|---|---|---|
| 1. Private company details | A vendor, even one that had not accepted, read the agency's tax number, legal address, rates, terms, notification choices and administrator flag, and the reverse | Legal details have their own table: the company's members, and a counterpart while the partnership is active. Rates, terms and credentials: colleagues and active counterparts only, and a counterpart gets only its own rate card. Notification choices and flags: only the person | Database |
| 2. Old private columns | A vendor could read `partnership_notes` when it held a value | Nothing but two pre-migration fallbacks reads them. 131 refuses to run while they hold anything, and the last open one refuses new values | Database |
| 3. Notes | The vendor read the agency's notes on payments and assignments | Agency only, in two private tables. The field says "Private note (the vendor does not see it)" | Database, server, screen |
| 4. Confirmed payments | The agency could change or delete a confirmed payment | Amount and currency are recorded. Amount, currency, vendor, project and deletion are refused until the vendor undoes its confirmation | Database and server |
| 5. Money history | An amount changed without a trace | Append-only history, shown in a History tab on the project's budget | Database, screen |
| 6. Opened files | No record | Append-only record: person, company, file name, kind, time. No content and no address | Server writes, database protects |
| 7. AI allowance | A customer could edit its count and plan. Many features were not counted | Read-only for customers. 21 routes that ask a model are counted before the call, and a failed call is given back | Database and server |
| 8. Invitations | No limit | 100 per company per day (UTC), all or none | Database and server |
| 9. Unpaid accounts | Could write projects, clients, library documents and guest links | Refused. Reading its own records still works | Database |
| 10. Crossed references | A row could point at another company's row | 19 columns on 16 tables refuse it | Database |
| 11. Photo storage | Any type, any size | JPEG, PNG, WebP and GIF, at most 5 MB | Database. The server was already stricter (4 MB) |
| 12. Two-step sign-in | The database ignored the second step | A person with a verified factor who has not entered the code reads and changes nothing | Database |
| 13. Contact messages | No mark | "Handled by ... on ...", administrators only | Database, server, screen |

## Attack test: `scripts/isolation`

`node scripts/isolation/run.mjs` tries every kind of person against every table and compares the result with `expected.txt` (720 lines, 68 tables). Any difference fails. It needs the PGlite engine, which is not in `package.json`: run `pnpm add -D @electric-sql/pglite@0.6.4`, or pass `--engine=<folder>`. `--up-to=130` prints the state before 131, and `--write` records a change that was meant.

## Crossed references left open

* Labels of who did something, never followed to a secret: `org_invitations.invited_by` and `accepted_by`, `organization_legal_details.updated_by`, `partnerships.nda_confirmed_by` and `msa_confirmed_by`, `rfp_records.created_by`, `vendor_invoice_readings.requested_by`, `rfp_magic_tokens.domain_match_profile_id`.
* Naming another company is the purpose of the column: `agency_partner_invitations.vendor_org_id`, `milestone_events.vendor_org_id`, `partner_rfp_responses.vendor_org_id`, `partner_vouches.vendor_org_id`.
* Reported by the test, but another rule stops them. The test sees that rule's "already exists" error first: `budget_category_merges.*`, `delivery_review_private.org_id`, `partner_rfp_response_private.lead_org_id`, `vendor_invoice_readings.category_id` and `budget_line_id`.

## Choices made for the owner

1. Notes were made private, not labelled.
2. A confirmed payment's title, date and status can still change.
3. Old confirmations show "not recorded" when the payment was touched after it was confirmed.
4. The history of a deleted project stays in the database with the project's name, but no screen shows it. It goes only when the whole company goes.
5. AI features that nobody counted are counted in `other_ai_calls` and limit nothing. The mailbox scan still uses one analysis although it asks no model, and a bid summary still counts as one although it asks twice.
6. A request sent to a vendor that already works with the agency is not an invitation and is not counted.
7. If a file opening cannot be recorded, the file still opens and the error is reported.
8. The email address and meeting link of a counterpart whose partnership is not active stay readable, as today.
9. After 131, a new table or profile column is closed until a migration opens it.
10. Without the server key, AI calls and invitations are not counted, and the log says so.

## Not tested

* No screen was looked at in a browser.
* The app was never run against a database that has 131: only a local copy without the app's interface has it. The code paths for "after 131" are covered by unit tests with a stand-in client and by SQL.
* The invitation limit and the AI count were not tried with requests that truly run at the same time. The local engine has one connection. Both are single UPDATE statements.
* `pnpm lint` was refused by the permission rules of the session.
