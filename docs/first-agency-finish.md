# First agency, finished on top of vendor invoices: report

**READY TO RELEASE.** Every check passes on the final code (`ec733e6`), and the release needs no migration. No real
email was sent, so do live checks 1 to 3 the same evening.

Branch `fix/first-agency`, 2026-12-24. It contains all of `origin/main` as last fetched (`ee68816`, vendor invoices). Nothing was pushed,
and there is no migration. Everything ran on staging with fictional data. No real email was sent, and no AI
model was called.

## 1. The merge (`d125228`)

**Conflicts, settled by hand**

| File | Main wanted | First-agency wanted | Now |
| --- | --- | --- | --- |
| `app/page.tsx` | the six real workflow steps | plain words, only what the product does | main's six steps, first-agency words |
| `api/projects/[id]/messages/route.ts` | email everybody at the other company | the same, signed with the company's name | both |
| `api/projects/[id]/assignments/route.ts` | the same correction | the same correction, other words | one correction, first-agency words |
| `api/projects/[id]/agreements/[agreementId]/route.ts` | a new structure, email to everybody | names looked up by company | main's structure, names by company |
| `scripts/check-org-id-reads.mjs` | a list of known exceptions | an empty list | empty, the stricter one |

**Merged by themselves, each read whole**

| File | From main | From first-agency | Now |
| --- | --- | --- | --- |
| budgeting page | a link can open a tab; a banner for waiting invoices | fits a phone | both |
| agency dashboard, page and route | waiting invoices | six first steps, company names | both |
| vendor projects, list and one project | the invoice panel | plain words, company names, phone width | both |
| `documents-tab.tsx` | the vendor invoices panel | field names for screen readers | both |
| `ledger-tab.tsx` | a vendor's invoice is not offered as a document for a second entry | field names for screen readers | both |
| `lib/activity-feed.ts` | four lines about invoices | plain words | both |
| `lib/capabilities.ts` | who may send, accept and return an invoice | refusals in plain words | both |
| `lib/notifications.ts` | invoice notices; the person who acted is not told | whether an email went with a notice | both |
| `scenario.ts`, `trace.ts`, `docs/scenario-tool.md` | invoice checks and tables | new groups and tables | both |

No conflict marker is left.

## 2. What was done

| Point | State | Before | Now | Proof | Commit |
| --- | --- | --- | --- | --- | --- |
| 1a names | done | invoice emails and lists looked some names up by person | by company | group `invoice` | `0cae8c0` |
| 1b files | done | invoices had their own file rules | the shared rules and words. Opens for its vendor and that project's agency only, in all four states | `invoice.file-is-private`, `invoice.file-kinds` | `0cae8c0` |
| 1c emails | done | amount and return reason were in the email | company, project and one button that opens the invoices | group `invoice` | `0cae8c0` |
| 1d errors, clicks | done | two clicks could send twice | one invoice; plain errors; empty pages say what is next | `invoice.two-clicks`, photographs | `0cae8c0` |
| 1e words | done | older names | the names in the first report's table | read on screen | `0cae8c0` |
| 1f menu | done | "Payments" opened Projects | "Invoices & Payments", a page with both | browser test, photographs | `534e196` |
| 1g public pages | done | no mention of vendor invoices | home, pricing and questions mention sending, accepting and returning | read line by line | `9f591e1` |
| 2.1 injection | done | **not a fault:** the name was already escaped | the page also refuses to run any script | `plain-page.test.ts` | `57c72f6` |
| 2.2 file types | done | a real file with an odd ending was refused after the upload | one decision in both places, before sending; a permitted file is never deleted | `files.what-it-is` | `6bcc87d` |
| 2.3 two-step | done | a password alone was enough | pages lead to the code page and back; 171 routes refuse | `access.two-step`, real factor | `8ff82d4` |
| 2.4 password reset | done | worked in one browser only | both kinds of link work; opening one uses nothing up | `access.new-password`, 19 unit checks, 8 browser tests | `5ed66fd` |
| 2.5 caught errors | done | server log only | reported with label, route and code, once a minute at most | `report-caught.test.ts` | `d7e28b9` |
| 3.1 guest link | done | 72 hours | until the bid date, 72 hours to 90 days; every text says the true time | `guest.link-time`, 16 unit checks | `9f591e1` |
| 3.2 copies | done | bids and decisions copied to Ligament | none | the stranger scenario fails on any copy | `6376d92` |
| 3.3 completed project | done | left the plan limit already, but not the dashboards and lists | one rule everywhere; reopening counts it again | `delivery.complete-project` | `08ad55e` |
| 3.4 colleagues | done | | no screen offers or promises it; nothing to change | code read | none |
| 3.5 plan gap | nothing to do | | | | |
| 4 Open RFPs | done | projects for an agency, decided requests for a vendor | open requests only; decided ones are in My Bids, History | `awarded.open-rfps-count`, `side.never-opened`, browser test | `3baa804`, `744db87` |
| 4 guest-link form | done | asked for project and client again | both filled in; typed text is kept | browser test | `6d32f6f` |
| 4 new profile | done | "Video Production", "Production Company", "Solo" | "Choose one" | browser test | `475eeb5` |
| 4 words | done | "Release budget...", "Client hidden", "Partnership context" | "Show this part's budget to its vendors", "Client name hidden from vendors", "Notes for each agency" | browser test, photographs | `c7030c8`, `ab30e10` |
| 4 never opened | done | nobody told them | one email and one notice, once | `side.never-opened`, 10 unit checks | `9b69fd3` |

**Where the code disagreed with the brief**

- 2.1: `page()` already escaped its title and heading. No other hand-built page or email was open to it.
- 3.1: a request without a bid date hardly exists. The form sets one two weeks ahead, so the 72-hour rule is a
  floor. No screen changes a bid date: the agency sends the request again, and the link already sent follows.
- 3.3: the plan limit already left completed projects out. The other counts did not.
- "Partnership context" is read by no agency page at all. It now says so. Showing it would be a new feature.
- The first report said all guards pass. One of them, run in its strict mode, did not. It does now (`8b9138b`).

## 3. Totals

| Check, on `ec733e6` | Result |
| --- | --- |
| Full smoke, with invoices, files, guest, mail and access (`scn202612240e94f3`) | 166 passed, 0 failed, 0 not run |
| Stranger, with an invoice sent and accepted (`scn2026122488dda7`) | 22 passed, 0 failed, 0 not run, 1 for information |
| Test files | 59 of 59 |
| `scripts/check-*.mjs`, strict mode where there is one | 6 of 6 |
| `pnpm build`, `tsc --noEmit` | pass |
| Browser: sign-up 8, portals 10, plus signing in | pass, on the code before two last small changes: a phone layout and one label removed |

Each long run had a fresh server. The one line for information is the colleague: a member may still reopen a closed
project and change a payment, which is why invitations stay off.

**Failures on the way, all settled**

- Stranger, first run with the "never opened" step: 19 passed, 3 failed. The new step gave work to a vendor whom later steps
  treat as somebody without work. The step now uses a vendor who has work. No check was loosened.
- Browser: one test looked for a won bid under "Open RFPs". It now looks in My Bids, History.
- One test file: I had added a "Project completed" label for vendors against an existing rule. The label is gone.
- Invoice group, first run: 3 failures in my own new checks, corrected.

## 4. What you do by hand, in order

1. Release this branch the usual way. No migration goes with it.
2. In Supabase, paste the "Reset password" template. The exact text, how to try it and how to go back are in
   `docs/supabase-email-templates.md`. Try it on your own account before going on.
3. Then paste "Confirm sign-up" from the same file. Leave "Change email address" alone.
4. Read three drafts again. `docs/privacy-page-changes.md` and `docs/first-agency-welcome.md` have the new guest-link
   time; `docs/data-removal.md` no longer speaks of copies.
5. Put these in the next migration: two-step sign-in for direct access to the database, the plan gap, and invoice
   files above 4 MB if you want them.
   The number 130 is taken, so the next one is 131.
6. Check whether production has migration 130 (partnerships need a paid lead agency). It was on main before this
   branch, marked "authored, not applied". Staging already behaves as if it has it, so my checks ran with that
   rule in place. I found nothing in this branch that needs it.

## 5. Live checks, most important first

1. Sign in with your own two-step account. You are asked for the code, then land where you were going. Without the
   code, no page opens.
2. Sign in as somebody without two-step. Nothing is different.
3. Ask for a new password, open the email on a phone, and use it.
4. As a vendor, send an invoice. As the agency, open it from the email, accept it, and see it in the budget.
5. Send yourself a guest link with a bid date two weeks away. The email and the page name that date.
6. Award a bid that somebody else was asked for and never opened. They get one email. You get no copy.
7. Upload a photograph whose ending is wrong, for example a JPEG called `.png`, to a bid.
8. Look at the error reports the next day. If they are noisy, see section 6.

## 6. Choices made, and how to reverse each

| Choice | To reverse |
| --- | --- |
| Invoice files stay at 4 MB, because the database refuses more | a migration, then the `invoice` limit in `lib/upload-rules.ts` |
| Invoice emails leave out the amount and the return reason | `lib/server/invoices/notify.ts` |
| A caught error is reported even when only a side effect failed, such as a notice | revert `d7e28b9` |
| Whoever never opened a request has it closed as "not selected" when the work is awarded, so they can no longer bid | revert `9b69fd3` |
| Whoever opened a request and did not bid is not told: they may be writing a bid | the filter in `lib/server/unopened-requests.ts` |
| A guest link nobody opened gets no such email: nothing records whether it was opened | needs a migration |
| Decided requests leave the vendor's "Open RFPs" page | revert `3baa804` and `744db87` |
| The guest-link form does not fill in the project's description, which is your own note | the "Use Selected Project" button still does |
| Links sent before the release keep their 72 hours until sent again | send again |
| The guest-link time and the invoice sentences on the public pages are in one commit | `9f591e1` |

## 7. Not tested, and least sure of

**Not tested**

- The Supabase templates as Supabase sends them, and any real email.
- Today's password link in a real inbox: only with the sign-in service's answers made up.
- Two-step by telephone message: the code page handles authenticator apps only.
- Anything with a real AI model, and the production database.

**Least sure of**

- How many reports 2.5 sends on a normal day. About 35 "service not configured" answers log nothing and stay unseen.
- Two-step protects the site, not direct access to the database with the same session. The next migration does that.
- On the vendor profile, "Company Type" is not saved anywhere, and team size and year are kept only in that browser.
  This was so before, and I left it.
- An agency's "Open RFPs" leaves out guest links, and still counts a request that is awarded while somebody who opened it has not
  answered.
