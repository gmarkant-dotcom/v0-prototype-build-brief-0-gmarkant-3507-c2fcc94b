# Actuals feeder, phase 1 (agency only): report

**Branch:** `feat/actuals-feeder-p1`, from `main` at `51285b6`. **Date:** 2026-11-06. Unattended run.
**Nothing was pushed, merged, applied or run against a database.** Migration 123 is AUTHORED, NOT
APPLIED; its pre-apply test has NOT been run. 122 stays reserved for the vendor write pass 2.

Plan of record: `docs/budget-actuals-feeder-plan.md` and its owner rulings of 2026-10-14. Scope rule of
2026-11-06: phase 1 is agency-only; vendor invoice submission (ruling 5) is phase 2.

## 1. Commits

| Commit | What |
|---|---|
| `112130a` | Pure logic and tests: upload allow-list by content, extraction schema and parsing, review and ingest rules, dedupe, refunds, ruling 8 path, signed link (78 + 56 assertions) |
| `959903f` | Migration 123 and its down file |
| `b1cd683` | 123 pre-apply test (81 assertions; body byte-identical) |
| `e1c46c2` | Server: upload, extract, link, file, review routes; feeder DB module; manual documents use kind 'manual' |
| `29b1d7e` | UI: Documents tab feeder panel; Ledger tab review queue; Actual including pending review |
| (this commit) | Docs: this report, the test script, state of record, roadmap, LIGAMENT_CONTEXT, plan header |

## 2. Step 0 (read only)

### a. The plan's phases, and phase 1 as built

The plan names no numbered phases. It lists what 103/104 lack (`docs/budget-actuals-feeder-plan.md:45-67`),
a migration sketch (`:69-104`), four screens (`:106-116`), a seven-step extraction flow (`:118-141`) and the
rulings (`:143-176`). Ruling 5 (`:155`) and plan question 5 (`:170-171`) put vendor submissions on a
trusted server path that does not exist; the scope rule makes that phase 2.

**Phase 1, as defined for this build (agency only):**
- Section 3 items 1 (ingest state, ruling 1), 2 (content hash, convergent), 3 (per-entry review state),
  4 (duplicate flag), 5 (org-prefixed paths, ruling 8), 6 (uploader), 7 (manual kind, ruling 7); plus
  ruling 6's refund link, which the sketch did not have.
- Screens 1 (upload with state chips), 2 (review queue), 3 (duplicate flags). Screen 4 (chart gap prompt)
  is phase 2; a suggested new category is shown on the entry and sends it to review.
- Flow steps 1, 3 to 7 as written. Step 2's background worker is a request the agency starts (see open
  question 5); the model reads the whole file and names each receipt's page, instead of one call per
  rendered page.
- **Phase 2:** vendor invoice submission (uploader_side 'vendor', trusted path, ruling 5); chart gap
  prompt; a queue or workflow; per-page rendering; cleanup of unreferenced blobs.

### b. The live schema, routes and UI

| What | Where |
|---|---|
| `source_documents` (9 columns, `blob_path NOT NULL`, CHECK non-empty) | `supabase/migrations/104_budget_ledger.sql:420-446` |
| `ledger_entries` (15 columns, composite same-project FKs, R2 void) | `104_budget_ledger.sql:502-542` |
| `source_documents_guard` (provenance immutable, R4 status allow-list for vendor rows) | `104:606-656` |
| `ledger_entries_guard` (original_category_id set on insert, frozen) | `104:665-699` |
| R3 archive functions | `104:710-781` |
| Grants: authenticated SELECT, INSERT, UPDATE; no DELETE | `104:788-799` |
| Seven policies, keyed on `current_user_org_ids()` (any member, not the paid helper); one vendor SELECT | `104:805-877` (vendor `:838-853`) |
| Categories and lines (103, 116, 117), policies on `current_user_org_ids()` | `103_budget_core.sql:450-471`, `:747-771` |
| The paid lead-agency helper (G1 at the database) | `118_rfp_records.sql:390-428` |
| Budget route gate: 401, 402 (G1), 403 no org, 404 project | `lib/server/budget/http.ts:30-58`, `lib/server/budget/scope.ts:44-56` |
| Old document recording: path must start `budget/<projectId>/` | `lib/server/budget/schema.ts:238-240` (`budgetBlobPrefix`), old `documents.ts:27-33, 51-74` |
| Actual = signed sum of non-voided entries, no review filter | `lib/server/budget/summary.ts:77-98` |
| Old manual entry: a placeholder document under `budget/<projectId>/manual/` | old `components/budgeting/ledger-tab.tsx:80-88` |
| Old Documents tab: metadata only, "file upload comes later" | old `components/budgeting/documents-tab.tsx:14-24, :134` |
| Vendor document list reads `blob_path` to name manual rows | `lib/server/budget/vendor-documents.ts:40-44` (now null-safe) |
| Storage: no budget file had ever been uploaded; no upload route existed | (absence; `app/api/agency/budget/**` before this build) |

### c. Open questions the rulings do not answer

1. The 2b display note "Actual X, including Y pending review" (`plan:150-152`) is proposed, not ruled.
   Display only; built as proposed (open question 1).
2. Step 2's background step (Vercel Queues or a Workflow, `plan:122-124`). Implementation; built as a
   request the agency starts (open question 5).
3. Per-page rendering (`plan:122`). Implementation; the model reads the file and names pages.
4. Currency: 104 records none (`104:559`); receipts may carry one. Built: amount as printed, non-USD sends
   the entry to review (open question 4).
5. Reject: the scope rule says the agency can reject; the plan's review states are needs_review and
   accepted (`plan:52-54`). Built as a third value 'rejected' that always travels with an R2 void
   (open question 2).
6. Refund totals: ruling 6 says a partial refund is a separate linked negative entry; the plan does not
   say whether refunds may exceed the original. Built: never more than the original (open question 3).
7. Re-reading a partial document (`plan:137-138` names the state, not the retry). Built: no re-read once
   entries exist (open question 6).
8. Voiding an original that has refunds linked (not asked). Built: allowed (open question 7).
9. HEIC (`plan:108`): the model does not read it. Built: refused (open question 8).
10. Who may void or flip the toggle (`104:215-216`) and whether a void may be undone (`104:213-214`):
    unchanged by 123.

**S1 judgement.** Items 5 and 6 touch the schema and money, but neither is an unruled choice between
real alternatives: rejection is the scope rule's own action, recorded as 104's R2 void; and "partial"
refund is at most the whole by definition. No open question changes a ruled money rule (Actual stays
104's R2/R5 sum; pending counts, ruling 2b). I did not stop; both are listed for confirmation.

### d. How AI calls are gated and counted, and how uploads are stored and served

- **AI gate:** `canUseAgencyAi()` (`lib/entitlements.ts:707-716`) is G1: the active organization is a paid
  lead agency (`resolveAgencyGate`). The budget precedent calls it after the budget gate
  (`app/api/agency/budget/projects/[projectId]/suggest-categories/route.ts:80-86`).
- **Counting:** per organization per month in `usage_tracking`: `checkUsageLimit()` before the call,
  `incrementAiAnalysis()` after a success (`lib/usage-tracking.ts:122-144, 251-263`), keyed by
  `agencyEntitlementId()` (`lib/entitlements.ts:346-351`), on the session client
  (`app/api/agency/rfp-text/rewrite/route.ts:93-95, 133`).
- **Uploads:** `app/api/upload/route.ts:42-154`: `canUploadFiles`, `validateUploadFile` (extension and
  declared MIME only, not content; 20 MB; `lib/upload-validation.ts:27-52`), private Blob, and for the
  library an organization prefix built from the session (`:116-134`).
- **Library precedent, write:** the row accepts only a blob URL under `{folder}/org/{writeOrgId}/` in our
  store (`app/api/agency/library-documents/route.ts:107-114`, `lib/vercel-blob-url.ts:125-139, 188-194`).
- **Library precedent, read:** the id is the only input; the row is read under the session; the path's
  organization must be the row's; then the bytes are streamed (`app/api/agency/library-documents/file/route.ts:10-96`).
  There are no signed links: `@vercel/blob` 2.3.3 has no signed-URL API for private blobs.

### Stop conditions

None hit. S1: see 2c. S2: no vendor route or vendor write was needed. S3: private Blob storage follows
ruling 8; the short-lived signed link is the app's own HMAC link to its own file route, which still
checks the session, the gate and the row (section 3). S4: no do-not-edit file was needed or touched.
**No service role is used anywhere in the feeder.**

## 3. Phase 1 as built

| Piece | File:line |
|---|---|
| Constants (0.7 threshold, 4 MB, 30 pages, 200 receipts, 5 attempts, 10-minute stale, 300 s links, fixed error codes) | `lib/budget/feeder/constants.ts:10-85` |
| Upload allow-list by content AND extension, name cleaning | `lib/budget/feeder/file-type.ts:25-67` |
| Page count on the server, before the model (corrected 2026-12-22) | `lib/server/budget/pdf-pages.ts` |
| Extraction: model schema, strict per-receipt schema, page failure without salvage, money and refund sign rules, review reasons, prompt | `lib/budget/feeder/extraction.ts:30-236` |
| Review, ingest, final-state, dedupe, refund and Actual rules | `lib/budget/feeder/rules.ts:14-138` |
| Ruling 8 path and the signed view link | `lib/budget/feeder/storage.ts:17-71` |
| Feeder DB module (session client only) | `lib/server/budget/feeder.ts:27-348` |
| The model call (no tools, structured output, file part) | `lib/server/budget/feeder-extract.ts:18-46` |
| Ledger read with the review columns, before and after 123 | `lib/server/budget/ledger.ts:42-63` |
| Manual documents: kind 'manual' after 123, placeholder before | `lib/server/budget/documents.ts:52-75` |
| `GET .../feeder` (enabled flag, ingest states) | `app/api/agency/budget/projects/[projectId]/feeder/route.ts:16-30` |
| `POST .../feeder/upload` | `.../feeder/upload/route.ts:32-94` |
| `POST .../feeder/[documentId]/extract` | `.../feeder/[documentId]/extract/route.ts:53-185` |
| `GET .../feeder/[documentId]/link` | `.../feeder/[documentId]/link/route.ts:20-37` |
| `GET .../feeder/[documentId]/file` | `.../feeder/[documentId]/file/route.ts:27-59` |
| `POST .../ledger/[entryId]/review` (accept, recategorise, reject, keep_both, link_refund) | `.../ledger/[entryId]/review/route.ts:11-44` |
| `POST .../documents` action `manual` (the old `record` with a browser-sent path is removed) | `.../documents/route.ts:22-40` |
| Documents tab: upload, state chips, Read, Retry, View | `components/budgeting/feeder-panel.tsx:55-211`, `documents-tab.tsx:112` |
| Ledger tab: review queue, actions, Actual including pending | `components/budgeting/ledger-tab.tsx:44-575` (Actual line `:172-176`) |

**Before 123:** `GET .../feeder` answers `enabled: false`; the panel says reading receipts is not enabled
yet; upload, extract, link, file and review answer 404 `enabled: false`; the ledger reads without the
review columns (every entry accepted, `feeder: false`, no queue); manual entries use the old placeholder
path, chosen by the server.

## 4. Migration 123

Files: `supabase/migrations/123_budget_actuals_feeder.sql`, `123_budget_actuals_feeder_down.sql`,
`123_preapply_test.sql`.

- **`BEGIN;` at line 160, `COMMIT;` at line 858** (the file's only `COMMIT;` statement line).
- **Body markers, migration:** `-- >>> 123 BODY START` line 161, `-- <<< 123 BODY END` line 857.
- **Body markers, pre-apply test:** line 651 and line 1347.
- **Byte identity, machine-verified:** `grep -b` offsets 46192 (test) and 11671 (migration); BSD
  `cmp test migration 46192 11671` reports the first difference at byte 37256, one past the 37,255-byte
  marked block (both markers included).
- **Down file:** `BEGIN;` line 32, `COMMIT;` line 122. Refuses while feeder data exists unless
  `SET LOCAL ligament.allow_drop_feeder = 'on'` is added after line 32.
- **Pre-flight LG123 (fail-closed):** trusted path; 121's guard enabled; both helpers present; none of
  123's objects present; `source_documents` exactly 104's nine columns and `ledger_entries` its fifteen;
  `blob_path NOT NULL` with 104's CHECK; exactly 104's seven policies and two guard triggers. It does NOT
  pin the public policy count, so 122 and 123 may apply in either order; the post-check requires
  exactly +3.
- **What it adds:** see the file header (lines 1-158) and section 2c above. RLS on the new table through
  `current_user_entitled_lead_org_ids()` only (`:788-807`); three invoker guards with pinned search_path
  and EXECUTE revoked from PUBLIC, anon and authenticated (`:420-701`); the register function, invoker,
  pinned, no anon or PUBLIC EXECUTE (`:712-773`); no change to any existing policy or grant.
- **Expected assertion count: 81** (72 scenarios, each in both phases, + 8 self-checks + M).
- **INCONCLUSIVE by design:** I21, I22, V4, V5, and only when no member of a third organization exists
  (NO SUBJECT). None expected on production.
- **Policy count:** N before, N + 3 after, both printed by S1. On production today: **161 before, 164
  after**, unless 122 lands first and changes N.
- **Unverified until the first run:** the SQL Editor role may `SET ROLE service_role` and `anon` (118 to
  121 did); the unpaid scenarios (I23, I24, L18) set `organizations.is_paid = false` as the owner, and a
  refusal by 092's guard would read TEST FAULT (INCONCLUSIVE), never PASS.

## 5. Tests and counts

| File | Run | Result |
|---|---|---|
| `lib/budget/feeder/extraction.test.ts` | `npx -y tsx lib/budget/feeder/extraction.test.ts` | **78 passed** |
| `lib/budget/feeder/rules.test.ts` | `npx -y tsx lib/budget/feeder/rules.test.ts` | **56 passed** |
| `supabase/migrations/123_preapply_test.sql` | owner, SQL Editor | **not run** (81 expected) |

Extraction covers the allow-list by content (HTML renamed .pdf, PNG named .pdf, SVG, HEIC, empty, over
the cap), page counting, calendar dates, the threshold at 0.69 and 0.7, refund sign rules, strict amount
shapes, page failure without salvage, structural failures, and HOSTILE document text: extra keys such as
`review_state` or `project_id`, category names or ids instead of keys, a line from another category,
script tags and control characters in payee and reasoning, oversized fields, wrong types.
Rules covers review and ingest transitions, partial versus extracted, duplicates across the project and
within a batch, refund caps, Actual with pending and voided entries, the ruling 8 path and the signed link
(other user, other document, expiry, far-future expiry, tampering, wrong key).

**Gates:** `npx tsc --noEmit` exit 0 (no output). `pnpm lint --format json`: no error or warning in any
touched file (`components/budgeting`, `lib/budget`, `lib/server/budget`, `app/api/agency/budget`); the
command exits 1 on 53 pre-existing files elsewhere. Markdown link check under `app/`: clean.
No migration numbered 122 or below, no `supabase/data-fixes` file and no do-not-edit file was edited.

## 6. Security review list

1. **Agency only, every route.** Each feeder route calls `budgetRouteProject()` first
   (`upload/route.ts:35`, `extract/route.ts:56`, `link/route.ts:22`, `file/route.ts:29`, `feeder/route.ts:18`,
   `review/route.ts:34`): session, G1 paid lead agency, org membership, project of that org. No vendor
   route; no vendor policy on the new table (`123:788-807`).
2. **The database agrees.** The ingest table is readable and writable only through
   `current_user_entitled_lead_org_ids()` (`123:788-807`); the register function refuses any other caller
   with 42501 (`123:729-734`); review decisions need a person of the paid lead agency (`123:523-540`).
   anon has no grant (`123:779-781`); no DELETE grant or policy (ruling 4).
3. **Upload allow-list by content and extension,** browser type ignored (`file-type.ts:25-71`), 4 MB cap
   checked from the header and the bytes (`upload/route.ts:46-59`, `file-type.ts:56-58`); the database caps
   size and type again (`123:395-398`).
4. **Ruling 8 path built from the session's project row,** never from the request
   (`upload/route.ts:68`, `storage.ts:17-23`); the database refuses any other path for a new file and
   makes `kind` and `blob_path` immutable, so no update can point a row at another tenant's file
   (`123:430-455`).
5. **Private storage** (`upload/route.ts:70`, `access: "private"`).
6. **Short-lived signed view links** bound to document and user, 300 s (`storage.ts:50-71`,
   `link/route.ts:31`); the file route re-checks session, gate, signature, row and exact path before
   reading a byte (`file/route.ts:29-43`), answers 404 to every refusal, serves only the allow-listed
   type with `nosniff` and no caching, and a locked CSP for images (`file/route.ts:45-56`).
7. **The document is untrusted data.** The prompt says so (`extraction.ts:219-236`); the model has no
   tools (`feeder-extract.ts:28-44`); categories and lines are opaque keys (`extraction.ts:219-236`,
   `feeder.ts:183-201`); the answer is re-parsed against fixed strict schemas and can only propose entries
   for the one document (`extraction.ts:35-50, 190-211`); text is reduced to plain characters
   (`extraction.ts:102-104`); error codes are fixed and the database refuses free text (`123:381-382`).
8. **Below 0.7 always waits for a person,** in code (`extraction.ts:138`) and in the database whatever
   was sent (`123:499-502`); refunds, other currencies, new-category suggestions, missing data and
   suspected duplicates go to review too (`extraction.ts:139-165`, `extract/route.ts:157-167`). The model's
   confidence and reasoning are immutable after insert (`123:505-509`).
9. **Never extracted twice into the ledger** (`123:662-667`); claims are a conditional update on
   `attempts` (`feeder.ts:131-144`); at most 5 attempts (`123:399-400, 658-661`).
10. **No document content in logs.** Logs carry the project id, codes, counts and error NAMES only
    (`upload/route.ts:72, 87`, `extract/route.ts:118, 133, 171, 179`; `serverError` receives `e.name`).
    Residual: `failureResponse()` logs a database error message for kind `error` (`http.ts:73`); a
    Postgres message can quote a value. No feeder path sends document text to the database except the
    entry fields themselves.
11. **AI behind the paid gate with usage counted, on the session client:** `canUseAgencyAi`
    (`extract/route.ts:79`), quota before the claim (`:86-90`), counted once per answered call (`:137`).
12. **No service role.** Every query in `lib/server/budget/feeder.ts` and the routes uses the caller's
    session client; the Blob token is the store's own credential, as in `app/api/upload`.
13. **The vendor's view is unchanged.** Ingest metadata is kept off `source_documents`, which a vendor
    reads whole when shared (`104:838-853`); `vendor-documents.ts:40-44` now copes with a NULL path.

## 7. Open questions for the owner

1. **2b display note.** Built: the Ledger tab says "Actual X, including Y pending review"
   (`ledger-tab.tsx:172-176`). Options: (a) approve as built; (b) also on the Summary tab; (c) no note.
   **Recommend (a), then (b)** in a follow-up (the summary query needs the review column).
2. **'rejected' review state.** Options: (a) keep: a third state, always with an R2 void (built);
   (b) reject as a plain void, review_state left needs_review. **Recommend (a):** the audit trail says a
   person rejected it.
3. **Refund cap.** Options: (a) refunds of one entry never total more than it (built, code and
   database); (b) allow over-refunds. **Recommend (a).**
4. **Currency.** Options: (a) amount as printed, non-USD to review (built); (b) a project currency and a
   currency column (schema change, phase 2); (c) ignore. **Recommend (a) now, (b) when a non-USD client
   appears.**
5. **Synchronous extraction.** Options: (a) the agency's request runs it, up to 30 pages within 300 s
   (built); (b) Vercel Queues or a Workflow. **Recommend (a) for phase 1, (b) with vendor submission.**
6. **Re-reading a partial document.** Options: (a) never once entries exist; enter the rest by hand
   (built, enforced by 123); (b) re-read failed pages only (needs per-page calls). **Recommend (a).**
7. **Voiding an original that has refunds.** Options: (a) allowed, refunds keep lowering Actual (built);
   (b) refused until its refunds are voided (a guard change). **Recommend (b)** in a later migration; the
   UI could warn first.
8. **HEIC.** Options: (a) refuse, ask for JPEG (built); (b) convert on the server. **Recommend (a).**
9. **104's ledger and document policies use `current_user_org_ids()`,** so an unpaid member can still
   write entries through PostgREST (review decisions excepted, 123). Options: (a) leave; (b) move 103
   and 104 to the paid helper in one later migration. **Recommend (b),** ruled separately.
10. **Confidence at or above 0.7 is trusted (ruling 2),** and a hostile document can push the model's
    claim up. Options: (a) keep (built; the other review reasons still apply); (b) review every
    extracted entry in phase 1. **Recommend (a),** with the owner aware.
11. **Signed-link key** derived from `BLOB_READ_WRITE_TOKEN` (no new env var). Options: (a) keep; (b) a
    dedicated secret. **Recommend (a);** rotating the store token simply expires open links.

## 8. Refused, assumptions, stopped on

**REFUSED (out of scope, not built):** any vendor-facing route or vendor write (ruling 5, phase 2); the
service role; pushing, merging, applying or running anything against a database; Vercel Queues or
Workflow; the chart gap prompt (screen 4); editing any do-not-edit file, any migration numbered 122 or
below, or `supabase/data-fixes`.

**ASSUMPTIONS**
- A1. `main` at `51285b6` is the base; 121 is applied (state of record 2026-11-06) and 122 is not yet
  authored or applied. The pre-flight does not depend on 122 either way.
- A2. Amounts are recorded as printed; USD is the working currency for the review rule.
- A3. `claude-sonnet-4-6` through `@ai-sdk/anthropic` reads PDF and image file parts natively and returns
  the structured object. Not exercised in this run (no key); the test script's step 5 is the first proof.
- A4. A receipt's amount is the total paid, tax and tip included.
- A5. Corrected 2026-12-22 (`release/dec22`): the first page count searched the raw bytes, so a PDF with
  compressed page objects counted as 1 page. Pages are now read with the PDF parser on the server, and a
  file whose pages cannot be counted, an encrypted one included, fails with `pages_not_counted` before
  the model is called. It bounds cost and reports "n of m pages"; it is not a security decision.
- A6. A blob stored by an upload that then loses a race, or whose registration fails, stays unreferenced
  (ruling 4: nothing is purged). Logged by count only.

**STOPPED ON:** nothing.
