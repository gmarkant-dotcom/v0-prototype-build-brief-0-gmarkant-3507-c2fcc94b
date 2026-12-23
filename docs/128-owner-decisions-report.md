# Migration 128 and the owner's decisions of 2026-12-22

Branch `feat/128-owner-decisions`. Migration 128 is authored and NOT applied anywhere.

## What each person sees

| | Now | Commit |
|---|---|---|
| A. Payment received | The vendor has "Confirm receipt" and "Take back" on each payment. The agency sees "Vendor confirmed receipt" and the date beside its own status, and both facts when they disagree. The agency's record never changes. | `aedbe43` |
| B. Status override | The agency's Override form saves. The form offers only the four allowed budget values and says beside the notes box that the vendor can read them. The vendor sees "Set by the agency". | `a0f69ca` |
| C. Former vendor | Adding or inviting them sends a new invitation on the same row. They are back when they accept. Spreadsheet and email scan skip them and say why. Removed contacts has "Invite again". | `f5b8f1b` |
| D. Contact form | The message and company name are stored. If the email fails but the row is saved, the person is told it was received. | `bb64eaf` |
| E. Cancelled | "Cancelled" is on the project edit screen, with a confirmation. The project leaves active counts and appears under Cancelled. An awarded vendor sees "Project cancelled". | `bd94eee` |
| F. Bids received | Counts every bid received in the month, whatever its status now. | `b2a4e03` |
| G. Recent projects | The name takes up to two lines, with the labels below it and the full name on hover. The bell is back inside the sidebar. | `bc7a01c`, and the commit "the notification bell stays inside the agency sidebar" |

A, B and the storing part of D, and cancelling in E, start working when 128 is applied. Until then the
vendor has no receipt button, the Override form and Cancelled answer "not switched on yet", and the
contact form works as it does today.

## Release order

**The code first, then the migration.** The code works before and after 128. The other order gains nothing:
the new columns and the receipts table would stay empty until the code arrives.

Rolling back: run the down file first, then the old code. It refuses while any payment confirmation,
contact message or company name, cancelled project or agency status exists.

## The database

- `128_owner_decisions.sql`, `128_owner_decisions_down.sql`, `128_preapply_test.sql`.
- Pre-apply test: 97 assertions, 97 PASS in the lab, 0 FAIL, 0 INCONCLUSIVE. It leaves nothing behind.
- Public policies: 163 before, 164 after (two added, one dropped).
- Proved in the lab: apply, a second apply that changes nothing, seven kinds of drift refused, the down
  file refusing for each kind of stored data, the down file restoring the structure, apply after down.
- The test borrows five existing user profiles that have an email. With fewer it says so and does not
  say SAFE.

## Where the code disagreed with the brief

- **A.** The old Confirm Receipt button could never appear: it waited for a status the table does not
  allow. The vendor's pages also looked for `payment_received` while the agency writes `paid`, so paid
  milestones showed as pending or overdue and "Paid to date" was 0. Fixed.
- **B.** The unused route is now the one the form uses, so there is one way to save a status.
- **C.** Three more paths mattered. The email scan called former vendors "Already in pool". A removed
  contact who had an account by now was put back without an invitation by the bulk ways of adding; they are
  now skipped. A removed contact with awarded work became active on sign-up; now only the account is linked.
- **F.** The status was not the cause. `submitted_at` is written for guest-link bids only, so bids from
  vendors with an account were never counted. The date now comes from the first submitted version.
- **G.** The bell and the title did touch: the sidebar logo was wider than its row and pushed the bell out,
  at every window width. The logo now has the size the vendor portal uses.
- **E.** The project limit of the plan counted every project not completed. Cancelled ones no longer count.

## Choices made for the owner

1. Confirming a payment sends nothing. A milestone the vendor confirmed cannot be deleted by the agency.
2. A payment the vendor confirmed counts as paid on the vendor's own screens only.
3. A status set by the agency emails nobody.
4. "Former vendor" means removed, and has an account or once accepted. A removed contact with neither is
   put back as before.
5. Awarding a bid to a removed vendor still makes the relationship active. It is a deliberate award, and
   leaving them removed would stop their status updates.
6. Open RFPs and unread bids of a cancelled project stay in the dashboard counts, because they are still
   open. Its alerts and review reminders go. Money totals still include it.
7. A contact message saved while its email failed is only in the database. There is no screen for it; the
   server log records an error.

## Smoke on staging, before 128

Run `scn20261223f0de60`, port 3200, email captured, AI stubbed: 99 PASS, 0 FAIL, 7 NOT RUN.

- Three need 128 and first prove the code is safe without it: `awarded.payment-received`,
  `delivery.agency-can-override`, `delivery.cancel-project`.
- Four need a staging file store, as before: `onboarding.outsiders-cannot-download`,
  `onboarding.outsiders-cannot-delete`, `onboarding.forged-row-cannot-read-file`,
  `onboarding.forged-row-cannot-delete-file`.

`delivery.former-vendor-reinvited` passed for both forms. The known override failure is now a normal check.

The run was cleaned by its id: every removed row was its own, 82 other rows on staging are unchanged.

### In a browser (Chrome, same run)

- At 1100 pixels the project name is whole and the bell and its badge stay inside the sidebar: PASS (new test).
- The cancel confirmation appears, names open RFPs only when there are some, and "Keep project" saves
  nothing: PASS (new test; the open RFP was a simulated answer to the page's read).
- Every agency page and the client name tag: PASS.
- Every vendor page: FAILED twice on the test's 90 second limit, then PASS with a 240 second limit, with no
  console errors and no 5xx. Three vendor pages never go quiet, so the test waits 15 seconds on each. The
  reads involved are the same on `main`; `main` itself was not run. The test's limit was left as it is.
- The award made in the browser was not run: it needs a run that stops at the bids stage.

## Live checks after applying 128

1. Run `128_preapply_test.sql`. Its first line must read SAFE TO APPLY 128. Then run `128_owner_decisions.sql`.
2. On staging run `pnpm scenario:smoke`. The three checks above must now PASS.
3. As a vendor, confirm a payment, reload, and take it back. As the agency, look at the same payment.
4. As the agency, override a status on Delivery Performance. As the vendor, look for "Set by the agency".
5. Cancel a test project, find it under Cancelled, and set it back to Active.
6. Send the contact form and find the message in `contact_submissions`.

## Not tested

- The application against a database that has 128. The SQL was proved in the lab and the code was read and
  unit tested against it, but no server has run with both.
- The email scan import with a real mailbox.
- A real contact form submission to staging.
- Commit `aedbe43` alone does not type check: it holds two files that belong to `a0f69ca`. The branch does.
