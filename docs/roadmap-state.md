# CURRENT STATE, 2026-12-23 (read this instead of every banner below)

> **UPDATED 2026-12-23 (feat/129-vendor-invoices). THIS BANNER SUPERSEDES THE ONES BELOW.**
> **Migration 128 is applied to production and staging, on 2026-12-23 (164 public policies). Everything
> from 071 to 128 is applied except 073 and 101, which must never be. 129 (vendor invoices, phase 2 of the
> actuals feeder) is applied too, since 2026-12-24: `docs/129-vendor-invoices-report.md`. 130 is written, and
> whether production has it is not recorded. Next free number: 131.**

> **UPDATED 2026-12-22 (fix/numbers-and-bugs). SUPERSEDED BY THE BANNER ABOVE.**
> **Migrations 122, 123, 124, 125, 126 and 127 are ALL applied to production, on 2026-12-22. With them,
> everything from 071 to 127 is applied except 073 and 101, which must never be. Next free number: 128.**
> - 122: vendor write guards, pass 2. 123: the actuals feeder, phase 1. 124: the vendor write rules 122
>   left out. 125: vendor expertise. 126: vendors no longer read `projects`. 127: a document shared with
>   all vendors needs an award.
> - One row per migration, with its report: the migration log in `LIGAMENT_CONTEXT.md`.
> - Waiting for a decision, and probably migration 128: `docs/numbers-and-bugs-report.md`.

> **UPDATED 2026-11-06 (feat/actuals-feeder-p1). SUPERSEDED BY THE BANNER ABOVE.**
> **Migrations 071-121 are applied and verified (161 public policies). 122 is RESERVED for the vendor
> write pass 2. 123 (the actuals feeder, phase 1) is AUTHORED, NOT APPLIED; its pre-apply test (81
> assertions) has not been run.**
> - Phase 1 is **agency only** (scope rule 2026-11-06): upload an invoice or receipt or enter one by
>   hand; it is read into ledger entries matched to a category or line; below 0.7 waits in a review
>   queue (accept, re-categorise, reject). Vendor invoice submission (ruling 5) is phase 2.
> - 123 carries rulings 1, 2, 2b, 3, 4, 6, 7, 8; 161 policies become 164; no existing policy or grant
>   changes. The code works before 123 ("not enabled yet").
> - Report: `docs/actuals-feeder-p1-report.md`. Test script: `docs/test-script-actuals-feeder.md`.
>
> **CURRENT ORDER OF WORK:**
> 1. **122**, the vendor write pass 2 (its own branch).
> 2. **123**: merge, deploy, P1-P3, pre-apply test, dry run, apply, V1-V6, test script part B. 122 and
>    123 may apply in either order.
> 3. The owner's eleven feeder questions (report section 7); phase 2 (vendor invoices) after them.

> **UPDATED 2026-11-06 (feat/121-vendor-write-guards). SUPERSEDED BY THE BANNER ABOVE.**
> **Migrations 071-120 are applied. 121 is AUTHORED, NOT APPLIED; its pre-apply test has not been run.
> Next free number: 121 until it is applied, then 122.**
> - **121 closes V1**, which is open in production: the vendor's whole-row UPDATE on
>   `partner_rfp_responses` (079:1414-1416). It adds a vendor-session guard (deny by default; ruling
>   S1 on status) and ruling (b) on the delivery review check. 161 policies stay 161.
> - Owner rulings 2026-11-06: **S1 = B + C**, **M1 = (i)**, **Reviews = (b)**.
> - The S1 code (vendor page autosave, vendor route, guest route) ships with it and works before and
>   after 121.
> - Report: `docs/121-vendor-write-guards-report.md`. Test script: `docs/rfp-record-test-script.md`
>   part P.
>
> **CURRENT ORDER OF WORK:**
> 1. **121**: merge `main` into the branch, deploy, run the inventory query, then the pre-apply test
>    (68 assertions), the dry run and the apply.
> 2. **The actuals feeder**, migration **122 or later** (renumbered from "121 or later").

> **UPDATED 2026-10-15 (owner; recorded on feat/rfp-client-ux). THIS BANNER SUPERSEDES THE ONES BELOW.**
> **Migrations 071-120 are applied and verified. Next free number: 121.** Step C merged at `bb91c4c`;
> 120 pre-apply 29/29 PASS, dry run and rollback proven, applied (4 functions invoker and pinned, 2 guard
> triggers, 98 inbox rows and 21 tokens, 0 keys outside the allow-lists, `projectName` on 98 rows, 161
> policies unchanged). The Lightning released-budget data fix is applied (six rows; C7 now 0). **Leak #8
> is closed at the field level; free text is the remaining exposure, handled by ruling OV-A.**
> Owner rulings: F2, F3 accepted (low risk); F4 D3 covers pre-award only; F5 real (B2); F6 accepted;
> **F7 and F8 parked, do not touch.** Ruling **OV-A**: warn at send, never block (client identity while
> hidden; money and percentages always in shared text, in a line's own description only when its budget
> is not released; AI rewrite the agency may accept, edit or ignore). Browser findings: **B1** toggle off
> sends no request; **B2** free text names the client and money; **B3** the client control belongs on each
> RFP, not in a top panel. Full text: `docs/state-of-record-2026-10-12.md`, section dated 2026-10-15.
>
> **CURRENT ORDER OF WORK:**
> 1. **`feat/rfp-client-ux`** (no migration): B1 toggle fix, B3 control on each RFP group, OV-A warnings
>    at send and on sent RFPs. Report `docs/rfp-client-ux-report.md`.
> 2. **The actuals feeder**, migration 121 or later.

> **UPDATED 2026-10-15 (feat/rfp-record-c). THIS BANNER SUPERSEDES THE ONES BELOW.** Step C code and
> **120** (the vendor copy scrub and its guard) are authored on `feat/rfp-record-c`; **120 is NOT
> applied**. Next free number: **120** until it is applied, then **121**. Report:
> `docs/rfp-record-c-report.md`; test script parts I-L in `docs/rfp-record-test-script.md`.
>
> **CURRENT ORDER OF WORK:**
> 1. **Step C + 120** (`feat/rfp-record-c`): deploy the code (it works before and after 120), run
>    `supabase/sql-checks/120-key-inventory.sql`, then 120's pre-apply test, dry run, apply. Owner
>    decisions F1-F4 in the report (budget on rows step A wrote, the token in `scope_item_id`, old
>    notifications carrying `magicToken`, the post-award client name).
> 2. **The actuals feeder**, migration 121 or later.

> **UPDATED 2026-10-14 (owner; recorded 2026-10-15 on feat/rfp-record-c). THIS BANNER SUPERSEDES THE
> ONES BELOW.** **119 is applied and verified (2026-10-14)**: pre-apply 33/33 PASS, dry run and
> rollback proven; 44 records (43 backfilled: wizard 23, Lightning 20, plus smoke test `21f9d17d`),
> 112 lines, inbox rows linked 97 of 98, tokens linked 21 of 21 (`attached_inbox_id` on 6), 5
> unverified single-copy records, 0 rows releasing a client name, 161 policies unchanged. The client
> toggle is verified in the browser in both directions on `21f9d17d`. The one refused row, inbox
> `04391718` (closed 2026-08-18), was refused because its token row no longer exists (not another
> organization's token); it stays unlinked and agency readers use the inbox copy fallback for it.
> **Next free number: 120.** Owner ruling **S-A**: no AI bid summary on vendor or guest submit; the
> agency generates it on demand and the bids page warms pending summaries up on load.
>
> **CURRENT ORDER OF WORK:**
> 1. **RFP record step C + 120** (`feat/rfp-record-c`): one vendor-copy allow-list, vendor and guest
>    readers on the release columns, `_magic_token` joins replaced by link columns, attach paths set
>    `attached_inbox_id`, ruling S-A, `RFP_VENDOR_COPY_SCRUBBED` true; then the scrub and its guard.
> 2. **The actuals feeder**, migration 121 or later.

> **UPDATED 2026-10-14 (feat/rfp-record-b). THIS BANNER SUPERSEDES THE ONE BELOW.** **118 is applied
> and catalog-verified (2026-10-14); F1 is closed in production.** Step B code and **119** (the
> backfill and the client toggle function) are authored on `feat/rfp-record-b`; 119 is NOT applied.
> Next free number: **119** until it is applied, then **120**. Full record:
> `docs/state-of-record-2026-10-12.md`; report: `docs/rfp-record-b-report.md`.
>
> **CURRENT ORDER OF WORK:**
> 1. **RFP record step B + 119** (`feat/rfp-record-b`): deploy B (it works on either side of 119),
>    then 119's pre-apply test, dry run, apply.
> 2. **RFP record step C + 120**: per-vendor copies, vendor routes read `client_name_released`,
>    `_magic_token` stripped (D8), the vendor-side attach paths set `attached_inbox_id`,
>    `RFP_VENDOR_COPY_SCRUBBED` flipped to true; then the scrub.
> 3. **The actuals feeder**, migration 121 or later.

> **UPDATED 2026-10-14 (feat/rfp-record-a). THIS BANNER SUPERSEDES THE MIGRATION AND ORDER LINES
> BELOW.** Applied and catalog-verified: everything through **117** (116 and 117 on 2026-10-14; 103,
> 104, 115 on 2026-10-12). R-D3 re-tag applied 2026-10-14 (data-fix v2, pinned to categories
> `e57719fe` and `42a8ab0a`, after v1 failed 42P01; v2 is not in the repository). **118 is authored on
> `feat/rfp-record-a`, not applied.** Next free number: 118 until it is applied; next to author: 119.
> The full record is `docs/state-of-record-2026-10-12.md` (its 2026-10-14 banners).
>
> **CURRENT ORDER OF WORK:**
> 1. **RFP record step A + 118** (`feat/rfp-record-a`, this run): pre-apply test, dry run, apply,
>    then deploy the step A code (it works on either side of 118). Report `docs/rfp-record-a-report.md`.
> 2. **RFP record step B + 119**: agency readers onto the record (inbox fallback kept), then the
>    backfill, which must follow the 118 write order (record, lines, links, broadcast_at last).
> 3. **RFP record step C + 120**: per-vendor copies, `client_name_released` written and read,
>    `_magic_token` stripped (D8), `RFP_VENDOR_COPY_SCRUBBED` flipped to true; then the scrub.
> 4. **The actuals feeder** (`docs/budget-actuals-feeder-plan.md`, section 7 ruled 2026-10-14),
>    migration 121 or later.

Migration status is **owner-verified 2026-10-12 by catalog query** in the Supabase SQL Editor.
Branch facts were checked in the repository on 2026-10-12. Anything not listed here is
**unverified**. Every section below this one is history.

## Migrations

| Migrations | Status |
|---|---|
| 071-072, 074-100, 102, 105-112 | **Applied, catalog-verified 2026-10-12.** 071 and 074-078 were "unverified" until today. 078's "do not run" note means do not run it *again*: 079 PHASE 12 replaced its function. |
| **113** | **Applied and verified 2026-10-12.** Pre-apply test 21/21 PASS. Role columns guarded; `set_active_role()` is the only session writer of `active_role`. |
| **114** | **Applied and verified 2026-10-12.** Pre-apply test 21/21 PASS. TRUNCATE/REFERENCES/TRIGGER revoked from anon and authenticated on every public table; anon EXECUTE revoked on the six `current_user_*` helpers; WITH CHECK tightened on `delivery_reviews`, `delivery_review_scores`, `msa_agreements`, `rfp_magic_tokens`; `partnerships.reliability_*` guarded. |
| **103** | **Applied and verified 2026-10-12.** Pre-apply test 73 PASS, 0 FAIL, 23 INCONCLUSIVE (all NO SUBJECT: no second agency with a project). Four tables with RLS, 14 policies, ruled grants exact. |
| **104** | **Applied and verified 2026-10-12.** Pre-apply test 91 PASS, 13 INCONCLUSIVE (all NO SUBJECT), 4 FAIL, each a test-expectation error accepted by the owner: **W1, PE3** the vendor insert was refused, but by 104's guard trigger (23514, "partnership does not belong to the organization that owns project", because the invoker-rights lookup cannot see the project) before the RLS check (42501); **AA1, AA3** archive and unarchive returned 7, not 5, because the live subject's second partnership is on the same project, so it held 7 documents, and archiving all of a project's documents is the ruled behaviour. `104_preapply_test.sql` corrected on `docs/2026-10-12-spine-live`; the migration is unchanged. Catalog after apply: 155 public policies; no DELETE policy on `ledger_entries` or `source_documents`; the vendor document policy allow-list is `active` and `suspended`. |
| **115** | **Applied and verified 2026-10-12.** Pre-apply test 16/16 PASS. The whole-row policy "Authenticated users can read discoverable profiles" is gone; `discoverable_profiles()` is SECURITY DEFINER, search_path pinned, and anon cannot execute it. |
| 073 | **Never applied. Must never be applied.** Superseded by 111/112. |
| 101 | **Never applied. Must never be applied.** Superseded by 102. |

**Next free migration number: 116** (115 is taken by this run).

**The budget spine is live in the database** (103 and 104 applied 2026-10-12). Its server layer
(`app/api/agency/budget/`, behind the paid gate) is on `main`. The budget UI is being built on
`feat/budget-ui`, which is **not merged**.

**Default privileges (finding, 2026-10-12).** `postgres`'s default privileges in `public` no longer
grant TRUNCATE, REFERENCES or TRIGGER to anon or authenticated. `supabase_admin`'s still do, but they do
not apply to tables created by migrations (those are owned by `postgres`). Every new table still
revokes ALL by name and grants only what its policies use.

## The paid lead-agency gate is live on main

`main` at `1a6f53b`: `resolveAgencyGate()` (`lib/entitlements.ts`) and the wrappers in
`lib/api-auth.ts` (`agencyGateRefusal`, `agencyGateResponse`, `requireAgencyEntitlement`;
`requireAgencyRole` aliases it). Agency routes refuse with **402 `agency_entitlement_required`**.
Authorization never reads `role`, `active_role` or `secondary_role`. With 113 applied, a session
cannot write those columns directly.

## What the 2026-10-12 run built (nothing pushed, nothing merged, nothing applied)

**`fix/guest-profiles-records`** (from `main` `1a6f53b`), report `docs/guest-profiles-records-report.md`:
- `1983cea` WS-A: the unauthenticated guest RFP link (`app/api/rfp/guest/[token]`) returns only
  what the guest screen renders. Gone: the whole `rfp_magic_tokens` row, including the rubric,
  `output_template_config`, org/project/response ids, `domain_match_profile_id`, `pool_status` and
  the token. Client name and project budget are no longer sent to guests (owner rulings).
  `check-email` and four account lookups are exact-match (they were wildcard `ilike`), and
  `check-email` answers every outcome uniformly. magic-link POST no longer returns
  `is_existing_partner`; email-scan run no longer sends another person's profile id.
- `ed6fa95` WS-B: discovery reads go through `discoverable_profiles()` (public fields only), with
  today's query as the fallback. **Migration 115** adds that function and drops the whole-row
  policy "Authenticated users can read discoverable profiles". Down file and pre-apply test
  included; the test's inlined body was machine-compared with the migration.
- `4f10dfb` WS-E: `docs/rfp-source-of-truth-design.md` (design only).

**`feat/budget-spine-integrated`** (from `main` `1a6f53b`, plus `git merge --no-ff
feat/budget-spine-server` = `020432a`, no conflicts), report `docs/budget-spine-integrated-report.md`:
- `49030a6` WS-C: all 20 handlers under `app/api/agency/budget/` sit behind the paid gate
  (`lib/server/budget/http.ts:40`). The 103/104 pre-apply test transcriptions were diffed against
  the migrations: no drift. R1-R7 and the grant posture confirmed. COMMIT lines: 103 at 823,
  104 at 882.
- This record (final commit on that branch; identical text in `docs/state-of-record-2026-10-12.md`
  for cherry-picking onto `fix/guest-profiles-records`).

**Update 2026-10-12, later the same day:** both branches are now merged into `main` (checked with
`git branch --merged main`), and 115, 103 and 104 are applied and verified (table above).

## Closed since 2026-10-09

- "A vendor can reach agency routes by switching its own `active_role`": closed by the gate on main
  plus 113.
- "A vendor can insert its own `delivery_reviews` row": closed by 114's WITH CHECK.
- "103/104 grants revoke anon but not authenticated": fixed on `fix/103-104-rulings`, re-verified.
- `fix/guest-profiles-records` merged into `main`; 115 applied and verified 2026-10-12.
- `feat/budget-spine-integrated` merged into `main`; 103 and 104 applied and verified 2026-10-12.

## Open items, in priority order

Former items 1 (merge `fix/guest-profiles-records`), 2 (apply 115) and 4 (merge the budget spine,
apply 103 and 104) are closed. Whether `main` has been pushed and deployed since those merges was
not checked by this record.

**In flight:** the budget UI, on `feat/budget-ui`, not merged.

1. **Account-existence oracles still open (owner decisions):** `check-email` remains a yes/no oracle
   by design (proposed: bind it to a magic-link token); `pool/import-spreadsheet` dry run answers
   `already_on_ligament` for up to 2000 emails (proposed: drop that flag and cap the batch);
   magic-link `check_email` means "any account" while the UI says "in your vendor pool" (proposed:
   scope it to the caller's partnerships). See WS-A in the run report.
2. **Agency-owned RFP record:** owner decisions D1-D9 in `docs/rfp-source-of-truth-design.md`,
   then code A, 116, code B, 117, code C, 118.
3. **The full profiles split** (`profile_private`, `organization_private`;
   `docs/profiles-exposure-design.md` section 3): live counterparties and same-org colleagues
   still read whole rows, legal and billing included, and `organizations.is_paid` is readable by
   every counterparty.
4. **115 is applied, so notifications to a bidder with no partnership** go unresolved
   (`resolveOrgNotificationRecipients` profiles fallback). Proposed: a resolver keyed on the bid.
5. **Guest new-bid drops `proposal_sections`** (only the edit path writes them).
6. `usage_tracking`: any member can reset its own organization's quota (from the 114 report).
7. The policy audit script reads a frozen 2026-08-13 snapshot and cannot see later tables.

Every cross-agency assertion in every pre-apply test remains **NO SUBJECT = INCONCLUSIVE**, never
PASS: m a r k a n t is the only lead organization with members.

---

# PREVIOUS STATE, 2026-10-09 (SUPERSEDED by the CURRENT STATE section above; kept as history)

Owner-verified 2026-10-09 by catalog query in the Supabase SQL Editor, unless marked "per owner".
Anything not listed here is **unverified**. Every banner below this section is history.

## Migrations

| Migrations | Status |
|---|---|
| 072, 105, 106, 107, 108, 109, 110, 111, 112 | **Applied, catalog-verified 2026-10-09.** (072: its jsonb columns exist on `partner_rfp_responses`.) |
| 079-100, 102 | **Applied per owner.** |
| 103, 104 | **NOT applied** (budget spine schema; their tables do not exist). Their grants revoke `anon` but not `authenticated`: **fix before apply.** |
| 101 | **Never applied. Must never be applied.** Exists only on the unmerged branch `feat/101-partnership-write-guard`; superseded by 102. |
| 073 | **Never applied. Must never be applied.** `delivery_reviews` has no `shared_with_vendor` column. Superseded by 111/112 for column privacy. Its "shared with vendor" idea is a separate product decision that has not been ruled on. |
| 071, 074-078 | Unverified. |

**Next free migration number: 113.**

## Closed leaks

Pattern for each: agency-only split table, code shipped first, then a nulling migration with a drift
guard and a legacy-write guard.

- `partnerships.partnership_notes` -> `partnership_private_notes` (105/106)
- `partnerships.reliability_summary`, `reliability_summary_generated_at` -> `partnership_private_reliability` (107/108)
- `partner_rfp_responses.composite_score`, `ai_summary_short`, `ai_summary_detailed`, `ai_summary_generated_at`
  -> `partner_rfp_response_private` (109/110). Verified: 15 rows in the table, 0 legacy rows hold a value, guard
  trigger `partner_rfp_responses_private_columns_guard` enabled BEFORE INSERT/UPDATE.
- `delivery_reviews.on_time_notes`, `on_budget_notes`, `client_feedback`, `ai_delta_summary`, `would_work_again`,
  `budget_variance_pct` -> `delivery_review_private` (111/112). Verified: 2 rows in the table, 0 legacy rows hold a
  value, guard trigger `delivery_reviews_private_columns_guard` enabled BEFORE INSERT/UPDATE.

All nulled legacy columns are deliberately empty. Do not repopulate or drop them until a quiet period has
passed; the 42P01/PGRST205 fallback code is removed in the same change as the drop.

Pre-apply tests for 109-112 each reported 0 FAIL. The only INCONCLUSIVE rows were the NO SUBJECT
cross-agency checks (A6, B1, B2), accepted on the 105 precedent because m a r k a n t is the only lead
organization with members.

## Open, pre-existing, not fixed

- A vendor can insert its own `delivery_reviews` row. It lands under the vendor's own org and is invisible to the agency.
- A vendor can reach agency routes by switching its own `active_role`. Each route returns only the caller's own org
  rows (inferred, untested).
- The policy audit script reads a frozen 2026-08-13 snapshot and cannot see any later table.
- 103/104 grants revoke `anon` but not `authenticated` (fix before apply).

## In-flight Claude Code work

None.

---

> # FOURTH CORRECTION BANNER, 2026-10-08 (`fix/post-093-cleanup` run). READ THIS FIRST.
>
> The banners below stand. Status marked **VERIFIED** was checked in the repository this run; **REPORTED**
> comes from the run brief (Greg) and is not re-derivable here, since no SQL was run.
>
> | Says | Status now | Basis |
> |---|---|---|
> | Migration 093 is authored / parked / not applied | **APPLIED 2026-10-08 15:58, verified after a fix (REPORTED).** On `main` with the ARRAY patch at line 759 of the migration | merge `4d8400c`, `cf75092`: VERIFIED. Application: REPORTED |
> | Migration 100 is authored, not applied | **APPLIED AND VERIFIED 2026-10-08 11:50 (REPORTED; see the banner above)** | REPORTED |
> | Migration 101 | **AUTHORED, NOT APPLIED**, on `feat/101-partnership-write-guard`. **Superseded by 102**, authored and not applied on `fix/post-093-cleanup`; 101 and 102 must never both be applied. See `docs/101-rescope-after-093.md` | VERIFIED (files) |
> | Four stranded partnership rows | **BACKFILLED BY HAND 2026-10-08** (Caro Creative Inc., Cresce Studio, Marcus Liwag, fredsqueo.com): `vendor_org_id` linked, all four still `pending`, nothing accepted on anyone's behalf. **Not verified from the application's side** - queries in `docs/post-093-cleanup-report.md` | REPORTED |
> | "The claim path works once 093 matches properly" | **DISPROVEN as a complete fix.** The claim path is unreachable from a user session because of SELECT visibility; 093 fixed matching, not visibility. See `docs/claim-visibility-rulings.md` | VERIFIED by reading the policies; EXECUTED evidence from Greg, 2026-10-08 |
> | The email-scan import's `.eq("vendor_org_id", matchedProfileId)` can never match | **PARTLY DISPROVEN.** It matches for the sixteen accounts whose organization id equals their founder's user id and misses every account since. **RESOLVED** by resolving the profile's organization first (this branch) | code read |

> # MIGRATION 100 IS APPLIED. VERIFIED 2026-10-08 11:50 BY CATALOG QUERY.
>
> Every line below saying migration 100 is authored and not applied is STALE, including
> banner D, section 3.1 and section 6.2. The pre-apply test ran first and returned
> 9 PASS, 0 FAIL, 2 INCONCLUSIVE - the two inconclusive ones were MISSING TEST DATA,
> not failures, because branch B's population is zero (unblocked_inbox_rows = 0,
> unblocked_bid_rows = 0, measured the same morning). Every security assertion passed
> with 42501: T4, T5, T7 and T9.
>
> Applied and verified: `with_check LIKE '%partner_rfp_inbox%'` is TRUE on
> "Vendors insert own company milestone events", and the public policy count is 123,
> unchanged, because 100 REPLACES 088's policy rather than adding one.
>
> SO RULING 6 IS NO LONGER A LIVE SILENT FAILURE. It is also not a repair of anything
> currently happening: the population is zero, so 100 is PROTECTIVE. The first
> magic-link vendor who views an RFP or acknowledges an NDA before being added to a
> pool will now leave a breadcrumb instead of failing silently.

> # THIRD CORRECTION BANNER, 2026-10-08 (`feat/clients-and-projects` run). READ THIS FIRST.
>
> The two banners below stand. Rows are marked **RESOLVED** only where this run checked the code
> itself, and **DISPROVEN** separately, because a reader of "resolved" goes looking for a fix.
>
> | Says | Status now | Verified by |
> | --- | --- | --- |
> | Banner D and S3.1 and S6.2: migration 100 is AUTHORED AND NOT APPLIED | **CONTRADICTED BY THE RUN BRIEF, NOT BY THE REPO.** The 2026-10-08 brief states migrations run to 100 and all are applied, 100 verified that morning. Nothing in the repository records this, and no SQL was run here. `docs/nav-restructure-report.md` query 4 settles it | Brief (Greg), not re-derivable |
> | S4.2 and the spec: `agency-layout.tsx:48` says 00 Budgeting is NOT "COMING SOON" | **RESOLVED** (superseded). The comment was rewritten; 00 now renders as non-navigable "Coming soon" with no href | `components/agency-layout.tsx:48-58` read |
> | S3 ruling 5: `compare` does not emit | **STILL TRUE.** `compare/route.ts` has no `recordMilestone` call; its two matches are in a comment saying it must not | `grep -c recordMilestone` EXECUTED: compare 2 (both in the header comment), decompose 5 |
> | Open: "Clients + Projects" destination not built (`docs/nav-restructure-report.md` 4f) | **BUILT ON `feat/clients-and-projects`.** Merge state: `git merge-base --is-ancestor 6c88b1b main` | The page and route read |
> | Open: 500-row ceiling truncates `committedPartnerSpend` (`docs/nav-restructure-report.md` 5, 2c) | **THE SUM IS FIXED ON THAT BRANCH. The `hasResponded` half is NOT.** See `docs/clients-and-projects-report.md` phase 2 | Code read |
> | Unlinked routes: `/agency/payments`, `/utilization`, `/msa`, `/cashflow` | **STILL UNLINKED, none new.** The restructure orphaned nothing: the `href` sets of both layouts are identical to `909f76d` | `grep -o 'href'` over both layouts at `909f76d` and `HEAD`, EXECUTED |
>
> Also found stale and now marked: `docs/engagement-ruling-report.md` (merged, header says not),
> `docs/m1-foundation-report.md`, `docs/079-rename-execution-report.md`.

> # SECOND CORRECTION BANNER, 2026-09-15. THERE ARE NOW TWO. READ BOTH, THIS ONE FIRST.
>
> Added by the `feat/engagements-one-source` run. The banner below mine was added the same day by
> the `feat/pool-counts-and-payments` run and **everything in it still holds** - I re-checked its
> five rows rather than inheriting them. This banner adds what has changed since, plus **one
> claim in the body that was never true**, which the first banner did not catch.
>
> **THE FILE NOW CARRIES TWO CORRECTION LAYERS OVER AN UNCORRECTED BODY.** That is a worse shape
> than a rewritten body and it is deliberate: a body edited to agree with its corrections stops
> being evidence of what was actually believed. But it means **section 0's "three things to know
> first" is the most out-of-date part of a file whose whole purpose is being read cold.** If you
> read nothing else here, read the next table.
>
> ## A. ONE FINDING IN THE BODY IS DISPROVEN. It was never true, and it is load-bearing
>
> **Section 4.1, "Half two":** *"even if a control existed it would revoke nothing. No policy
> anywhere filters on `partnerships.status`."*
>
> **DISPROVEN, not resolved. Nobody fixed this; it was wrong when written.** Two `SECURITY
> DEFINER` helpers filter on exactly that column and both gate live policies. Verified by reading
> the migrations, not by trusting `docs/relationship-end-rulings.md` section 0b, which found it
> first:
>
> | Helper | Filter | Read at | What it gates |
> | --- | --- | --- | --- |
> | `current_user_active_counterparty_user_ids()` | `AND p.status = 'active'` | `supabase/migrations/079_organizations.sql:794` and `:799` | the `notifications` INSERT policy |
> | `current_user_commercial_counterparty_org_ids()` | excludes `terminated` and `removed` | `supabase/migrations/085_counterparty_status_boundary.sql` | `profiles`, via `current_user_visible_profile_ids()` - so `default_terms`, `business_criteria`, `default_nda_url` |
>
> **Why this matters more than a footnote.** 085 is a deliberate, argued precedent for the exact
> mechanism a relationship-end ruling needs - *"a company NAME survives the end of a relationship;
> its commercial terms do not"*. Section 4.1 tells a session that the mechanism does not exist
> anywhere. It does, it is already load-bearing, and the ruling should be built on it rather than
> inventing a second one.
>
> **The accurate version of the claim, which is still serious:** no policy on any **delivery
> artifact** table filters on status. Section 4.1's own example survives intact -
> `app/api/partner/projects/route.ts:87-90` was re-read at `HEAD` and still selects partnerships
> by `vendor_org_id` with no status filter at all.
>
> ## B. WHAT HAS SHIPPED SINCE THE BODY WAS WRITTEN
>
> | Body says | Actually | Verified by |
> | --- | --- | --- |
> | S0.1, S4.1, S6.1: the relationship-end ruling is unmade and blocked | **Q2 IS RULED AND SHIPPED.** A vendor owed money keeps seeing it after the relationship ends. Greg ruled 2026-09-14; `edff222` removed both active-only payment filters | `git show edff222`; `app/api/partner/payments/route.ts` read at `HEAD` - the `partnerships` select has no status predicate. **Q1, Q3 and Q4 are still open** |
> | S3 ruling 3: the `client.edit` deferral is "**NOT** yet recorded" in `docs/emitter-rulings-owed.md` | It is recorded, with the definition of "material" | `docs/emitter-rulings-owed.md:200-218`, a RULED block |
> | S6.4: "Ship emitter ruling 5's emitter ... the `decompose` route needs the call" | **Done.** It emits | `app/api/agency/bids/[responseId]/decompose/route.ts:290` |
> | S6.5: "Merge or drop `feat/emitter-rulings`. One commit, unmerged" | **Merged**, and it was four commits | `git merge-base --is-ancestor` EXECUTED for `bc4a600`, `891a05e`, `f90972a`, `d6074a8` |
> | S5 debt table, rows 1 and 2 | **Both done.** The onboarding marker and the ruling 3 deferral are recorded | The two files, read |
> | S2 row: onboarding regression FIXED | **Still true.** Re-verified independently, not inherited: `lost[]` is built at `components/stage-03-onboarding-workflow.tsx:443` and a non-empty `lost[]` returns at `:534`, **before** `setSending(true)` at `:541` | Read at `HEAD` |
>
> ## C. THREE MORE DOCUMENTS IN SECTION 5'S CLASS, NONE OF THEM LISTED THERE
>
> All three said they were unfinished and all three were finished. `docs/095-notification-types-ruling.md`
> ("no migration numbered 095 exists" - it exists and widens the CHECK to eleven),
> `docs/080-repair-report.md` ("repaired, NOT applied" - 080 is applied) and
> `docs/company-name-write-path.md` ("not committed" - committed in `d610c16`; `lib/company-identity.ts`
> is live and is the only writer of `organizations.name`). Each now carries its own marker.
>
> **And the general case, which is section 5's real entry:** **eight run reports in `docs/` open by
> declaring their own branch not pushed and not merged, and all eight are merged.** Every one now
> carries a banner. `docs/engagements-and-counts-report.md` section 1 has the list and the
> verification.
>
> ## D. WHAT THIS BANNER DOES NOT TOUCH
>
> **Migration 100 is still AUTHORED AND NOT APPLIED.** Ruling 6 remains a live silent failure.
> Nothing here changes section 1's migration boundary, section 4.2's budgeting spine, section 4.3
> or section 4.4, and **no SQL was run by this run**, read-only or otherwise. Section 3.1, section
> 4.2, 4.3 and 4.4 were NOT re-verified and should be read as written.

> # STALE IN FIVE PLACES AS OF 2026-09-15. READ THIS BLOCK BEFORE SECTION 0.
>
> This file was written on 2026-09-14 and says at the top that you can open it cold and know
> what to do next. Five of its claims stopped being true the same week, and four of them would
> send a session to redo finished work. Corrected below by the `feat/pool-counts-and-payments`
> run, each **verified against the code, not against another document**. The body of the file
> is left exactly as written.
>
> | Says | Actually | Verified by |
> | --- | --- | --- |
> | S0.1 and S4.1: `docs/relationship-end-rulings.md` **does not exist** | It exists, committed in `94017c5` | `ls docs/relationship-end-rulings.md` |
> | S3 ruling 1 `vendor.remove` and ruling 2 `vendor.blacklist`: built only on unmerged branch | Both emit from `main` | `app/api/partnerships/route.ts:1401`, `app/api/agency/pool/[partnerId]/notes/route.ts:287` |
> | S3 ruling 4 `rfp.generate`: built only on unmerged branch | Emits from `main` | `app/api/ai/master-brief/route.ts:214` |
> | S3 ruling 5 `bid.analyze`: **"NO. Copy only. Neither route emits"** | The `decompose` route emits; `compare` still does not, which is the ruling | `app/api/agency/bids/[responseId]/decompose/route.ts:290` |
> | S3.1 and S6.2 ruling 6: **"No migration written. Highest migration is 099"** | `100_milestone_inbox_pin.sql` is authored, with a down file and a preapply test | `ls supabase/migrations/` |
>
> **ONE THING THE TABLE ABOVE MUST NOT BE READ AS SAYING.** Migration 100 is **AUTHORED AND NOT
> APPLIED.** Ruling 6 is still a live silent failure in production. What changed is that the
> migration now exists to be applied, not that it has been.
>
> **Section 5 row 1 is also done:** `docs/079-onboarding-docs-regression.md` now carries a
> resolution marker, added 2026-09-15 after re-verifying the fix against the code.
>
> **NOT re-verified by this run, so treat section 1 as written:** the migration applied/authored
> boundary, and everything in sections 2, 4.2, 4.3 and 4.4. Section 1's own warning stands.

# Roadmap state: what is built, what is ruled and unbuilt, what is blocked

**Date:** 2026-09-14. **Branch:** `feat/budgeting-spec`.
**Purpose:** open this file cold and know what to do next without reading twenty reports.

**Derived from the repository**: the migrations directory, the docs directory, the routes, and
`git log`. **Not from any summary.** Every row says how it was established, and where confidence
ends it says so rather than rounding up.

**NO SQL WAS RUN.** There are no working database credentials in this environment. Every claim
about the live database is attributed to the document or the person that observed it.

---

## 0. The three things to know first

1. **The largest open gap is that no agency-side control ends a relationship with an active
   vendor**, and even if one existed it would revoke nothing. Section 4.1. It is blocked on a
   ruling that has never been written down, and the document that was to frame that ruling
   (`docs/relationship-end-rulings.md`) **does not exist**.
2. **The six emitter rulings are answered but only half shipped.** Rulings 1, 2 and 4 have
   emitters on an unmerged branch. Ruling 5 has copy but no emitter. Ruling 6 is a live silent
   failure with no migration written. Section 3.
3. **The migration boundary is not verifiable from this repository.** Stop-gate headers state
   authoring-time status and are never updated on apply, so they are not evidence. Section 1.

---

## 1. Migrations: applied versus authored

### How the boundary was established, and where it stops

**The stop-gate headers are NOT evidence of current state.** `grep` over `supabase/migrations/`
shows 083 through 099 carrying "STOP GATE" and 080, 082 and 088 carrying "AUTHORED, NOT APPLIED".
Those sentences were true when each file was written and **no file is edited when it is applied**,
so the header of an applied migration still says it is not applied. 080 is the clearest proof:
its header says "AUTHORED, NOT APPLIED" and `lib/milestone-events.ts` says in its own comment
"080 IS APPLIED", with live behaviour depending on it.

**`LIGAMENT_CONTEXT.md` declares itself incomplete.** Its migration table runs to 078 and then
says, verbatim: "This migration log stops at 078 and is incomplete. 079, 080, 082 and 087 are
applied and have no row here."

**The three independent pieces of evidence that do exist:**

| Evidence | What it establishes | Strength |
| --- | --- | --- |
| A catalog query Greg ran on 2026-09-14, recorded in `docs/budget-actuals-findings.md` open question 10 | 079, 080, 082, 083, 085 and 086 applied. Probes named per migration. Total policies in `public` = 122 | **Strongest.** A live catalog read, run as `postgres` |
| `docs/098-preapply-test.sql:1246` asserts 122 policies as its own pass condition | The live total of 122 is consistent with migrations applied **through 098** | Corroborating, not proof: a count can coincide |
| The session brief of 2026-09-14 (feat/emitter-rulings) states "MIGRATIONS RUN TO 099 AND EVERY FILE 079 THROUGH 099 IS APPLIED TO PRODUCTION" | 079 to 099 applied | Greg's own statement. Authoritative, and not re-derivable here |

**THE BOUNDARY, STATED AS PLAINLY AS THE EVIDENCE ALLOWS:**

> **079 through 099 are applied. 100 and above do not exist.** The highest numbered file is
> `099_rfp_closure.sql`.

**WHERE CONFIDENCE ENDS.** Six of those are confirmed by catalog query; the rest rest on Greg's
statement plus a corroborating policy count. **072 is the one genuine unknown**: it is absent from
the migration log entirely, whose table runs 070 then 073, and nothing in the repository records
its status either way. The query that settles it is open question 8 of
`docs/ligament-00-budgeting-spec.md`.

**A rule worth adopting.** Nothing in this repository is updated when a migration is applied, so
applied status is only ever recoverable from a document somebody remembered to write. That is why
this section cannot do better, and it is a process gap rather than a research failure.

---

## 2. What is built and shipped

Established by reading the routes, components and migrations named, plus the report that records
each piece of work.

| Workstream | State | How established | Where written down |
| --- | --- | --- | --- |
| **Organizations model (M1 foundation)** | **Built and live.** One user is no longer one company; `org_members`, `organizations`, and the 707-reference rename | Migration 079 read in full; `resolveCallerOrgIds` / `resolveCallerWriteOrgId` used across `app/api/` | `docs/079-*.md` (nine files), `docs/m1-foundation-report.md` |
| **M1 multi-user: colleague invitations** | **Built.** Invitation lifecycle, member identity | Migrations 086, 089 read; `app/api/` invitation routes exist | `docs/089-invitation-session-report.md`, `docs/m1-invitation-flow-design.md` |
| **M1 entitlements on the organization** | **Built.** `organizations.is_paid`, `agencyEntitlementId()` | Migration 092 read; `canUseAgencyAi()` in `lib/entitlements.ts` | `docs/092-entitlements-design.md`, `docs/091-entitlements-surface.md` |
| **Acting organization / role switching** | **Built.** `active_role`, `resolveActingOrgId` | Migration 090 read; `lib/acting-org.ts`, `lib/acting-role.ts` | `docs/090-active-org-report.md` |
| **M3 point person (project leads)** | **Built.** `project_leads`, `set_project_lead()`, plus roles and vendor tags | Migrations 097 and 098 read; `docs/098-preapply-test.sql` is a full 14-assertion test | `docs/m3-project-leads-report.md`, `docs/m3-tags-report.md` |
| **M4 colleague filter** | **Built** | `docs/m4-colleague-filter-report.md` read; `docs/m4-phase0-baseline.md` | `docs/m4-colleague-filter-report.md` |
| **RFP closure** | **Built.** Migration 099, close and decline routes, the status-before helper | Migration 099 read in full, including its `partner_rfp_inbox_status_before()` guard | `docs/rfp-closure-report.md`, `docs/closure-routing-report.md` |
| **Notification routing and types** | **Built.** Migrations 094, 095, 096 | Migrations read; `lib/notifications.ts` | `docs/notification-routing-report.md`, `docs/notification-types-report.md`, `docs/095-notification-types-ruling.md` |
| **Milestone events / activity feed** | **Built.** Migration 080 (table, whitelist, three policies), 088 (vendor INSERT policy) | Both migrations read in full; `lib/milestone-events.ts`, `lib/activity-feed.ts`, `app/api/agency/dashboard/route.ts` source 5 | `docs/080-emitter-coverage-report.md`, `docs/recent-activity-merge-report.md` |
| **Sentry observability on dropped breadcrumbs** | **Built.** Every milestone drop reaches Sentry with a `drop_reason` tag | `lib/milestone-events.ts` `reportMilestoneDrop()` read | `docs/silent-failures-report.md` |
| **Vendor removal: honest copy, dead control deleted, removed contacts findable** | **Built and merged to main.** Commits `09cef4e`, `081a4ef`, `4ae2980` | `git log main` read | `docs/vendor-removal-report.md` |
| **RFP bid budget categories** | **Built.** Agency authors categories on an RFP, vendor bids against them | `lib/budget-categories.ts` (547 lines), three components, migration 072 read | `docs/p2-reconciliation.md` section 3 |
| **Onboarding documents regression** | **FIXED.** See below | `components/stage-03-onboarding-workflow.tsx:425-514` read | `docs/079-onboarding-docs-regression.md` |

### 2.1 The onboarding regression is closed, and the brief that sent me looking was out of date

**The task brief asked me to list this "if `docs/079-onboarding-docs-regression.md` is still
unresolved". It is not.**

The diagnosis document is still present and still describes the 2026-08-18 failure: a package row
created, an email sent saying "Your onboarding documents are ready", `success: true` returned, and
**zero document rows written**, because the client built its `documents` array through three
`continue` statements that each discarded an attachment silently.

`components/stage-03-onboarding-workflow.tsx:425` now carries a block headed **"THREE SILENT
DROPS, NOW VISIBLE"**, and the fix is there in the code: a `lost[]` array and a `placeholders[]`
array, with the distinction drawn deliberately. A project row with **neither** label nor url is an
untouched placeholder and is logged and skipped; a row with **exactly one** of the two is a real
attachment that was lost, and **it stops the send**. The comment states that the predicate
deciding what is valid is byte-for-byte unchanged, and only the reporting of a discard is new.

**The diagnosis document has no "resolved" marker on it**, which is why a reader following the
brief would conclude it is open. Adding one is a one-line documentation change and is listed in
section 5.

---

## 3. The six emitter rulings: answered, half shipped

**All six were answered by Greg on 2026-09-14.** The questions and options are in
`docs/emitter-rulings-owed.md`; the answers arrived in a session brief and, for three of them, in
code.

| Ruling | Answer | Built? | Established by |
| --- | --- | --- | --- |
| **1. `vendor.remove`** | Emit, agency feed only, off the whitelist | **Yes**, on unmerged branch `feat/emitter-rulings` (`2c2db0f`) | `git log main..feat/emitter-rulings` |
| **2. `vendor.blacklist`** | Emit, agency feed only, off the whitelist. Nothing from `partnership_notes` in the payload | **Yes**, same commit | same |
| **3. `client.edit`** | **DO NOT EMIT.** Deferred with a definition of "material": a client edit is material when it changes standing business requirements or attached documents, because those flow into every RFP built from that client. Names, notes and contact details are not | **N/A, by ruling.** The deferral is **NOT yet recorded** in `docs/emitter-rulings-owed.md` | Read the file: ruling 3 still carries only the original options |
| **4. `rfp.generate`** | Emit. **One type, not two** - `rfp.regenerate` is not emitted, because nothing persists a generation run and the only discriminator would be a flag from the browser | **Yes**, same commit | same |
| **5. `bid.analyze` / `bid.analyze_retry`** | Emit from the per-bid `decompose` route only, agency feed only, off the whitelist, payload restricted to `scope_item_name`. `compare` emits nothing | **NO. Copy only.** `lib/activity-feed.ts` carries both predicates; **neither route emits** | Read `app/api/agency/bids/[responseId]/decompose/route.ts` and `compare/route.ts`: no `recordMilestone` call in either |
| **6. The vendor with no partnership** | **FIX IT**, pinned through `partner_rfp_inbox` | **NO. No migration written.** Highest migration is 099 | `ls supabase/migrations/` |

### 3.1 Ruling 6 is a LIVE SILENT FAILURE, not merely unbuilt

This is the one to act on first of the six.

**Five emitters are already on `vendor_visible_event_types()` and already failing at gate 1**:
`rfp.view`, `nda.acknowledge`, `bid.submit`, `bid.revise`, `status_update.post`. With no
`partnerships` row the INSERT is refused by 088's `partnership_id IS NOT NULL` clause,
`recordMilestone()` logs and returns void, and **neither side gets a row**.

**It bites earliest in the journey.** `rfp.view` and `nda.acknowledge` fire when a partnership is
least likely to exist, so the agency loses breadcrumbs for exactly the vendors it knows least
about. The agency's feed shows an RFP sent and never shows it opened.

**Established by reading:** `supabase/migrations/088_vendor_milestone_events.sql` (the policy and
its own header calling the `EXISTS` "the clause that matters most"),
`app/api/partner/rfps/[id]/route.ts:118-131` (which carries a "KNOWN RESIDUAL, NOT FIXED HERE"
comment naming ruling 6), and `lib/milestone-events.ts` (which reports the drop to Sentry with
`vendorPartnershipMissing: true`).

**It is observable but not fixed.** The Sentry reporting shipped in `9360f48`; the cost is now
countable rather than invisible, which is not the same as being repaired.

**What is owed:** migration 100, adding an inbox-pinned INSERT branch beside 088's
partnership-pinned one. **The constraint that cannot be skipped:** dropping the null check alone
reopens the feed-injection hole 088 exists to close, because that `EXISTS` is the only thing
pinning `org_id`. Any new pin must replace that proof, not remove it.

---

## 4. Ruled or identified, and unbuilt

### 4.1 NO AGENCY-SIDE CONTROL ENDS A RELATIONSHIP WITH AN ACTIVE VENDOR

**The largest open gap in the product.** Two separate defects that together make one feature.

**Half one: there is no control.** `grep -rn "'suspended'\|'terminated'" app/` was **executed**
this session. Every hit in `app/` is a type union, a badge branch, a comment, or the **vendor**
side. The only writers of `'terminated'` are `app/partner/network/page.tsx:456` (the vendor
declining) and `app/api/partnerships/route.ts:1209` (the decline branch of the same act).
`PATCH /api/partnerships` **accepts** both values from an agency and **no UI ever sends either**.

**Half two: even if a control existed it would revoke nothing.** No policy anywhere filters on
`partnerships.status`. `app/api/partner/projects/route.ts:87-90` reads a vendor's awarded work
with **no status filter at all**.

**The consequence, which is live today.** Every partnership sitting at `status='removed'` right
now is a relationship where the agency believes access was revoked and it was not. Those vendors
can still open every project they were assigned, every document, every onboarding package.

**Blocked on:** a ruling on what happens to work in flight. Awarded projects, unpaid payment
milestones, open RFP requests, onboarding packages, readable documents and messages each need an
answer, and the hardest is unpaid milestones: **a vendor owed money who cannot see the record is a
real problem.**

> **`docs/relationship-end-rulings.md` DOES NOT EXIST.** `ls` was executed. The session that was
> to write it (`feat/emitter-rulings`, Phase 4) did not reach that phase. **The ruling has no
> document to be made in, and that is the first thing to fix about this item.**

Partial framing does exist, in `docs/vendor-removal-report.md` section 5 (three questions) and
`docs/budget-actuals-findings.md` finding 7 question 3.

### 4.2 The budgeting spine

**Ruled extensively, entirely unbuilt, and as of this branch specified.**

- **Specification:** `docs/ligament-00-budgeting-spec.md`, written this session. Eight rulings
  recorded as settled with their reasoning; ten open questions at the foot.
- **Evidence input:** `docs/budget-actuals-findings.md`, the receipt extraction test.
- **Built:** nothing. `components/agency-layout.tsx:48` records the absence deliberately: "00
  BUDGETING IS NOT HERE, NOT AS AN ITEM, NOT AS A STUB, NOT AS 'COMING SOON'".
- **Blocked on:** the four access-model questions in `docs/budget-actuals-findings.md` finding 7,
  restated as section 6 of the spec. **They gate the actuals build entirely**: a ledger built
  without an access model has to be rebuilt to get one.

**Do not confuse it with the shipped RFP bid budget feature.** Spec section 1c says why, and that
warning exists because the naming makes the mistake easy.

### 4.3 Restoring a removed contact

`PATCH /api/partnerships` validates status against `['active','suspended','terminated','removed']`
and **rejects `'pending'`**, so a Discovered contact cannot be put back where it came from without
widening that list by one value. Established by reading `app/api/partnerships/route.ts:1049`.

**Blocked on** semantics rather than code: does a restored never-invited contact go back to
Discovered, and does a restored ex-active vendor go back to `active` **without the vendor agreeing
again**? The second re-activates a relationship unilaterally. Framed in
`docs/vendor-removal-report.md` section 5 ruling 3.

### 4.4 The twelve unrendered milestone event types

`lib/activity-feed.ts` `MILESTONE_PREDICATES` is the gate: **a type absent from that table renders
no line at all.** Twelve whitelisted types still have no wording.

**Blocked on** a wording decision rather than a ruling. `docs/emitter-rulings-owed.md` closes by
saying twelve wordings written unattended would be twelve lines of product voice nobody chose.

---

## 5. Documentation debt that makes this file necessary

Small, cheap, and each one is why some item above took a sweep to establish.

| Item | Fix |
| --- | --- |
| `docs/079-onboarding-docs-regression.md` has no resolution marker, so it reads as open | Add a status line pointing at the fix in `components/stage-03-onboarding-workflow.tsx:425` |
| `docs/emitter-rulings-owed.md` ruling 3 does not record Greg's deferral or his definition of "material" | Record it. It was ruled on 2026-09-14 |
| Migration stop-gate headers are never updated on apply | No per-file fix. The migration log in `LIGAMENT_CONTEXT.md` is the right home and it stops at 078 |
| 072 is absent from the migration log entirely | Add a row once its applied status is known |
| `docs/relationship-end-rulings.md` does not exist | Section 4.1 |

---

## 6. What to do next, in order

Derived from the above. **Ordered by live harm, then by what unblocks the most.**

1. **Write `docs/relationship-end-rulings.md`** and get the ruling. Section 4.1 is live harm:
   agencies believe access was revoked and it was not. Nothing can be built until the ruling
   exists, and the ruling has nowhere to be written.
2. **Migration 100 for emitter ruling 6.** Section 3.1 is a live silent failure affecting the
   earliest acts of every magic-link and email-invited vendor. Observable since `9360f48`, still
   unrepaired.
3. **Answer the four access-model questions** in `docs/budget-actuals-findings.md` finding 7.
   They block the whole actuals half of the budgeting spine, and answering them late means
   migrating the most sensitive data in the product.
4. **Ship emitter ruling 5's emitter.** The copy is already in `lib/activity-feed.ts`; the
   `decompose` route needs the call. Small and self-contained.
5. **Merge or drop `feat/emitter-rulings`.** One commit, unmerged. Rulings 1, 2 and 4 are done and
   sitting on a branch.
6. **The documentation debt in section 5.** Cheap, and it is what made this file take a sweep.
