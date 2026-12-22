# Step numbers and known bugs, 2026-12-22

Branch `fix/numbers-and-bugs`. Status when written: not pushed, not merged.

**PARTLY READY.** The step numbers, ten of the twelve bugs and the document updates are done. Bugs 1 and
12 are real but need a migration, so they were not changed. The branch can be released without them.

## What changed

| Item | Real? | What a user saw before | What they see now | Commit |
|---|---|---|---|---|
| Part 1, step numbers | Yes | No number on Budgeting, Bid Management and Delivery Performance | 02, 04 and 06, from the shared list, in the same style as the other three | 58bf393 |
| 1. "Payment received" | Yes, needs a migration | The vendor's screen says received until the page is reloaded. Nothing is saved | No change | none |
| 2. Error on project creation | Yes | Nothing. The server log gained an error for every project | No error. The activity entry was always saved | 78c4d3f |
| 3. Vendor message 403 | Yes | No screen uses this route, so nobody saw it. It refused every vendor who named no assignment, and people in two vendor companies | A vendor on the project is allowed. Others are still refused | 67eba30 |
| 4. Shared documents | Yes | An awarded vendor was refused a document shared with all vendors | It opens for a vendor awarded on that document's project. Every other refusal stays | 7059f79 |
| 5. Assignment statuses | Yes | No screen uses these writes. An award through the route did not change the project's status | An award sets the project to active. An invitation leaves the status alone | e840855 |
| 6. Cancelled shown as on hold | Yes | Cancelled projects were listed under On Hold | They have their own Cancelled heading. Paused projects now show as on hold; they showed as onboarding | fc9cd6f |
| 7. Editing changed the status | Yes | Saving any edit turned paused into on hold, and cancelled into draft | The stored status is shown and is saved only if the user picks another | 9fa8d56 |
| 8. Any status accepted | Yes | "Update failed" | A plain message naming the allowed choices | 96f93f4 |
| 9. Adding back a removed contact | Yes, in all three ways of adding | "Added", but still removed | The contact comes back. A former vendor stays removed and the screen says so (decision 3) | de9e474 |
| 10. Contact form | Yes | "Message sent" even when nothing was sent or saved | An error saying it was not sent, with everything typed still in the form | 061ac3f |
| 11. Organization id check | Partly | Partners who joined after migration 079 looked like strangers in discovery, with no email shown | They are recognised. The check passes | 54e0f4c |
| 12. Agency status overrides | Confirmed: they never save | A raw database error in the form | No change | none |
| Part 3, documents | Not a bug | 124 and 125 said "not applied" | 122 to 127 applied on 2026-12-22. Next number 128 | 4f82b0b |

Notes:

- **Item 1.** `payment_milestones` has `status` and `paid_at`, but vendors may only read the table. The
  update matches no rows and the error is ignored (`app/partner/projects/page.tsx`,
  `handleConfirmPayment`).
- **Item 8.** The database's own list of project statuses is not in the repository. The route accepts
  draft, onboarding, active, on hold, completed, paused and cancelled. If the database refuses one of
  these, the user gets the same plain message.
- **Item 10.** Success now means the email was accepted for delivery. `contact_submissions` has no column
  for the message or the company name, so a saved row alone would lose them.
- **Item 11.** The line the check named was a false alarm. The ids feeding it were a real defect, now
  fixed. The line has an exception in the check, limited to that line, with the reason.
- **Item 12.** Two causes: no database rule lets an agency add a row to `partner_status_updates`, and both
  writers send a budget status of `on_track`, which the table refuses. Fixing only the second changes
  nothing.

## Decisions for the owner

1. **"Payment received" (item 1).**
   A: a rule in migration 128 that lets a vendor mark its own milestone received and change nothing else.
   B: a server route using the service role that checks the vendor first; no migration.
   C: hide the button until then.
   **Recommended: A, and C if 128 is more than a few days away**, because the button misleads vendors.
   Also decide whether a vendor's confirmation should set the paid date. Recommended: no, store it apart
   from the agency's own record of payment.
2. **Status overrides (item 12).** Allow the paid lead agency to add override rows in migration 128, and
   send `on_budget` in the same release. **Recommended: yes, together with decision 1.**
3. **Adding back a former vendor (item 9).** Someone with an account, or who once accepted, is not brought
   back. **Recommended: let adding them send a new invitation they must accept**, never straight to active.
4. **Project statuses (item 8).** Run this read-only query and compare it with the list above:
   `SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.projects'::regclass AND contype = 'c';`
   **Recommended: run it before release.** Paste the result into `LIGAMENT_CONTEXT.md`.
5. **Contact form storage (item 10).** Add message and company columns in migration 128, so a failed email
   still leaves a full record. **Recommended: yes.**

Also found, not changed: a Lightning request for proposal sent to a removed contact records the
invitation but leaves the contact removed. The email scan compares people with organizations when it
decides who is already in the pool, so some existing vendors may lack that label; importing them again
does not duplicate them.

## Live checks after release

1. Open Budgeting, Bid Management and Delivery Performance. The headers show 02, 04 and 06.
2. Create a project. The server log has no milestone error for it.
3. As an awarded vendor, open a document shared with all vendors. It opens. As a vendor who is invited but
   not awarded, try the same document's address. It is refused.
4. Find a cancelled project in the project switcher. It is under Cancelled.
5. Edit the name of a paused and of a cancelled project, save, and reload. The status is unchanged.
6. Change a project to each of the five statuses and save. Each one saves.
7. Remove a contact who never had an account, then add them again. They return, under Invited if they were
   invited before and otherwise under Discovered.
8. Add a removed former vendor again. The screen says they cannot be added back here.
9. Send one message from the contact page. It arrives in the hello inbox.
10. In discovery, find an active partner who joined recently. They show as a partner, with their email.

## Checks run

- All 26 test files in the repository pass. Five are new.
- `pnpm build` passes, then `pnpm exec tsc --noEmit` passes. No page needed extra environment settings.
- The three check scripts pass, including the organization id check that was failing.
- Lint reports three errors in two touched files, all on lines this branch did not change.

## Not tested

- Nothing was run against a database, in a browser, or with a real email. Database rules were read from
  the repository, not from production.
- The email scan and import changes have no test of their own; they use the same tested rule as the
  other two ways of adding a contact.
- The total of 163 public policies after 124 and 125 is worked out from the files, not measured.

## Commands refused during the run

- Reading the saved database structure outside the repository. It was left alone.
- Several combined shell commands, and calling the type checker directly. The same checks were run in
  their permitted forms.
