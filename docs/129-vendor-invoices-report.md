# Vendor invoices (migration 129): report of 2026-12-23

**READY to deploy the code, then apply 129.** Everything asked for is built, and every check that can run
without 129 on staging passes. 15 staging checks wait for 129. They pass in the local lab, against the real
routes and a copy of the production structure.

Branch `feat/129-vendor-invoices`. Not pushed, not merged. 129 is not applied anywhere.

## What a vendor sees

1. "Invoices" is at the top of Delivery & Projects (where the Payments menu item leads), on each awarded
   project's page, and in the project panel's payments tab.
2. **Send an invoice** asks for one file (PDF, JPEG, PNG, WebP or GIF, up to 4 MB), the amount in US dollars,
   the invoice number and date, and optionally a payment milestone and a note.
3. The invoice shows **Waiting for review**, with **Withdraw**.
4. The agency answers. **Accepted** adds "This does not mean it has been paid". **Returned** shows the
   reason and **Send a corrected invoice**, already filled in except for the file.
5. Every invoice and its file stay visible after the relationship ends.
6. Until 129 is applied: "Sending invoices is not switched on yet."

## What an agency sees

1. Everyone at the agency gets one email and one in-app notification. The dashboard's "Needs your attention"
   shows, for example, "2 vendor invoices waiting for review on [project]".
2. The project's budget shows a banner with the number and sum waiting: "Not in any total until accepted."
3. The Documents tab lists each invoice with the vendor's claim, the file and any warnings.
4. **Read with AI** (artificial intelligence), only when clicked, suggests a category and line and says plainly
   where the file differs from what the vendor typed.
5. **Accept** asks for a category, optionally a line, and a tick to confirm the exact amount. **Return** asks for
   a reason the vendor reads.
6. Accepting adds one ledger entry. A pending milestone becomes "Invoiced".

## The eleven rules

| Rule | How it is met | Enforced in |
|---|---|---|
| 1. Nothing counts before acceptance | No ledger entry exists before it. A new trigger stops every other path from counting a vendor's file. Waiting money is shown apart | Database; screen for the sum |
| 2. One file and typed details | The feeder's own types, limit and content check; amount, number and date checked twice | Server (file), database (values) |
| 3. AI only on a click | Agency only, counted once against the allowance, answer stored apart from the claim, cannot accept | Server; database keeps the reading private |
| 4. Accept or return | One transaction under a row lock makes one accepted entry with who and when. A second acceptance returns the first | Database |
| 5. Withdraw and correct | Withdraw only while waiting; one linked correction per return; the claim cannot change | Database |
| 6. Milestone | Only pending to invoiced. Never paid, never backwards | Database |
| 7. Warnings, and the vendor's side | Same file, same number, over the award: warned, never blocked. No vendor access to readings, ledger or category | Server (warnings), database (privacy) |
| 8. Who may send | A member of the awarded vendor, whatever became of the partnership or project | Database |
| 9. Who may see | The vendor always sees its own. Every member of the lead agency sees all; the budget screens need the paid plan, as today | Database, server |
| 10. Telling people | Each person at the other company once, never the person who acted, opt-out respected. Feed lines carry no amount | Server; database empties the feed detail |
| 11. US dollars | Another currency on the file is flagged once the AI has read it | Server, screen |

If the row is refused after the file was stored, the file is removed.

## Cleanups

- **A.** The homepage shows the six real steps from `lib/agency-workflow-steps.ts`. The feature cards above them
  had the same old numbers, so they use the list too: Creative Analysis and Budgeting gained a card, with the
  wording the app's menu already uses, and Vendor Pool is now an unnumbered card across the top.
- **B.** 128 is marked applied to production and staging on 2026-12-23. 129 is authored. Next free number: 130.
- **C.** Messages, agreements and assignment updates now email everyone at the other company once. No screen
  calls the messages or agreements routes. They were fixed, not removed, because a test covers one of them.
  A new staging check proves all five emails.

## Release order

1. **Deploy the code.** It works before and after 129.
2. Run P1 and P2 from the header of `129_vendor_invoices.sql`. P2 should say 164.
3. Run `129_preapply_test.sql`. The first line must read SAFE TO APPLY 129.
4. Dry run with ROLLBACK, then apply (`COMMIT;` is on line 1119), then V1 to V4. Staging first.
5. Rerun the smoke test on staging, so the 15 waiting checks run, before applying to production.

To go back: the down file first, then the old code. It refuses while invoices exist. With its override it
deletes invoices, readings and invoice notifications, and keeps ledger entries, documents and milestones.

## Results

- **Pre-apply test:** 142 assertions, 142 passed in the lab, none inconclusive.
- **Public policies:** 164 before, 169 after.
- **Lab:** apply, re-apply, nine kinds of drift refused, down restores the structure exactly and refuses to lose
  invoices. The 16 invoice checks and 13 more pass through the real route code.
- **Staging smoke, before the new checks:** 106 passed, 0 failed, 0 not run. The four file checks ran and passed.
- **Staging smoke, final code:** 108 passed, 0 failed, 15 not run, all because 129 is not there:
  `invoice.submit`, `bad-input`, `vendor-side-only`, `file-is-private`, `attack-submit`, `attack-database`,
  `withdraw`, `return-and-correct`, `warnings`, `ai-never-decides`, `accept-once`, `void-afterwards`, `opted-out`,
  `after-the-relationship`, `closed-project`.
- **One failure on the way:** `delivery.company-wide-mail`, the new check for cleanup C, first failed because it
  created a project without a client profile. The check was corrected and the full smoke rerun.
- **Final checks:** all 36 test files, the three check scripts, `pnpm build` and `pnpm exec tsc --noEmit` pass.
- **Staging:** my four runs are cleaned, each with its proof. No other run was touched. The server is stopped.

## Choices made for the owner

1. The agency confirms exactly the claimed amount. If it is wrong, it returns the invoice.
2. **Voiding the entry later:** the invoice stays Accepted for the vendor, who is not told. The agency sees that
   it no longer counts. The milestone does not go back, and accepting again makes no second entry.
3. A withdrawn invoice is followed by a new one; only a returned one is "corrected". Withdrawing emails nobody.
4. The agency is also warned when its own team already uploaded the same file.
5. At most 50 invoices per vendor and project can wait at once. The AI reads an invoice successfully once, with
   five attempts at most.
6. In-app notifications are written with the server's key, so people are reached after a relationship ends.

## Where the code differed from the brief

- The vendor's Payments page only redirects to Delivery & Projects, so the list is there.
- `CLAUDE.md` names a `formatDate()` in `lib/utils.ts`. It does not exist; the existing date helpers are used.

## Known limits

- A vendor who calls the database directly, not through the app, can record an invoice with no file behind it.
  The agency cannot accept it, because accepting checks the file first.
- Such a vendor can also read the account id of the person who decided on its invoice. The app does not show it.
- Seen, not changed: the vendor's top menu is wider than a 1280-pixel window, and a background shape makes the
  homepage scroll sideways at tablet width. Both were there before.

## Live checks after 129

1. As a vendor with awarded work, send an invoice for a pending milestone. It says Waiting for review.
2. As the agency, see the email, the dashboard line and the banner. Actual has not changed.
3. Click Read with AI. Check the suggestion, and that the claim is unchanged.
4. Return it with a reason. As the vendor, read the reason and send a corrected invoice.
5. Accept it. Actual rises once, the milestone says Invoiced, and the vendor gets one email.
6. Send another invoice, withdraw it, and check that the agency can no longer accept it.
7. Open the file as the vendor and as an agency colleague. It must not open in a signed-out window.

## Not tested

- 129 on a real Supabase database, and so sending or accepting through the real browser screens. The filled
  screens were viewed with stand-in answers; the "not switched on yet" screens were real.
- Two database connections accepting at the same instant. The lab has one connection; the row lock was proved
  with repeated and parallel requests.
- A real AI model reading a real invoice, and real email delivery.
