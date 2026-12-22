# 122: vendor write guards, pass 2 (report)

Branch `feat/122-vendor-write-guards`, from `main` at `c2ce27f`. Authored 2026-11-06, unattended.
**Repaired 2026-12-22** after the first live run of the test (section 10), and **corrected again the same
day** after the second live run refused on `withdrawn`. **Read section 11 first.**
**Migration only.** Nothing is applied, nothing was pushed or merged, and no application code changed. Specification: `docs/vendor-write-pass-2-design.md` (the design).

Files on this branch, and nothing else:

| File | What |
|---|---|
| `supabase/sql-checks/122-drift.sql` | read-only drift check, one result set |
| `supabase/migrations/122_vendor_write_guards_pass2.sql` | the migration |
| `supabase/migrations/122_vendor_write_guards_pass2_down.sql` | the down file |
| `supabase/migrations/122_preapply_test.sql` | the pre-apply test |
| `docs/122-vendor-write-guards-report.md` | this report |

**Every ruling is built on its recommended option. Recommended, owner confirmation required before
apply.** No ruling has been confirmed.

---

## 1. Scope

Rulings 1 (b) and 2 (b): ranks 1 to 10 of the design's section 13, plus `org_members` (ruling 37 (a))
and refusing a partnership whose lead and vendor are the same organization (ruling 6 (a)). Everything
else in the design is 124, for another build: milestone_events (rulings 29 to 32), the two invitation
tables (33, 34), partner_vouches, payment_milestones, onboarding_deployments (38, 39), usage_tracking
and `payment_terms_requests` (40, 41).

Ruling 3 (a), 118's definition of a vendor session, is used everywhere (118:113-118, 118:792-796, as
121:342-350 reused it). A vendor session is a caller who:

- is not on the trusted path (`auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated')`), and
- is not a member of the row's lead organization both before and after the write.

Where a table has no `lead_org_id`, the lead is read through a join that runs under the caller's row
level security. If that lookup returns nothing, the caller is treated as a vendor. The one deliberate
departure is `partner_rfp_response_versions`. Design section 7.4 applies its guard to every non-trusted
session, and RLS gives an agency no insert path there except as a member of the vendor organization.

## 2. Step 0 (read only)

### 2a. Each in-scope finding, checked against the migrations on disk

| Rank | Finding | Confirmed at | Result |
|---|---|---|---|
| 1 | PA-1/PA-2: the vendor UPDATE policy pins only `partnership_id` | 079:1585-1592; agency ALL 079:1570-1577; no later migration names the table (grep 080-121) | confirmed |
| 1 | H2, self-partnership: 087's INSERT check allows `vendor_org_id` to be the caller's own org; nothing compares lead with vendor | 087:566-578, 087:498-517; no CHECK on disk | confirmed (insert path) |
| 2 | PD-2/PD-3: `blob_path`/`blob_url` are unconstrained on insert and on the self-row update | 083:213-258; "Uploaders can update their documents" baseline :1134-1139 (snapshot :237); route `app/api/documents/upload/route.ts:108-109` | confirmed |
| 3 | OM-1: "Org admins add members" lets any owner insert any `user_id` | 079:1740-1742; admin helper 079:466-477 | confirmed |
| 4 | OB-1/OB-2: the vendor UPDATE does not test `project_id` or `org_id` | 079:1296-1303; child table 079:1305-1314 | confirmed |
| 5 | AG-1 to AG-3: the vendor UPDATE pins `assignment_id` to any of the vendor's assignments, nothing else | 079:1699-1708; table scripts/012:17-29 | confirmed |
| 6 | PD-1: the self-row UPDATE policies have no WITH CHECK, and the partner SELECT arms match on `assignment_id` alone | baseline :1134-1139, :1183-1188; 079:1616-1620, 079:1631-1637 | confirmed |
| 7 | SU-1 to SU-3: the vendor INSERT pins only `partnership_id`; the vendor UPDATE has no WITH CHECK | 079:1431-1435, 079:1443-1447 | confirmed |
| 8 | RV-1/RV-2: the vendor INSERT pins only `vendor_org_id` | 079:1371-1373; table scripts/021:3-16, 022 | confirmed |
| 9 | PA-3, self-award | 079:1585-1592 (same policy as rank 1) | confirmed |
| 10 | IN-2: forging a request through the agency UPDATE | 079:1325-1327, 079:1337-1339 | **confirmed in a narrower form**, see below |

**Correction to IN-2 (design 9.3).** "Agencies can update requests to them" (079:1337-1339) has no WITH
CHECK, so Postgres uses its USING (`lead_org_id` is mine) as the check on the new row. Step 2 of the
design's attack can therefore rewrite `vendor_org_id`, but it cannot move `lead_org_id` to a third
agency Z. The forged row stays addressed to the attacker's own organization.

What remains is still a cross-organization write. The victim vendor Y sees, as its own, a request it
never made (079:1329-1331). The unique pair (`vendor_org_id`, `lead_org_id`) then blocks Y's real
request to that organization. Agency Z never sees anything. Ruling 35's guard closes both forms, so this
is not a stop condition, but the severity in the design overstates it.

**Live state not read in the 2026-11-06 run.** The design's section 12 asks for the live catalog to be read first. I could not
do that. The pre-flight and the drift check (section 5) read it at apply time and refuse if it differs.

### 2b. Every legitimate writer, per table

VS is a vendor session, AS an agency session, SR the service role, TP a trusted path.

| Table | Writer | Code | After 122 |
|---|---|---|---|
| project_assignments | AS insert, invited with a note (W1) | `app/api/projects/[id]/assignments/route.ts:164-187` | allowed (PA15) |
| | AS award, complete, decline (W3) | same file :396-408 | allowed: status, awarded_at, updated_at (PA13) |
| | AS award update or insert (W4) | `app/api/agency/rfp-responses/[id]/route.ts:1034-1047` | allowed (PA13, PA14) |
| | VS accept or decline (W2), no UI caller | assignments route :317-330 | allowed (PA1, PA2) |
| | SR, TP | n/a | untouched (PA20) |
| project_documents | AS/VS insert | `app/api/documents/upload/route.ts:86-114`: path `projects/{projectId}/...`, `blob_path: blob.pathname`, `blob_url: blob.url` | allowed if `blob.url` ends in `/` + pathname (PD1, PD17; assumption A3) |
| | AS/VS delete own | `app/api/documents/delete/route.ts:31-37` | allowed; ruling 11 keeps the policy (PD11) |
| | update | none | refused |
| project_messages | AS/VS insert | `app/api/projects/[id]/messages/route.ts:263-279` | allowed with an assignment (PD2, PD14). A vendor message with `assignmentId` NULL already fails today on the `.select().single()` read-back, because the partner SELECT matches `assignment_id` only (083 comment at :285-290). Ruling 13 makes that failure loud. |
| assignment_agreements | AS deploy upsert, dormant | `app/api/projects/[id]/onboarding/deploy/route.ts:154-163` | allowed except over a signed row (ruling 17) (AG10, AG11, AG13) |
| | VS/AS PATCH, no caller | `app/api/projects/[id]/agreements/[agreementId]/route.ts:25, :86-105` | vendor allowed (AG1, AG3, AG4). The agency branch's three statuses are all refused (ruling 16). |
| onboarding_packages | AS insert | `app/api/projects/[id]/onboarding-packages/route.ts:360-374` | allowed when `org_id` (the write org, :364) equals the project's org (OB11); see F7 |
| | VS mark reviewed | `app/api/partner/onboarding-packages/[id]/route.ts:53-62` | allowed once, stamp overwritten (OB1); a second call is refused (F3) |
| partner_status_updates | VS post | `app/api/partner/projects/[projectId]/status-update/route.ts:209-223` | allowed on an awarded assignment (SU1); see F2 |
| | AS resolve | `app/api/agency/projects/[projectId]/status-updates/route.ts:175-181` | untouched (SU13) |
| | AS override insert | same file :334-349, `app/agency/project/page.tsx:222-233` | refused today and unchanged (ruling 24 (c)) |
| partner_rfp_response_versions | VS on submit | `app/api/partner/rfps/[id]/response/route.ts:411-433` | allowed for submitted, shortlisted and meeting_requested; number and content set by the database (RV1, RV2, RV13); see F6 |
| partner_access_requests | VS insert pending | `app/partner/network/page.tsx:542-547`, `app/partner/marketplace/page.tsx:142-146` | allowed (AR1) |
| | AS approve, decline (pending rows only, :801) | `app/agency/pool/page.tsx:861-864`, :895-898 | allowed (AR6) |
| org_members | TP backfill; `handle_new_user` (SECURITY DEFINER) | 079:366; 079:1841-1845, :1918 | untouched |
| | `accept_org_invitation` (SECURITY DEFINER) | 090:553-556, :655 | untouched (OM3) |
| | session code | none: grep of app/, lib/, components/, hooks/; `lib/acting-org.ts:83-87` | n/a |
| partnerships (INSERT) | AS invite, ghost or linked | 087:566-578 | allowed unless lead equals vendor |

**No stop condition holds.**

- **S1:** every finding is on disk, and IN-2 holds in the narrower form above.
- **S2:** every live legitimate write in the table above passes. F6 and F7 (section 6) are the nearest
  cases. Each one refuses only a row that is itself inconsistent, which is exactly what ruling 19 or the
  section 7.4 policy is there to refuse, and each affects only a user who belongs to more than one
  organization.
- **S3:** no recommended option is ambiguous in a way that changes the schema. Interpretations that do
  not change the schema are listed in section 9.

### 2c. The drift counts the rulings depend on

The owner ran the check live on 2026-12-22: B1 to B13 are all 0. `supabase/sql-checks/122-drift.sql` counts them, and section 5 lists
them. Ruling 5 depends on B1 and ruling 6 on B2. The pre-flight refuses while any of B1 to B13 is above
zero.

## 3. Every ruling, as built

| # | Ruling | As built |
|---|---|---|
| 1 | (b) | org_members and the self-partnership join 122; section 11 is 124 |
| 2 | (b) | split: this is 122 |
| 3 | (a) | 118's definition in seven guards; the versions guard covers every non-trusted session (design 7.4) |
| 4 | (B) | vendor UPDATE: `status` and `updated_at` only, `invited` to `accepted` or `declined` only |
| 5 | (a) | every non-trusted session: `id`, `project_id`, `partnership_id`, `created_at` fixed; on insert the project's org must be the partnership's lead. Pre-flight B1 |
| 6 | (a) | ALTER POLICY "Agencies can create partnerships" adds `AND (vendor_org_id IS NULL OR vendor_org_id <> lead_org_id)` to 087's check, which is otherwise kept whole. Pre-flight B2. See residual R1 |
| 7 | yes | `awarded_at`, `invited_at`, `notes`, `responded_at` are outside the vendor allow-list. The ruling also named `completed_at` and `bid_*`; production has neither (section 10.3) |
| 8 | no | the only vendor move is from `invited`. `withdrawn` is the agency's to set and to leave (section 11.2, **not yet confirmed**) |
| 9 | (a) | DROP "Uploaders can update their documents" and "Senders can update their messages"; the guards also refuse UPDATE |
| 10 | (a), trigger half | on insert, for every session: `blob_path` under `projects/{project_id}/` (prefix compared in lower case) and `blob_url` ending in `/` + `blob_path`. The route half is F1 (the parallel build) |
| 11 | (a) | the DELETE policy is kept |
| 12 | yes | ALTER POLICY on the two partner SELECT policies: the assignment arm also needs `pa.project_id = <table>.project_id` |
| 13 | (a) | a vendor insert needs one of the caller's own assignments on that project (documents and messages) |
| 14 | (a) | guarded |
| 15 | yes | vendor: `sent`/`viewed` to `viewed`/`signed`/`declined`; on signing, `signed_at := now()` and `signed_by := auth.uid()`; otherwise the signature fields are frozen |
| 16 | (b) | an agency sets status only to `pending` or `sent`, on insert and on update, and never writes the signature fields (A5) |
| 17 | (a) | an agency write never moves a signed agreement |
| 18 | (a), database half | a reviewed package refuses every vendor change. The route half is F3 |
| 19 | yes | every non-trusted session: `id`, `project_id`, `partnership_id`, `org_id`, `created_at` fixed; on insert `org_id` must equal `projects.org_id`. Pre-flight B3 |
| 20 | (b) | the assignment must be `awarded` |
| 21 | no | a `removed` partnership is refused. `suspended` and `terminated` are not (A6) |
| 22 | (a) | vendor UPDATE refused by the guard; the policy is kept, so the policy count does not move |
| 23 | (a), database half | notes starting with `[Agency override]` (after leading spaces) are refused. The route strip is F2 |
| 24 | (c) | out of 122; recorded as defect F10 |
| 25 | (a) | the guard copies `proposal_text`, `budget_proposal`, `timeline_proposal`, `attachments` from the bid. Pre-flight checks the four types match |
| 26 | (a) | `version_number := max + 1` under a `FOR UPDATE` lock on the bid. The route read-back is F6 |
| 27 | yes | the bid must be `submitted`, `shortlisted` or `meeting_requested` |
| 28 | (a) code, (b) case by case | the agency reader filter is F6. Existing mismatched rows are drift B10, which blocks apply until the owner decides them |
| 29-32 | n/a | 124, not built |
| 33, 34 | n/a | 124, not built |
| 35 | yes | the guard of design 9.4: organization columns fixed for everyone (closes IN-2); vendor inserts `pending` only, `reviewed_at` NULL, default timestamps, no update; agency changes only `status`, `reviewed_at`, `updated_at`, and only `pending` to `approved` or `declined` |
| 36 | no | no discoverability rule |
| 37 | (a) | DROP "Org admins add members". The pre-flight first requires: `accept_org_invitation(text)` and `handle_new_user()` are SECURITY DEFINER; an enabled trigger on `auth.users` calls `handle_new_user()`; no SECURITY INVOKER public function inserts into org_members |
| 38-41 | n/a | 124 or separate items |
| 42 | yes, code | F2 to F5 and F8, not made |
| 43 | no | no grant changes; self-check S4 proves it |
| 44 | separate | not touched |

## 4. Migration 122

- **Transaction.** `BEGIN;` is at line 187 and the only `COMMIT;` at line 1414. The markers are
  `-- >>> 122 BODY START` at line 188 and `-- <<< 122 BODY END` at line 1413.
- **The test copy.** In `122_preapply_test.sql` the markers are at lines 899 and 2124 (BEGIN 143,
  ROLLBACK 2348). A script compared the two marked blocks byte for byte: identical, 66875 bytes, sha256
  `d739bfce2f4b4b4a9cec8a71d3c5dc11ad74e4e0c6be75a8efea524f2724fbc7`.
- **Down file.** `BEGIN;` is at line 30 and `COMMIT;` at line 147. It refuses while 126 is applied.
- **The eight functions.** Each is SECURITY INVOKER with `SET search_path = public, pg_temp`, and
  EXECUTE is revoked from PUBLIC, anon and authenticated. Each trigger is `CREATE OR REPLACE TRIGGER
  <table>_write_guard BEFORE INSERT OR UPDATE FOR EACH ROW` (tgtype 23). No SECURITY DEFINER exception
  was needed.
- **Re-runs.** The file is idempotent: CREATE OR REPLACE, DROP POLICY IF EXISTS, ALTER POLICY. A second
  run is recognised by its first trigger, and its NOTICE reads "122 already applied".
- **Policy count.** 161 before and **158** after (minus 3 for rulings 9 and 37), as the design predicted.
  Both the post-check and self-check S1 assert 161 and 158.
- **Pre-flight LG122.** It refuses, with nothing written, unless all of these hold:
  - the session is on the trusted path;
  - 121 is applied;
  - the helpers exist;
  - there are 161 public policies (158 on a re-run);
  - the nine guarded tables carry exactly the 31 kept policies plus the 3 to drop, all PERMISSIVE TO
    authenticated;
  - the four altered policies read as 079 and 087 wrote them;
  - no other trigger is on the guarded tables;
  - the exact column lists of the six deny-by-default tables match (`project_assignments`: the live
    list measured 2026-12-22; the other five: scripts/012, 021-022, 024, 028 and 008, as 079 renamed
    them);
  - the columns the guards read exist;
  - the `now()` defaults are in place where a guard compares with `now()`;
  - the four copied version columns have the same types;
  - the five status vocabularies match;
  - the ruling 37 function checks pass;
  - drift B1 to B13 are all 0.

### Pre-apply test

- **Expected assertions: 114 scenarios + 8 self-checks + M = 123.** The scenarios break down as PA 31,
  PD 20, AG 13, OB 13, SU 14, RV 13, OM 3, AR 7.
- **INCONCLUSIVE by design: none.** NO SUBJECT is possible if production lacks one of these: a third
  organization with no partnership or access request with either side, or a profile email for the vendor
  (PA18) or for the agency member (OM3).
- **Not discriminating by design.** These are the legitimate writes, and three refusals that already hold
  (PA21, PD7, RV12), with the same expectation before and after:
  - PA1, PA2, PA13, PA14, PA15, PA20, PA21, PA29, PA30, PA31;
  - PD1, PD2, PD7, PD11, PD12, PD14, PD17, PD19;
  - AG1, AG3, AG4, AG10, AG13;
  - OB1, OB11;
  - SU1, SU12, SU13;
  - RV1, RV2, RV12, RV13;
  - OM2, OM3;
  - AR1, AR6.
- **Rewritten rather than refused after 122.** AG2 (the forged signer and date are stamped over), OB2
  (the future stamp is replaced), RV7 (the forged price is copied over from the bid) and RV10 (the
  version number is reassigned).
- **Self-checks.**
  - S1: 161 before, 158 after.
  - S2: no other policy changed.
  - S3: the four altered policies keep their command, kind, roles and untouched half, and carry the new
    predicate.
  - S4: no grant changed outside the new functions.
  - S5: the eight functions are invoker, pinned, and not executable by anon, authenticated or PUBLIC.
  - S6: the eight triggers have tgtype 23 and are enabled; other triggers on the ten tables are
    unchanged.
  - S7: no row written.
  - S8: the org_members writers are SECURITY DEFINER, and the three dropped policies were present before
    and are gone after.
- **Run live once, before the repair** (34 PASS, 76 FAIL, 1 INCONCLUSIVE). The second live run
  refused in the pre-flight (section 11). The corrected test has run only locally: 123 PASS.

## 5. Drift check

`supabase/sql-checks/122-drift.sql` is read-only and returns one result set. It writes nothing: no
TEMP table, no function, no DDL.

| Row | Counts | Ruling | Enforced |
|---|---|---|---|
| B1 | assignments whose project's org is not the partnership's lead | 5 | pre-flight |
| B2 | partnerships with lead = vendor | 6 | pre-flight |
| B3 | packages whose `org_id` is not the project's | 19 | pre-flight |
| B4 | documents whose `blob_path` is not under `projects/{project_id}/` | 10 | pre-flight |
| B5 | documents whose `blob_url` does not end in `/` + `blob_path` | 10 | pre-flight |
| B6, B7 | documents or messages whose assignment is on another project | 12 | pre-flight |
| B8 | replies whose parent is on another project | 4.4 | pre-flight |
| B9 | status updates whose chain is broken | 6.4 | pre-flight |
| B10 | versions whose lead or vendor differs from the bid's | 7.4, 28 | pre-flight |
| B11 | signed agreements without a stamp | 15 | pre-flight |
| B12 | reviewed packages without a stamp, or with a future stamp | 18 | pre-flight |
| B13 | decided access requests without `reviewed_at` | 35 | pre-flight |
| R1-R14 | counts the rulings asked to read; R13 is the row counts, R14 the assignments per status | 20, 21, 23, 26, 37 and others | record only |
| 3 COLUMNS | the live columns, NOT NULL flags and defaults of the ten tables | n/a | compare with the pinned lists |
| 4 POLICIES | the policies on the ten tables, and the public total (expected 161) | n/a | record |
| 5 TRIGGERS | the triggers on the ten tables | n/a | record |
| 6 FUNCTIONS | ruling 37's `prosecdef` checks | 37 | pre-flight |
| 7 STATUS LISTS | each live status CHECK against the list 122 expects | 4, 15, 18, 27, 35 | pre-flight |

The owner decides any B row before apply. Neither the drift check nor 122 changes a row.

**Read B5 with care.** If the rows it lists were written by `/api/documents/upload`, then my assumption
about the format of `blob.url` (A3) is wrong, not the rows. In that case ruling 10's url rule would
refuse every future upload: **do not apply**, and re-rule.

## 6. Code changes needed by legitimate writers (findings, not made)

None of these is needed for a legitimate write to keep working, except where F6 and F7 say so for users
who belong to more than one organization. Each item maps a new refusal to the right status code, or
closes something a trigger cannot.

- **F1 (ruling 10, required; the parallel build).** `app/api/documents/[id]/route.ts:78` (`get`) and
  `app/api/documents/delete/route.ts:31` (`del`) must refuse a row whose `blob_path` is not under
  `projects/{project_id}/`. The trigger cannot fix rows that already exist.
- **F2 (rulings 20, 23, 42).** `app/api/partner/projects/[projectId]/status-update/route.ts`:
  - it returns 500 with the database message at :225-228; map 42501 to 403;
  - `parseBody` (:46-51) should strip a leading `[Agency override]`, or a vendor typing it is refused;
  - the no-id branch (:176-183) picks the most recent assignment of any status. The UI caller
    `app/partner/projects/page.tsx:205-208` sends no id. With UNIQUE (project, partnership)
    (scripts/010:91) and one linked partnership per lead and vendor pair (084:107), there is one
    candidate per partnership, so this is latent. Add `.eq("status", "awarded")` to match the
    requested-id branch (:167).
- **F3 (rulings 18, 42).** `app/api/partner/onboarding-packages/[id]/route.ts`: read `status` at :34 and
  return 200 unchanged when the package is already `reviewed`, instead of the 500 at :64-66. The UI hides
  the button once a package is reviewed (`app/partner/onboarding/page.tsx:602`), so only a double click
  hits this.
- **F4 (rulings 16, 42).** `app/api/projects/[id]/agreements/[agreementId]/route.ts:105` throws, giving
  a 500; map 42501 to 409. The agency branch's allow-list (:25) now has no status an agency may set.
  The route has no caller.
- **F5 (ruling 17).** `app/api/projects/[id]/onboarding/deploy/route.ts:164` only logs a refused
  re-deploy over a signed agreement. It is dormant.
- **F6 (rulings 26, 28, section 7.4).** `app/api/partner/rfps/[id]/response/route.ts`:
  - read the stored number back (`.select("version_number").single()` at :425) and drive the milestone
    type from it, instead of from `nextVersion` (:418, :564);
  - the payload's `vendor_org_id` is `writeOrgId` (:421), but the bid may belong to another of the
    caller's organizations (the lookup at :336 is `.in(callerOrgIds)`). Use the bid's `vendor_org_id`.
    Otherwise the new policy refuses that version. The refusal is only logged (:434-444) and the save
    still succeeds.

  Separately, the agency reader (`app/api/agency/rfp-responses/route.ts:415-421`) should keep only
  versions whose `vendor_org_id` is the bid's vendor (ruling 28 (a)).
- **F7 (ruling 19).** `app/api/projects/[id]/onboarding-packages/route.ts:364` writes `org_id:
  writeOrgId`, but it checks only that the project's org is among the caller's organizations (:166).
  For a user in two lead organizations acting as one while the project belongs to the other, the insert
  is now refused (500 at :376-379). Write `org_id: project.org_id`.
- **F8 (ruling 42).** `app/api/projects/[id]/assignments/route.ts:332` throws on 42501 in the vendor
  PATCH; map it to 403.
- **F9.** The messages route vendor branch (`app/api/projects/[id]/messages/route.ts:267`) accepts
  `assignmentId` NULL. That insert already fails on read-back and now fails in the guard. Optionally
  require `assignmentId` for vendors.
- **F10 (ruling 24).** The agency override POST
  (`app/api/agency/projects/[projectId]/status-updates/route.ts:334-349`) and the browser override
  (`app/agency/project/page.tsx:222-233`) are refused today and unchanged.

## 7. Security review list

All references are to `supabase/migrations/122_vendor_write_guards_pass2.sql` unless named.

1. **The trusted-path tests**, the first statement of every guard: :521, :627, :706, :782, :899, :1003,
   :1113, :1202. A caller with no uid that is not anon or authenticated passes untouched.
2. **The agency tests, before and after**: :552, :658, :730, :796-797, :924, :1013-1014, :1220. The PA,
   OB and AR guards test one organization, because the link column is fixed earlier in the same guard
   (:526-536, :904-922, :1207-1217).
3. **Lead lookups under the caller's row level security**: :538, :542 (PA), :657 (documents), :729
   (messages), :786-793 (AG), :916 (OB), :1007-1010 (SU). If the lookup returns nothing, the caller fails
   closed.
4. **Stamping instead of comparing**: :855-856 (signature), :961 (`partner_reviewed_at`), :1144-1148
   (content copied under `FOR UPDATE`), :1162 (`version_number`).
5. **The document path rule**: :640-650. The prefix is compared in lower case, and `blob_url` must end
   in `/` + `blob_path` (A3).
6. **The policies**: DROP at :1299, :1300, :1303; ALTER at :1307-1321 and :1324-1330 (ruling 12),
   :1335-1342 (versions), :1345-1353 (ruling 6; the new clause is :1352).
7. **Pre-flight LG122**: :192-498. Ruling 37 is at :413-429 and the drift checks at :431-492.
8. **Post-check**: :1359-1412.
9. **Down file**: `122_vendor_write_guards_pass2_down.sql:69-125` restores the baseline (:1134-1139,
   :1183-1188), 079 (:1740-1742, :1607-1621, :1631-1637, :1371-1373) and 087 (:566-578), verbatim.

### Residual findings (not closed by 122)

- **R1.** Ruling 6 (a) closes only the INSERT path. A ghost partnership (vendor NULL) whose
  `partner_email` belongs to a member of the lead organization can still be claimed later with
  `vendor_org_id = lead_org_id`. The 087 update guard checks only email membership (087:626-646). Ruling
  5 still stops the cross-organization assignment that would follow. Recommendation for 124: add lead
  not equal to vendor to `partnerships_guard_identity_columns` (ruling 6 (b)).
- **R2.** "Agencies can resolve status updates" (079:1425-1429) has no column limit, so an agency member
  can rewrite a vendor's status content on its own project. This was not ruled.
- **R3.** IN-2's severity: see section 2a.

## 8. Apply order

1. The owner confirms every ruling in section 3.
2. Deploy F1 (the parallel build). F2 to F8 are recommended first: they work both before and after 122.
3. Run `supabase/sql-checks/122-drift.sql`. Decide every B row, and compare the 3 COLUMNS rows with the
   lists pinned in the pre-flight (:325-341), and read the 7 STATUS LISTS rows.
4. Run the migration header's P1 to P3 and record the answers.
5. Paste `122_preapply_test.sql` once. The first line must read "SAFE TO APPLY 122." (123 assertions).
6. Dry run: change the COMMIT at line 1414 to ROLLBACK and run the file. P3 must be unchanged.
7. Restore COMMIT and run the file for real. Then run V1 to V4; V4 expects 158.
8. Update the migrations table in `LIGAMENT_CONTEXT.md` and the state of record. This branch does not.
   The next free number is 124.
9. Then 123, 125 and 126, in that order, with the corrected files of section 11.5.

Rollback: `122_vendor_write_guards_pass2_down.sql`, which takes 158 back to 161. Any later migration comes
down first: 126, 125, 123, then 122.

## 9. Refused, assumptions, stopped on

- **Refused.** Nothing.
- **Stopped on.** Nothing. S1 to S3 were checked (section 2).
- **Assumptions.**
  - **A1.** Migrations 071 to 121 are applied and there are 161 public policies (the brief). The live
    catalog was not read; the pre-flight checks it. Confirmed live 2026-12-22: 161.
  - **A2.** (**Wrong for `project_assignments`**, corrected in section 10.3.) The live columns match scripts 010, 012, 021, 022, 024, 027, 028 and 008 as 079 renamed
    them. If not, the pre-flight refuses.
  - **A3.** For a private store, Vercel Blob's `put().url` is the store origin, then `/`, then
    `pathname`, with no query string. The upload route's path characters (`[a-zA-Z0-9._/-]` and UUIDs)
    need no encoding. Drift B5 tests this on live rows.
  - **A4.** An UPDATE with RETURNING needs the new row to pass the caller's SELECT policies (design A4).
    The phase-1 expectations of PD3, PD8 and AG7 rely on this; if it is wrong they read INCONCLUSIVE,
    never PASS.
  - **A5.** Ruling 16 (b) is read as covering inserts too, and as making the signature fields never the
    agency's. No agency writer sets them.
  - **A6.** Ruling 21 refuses only `removed`, as worded; `suspended` and `terminated` can still post.
  - **A7.** Ruling 3 (a) is applied to versions as design 7.4 specifies (every non-trusted session),
    not split into vendor and agency.
- **Not done, by instruction.** No application code, no push, no merge, no apply, no database run, and
  no edits to LIGAMENT_CONTEXT, the roadmap, the state of record or the test scripts.

## 10. Repair, 2026-12-22

**History.** Line numbers and counts in this section describe commit `3e05ac0`. Section 11 supersedes them,
and closes the second and third items of 10.6.

The owner ran the pre-apply test in the Supabase SQL Editor. It rolled back with 34 PASS, 76 FAIL and 1
INCONCLUSIVE. The repair was done against a local embedded Postgres (PGlite 0.6.4, PostgreSQL 19.0). It
is not the live database; section 10.6 lists what it cannot prove. The original test, unmodified, gives
the same 34, 76 and 1 there.

### 10.1 Root cause of 42601

**The fault was in the migration, not in the test's wrapper.** Run directly, the original migration file
fails at line 265:

```sql
IF v_n <> CASE WHEN v_present THEN 158 ELSE 161 END THEN
```

PL/pgSQL ends an `IF` condition at the first `THEN` that is not inside parentheses. It therefore read
`v_n <> CASE WHEN v_present` as the whole condition: "syntax error at end of input". Two more conditions
had the same fault (original lines 282 and 1351). All three now have the `CASE` in parentheses (lines
266, 283 and 1354). Nothing about what they check changed.

Because the migration never took effect, phase 2 repeated the old behavior. That is why nearly every row
that expects a change read FAIL.

### 10.2 Test harness

If the migration raises, the test now stops and reports only that error: code, message, detail, hint and
context. A syntax error carries no line number there. To get one, run the migration file itself with
COMMIT changed to ROLLBACK.

### 10.3 Column corrections

| Where | Was | Now |
|---|---|---|
| migration, pinned `project_assignments` list (:324) | the scripts/010 list, with `completed_at` and `bid_*` | the ten live columns |
| migration, comments (:318, :510) | named `completed_at` and `bid_*` | name the live columns |
| test PA10 | vendor sets `completed_at` | vendor sets `responded_at` |
| test PA11 | vendor overwrites `bid_notes` | vendor overwrites `notes` |
| test PA15 | agency invites with `bid_notes` | agency invites with `notes` |

The pinned list was a second blocker: with only the syntax fixed, the pre-flight would have refused the
live table. The down file and the drift check name no absent column. The other nine tables needed no
change that the evidence supports, but see section 10.6. No expectation was weakened.

### 10.4 PD7

PD7 is a vendor filing a document under another vendor's assignment. The design expected it to succeed
before 122. It is already refused: the insert policy from 083 (:252-259) looks the assignment up in a
subquery, and that subquery runs under the caller's own row level security, so the vendor cannot see the
other vendor's assignment and the check fails with 42501. Proved locally: the vendor sees 0 such rows,
and when a temporary policy made that one row visible the insert succeeded.

PD7 now expects 42501 in both phases, with PD1 (the same insert with the vendor's own assignment,
accepted in both) as its control. PD7 can therefore no longer show that 122 changed anything, so **PD20**
was added: a vendor files a document with no assignment, accepted before 122 and refused after (ruling
13). That is why the count is 112 and not 111.

### 10.5 Local results

| Step | Result | Public policies |
|---|---|---|
| drift check | B1 to B13 all 0 | 161 |
| pre-apply test | 112 PASS, 0 FAIL, 0 INCONCLUSIVE | 161 before, 158 after, 161 once rolled back |
| apply 122 | applied | 161 to 158 |
| run 122 again on top | "already applied", unchanged | 158 |
| down file | policies, triggers and functions identical to before 122 | 158 to 161 |
| test again after down | 112 PASS | 161 |
| apply 122 again | applied | 161 to 158 |

The pre-flight also refused, with LG122, each of six deliberately altered databases: an extra column, a
missing column, a B1 row, an extra policy, an extra status value and a missing status CHECK.

### 10.6 Still unproven

- Anything about the live database beyond the facts the owner measured. The repaired test has not run
  live.
- The exact live columns of the other five pinned tables. The local tables come from the same scripts as
  the pinned lists, so their agreement proves nothing. Compare the drift check's 3 COLUMNS rows with
  :326-337. The pre-flight refuses if they differ.
- The live types and defaults of `notes`, `invited_at` and `responded_at`, the status CHECKs and the
  `now()` defaults. The pre-flight checks the last two.
- Behavior on production's Postgres version and under the SQL Editor's role.
- Two sessions submitting a version at once (the local database has one connection).
- The app itself, and A3 (the format of `blob.url`) beyond B5 being 0.

### 10.7 App code using the missing columns (not changed)

| Where | Use | Today | Smallest fix |
|---|---|---|---|
| `app/api/projects/[id]/assignments/route.ts:170` | writes `bid_notes` when the agency invites with a note | fails: 500 "Failed to create assignment". Without a note this line is skipped. No screen calls it | `insertPayload.notes = notes` |
| `app/api/projects/[id]/partner/route.ts:56`, `:133` | reads and returns `bid_notes` | always fails: 500 "Failed to load project". No caller | select and return `notes`, or delete the route |

Nothing in the app reads or writes `completed_at`, `bid_amount` or `bid_submitted_at` on
`project_assignments`. Outside the app, `scripts/sql/sweep-confirm.sql:328-330` counts `bid_notes` and
would fail with 42703.

**A second fault hides the first.** Both routes also select `projects.title` (assignments `:124` and
`:300`; partner `:60`). `lib/engagement-history.ts:37-40` records a live check of 2026-08-14 that the
column does not exist. If that is still true, inviting returns 404 "Project not found or access denied",
with or without a note, and a status change returns 404 "Assignment not found", before `bid_notes` is
reached. Both routes would then also need `title` changed to `name`. Not re-checked live.

### 10.8 Migrations 123 and 125 (report only)

Both were read with `git show` from `feat/actuals-feeder-p1` and `feat/vendor-expertise` and run in the
same local database, in order after 122. **Neither raised an error, and neither has the 10.1 fault.**

| Step | Result | Public policies |
|---|---|---|
| 123 test | 81 PASS, 0 FAIL, 0 INCONCLUSIVE | 158 before, 161 after |
| 123 apply | applied; 1 placeholder row converted | 158 to 161 |
| 125 test | 58 PASS, 0 FAIL, 0 INCONCLUSIVE | 161 before, 168 after |
| 125 apply | applied | 161 to 168 |
| 125, 123 and 122 down files | each restored its count | 168, 161, 158, 161 |

- With no second paid agency in the data, the 125 test reads 55 PASS and 3 INCONCLUSIVE (X8, X9, X10), as
  its header says it will.
- Both tests share the weakness fixed in 10.2: if the migration raises, they carry on and cut the message
  to 300 characters (`123_preapply_test.sql:1349-1350`, `:1521-1523`; `125_preapply_test.sql:829-830`,
  `:1018-1020`). Proposed fix: the same early stop.

## 11. Correction against the live structure, 2026-12-22

The repaired 122 refused on the live database: `project_assignments.status` allows six values there, not
five. The sixth is `withdrawn`. The local copy used in section 10 had been built from repository files,
which do not match production. This section replaces it with a copy built from the live structure itself
(`live-snapshot.json`, read from production on 2026-12-22; it holds no rows).

### 11.1 The local copy

All public tables, columns, defaults, constraints, indexes, access rules, functions, triggers and grants
were created from the snapshot, then read back and compared: **0 differences**. What it does not reproduce:

- **Version.** PGlite runs PostgreSQL 19.0; production runs 17.6.
- **`profiles.notify-new-user`** is a stub (AFTER INSERT, does nothing). Its real timing and events are
  not in the snapshot.
- **`partnerships_guard_identity_columns`** is taken from
  `093_partnership_claim_and_column_guard.sql:666`, its latest definition on disk.
- **The `auth` and `storage` schemas** and `auth.uid()` are stubs. The extensions pg_net, vault and
  pg_stat_statements are absent.
- **Rows** are fictional. They were built twice: once with organization ids equal to user ids for the
  tested pair, once with different ids. Every run below was done on both, with the same result.

### 11.2 Withdrawn

**Recommended, owner confirmation required before apply:** withdrawn belongs to the agency. A vendor can
neither set it nor move out of it, nor touch `updated_at` on such a row. An agency can do both.

**Nobody writes it today.** In `app/api/projects/[id]/assignments/route.ts` a vendor may send only
`accepted` or `declined` (:318) and an agency only `awarded`, `completed` or `declined` (:391).

The committed transition rule would already have refused these vendor writes. The new rule states it
explicitly, with its own message. Tests PA22 to PA28 and SU14 are refused after 122 and succeeded before
it; PA29 to PA31 show that the agency keeps the right.

### 11.3 Every other live fact in 122

The status list was the **only** remaining mismatch. The six pinned column lists, the `now()` defaults, the
four copied types, the other status lists, the policy names and text, the function signatures, the
triggers and the count of 161 all match the live structure.

### 11.4 Results

| Migration | Test | Public policies | Down file |
|---|---|---|---|
| 122 | 123 PASS, 0 FAIL, 0 INCONCLUSIVE | 161 to 158 | back to 161, identical |
| 123 (corrected) | 81 PASS, 0, 0 | 158 to 161 | back to 158, identical |
| 125 (corrected) | 58 PASS, 0, 0 | 161 to 168 | back to 161, identical |
| 126 (corrected) | 65 PASS, 0, 0 | 168 to 167 | back to 168, identical |

- Each was applied, taken down and applied again. A second run of 122 or 126 reports "already applied"; 123 and 125
  refuse a second run by design.
- **After all four**, every scenario of every test was run again on the final state: 122 114 of 114, 123
  72 of 72, 125 48 of 48, 126 54 of 54. The self-checks that compare with "before the migration" cannot
  hold there and were left out (122 S1, S8; 123 S1; 125 S1; 126 S1, S5).
- **Four down files in reverse:** 167, 168, 161, 158, 161, and 0 differences from the snapshot.
- **Wrong order is refused**, with nothing changed: 126 without 122, 122 after 123, 122 again after 126,
  and 122's down file while 123 or 126 is applied.

### 11.5 122 and 126

126 was written without 122. Its original file passed its own test on top of 122 and still broke it: 126 drops the
policy through which a vendor could read `public.projects`, and 122's status-update guard reads the
project's organization there. **After the original 126, no vendor could post a status update** (SU1 and
SU12, 42501). It also stacked a second guard on `project_assignments`.

The corrected 126 removes its own assignment guard, because 122's already refuses everything it refused.
It requires 122's guards to be in place, and re-creates 122's status-update guard with one change: the
project's organization is read through 126's function `vendor_awarded_projects(uuid[])`. Its down file
restores 122's version. One guard remains on each table.

The corrected files are not in this repository. They are in
`/Users/gam/ligament-reports/live-copy-2026-12-22/lab/fixed/`, with patches in `lab/patches/`. The
branches of 123, 125 and 126 were not edited: **do not run their own copies of 126.** For 123 and 125 the
migrations' SQL is unchanged; only comments and the tests' early stop differ.

### 11.6 Still unproven

- Live rows. 122's B1 to B13 were 0 on 2026-12-22 and must be read again before apply.
- PostgreSQL 17.6 itself, and anything changed in production after the snapshot.
- Two sessions at once, the app itself, and A3 beyond B5 being 0.
- The real `notify-new-user` trigger.

### 11.7 App findings (not changed)

`app/api/projects/[id]/assignments/route.ts`: `projects.title` (:124, :300) and `bid_notes` (:170) are
confirmed absent from the live structure, so section 10.7 holds. The route also sets the project status to
`open` (:194) and `in_progress` (:419), and the live CHECK on `projects.status` allows neither.
