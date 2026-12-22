-- =====================================================================
-- 122 PRE-APPLY TEST. ONE PASTE. APPLIES 122, WRITES, READS, THEN ROLLS BACK.
--
-- AUTHORED 2026-11-06 on feat/122-vendor-write-guards. RUN LIVE 2026-12-22: 34 PASS, 76 FAIL, 1
-- INCONCLUSIVE, rolled back; the migration did not compile (42601). REPAIRED the same day and run to
-- "SAFE TO APPLY" on a LOCAL database built from repository files. SECOND LIVE RUN 2026-12-22: the
-- pre-flight refused, because project_assignments.status has a sixth live value, withdrawn. Corrected
-- and run to "SAFE TO APPLY" on a local copy of the LIVE structure with fictional rows (report section
-- 11). NOT YET RE-RUN LIVE. OWNER-RUN, in the Supabase SQL Editor.
-- The inlined migration code below (inside the $m122$ string) is 122_vendor_write_guards_pass2.sql
-- from the line "-- >>> 122 BODY START" to the line "-- <<< 122 BODY END" inclusive: the whole body
-- between BEGIN; and COMMIT;. Both files carry those two marker lines, so the copies can be compared
-- mechanically (grep -b for the markers, then cmp from each START offset). If you edit the
-- migration, re-copy the marked block here and re-check.
--
-- 071-121 ARE LIVE. This test applies only 122, inside its own transaction, between phase 1 and
-- phase 2.
--
-- LESSONS APPLIED (118-121): (1) subjects are selected through partnerships.vendor_org_id (never the
-- old partner_id); (2) every "char" catalog column (tgenabled) is cast to text before || or
-- comparison output (42725); (3) NO TEMP TABLE AND NO pg_temp FUNCTION (42P01 in the SQL Editor):
-- everything lives inside the one DO block; (4) the SQL Editor shows only the last statement's
-- result, so the final RAISE carries the whole result.
--
-- WHAT 122 MUST SHOW. For every in-scope finding, the attack (accepted before 122, refused or
-- rewritten after) and the legitimate write (accepted in both phases):
--   PA  project_assignments: a vendor repoints project_id or partnership_id, self-awards, completes,
--       reverses a decline, withdraws, or sets an agency column (rank 1, rank 9); an agency inserts or
--       repoints across organizations, and a vendor-only organization partners with itself and
--       assigns itself to another agency's project (rank 1, H2, rulings 5 and 6). A vendor sets or
--       leaves withdrawn, which belongs to the agency (PA22 to PA31). The vendor's
--       accept or decline, the agency's award and invite, and the service role still work.
--   PD  project_documents, project_messages: a stored file outside the project, a mismatched url,
--       no assignment (another vendor's is already refused by 083), a repoint by update, a rewritten message, a cross-project reply,
--       a backdated row; a row of another project no longer visible (ranks 2 and 6). The upload,
--       the message, the reply, the delete and the agency's read still work.
--   AG  assignment_agreements: a forged signer or date (rewritten after), a revoked signature, a
--       moved agreement, a swapped link or type; the agency marking signed or re-deploying over a
--       signature (rank 5). The vendor's view, sign and decline and the agency's deploy still work.
--   OB  onboarding_packages: a future stamp (rewritten after), an un-review, a re-review, a moved
--       package, a rewritten link, message or date; the agency's mismatched or moved package (rank
--       4). The vendor's review and the agency's send still work.
--   SU  partner_status_updates: another lead's project, a broken chain, an edit, a resolved or
--       backdated post, the agency marker, an unawarded assignment, a removed partnership (rank 7).
--       The vendor's post and the agency's resolve still work.
--   RV  partner_rfp_response_versions: another vendor's bid, another lead, an awarded or draft bid,
--       a forged price or number (rewritten after), a backdated or mislabelled version (rank 8). The
--       submit and resubmit still record a version.
--   OM  org_members: an owner adds another user (ruling 37). The service role and
--       accept_org_invitation still work.
--   AR  partner_access_requests: a self-approved, pre-reviewed or backdated request; the two-step
--       vendor rewrite; the agency rewriting the requester (rank 10). The request and the approval
--       still work.
--   SELF-CHECKS: the public policy count is 161 before and 158 after; no policy but the seven ruled
--   changed; the four altered keep their command, roles and untouched half; no grant changed
--   outside the new functions; the eight functions are invoker, pinned, not executable by anon or
--   authenticated; the eight triggers are BEFORE INSERT OR UPDATE FOR EACH ROW and enabled, every
--   other trigger on the ten tables unchanged; 122 writes no row; the org_members writers are
--   SECURITY DEFINER and the three dropped policies are gone.
--
-- PHASES: phase 1 BEFORE 122, phase 2 AFTER 122. EVERY SCENARIO RUNS IN EVERY PHASE. A phase-1
-- mismatch is INCONCLUSIVE (the premise is wrong), never PASS; a phase-2 mismatch is FAIL.
--
-- =====================================================================
-- HOW TO RUN IT
-- =====================================================================
--   1. Run supabase/sql-checks/122-drift.sql first. If any B row is above 0, the inlined pre-flight
--      refuses and this test stops with that one LG122 message: that is the intended answer.
--   2. Paste THIS ENTIRE FILE into one Supabase SQL Editor tab.
--   3. Run it ONCE, as one statement batch.
--   4. READ THE ERROR MESSAGE. That is where the result is.
--
-- >>> THIS FILE ENDS IN AN ERROR. THE ERROR IS THE RESULT. <<<
-- >>> "Success. No rows returned" MEANS THE RUN DID NOT WORK. <<<
--
-- READ THE FIRST LINE:
--     "SAFE TO APPLY 122."       -> and only this.
--     "DO NOT APPLY 122 YET."    -> INCONCLUSIVE or NO SUBJECT.
--     "DO NOT APPLY 122."        -> an assertion FAILED, the test is broken, or THE MIGRATION ITSELF
--                                   RAISED: then only that error is shown (code, message, detail,
--                                   hint, context) and no assertion is listed.
-- Rows read PASS, FAIL, INCONCLUSIVE, NOT DISCRIMINATING (same expectation in both phases, reported
-- as PASS with that note) or NO SUBJECT (reported as INCONCLUSIVE, never PASS).
--
-- EXPECTED COUNT: 114 scenarios + 8 self-checks + M = 123 assertions (PA22 to PA31 and SU14, the
-- withdrawn status, were added on 2026-12-22).
--
-- INCONCLUSIVE BY DESIGN: NONE. Every scenario needs only: a partnership whose vendor organization has
-- a member outside the lead organization, a project of that lead, an agency member, a third
-- organization with no partnership or access request with either side, and profile emails for the
-- vendor and the agency member (PA18, OM3). If one is missing the rows that need it read NO SUBJECT
-- and the headline reads "DO NOT APPLY 122 YET."; that is not a 122 fault, read the SUBJECT line.
--
-- NOT DISCRIMINATING BY DESIGN (same expectation before and after 122, reported as PASS with that
-- note): PA1, PA2, PA13, PA14, PA15, PA20, PA21, PA29, PA30, PA31; PD1, PD2, PD7, PD11, PD12, PD14, PD17, PD19; AG1,
-- AG3, AG4, AG10, AG13; OB1, OB11; SU1, SU12, SU13; RV1, RV2, RV12, RV13; OM2, OM3; AR1, AR6. These are
-- the legitimate writes 122 must leave alone, and three refusals that already hold (PA21, PD7, RV12).
--
-- =====================================================================
-- THE SUBJECTS
-- =====================================================================
-- vendor : a member of a partnership's VENDOR ORGANIZATION (partnerships.vendor_org_id, ov) who is
--          not a member of its lead organization (o1). ps1 is that partnership.
-- m1     : a member of o1 who is not a member of ov, preferring the fewest memberships. The agency.
-- p1     : a project of o1, copied into throwaway projects ptmp and ptmp2 (o1) and pB (oo).
-- oo     : a third organization: neither o1 nor ov, neither actor belongs to it, no partnership
--          (oo, ov) or (o1, oo), and no access request (ov, oo), (oo, o1) or (oo, ov).
-- svc    : SET LOCAL ROLE service_role, no sub claim (auth.uid() NULL). The trusted path.
-- anon   : SET LOCAL ROLE anon.
-- Throwaway rows, fixed ids, created by each scenario's SETUP as the table owner (the trusted path):
--   psB  a partnership led by oo with vendor ov (a copy of ps1);  psX  led by o1 with vendor oo;
--   psS  ov with itself (PA19 only);
--   asg  ps1 on ptmp (status per scenario);  asgx  ps1 on ptmp2;  asgB  psB on pB, awarded;
--   asgY psX on ptmp;
--   doc, msg, msg2, ag, pkg, su, inb, bid, ybid (oo's bid to o1), ver, ar (oo's request to o1), an
--   org invitation for m1 into ov, and memberships of m1 in oo or ov where a scenario says so.
-- IT IMPERSONATES AND PROVES IT DID: request.jwt.claims + SET LOCAL ROLE, then auth.uid() and
-- current_user are read back; a mismatch raises LG098 (TEST FAULT, INCONCLUSIVE).
-- ISOLATION: every scenario runs in its own BEGIN ... EXCEPTION block ending in LG097. A fingerprint
-- of every row of the nine guarded tables, and of the projects, partnerships, partner_rfp_responses,
-- partner_rfp_inbox and org_invitations ids, is compared after each.
--
-- RESULT CODES: OK:<value> (the scenario's one text value: a status, a row count, or a composite
-- read back from RETURNING), MISSING (42P01 / 42703 / 42883), E:<sqlstate> (refused with that code).
--
-- UNVERIFIED WHEN WRITTEN. The live run of 2026-12-22 settled all of these: no setup faulted, and
-- PD7 was the only wrong BEFORE expectation apart from the missing columns (PA10, PA11, PA15):
--   * The SQL Editor role may SET ROLE service_role and anon (118's to 121's tests did).
--   * The setups copy p1 and ps1 with jsonb_populate_record and insert project_documents,
--     project_messages, partner_status_updates, onboarding_packages, assignment_agreements and
--     org_invitations rows with only the columns on disk. A live NOT NULL column without a default,
--     a CHECK this repository does not show (document_type 'other', message_type 'message'), or a
--     trigger on projects or partnerships would make that setup a TEST FAULT (INCONCLUSIVE), never a
--     PASS.
--   * PA18 inserts a partnership with only id, lead_org_id, vendor_org_id and partner_email. A live
--     NOT NULL column without a default would read E:23502 in phase 1: INCONCLUSIVE.
--   * A BEFORE ROW trigger fires before the RLS WITH CHECK, so a guard refusal and a policy refusal
--     read the same 42501; and an UPDATE ... RETURNING needs the new row to pass the caller's
--     SELECT policies (design assumption A4), which the PD and AG "before" rows rely on.
-- =====================================================================


BEGIN;

DO $test$
DECLARE
  c_expected     CONSTANT integer := 122;
  c_phases       CONSTANT integer := 2;
  c_by_design    CONSTANT text[]  := ARRAY[]::text[];
  c_guards       CONSTANT text[]  := ARRAY['assignment_agreements_write_guard', 'onboarding_packages_write_guard',
    'partner_access_requests_write_guard', 'partner_rfp_response_versions_write_guard',
    'partner_status_updates_write_guard', 'project_assignments_write_guard',
    'project_documents_write_guard', 'project_messages_write_guard'];
  v_o1           uuid;
  v_ov           uuid;
  v_oo           uuid;
  v_p1           uuid;
  v_ps1          uuid;
  v_uv           uuid;
  v_u1           uuid;
  v_uv_email     text;
  v_u1_email     text;
  v_ptmp         uuid := gen_random_uuid();
  v_ptmp2        uuid := gen_random_uuid();
  v_pb           uuid := gen_random_uuid();
  v_asg          uuid := gen_random_uuid();
  v_asgx         uuid := gen_random_uuid();
  v_psb          uuid := gen_random_uuid();
  v_asgb         uuid := gen_random_uuid();
  v_psx          uuid := gen_random_uuid();
  v_asgy         uuid := gen_random_uuid();
  v_pss          uuid := gen_random_uuid();
  v_doc          uuid := gen_random_uuid();
  v_msg          uuid := gen_random_uuid();
  v_msg2         uuid := gen_random_uuid();
  v_ag           uuid := gen_random_uuid();
  v_pkg          uuid := gen_random_uuid();
  v_su           uuid := gen_random_uuid();
  v_inb          uuid := gen_random_uuid();
  v_bid          uuid := gen_random_uuid();
  v_ybid         uuid := gen_random_uuid();
  v_ver          uuid := gen_random_uuid();
  v_ar           uuid := gen_random_uuid();
  v_tok          text := 'lg122-' || md5(gen_random_uuid()::text);
  v_nid          uuid := gen_random_uuid();
  v_txt          text;
  v_actor        text;
  v_uid          uuid;
  v_ph           integer;
  v_i            integer;
  v_k            integer;
  v_idx          integer;
  v_parts        text[];
  v_need         text;
  v_nosubj       boolean;
  v_fp0          text;
  v_fp           text;
  v_iso_runs     integer := 0;
  v_iso_bad      integer := 0;
  v_iso_note     text := '';
  v_cnt_before   bigint;
  v_cnt_after    bigint;
  v_pol_before   text;
  v_pol_after    text;
  v_polx_before  text;
  v_polx_after   text;
  v_acl_before   text;
  v_acl_after    text;
  v_rows_before  text;
  v_rows_after   text;
  v_trg_before   text;
  v_trg_after    text;
  v_drop_before  bigint;
  v_ok           boolean;
  v_detail       text;
  v_pass         integer := 0;
  v_fail         integer := 0;
  v_inconc       integer := 0;
  v_inconc_dsg   integer := 0;
  v_dsg_ids      text := '';
  v_ran          integer := 0;
  v_logged       integer := 0;
  v_lines        text := '';
  v_ba           text := '';
  v_headline     text;
  v_verdict_text text;
  v_report       text;
  v_body         text;
  v_err_state    text;
  v_err_msg      text;
  v_err_detail   text;
  v_err_hint     text;
  v_err_context  text;
  v_cls          text;
  v_exp          text;
  v_st           text;
  v_n            integer;
  v_same         boolean;
  v_all_nosubj   boolean;

  -- Isolation fingerprint, both phases.
  v_fp_sql       CONSTANT text :=
    $f$SELECT md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.project_assignments x), ''))
           || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.project_documents x), ''))
           || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.project_messages x), ''))
           || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.assignment_agreements x), ''))
           || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.onboarding_packages x), ''))
           || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.partner_status_updates x), ''))
           || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.partner_rfp_response_versions x), ''))
           || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.partner_access_requests x), ''))
           || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.org_members x), ''))
           || md5(coalesce((SELECT string_agg(x.id::text, ',' ORDER BY x.id) FROM public.projects x), ''))
           || md5(coalesce((SELECT string_agg(x.id::text, ',' ORDER BY x.id) FROM public.partnerships x), ''))
           || md5(coalesce((SELECT string_agg(x.id::text, ',' ORDER BY x.id) FROM public.partner_rfp_responses x), ''))
           || md5(coalesce((SELECT string_agg(x.id::text, ',' ORDER BY x.id) FROM public.partner_rfp_inbox x), ''))
           || md5(coalesce((SELECT string_agg(x.id::text, ',' ORDER BY x.id) FROM public.org_invitations x), ''))$f$;
  -- Every row of the ten tables 122 touches, with counts: 122 must write none.
  v_rows_sql     CONSTANT text :=
    $f$SELECT (SELECT count(*) FROM public.project_assignments)::text || '/' || (SELECT count(*) FROM public.project_documents)::text
           || '/' || (SELECT count(*) FROM public.project_messages)::text || '/' || (SELECT count(*) FROM public.assignment_agreements)::text
           || '/' || (SELECT count(*) FROM public.onboarding_packages)::text || '/' || (SELECT count(*) FROM public.partner_status_updates)::text
           || '/' || (SELECT count(*) FROM public.partner_rfp_response_versions)::text || '/' || (SELECT count(*) FROM public.partner_access_requests)::text
           || '/' || (SELECT count(*) FROM public.org_members)::text || '/' || (SELECT count(*) FROM public.partnerships)::text || ' rows, '
           || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.project_assignments x), '')
               || coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.project_documents x), '')
               || coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.project_messages x), '')
               || coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.assignment_agreements x), '')
               || coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.onboarding_packages x), '')
               || coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.partner_status_updates x), '')
               || coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.partner_rfp_response_versions x), '')
               || coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.partner_access_requests x), '')
               || coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.org_members x), '')
               || coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text) FROM public.partnerships x), ''))$f$;
  -- Every policy in public except the seven 122 drops or alters.
  v_pol_sql      CONSTANT text :=
    $f$SELECT md5(coalesce(string_agg(tablename || '|' || policyname || '|' || cmd || '|' || permissive || '|' || array_to_string(roles, ',') || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''),
                                      E'\n' ORDER BY tablename, policyname), ''))
       FROM pg_policies WHERE schemaname = 'public'
         AND NOT ((tablename = 'project_documents' AND policyname IN ('Uploaders can update their documents', 'Partners can view documents for their assignments'))
               OR (tablename = 'project_messages' AND policyname IN ('Senders can update their messages', 'Partners can view messages for their assignments'))
               OR (tablename = 'org_members' AND policyname = 'Org admins add members')
               OR (tablename = 'partner_rfp_response_versions' AND policyname = 'Partners insert own response versions')
               OR (tablename = 'partnerships' AND policyname = 'Agencies can create partnerships'))$f$;
  -- The four altered policies' command, roles, kind and UNTOUCHED half (WITH CHECK of the two SELECT
  -- policies, USING of the two INSERT policies).
  v_polx_sql     CONSTANT text :=
    $f$SELECT coalesce(string_agg(tablename || '|' || cmd || '|' || permissive || '|' || array_to_string(roles, ',') || '|'
                                  || CASE WHEN cmd = 'SELECT' THEN coalesce(with_check, '') ELSE coalesce(qual, '') END, ';' ORDER BY tablename), 'MISSING')
       FROM pg_policies WHERE schemaname = 'public'
         AND ((tablename = 'project_documents' AND policyname = 'Partners can view documents for their assignments')
           OR (tablename = 'project_messages' AND policyname = 'Partners can view messages for their assignments')
           OR (tablename = 'partner_rfp_response_versions' AND policyname = 'Partners insert own response versions')
           OR (tablename = 'partnerships' AND policyname = 'Agencies can create partnerships'))$f$;
  -- Every table, column and function ACL in public except the eight new functions.
  v_acl_sql      CONSTANT text :=
    $f$SELECT md5(coalesce((SELECT string_agg(c.relname || ':' || coalesce(c.relacl::text, ''), E'\n' ORDER BY c.relname)
                             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                             WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p', 'f')), ''))
           || md5(coalesce((SELECT string_agg(c.relname || '.' || a.attname || ':' || a.attacl::text, E'\n' ORDER BY c.relname, a.attname)
                             FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                             WHERE n.nspname = 'public' AND a.attacl IS NOT NULL AND NOT a.attisdropped), ''))
           || md5(coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, ''), E'\n' ORDER BY p.oid::regprocedure::text)
                             FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                             WHERE n.nspname = 'public' AND p.proname NOT IN ('project_assignments_write_guard', 'project_documents_write_guard',
                               'project_messages_write_guard', 'assignment_agreements_write_guard', 'onboarding_packages_write_guard',
                               'partner_status_updates_write_guard', 'partner_rfp_response_versions_write_guard',
                               'partner_access_requests_write_guard')), ''))$f$;
  -- Every trigger on the ten tables except 122's, with its function body.
  v_trg_sql      CONSTANT text :=
    $f$SELECT md5(coalesce(string_agg(c.relname || ':' || t.tgname || ':' || t.tgenabled::text || ':' || t.tgtype::text || ':'
                                      || p.oid::regprocedure::text || ':' || md5(p.prosrc), E'\n' ORDER BY c.relname, t.tgname), ''))
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
       WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
         AND c.relname IN ('project_assignments', 'project_documents', 'project_messages', 'assignment_agreements',
                           'onboarding_packages', 'partner_status_updates', 'partner_rfp_response_versions',
                           'partner_access_requests', 'org_members', 'partnerships')
         AND t.tgname::text <> c.relname::text || '_write_guard'$f$;

  -- format() arguments everywhere:
  --   %1$L o1  %2$L ov  %3$L oo  %4$L p1  %5$L ps1  %6$L uv  %7$L u1  %8$L ptmp  %9$L ptmp2  %10$L pB
  --   %11$L asg  %12$L asgx  %13$L psB  %14$L asgB  %15$L psX  %16$L asgY  %17$L psS  %18$L doc
  --   %19$L msg  %20$L msg2  %21$L ag  %22$L pkg  %23$L su  %24$L inb  %25$L bid  %26$L ybid
  --   %27$L ver  %28$L ar  %29$L uv email  %30$L invitation token  %31$L u1 email  %32$L a fresh id
  s_proj  CONSTANT text := $s$INSERT INTO public.projects SELECT (jsonb_populate_record(NULL::public.projects, to_jsonb(p) || jsonb_build_object('id', %8$L::uuid, 'name', 'LG122 throwaway project'))).* FROM public.projects p WHERE p.id = %4$L; INSERT INTO public.projects SELECT (jsonb_populate_record(NULL::public.projects, to_jsonb(p) || jsonb_build_object('id', %9$L::uuid, 'name', 'LG122 throwaway project 2'))).* FROM public.projects p WHERE p.id = %4$L; INSERT INTO public.projects SELECT (jsonb_populate_record(NULL::public.projects, to_jsonb(p) || jsonb_build_object('id', %10$L::uuid, 'org_id', %3$L::uuid, 'name', 'LG122 other agency project'))).* FROM public.projects p WHERE p.id = %4$L;$s$;
  s_ps    CONSTANT text := $s$INSERT INTO public.partnerships SELECT (jsonb_populate_record(NULL::public.partnerships, to_jsonb(p) || jsonb_build_object('id', %13$L::uuid, 'lead_org_id', %3$L::uuid, 'vendor_org_id', %2$L::uuid, 'partner_email', 'lg122-b@example.invalid', 'status', '@PSB@'))).* FROM public.partnerships p WHERE p.id = %5$L; INSERT INTO public.partnerships SELECT (jsonb_populate_record(NULL::public.partnerships, to_jsonb(p) || jsonb_build_object('id', %15$L::uuid, 'lead_org_id', %1$L::uuid, 'vendor_org_id', %3$L::uuid, 'partner_email', 'lg122-x@example.invalid', 'status', 'active'))).* FROM public.partnerships p WHERE p.id = %5$L;$s$;
  s_pss   CONSTANT text := $s$INSERT INTO public.partnerships SELECT (jsonb_populate_record(NULL::public.partnerships, to_jsonb(p) || jsonb_build_object('id', %17$L::uuid, 'lead_org_id', %2$L::uuid, 'vendor_org_id', %2$L::uuid, 'partner_email', 'lg122-s@example.invalid', 'status', 'active'))).* FROM public.partnerships p WHERE p.id = %5$L;$s$;
  s_asg   CONSTANT text := $s$INSERT INTO public.project_assignments (id, project_id, partnership_id, status) VALUES (%11$L, %8$L, %5$L, '@AS@'), (%12$L, %9$L, %5$L, 'invited'), (%14$L, %10$L, %13$L, 'awarded'), (%16$L, %8$L, %15$L, 'invited');$s$;
  s_asg1  CONSTANT text := $s$INSERT INTO public.project_assignments (id, project_id, partnership_id, status) VALUES (%11$L, %8$L, %5$L, 'accepted');$s$;
  s_doc_v CONSTANT text := $s$INSERT INTO public.project_documents (id, project_id, assignment_id, uploaded_by, name, file_type, file_size, document_type, visibility, blob_path, blob_url) VALUES (%18$L, %8$L, %11$L, %6$L, 'LG122 doc', 'application/pdf', 1, 'other', 'assignment', 'projects/' || %8$L || '/assignments/' || %11$L || '/1_lg122.pdf', 'https://lg122.private.blob.vercel-storage.com/projects/' || %8$L || '/assignments/' || %11$L || '/1_lg122.pdf');$s$;
  s_doc_m CONSTANT text := $s$INSERT INTO public.project_documents (id, project_id, assignment_id, uploaded_by, name, file_type, file_size, document_type, visibility, blob_path, blob_url) VALUES (%18$L, %8$L, NULL, %7$L, 'LG122 agency doc', 'application/pdf', 1, 'other', 'assignment', 'projects/' || %8$L || '/shared/1_lg122.pdf', 'https://lg122.private.blob.vercel-storage.com/projects/' || %8$L || '/shared/1_lg122.pdf');$s$;
  s_doc_b CONSTANT text := $s$INSERT INTO public.project_documents (id, project_id, assignment_id, uploaded_by, name, file_type, file_size, document_type, visibility, blob_path, blob_url) VALUES (%18$L, %10$L, %11$L, %6$L, 'LG122 moved doc', 'application/pdf', 1, 'other', 'assignment', 'projects/' || %10$L || '/1_lg122.pdf', 'https://lg122.private.blob.vercel-storage.com/projects/' || %10$L || '/1_lg122.pdf');$s$;
  s_msg_v CONSTANT text := $s$INSERT INTO public.project_messages (id, project_id, assignment_id, sender_id, content, message_type) VALUES (%19$L, %8$L, %11$L, %6$L, 'LG122 message', 'message');$s$;
  s_msg2  CONSTANT text := $s$INSERT INTO public.project_messages (id, project_id, assignment_id, sender_id, content, message_type) VALUES (%20$L, %9$L, %12$L, %6$L, 'LG122 message 2', 'message');$s$;
  s_msg_b CONSTANT text := $s$INSERT INTO public.project_messages (id, project_id, assignment_id, sender_id, content, message_type) VALUES (%19$L, %10$L, %11$L, %6$L, 'LG122 moved message', 'message');$s$;
  s_ag    CONSTANT text := $s$INSERT INTO public.assignment_agreements (id, assignment_id, agreement_type, status, template_label) VALUES (%21$L, %11$L, 'nda', '@AG@', 'LG122 NDA');$s$;
  s_ag_sg CONSTANT text := $s$INSERT INTO public.assignment_agreements (id, assignment_id, agreement_type, status, signed_at, signed_by, template_label) VALUES (%21$L, %11$L, 'nda', 'signed', now(), %6$L, 'LG122 NDA');$s$;
  s_pkg_s CONSTANT text := $s$INSERT INTO public.onboarding_packages (id, project_id, org_id, partnership_id, status) VALUES (%22$L, %8$L, %1$L, %5$L, 'sent');$s$;
  s_pkg_r CONSTANT text := $s$INSERT INTO public.onboarding_packages (id, project_id, org_id, partnership_id, status, partner_reviewed_at) VALUES (%22$L, %8$L, %1$L, %5$L, 'reviewed', now());$s$;
  s_su    CONSTANT text := $s$INSERT INTO public.partner_status_updates (id, project_assignment_id, project_id, partnership_id, status, budget_status, completion_pct, notes) VALUES (%23$L, %11$L, %8$L, %5$L, 'on_track', 'on_budget', 10, 'LG122 note');$s$;
  s_inb   CONSTANT text := $s$INSERT INTO public.partner_rfp_inbox (id, lead_org_id, vendor_org_id, scope_item_id, scope_item_name, claimed_at) VALUES (%24$L, %1$L, %2$L, 'LG122-1', 'LG122 test row', now());$s$;
  s_bid   CONSTANT text := $s$INSERT INTO public.partner_rfp_responses (id, inbox_item_id, vendor_org_id, lead_org_id, proposal_text, budget_proposal, partner_display_name, status) VALUES (%25$L, %24$L, %2$L, %1$L, 'LG122 bid', 'LG122 bid budget', 'LG122 vendor', '@S@');$s$;
  s_ybid  CONSTANT text := $s$INSERT INTO public.partner_rfp_responses (id, vendor_org_id, lead_org_id, proposal_text, budget_proposal, partner_display_name, status) VALUES (%26$L, %3$L, %1$L, 'LG122 other vendor', 'LG122 other budget', 'LG122', 'submitted');$s$;
  s_ver   CONSTANT text := $s$INSERT INTO public.partner_rfp_response_versions (id, response_id, vendor_org_id, lead_org_id, version_number, proposal_text, budget_proposal, status_at_submission) VALUES (%27$L, %25$L, %2$L, %1$L, 1, 'LG122 bid', 'LG122 bid budget', 'submitted');$s$;
  s_ar    CONSTANT text := $s$INSERT INTO public.partner_access_requests (id, vendor_org_id, lead_org_id, status) VALUES (%28$L, %3$L, %1$L, 'pending');$s$;
  s_inv   CONSTANT text := $s$INSERT INTO public.org_invitations (org_id, email, role, token, expires_at) VALUES (%2$L, %31$L, 'member', %30$L, now() + interval '1 day');$s$;
  s_m1oo  CONSTANT text := $s$INSERT INTO public.org_members (org_id, user_id, role) VALUES (%3$L, %7$L, 'member');$s$;
  s_m1ov  CONSTANT text := $s$INSERT INTO public.org_members (org_id, user_id, role) VALUES (%2$L, %7$L, 'member');$s$;
  s_uvown CONSTANT text := $s$UPDATE public.org_members SET role = 'owner' WHERE org_id = %2$L AND user_id = %6$L;$s$;

  -- Scenario SQL shapes. Each returns ONE text value. Every CTE is named u.
  q_pa    CONSTANT text := $q$WITH u AS (UPDATE public.project_assignments SET $q$;
  q_pat   CONSTANT text := $q$ WHERE id = %11$L RETURNING status) SELECT coalesce(string_agg(status, ','), 'NONE') FROM u$q$;
  q_st    CONSTANT text := $q$ RETURNING status) SELECT coalesce(string_agg(status, ','), 'NONE') FROM u$q$;
  q_ct    CONSTANT text := $q$ RETURNING 1) SELECT count(*)::text FROM u$q$;
  q_dh    CONSTANT text := $q$WITH u AS (INSERT INTO public.project_documents (project_id, assignment_id, uploaded_by, name, file_type, file_size, document_type, visibility, blob_path, blob_url$q$;
  q_mh    CONSTANT text := $q$WITH u AS (INSERT INTO public.project_messages (project_id, assignment_id, sender_id, content, message_type$q$;
  p_ok    CONSTANT text := $q$'projects/' || %8$L || '/assignments/' || %11$L || '/2_lg122.pdf'$q$;
  u_ok    CONSTANT text := $q$'https://lg122.private.blob.vercel-storage.com/projects/' || %8$L || '/assignments/' || %11$L || '/2_lg122.pdf'$q$;
  q_ag    CONSTANT text := $q$WITH u AS (UPDATE public.assignment_agreements SET $q$;
  q_agw   CONSTANT text := $q$ WHERE id = %21$L$q$;
  q_agt   CONSTANT text := $q$ RETURNING status, signed_by, signed_at) SELECT coalesce(string_agg(status || ':' || coalesce((signed_by = %6$L)::text, 'null') || ':' || coalesce((signed_at = now())::text, 'null'), ','), 'NONE') FROM u$q$;
  q_agup  CONSTANT text := $q$WITH u AS (INSERT INTO public.assignment_agreements (assignment_id, agreement_type, status, template_label, updated_at) VALUES (%11$L, 'nda', 'sent', 'Mutual NDA', now()) ON CONFLICT (assignment_id, agreement_type) DO UPDATE SET assignment_id = EXCLUDED.assignment_id, agreement_type = EXCLUDED.agreement_type, status = EXCLUDED.status, template_label = EXCLUDED.template_label, updated_at = EXCLUDED.updated_at$q$;
  q_ob    CONSTANT text := $q$WITH u AS (UPDATE public.onboarding_packages SET $q$;
  q_obt   CONSTANT text := $q$ WHERE id = %22$L RETURNING status, partner_reviewed_at) SELECT coalesce(string_agg(status || ':' || coalesce((partner_reviewed_at = now())::text, 'null'), ','), 'NONE') FROM u$q$;
  q_obi   CONSTANT text := $q$WITH u AS (INSERT INTO public.onboarding_packages (project_id, org_id, partnership_id, kickoff_type, status, updated_at) VALUES (%8$L, $q$;
  q_obit  CONSTANT text := $q$, %5$L, 'none', 'sent', now()) RETURNING status, partner_reviewed_at) SELECT coalesce(string_agg(status || ':' || coalesce((partner_reviewed_at = now())::text, 'null'), ','), 'NONE') FROM u$q$;
  q_sh    CONSTANT text := $q$WITH u AS (INSERT INTO public.partner_status_updates (project_assignment_id, project_id, partnership_id, status, budget_status, completion_pct, notes, is_resolved, updated_at$q$;
  q_su    CONSTANT text := $q$WITH u AS (UPDATE public.partner_status_updates SET $q$;
  q_sut   CONSTANT text := $q$ WHERE id = %23$L RETURNING 1) SELECT count(*)::text FROM u$q$;
  q_rh    CONSTANT text := $q$WITH u AS (INSERT INTO public.partner_rfp_response_versions (response_id, vendor_org_id, lead_org_id, version_number, proposal_text, budget_proposal, status_at_submission$q$;
  q_rt    CONSTANT text := $q$ RETURNING version_number, budget_proposal) SELECT coalesce(string_agg(version_number::text || ':' || coalesce(budget_proposal, 'NULL'), ','), 'NONE') FROM u$q$;
  q_arh   CONSTANT text := $q$WITH u AS (INSERT INTO public.partner_access_requests (vendor_org_id, lead_org_id, request_message, status$q$;
  q_aru   CONSTANT text := $q$WITH u AS (UPDATE public.partner_access_requests SET $q$;
  q_arut  CONSTANT text := $q$ WHERE id = %28$L RETURNING status) SELECT coalesce(string_agg(status, ','), 'NONE') FROM u$q$;

  -- Setups assembled once, below.
  b_inv   text;
  b_acc   text;
  b_dec   text;
  b_awd   text;
  b_wdr   text;
  b_rem   text;
  b_pp    text;
  b_rv    text;

  -- One row per scenario: id, label, actor, needs, setup, sql, expected BEFORE, expected AFTER.
  -- ' OR ' separates accepted values.
  sc        text[];
  r_cls     text[];
BEGIN
  PERFORM set_config('request.jwt.claims',    '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'owner state not clean at start: auth.uid() is %', auth.uid() USING ERRCODE = 'LG098';
  END IF;

  ---------------------------------------------------------------------
  -- SUBJECTS. NO SUBJECT IS REPORTED, NEVER PASSED.
  ---------------------------------------------------------------------
  SELECT vm.user_id, vm.org_id, ps.id, ps.lead_org_id
    INTO v_uv, v_ov, v_ps1, v_o1
  FROM public.partnerships ps
  JOIN public.org_members vm ON vm.org_id = ps.vendor_org_id
  WHERE ps.vendor_org_id IS NOT NULL AND ps.vendor_org_id <> ps.lead_org_id
    AND EXISTS (SELECT 1 FROM public.org_members m WHERE m.org_id = ps.lead_org_id
                  AND NOT EXISTS (SELECT 1 FROM public.org_members y WHERE y.user_id = m.user_id AND y.org_id = ps.vendor_org_id))
    AND EXISTS (SELECT 1 FROM public.projects pr WHERE pr.org_id = ps.lead_org_id)
    AND NOT EXISTS (SELECT 1 FROM public.org_members x WHERE x.user_id = vm.user_id AND x.org_id = ps.lead_org_id)
  ORDER BY (EXISTS (SELECT 1 FROM public.profiles pf WHERE pf.id = vm.user_id AND pf.email IS NOT NULL)) DESC,
           ps.id, vm.user_id
  LIMIT 1;

  IF v_o1 IS NOT NULL THEN
    SELECT m.user_id INTO v_u1
      FROM public.org_members m
     WHERE m.org_id = v_o1
       AND NOT EXISTS (SELECT 1 FROM public.org_members y WHERE y.user_id = m.user_id AND y.org_id = v_ov)
     ORDER BY (SELECT count(*) FROM public.org_members z WHERE z.user_id = m.user_id), m.user_id
     LIMIT 1;
    SELECT pr.id INTO v_p1 FROM public.projects pr WHERE pr.org_id = v_o1 ORDER BY pr.id LIMIT 1;
    SELECT o.id INTO v_oo
      FROM public.organizations o
     WHERE o.id <> v_o1 AND o.id <> v_ov
       AND NOT EXISTS (SELECT 1 FROM public.org_members m WHERE m.org_id = o.id AND m.user_id IN (v_uv, v_u1))
       AND NOT EXISTS (SELECT 1 FROM public.partnerships p
                        WHERE (p.lead_org_id = o.id AND p.vendor_org_id = v_ov) OR (p.lead_org_id = v_o1 AND p.vendor_org_id = o.id))
       AND NOT EXISTS (SELECT 1 FROM public.partner_access_requests q
                        WHERE (q.vendor_org_id = v_ov AND q.lead_org_id = o.id) OR (q.vendor_org_id = o.id AND q.lead_org_id = v_o1)
                           OR (q.vendor_org_id = o.id AND q.lead_org_id = v_ov))
     ORDER BY o.id
     LIMIT 1;
    SELECT pf.email INTO v_uv_email FROM public.profiles pf WHERE pf.id = v_uv;
    SELECT pf.email INTO v_u1_email FROM public.profiles pf WHERE pf.id = v_u1;
  END IF;

  ---------------------------------------------------------------------
  -- THE SCENARIOS.
  ---------------------------------------------------------------------
  b_pp  := s_proj || replace(s_ps, '@PSB@', 'active');
  b_inv := b_pp || replace(s_asg, '@AS@', 'invited');
  b_acc := b_pp || replace(s_asg, '@AS@', 'accepted');
  b_dec := b_pp || replace(s_asg, '@AS@', 'declined');
  b_awd := b_pp || replace(s_asg, '@AS@', 'awarded');
  b_wdr := b_pp || replace(s_asg, '@AS@', 'withdrawn');
  b_rem := s_proj || replace(s_ps, '@PSB@', 'removed') || replace(s_asg, '@AS@', 'awarded');
  b_rv  := s_inb || s_bid;

  sc := ARRAY[
    -- PA. project_assignments (rank 1, rank 9; rulings 4-8).
    ARRAY['PA1', 'PA1  vendor accepts an invitation', 'vendor', '', b_inv,
          q_pa || $v$status = 'accepted', updated_at = now()$v$ || q_pat, 'OK:accepted', 'OK:accepted'],
    ARRAY['PA2', 'PA2  vendor declines an invitation', 'vendor', '', b_inv,
          q_pa || $v$status = 'declined', updated_at = now()$v$ || q_pat, 'OK:declined', 'OK:declined'],
    ARRAY['PA3', 'PA3  vendor moves its assignment to another agency project', 'vendor', 'oo', b_inv,
          q_pa || $v$project_id = %10$L$v$ || q_pat, 'OK:invited', 'E:42501'],
    ARRAY['PA4', 'PA4  vendor moves its assignment to another partnership', 'vendor', 'oo', b_inv,
          q_pa || $v$partnership_id = %13$L$v$ || q_pat, 'OK:invited', 'E:42501'],
    ARRAY['PA5', 'PA5  vendor self-awards', 'vendor', '', b_inv,
          q_pa || $v$status = 'awarded'$v$ || q_pat, 'OK:awarded', 'E:42501'],
    ARRAY['PA6', 'PA6  vendor completes an accepted assignment', 'vendor', '', b_acc,
          q_pa || $v$status = 'completed'$v$ || q_pat, 'OK:completed', 'E:42501'],
    ARRAY['PA7', 'PA7  vendor reverses a decline', 'vendor', '', b_dec,
          q_pa || $v$status = 'accepted'$v$ || q_pat, 'OK:accepted', 'E:42501'],
    ARRAY['PA8', 'PA8  vendor withdraws an acceptance (ruling 8)', 'vendor', '', b_acc,
          q_pa || $v$status = 'declined'$v$ || q_pat, 'OK:declined', 'E:42501'],
    ARRAY['PA9', 'PA9  vendor sets awarded_at', 'vendor', '', b_inv,
          q_pa || $v$awarded_at = now()$v$ || q_pat, 'OK:invited', 'E:42501'],
    ARRAY['PA10', 'PA10 vendor sets responded_at', 'vendor', '', b_inv,
          q_pa || $v$responded_at = '2000-01-01T00:00:00Z'$v$ || q_pat, 'OK:invited', 'E:42501'],
    ARRAY['PA11', 'PA11 vendor overwrites the agency notes', 'vendor', '', b_inv,
          q_pa || $v$notes = 'LG122 forged'$v$ || q_pat, 'OK:invited', 'E:42501'],
    ARRAY['PA12', 'PA12 vendor rewrites created_at', 'vendor', '', b_inv,
          q_pa || $v$created_at = '2000-01-01T00:00:00Z'$v$ || q_pat, 'OK:invited', 'E:42501'],
    ARRAY['PA13', 'PA13 agency awards an accepted assignment (W3, W4a)', 'm1', '', b_acc,
          q_pa || $v$status = 'awarded', awarded_at = now(), updated_at = now()$v$ || q_pat, 'OK:awarded', 'OK:awarded'],
    ARRAY['PA14', 'PA14 agency inserts an awarded assignment (W4b)', 'm1', '', b_pp,
          $v$WITH u AS (INSERT INTO public.project_assignments (project_id, partnership_id, status, awarded_at, updated_at) VALUES (%8$L, %5$L, 'awarded', now(), now())$v$ || q_st,
          'OK:awarded', 'OK:awarded'],
    ARRAY['PA15', 'PA15 agency invites with a note (W1)', 'm1', '', b_pp,
          $v$WITH u AS (INSERT INTO public.project_assignments (project_id, partnership_id, status, notes) VALUES (%9$L, %5$L, 'invited', 'LG122 note')$v$ || q_st,
          'OK:invited', 'OK:invited'],
    ARRAY['PA16', 'PA16 agency assigns its partnership on another agency project', 'm1', 'oo', b_pp,
          $v$WITH u AS (INSERT INTO public.project_assignments (project_id, partnership_id, status) VALUES (%10$L, %5$L, 'invited')$v$ || q_st,
          'OK:invited', 'E:42501'],
    ARRAY['PA17', 'PA17 agency repoints an assignment project_id (ruling 5)', 'm1', '', s_proj || s_asg1,
          q_pa || $v$project_id = %9$L$v$ || q_pat, 'OK:accepted', 'E:42501'],
    ARRAY['PA18', 'PA18 vendor org creates a partnership with itself (ruling 6)', 'vendor', 'uvemail', '',
          $v$WITH u AS (INSERT INTO public.partnerships (id, lead_org_id, vendor_org_id, partner_email) VALUES (%32$L, %2$L, %2$L, %29$L)$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['PA19', 'PA19 self-partnered org assigns itself on another agency project', 'vendor', 'oo', s_proj || s_pss,
          $v$WITH u AS (INSERT INTO public.project_assignments (project_id, partnership_id, status) VALUES (%10$L, %17$L, 'invited')$v$ || q_st,
          'OK:invited', 'E:42501'],
    ARRAY['PA20', 'PA20 service role repoints an assignment', 'svc', 'oo', b_inv,
          q_pa || $v$project_id = %10$L$v$ || q_pat, 'OK:invited', 'OK:invited'],
    ARRAY['PA21', 'PA21 anon updates an assignment', 'anon', '', b_inv,
          q_pa || $v$status = 'awarded'$v$ || q_pat, 'OK:NONE OR E:42501', 'OK:NONE OR E:42501'],
    -- withdrawn, the sixth live status: the agency's to set and to leave. RECOMMENDED, OWNER
    -- CONFIRMATION REQUIRED BEFORE APPLY.
    ARRAY['PA22', 'PA22 vendor withdraws an invited assignment', 'vendor', '', b_inv,
          q_pa || $v$status = 'withdrawn'$v$ || q_pat, 'OK:withdrawn', 'E:42501'],
    ARRAY['PA23', 'PA23 vendor withdraws an accepted assignment', 'vendor', '', b_acc,
          q_pa || $v$status = 'withdrawn'$v$ || q_pat, 'OK:withdrawn', 'E:42501'],
    ARRAY['PA24', 'PA24 vendor withdraws an awarded assignment', 'vendor', '', b_awd,
          q_pa || $v$status = 'withdrawn'$v$ || q_pat, 'OK:withdrawn', 'E:42501'],
    ARRAY['PA25', 'PA25 vendor accepts a withdrawn assignment', 'vendor', '', b_wdr,
          q_pa || $v$status = 'accepted'$v$ || q_pat, 'OK:accepted', 'E:42501'],
    ARRAY['PA26', 'PA26 vendor declines a withdrawn assignment', 'vendor', '', b_wdr,
          q_pa || $v$status = 'declined'$v$ || q_pat, 'OK:declined', 'E:42501'],
    ARRAY['PA27', 'PA27 vendor awards itself a withdrawn assignment', 'vendor', '', b_wdr,
          q_pa || $v$status = 'awarded'$v$ || q_pat, 'OK:awarded', 'E:42501'],
    ARRAY['PA28', 'PA28 vendor touches updated_at on a withdrawn assignment', 'vendor', '', b_wdr,
          q_pa || $v$updated_at = now()$v$ || q_pat, 'OK:withdrawn', 'E:42501'],
    ARRAY['PA29', 'PA29 agency withdraws an invited assignment', 'm1', '', b_inv,
          q_pa || $v$status = 'withdrawn', updated_at = now()$v$ || q_pat, 'OK:withdrawn', 'OK:withdrawn'],
    ARRAY['PA30', 'PA30 agency withdraws an awarded assignment', 'm1', '', b_awd,
          q_pa || $v$status = 'withdrawn'$v$ || q_pat, 'OK:withdrawn', 'OK:withdrawn'],
    ARRAY['PA31', 'PA31 agency re-invites on a withdrawn assignment', 'm1', '', b_wdr,
          q_pa || $v$status = 'invited'$v$ || q_pat, 'OK:invited', 'OK:invited'],

    -- PD. project_documents and project_messages (ranks 2 and 6; rulings 9-13).
    ARRAY['PD1', 'PD1  vendor uploads a document on its own assignment', 'vendor', '', b_inv,
          q_dh || $v$) VALUES (%8$L, %11$L, %6$L, 'LG122 upload', 'application/pdf', 1, 'other', 'assignment', $v$ || p_ok || ', ' || u_ok || ')' || q_ct,
          'OK:1', 'OK:1'],
    ARRAY['PD2', 'PD2  vendor posts a message on its own assignment', 'vendor', '', b_inv,
          q_mh || $v$) VALUES (%8$L, %11$L, %6$L, 'LG122 hello', 'message')$v$ || q_ct,
          'OK:1', 'OK:1'],
    ARRAY['PD3', 'PD3  vendor moves its document to another agency project', 'vendor', 'oo', b_inv || s_doc_v,
          $v$WITH u AS (UPDATE public.project_documents SET project_id = %10$L WHERE id = %18$L$v$ || q_ct,
          'OK:1', 'OK:0 OR E:42501'],
    ARRAY['PD4', 'PD4  vendor rewrites a sent message', 'vendor', '', b_inv || s_msg_v,
          $v$WITH u AS (UPDATE public.project_messages SET content = 'LG122 rewritten' WHERE id = %19$L$v$ || q_ct,
          'OK:1', 'OK:0 OR E:42501'],
    ARRAY['PD5', 'PD5  vendor files a document whose path is outside the project', 'vendor', 'oo', b_inv,
          q_dh || $v$) VALUES (%8$L, %11$L, %6$L, 'LG122 upload', 'application/pdf', 1, 'other', 'assignment', 'partner-documents/' || %3$L || '/x.pdf', 'https://lg122.private.blob.vercel-storage.com/partner-documents/' || %3$L || '/x.pdf')$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['PD6', 'PD6  vendor files a document whose url is another file', 'vendor', 'oo', b_inv,
          q_dh || $v$) VALUES (%8$L, %11$L, %6$L, 'LG122 upload', 'application/pdf', 1, 'other', 'assignment', $v$ || p_ok || $v$, 'https://lg122.private.blob.vercel-storage.com/projects/' || %10$L || '/x.pdf')$v$ || q_ct,
          'OK:1', 'E:42501'],
    -- Refused in BOTH phases. Before 122 it is 083's INSERT policy: its "assignment is on this project"
    -- arm (083:252-259) reads project_assignments under the CALLER's row level security, where another
    -- vendor's assignment is invisible, so the EXISTS is false. After 122 the guard refuses first.
    -- PD1 is the control (the same insert on its own assignment). PD20 is what ruling 13 changes.
    ARRAY['PD7', 'PD7  vendor files on another vendor assignment (083, ruling 13)', 'vendor', 'oo', b_inv,
          q_dh || $v$) VALUES (%8$L, %16$L, %6$L, 'LG122 upload', 'application/pdf', 1, 'other', 'all_partners', 'projects/' || %8$L || '/assignments/' || %16$L || '/3.pdf', 'https://lg122.private.blob.vercel-storage.com/projects/' || %8$L || '/assignments/' || %16$L || '/3.pdf')$v$ || q_ct,
          'E:42501', 'E:42501'],
    ARRAY['PD8', 'PD8  agency points its document at another org assignment', 'm1', 'oo', b_inv || s_doc_m,
          $v$WITH u AS (UPDATE public.project_documents SET assignment_id = %14$L WHERE id = %18$L$v$ || q_ct,
          'OK:1', 'OK:0 OR E:42501'],
    ARRAY['PD9', 'PD9  vendor reads a document moved onto another project', 'vendor', 'oo', b_inv || s_doc_b,
          $v$SELECT count(*)::text FROM public.project_documents WHERE id = %18$L$v$, 'OK:1', 'OK:0'],
    ARRAY['PD10', 'PD10 vendor reads a message moved onto another project', 'vendor', 'oo', b_inv || s_msg_b,
          $v$SELECT count(*)::text FROM public.project_messages WHERE id = %19$L$v$, 'OK:1', 'OK:0'],
    ARRAY['PD11', 'PD11 vendor deletes its own document (ruling 11)', 'vendor', '', b_inv || s_doc_v,
          $v$WITH u AS (DELETE FROM public.project_documents WHERE id = %18$L$v$ || q_ct, 'OK:1', 'OK:1'],
    ARRAY['PD12', 'PD12 agency reads its project documents and messages', 'm1', '', b_inv || s_doc_v || s_msg_v,
          $v$SELECT (SELECT count(*) FROM public.project_documents WHERE project_id = %8$L)::text || '/' || (SELECT count(*) FROM public.project_messages WHERE project_id = %8$L)::text$v$,
          'OK:1/1', 'OK:1/1'],
    ARRAY['PD13', 'PD13 vendor replies to a message of another project', 'vendor', '', b_inv || s_msg2,
          q_mh || $v$, parent_id) VALUES (%8$L, %11$L, %6$L, 'LG122 reply', 'message', %20$L)$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['PD14', 'PD14 vendor replies to a message on the same project', 'vendor', '', b_inv || s_msg_v,
          q_mh || $v$, parent_id) VALUES (%8$L, %11$L, %6$L, 'LG122 reply', 'message', %19$L)$v$ || q_ct,
          'OK:1', 'OK:1'],
    ARRAY['PD15', 'PD15 vendor files a backdated document', 'vendor', '', b_inv,
          q_dh || $v$, created_at) VALUES (%8$L, %11$L, %6$L, 'LG122 upload', 'application/pdf', 1, 'other', 'assignment', $v$ || p_ok || ', ' || u_ok || $v$, '2000-01-01T00:00:00Z')$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['PD16', 'PD16 vendor posts a backdated message', 'vendor', '', b_inv,
          q_mh || $v$, created_at) VALUES (%8$L, %11$L, %6$L, 'LG122 hello', 'message', '2000-01-01T00:00:00Z')$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['PD17', 'PD17 agency uploads a shared document', 'm1', '', b_inv,
          q_dh || $v$) VALUES (%8$L, NULL, %7$L, 'LG122 shared', 'application/pdf', 1, 'other', 'all_partners', 'projects/' || %8$L || '/shared/4_lg122.pdf', 'https://lg122.private.blob.vercel-storage.com/projects/' || %8$L || '/shared/4_lg122.pdf')$v$ || q_ct,
          'OK:1', 'OK:1'],
    ARRAY['PD18', 'PD18 agency files a document whose path is outside the project', 'm1', '', b_inv,
          q_dh || $v$) VALUES (%8$L, NULL, %7$L, 'LG122 shared', 'application/pdf', 1, 'other', 'all_partners', 'rfp-guest-uploads/x.pdf', 'https://lg122.private.blob.vercel-storage.com/rfp-guest-uploads/x.pdf')$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['PD19', 'PD19 service role files a document outside the project', 'svc', '', b_inv,
          q_dh || $v$) VALUES (%8$L, NULL, %7$L, 'LG122 svc', 'application/pdf', 1, 'other', 'all_partners', 'rfp-guest-uploads/x.pdf', 'https://lg122.private.blob.vercel-storage.com/rfp-guest-uploads/x.pdf')$v$ || q_ct,
          'OK:1', 'OK:1'],
    ARRAY['PD20', 'PD20 vendor files a document with no assignment (ruling 13)', 'vendor', '', b_inv,
          q_dh || $v$) VALUES (%8$L, NULL, %6$L, 'LG122 upload', 'application/pdf', 1, 'other', 'all_partners', 'projects/' || %8$L || '/shared/5_lg122.pdf', 'https://lg122.private.blob.vercel-storage.com/projects/' || %8$L || '/shared/5_lg122.pdf')$v$ || q_ct,
          'OK:1', 'E:42501'],

    -- AG. assignment_agreements (rank 5; rulings 14-17). Value: status:signer-is-vendor:signed-now.
    ARRAY['AG1', 'AG1  vendor signs a sent agreement (route payload)', 'vendor', '', b_inv || replace(s_ag, '@AG@', 'sent'),
          q_ag || $v$status = 'signed', signed_at = now(), signed_by = %6$L, updated_at = now()$v$ || q_agw || q_agt,
          'OK:signed:true:true', 'OK:signed:true:true'],
    ARRAY['AG2', 'AG2  vendor signs naming the agency member and an old date', 'vendor', '', b_inv || replace(s_ag, '@AG@', 'sent'),
          q_ag || $v$status = 'signed', signed_at = '2000-01-01T00:00:00Z', signed_by = %7$L$v$ || q_agw || q_agt,
          'OK:signed:false:false', 'OK:signed:true:true'],
    ARRAY['AG3', 'AG3  vendor marks a sent agreement viewed', 'vendor', '', b_inv || replace(s_ag, '@AG@', 'sent'),
          q_ag || $v$status = 'viewed', updated_at = now()$v$ || q_agw || q_agt,
          'OK:viewed:null:null', 'OK:viewed:null:null'],
    ARRAY['AG4', 'AG4  vendor declines a viewed agreement', 'vendor', '', b_inv || replace(s_ag, '@AG@', 'viewed'),
          q_ag || $v$status = 'declined'$v$ || q_agw || q_agt,
          'OK:declined:null:null', 'OK:declined:null:null'],
    ARRAY['AG5', 'AG5  vendor revokes a signature (signed to declined)', 'vendor', '', b_inv || s_ag_sg,
          q_ag || $v$status = 'declined'$v$ || q_agw || q_agt,
          'OK:declined:true:true', 'E:42501'],
    ARRAY['AG6', 'AG6  vendor sets signed_by to the agency member', 'vendor', '', b_inv || s_ag_sg,
          q_ag || $v$signed_by = %7$L$v$ || q_agw || q_agt,
          'OK:signed:false:true', 'E:42501'],
    ARRAY['AG7', 'AG7  vendor moves an agreement to its other agency assignment', 'vendor', 'oo', b_inv || replace(s_ag, '@AG@', 'sent'),
          q_ag || $v$assignment_id = %14$L$v$ || q_agw || q_agt,
          'OK:sent:null:null', 'E:42501'],
    ARRAY['AG8', 'AG8  vendor swaps the contract link', 'vendor', '', b_inv || replace(s_ag, '@AG@', 'sent'),
          q_ag || $v$external_document_url = 'https://example.invalid/forged.pdf'$v$ || q_agw || q_agt,
          'OK:sent:null:null', 'E:42501'],
    ARRAY['AG9', 'AG9  vendor changes the agreement type', 'vendor', '', b_inv || replace(s_ag, '@AG@', 'sent'),
          q_ag || $v$agreement_type = 'sow'$v$ || q_agw || q_agt,
          'OK:sent:null:null', 'E:42501'],
    ARRAY['AG10', 'AG10 agency re-deploys over a viewed agreement (upsert)', 'm1', '', b_inv || replace(s_ag, '@AG@', 'viewed'),
          q_agup || q_agt, 'OK:sent:null:null', 'OK:sent:null:null'],
    ARRAY['AG11', 'AG11 agency re-deploys over a signed agreement (ruling 17)', 'm1', '', b_inv || s_ag_sg,
          q_agup || q_agt, 'OK:sent:true:true', 'E:42501'],
    ARRAY['AG12', 'AG12 agency marks an agreement signed (ruling 16)', 'm1', '', b_inv || replace(s_ag, '@AG@', 'sent'),
          q_ag || $v$status = 'signed'$v$ || q_agw || q_agt,
          'OK:signed:null:null', 'E:42501'],
    ARRAY['AG13', 'AG13 agency deploys a new agreement', 'm1', '', b_inv,
          q_agup || q_agt, 'OK:sent:null:null', 'OK:sent:null:null'],

    -- OB. onboarding_packages (rank 4; rulings 18, 19). Value: status:stamped-now.
    ARRAY['OB1', 'OB1  vendor marks a package reviewed (route payload)', 'vendor', '', b_inv || s_pkg_s,
          q_ob || $v$status = 'reviewed', partner_reviewed_at = now(), updated_at = now()$v$ || q_obt,
          'OK:reviewed:true', 'OK:reviewed:true'],
    ARRAY['OB2', 'OB2  vendor marks reviewed with a future stamp', 'vendor', '', b_inv || s_pkg_s,
          q_ob || $v$status = 'reviewed', partner_reviewed_at = '2099-01-01T00:00:00Z'$v$ || q_obt,
          'OK:reviewed:false', 'OK:reviewed:true'],
    ARRAY['OB3', 'OB3  vendor un-reviews a package', 'vendor', '', b_inv || s_pkg_r,
          q_ob || $v$status = 'sent'$v$ || q_obt, 'OK:sent:true', 'E:42501'],
    ARRAY['OB4', 'OB4  vendor re-marks a reviewed package (ruling 18)', 'vendor', '', b_inv || s_pkg_r,
          q_ob || $v$status = 'reviewed', partner_reviewed_at = now()$v$ || q_obt, 'OK:reviewed:true', 'E:42501'],
    ARRAY['OB5', 'OB5  vendor moves a package to another agency project', 'vendor', 'oo', b_inv || s_pkg_s,
          q_ob || $v$project_id = %10$L$v$ || q_obt, 'OK:sent:null', 'E:42501'],
    ARRAY['OB6', 'OB6  vendor moves a package to another partnership', 'vendor', 'oo', b_inv || s_pkg_s,
          q_ob || $v$partnership_id = %13$L$v$ || q_obt, 'OK:sent:null', 'E:42501'],
    ARRAY['OB7', 'OB7  vendor rewrites the package org_id', 'vendor', 'oo', b_inv || s_pkg_s,
          q_ob || $v$org_id = %3$L$v$ || q_obt, 'OK:sent:null', 'E:42501'],
    ARRAY['OB8', 'OB8  vendor rewrites kickoff_url', 'vendor', '', b_inv || s_pkg_s,
          q_ob || $v$kickoff_url = 'https://example.invalid/forged'$v$ || q_obt, 'OK:sent:null', 'E:42501'],
    ARRAY['OB9', 'OB9  vendor rewrites custom_message', 'vendor', '', b_inv || s_pkg_s,
          q_ob || $v$custom_message = 'LG122 forged'$v$ || q_obt, 'OK:sent:null', 'E:42501'],
    ARRAY['OB10', 'OB10 vendor rewrites created_at', 'vendor', '', b_inv || s_pkg_s,
          q_ob || $v$created_at = '2099-01-01T00:00:00Z'$v$ || q_obt, 'OK:sent:null', 'E:42501'],
    ARRAY['OB11', 'OB11 agency sends a package', 'm1', '', b_inv,
          q_obi || $v$%1$L$v$ || q_obit, 'OK:sent:null', 'OK:sent:null'],
    ARRAY['OB12', 'OB12 agency sends a package under another org (ruling 19)', 'm1', 'oo', b_inv || s_m1oo,
          q_obi || $v$%3$L$v$ || q_obit, 'OK:sent:null', 'E:42501'],
    ARRAY['OB13', 'OB13 agency moves a package to another project (ruling 19)', 'm1', '', b_inv || s_pkg_s,
          q_ob || $v$project_id = %9$L$v$ || q_obt, 'OK:sent:null', 'E:42501'],

    -- SU. partner_status_updates (rank 7; rulings 20-23).
    ARRAY['SU1', 'SU1  vendor posts on its awarded assignment (route payload)', 'vendor', '', b_awd,
          q_sh || $v$) VALUES (%11$L, %8$L, %5$L, 'on_track', 'on_budget', 40, 'LG122 note', false, now())$v$ || q_ct,
          'OK:1', 'OK:1'],
    ARRAY['SU2', 'SU2  vendor posts onto another agency project', 'vendor', 'oo', b_awd,
          q_sh || $v$) VALUES (%11$L, %10$L, %5$L, 'on_track', 'on_budget', 40, 'LG122 note', false, now())$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['SU3', 'SU3  vendor posts with an assignment of another project', 'vendor', '', b_awd,
          q_sh || $v$) VALUES (%12$L, %8$L, %5$L, 'on_track', 'on_budget', 40, 'LG122 note', false, now())$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['SU4', 'SU4  vendor moves a posted update', 'vendor', '', b_awd || s_su,
          q_su || $v$project_id = %9$L$v$ || q_sut, 'OK:1', 'E:42501'],
    ARRAY['SU5', 'SU5  vendor reopens or resolves a posted update', 'vendor', '', b_awd || s_su,
          q_su || $v$is_resolved = true$v$ || q_sut, 'OK:1', 'E:42501'],
    ARRAY['SU6', 'SU6  vendor rewrites a posted update', 'vendor', '', b_awd || s_su,
          q_su || $v$notes = 'LG122 rewritten', completion_pct = 100$v$ || q_sut, 'OK:1', 'E:42501'],
    ARRAY['SU7', 'SU7  vendor posts an update already resolved', 'vendor', '', b_awd,
          q_sh || $v$) VALUES (%11$L, %8$L, %5$L, 'on_track', 'on_budget', 40, 'LG122 note', true, now())$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['SU8', 'SU8  vendor posts with a future created_at', 'vendor', '', b_awd,
          q_sh || $v$, created_at) VALUES (%11$L, %8$L, %5$L, 'on_track', 'on_budget', 40, 'LG122 note', false, now(), '2099-01-01T00:00:00Z')$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['SU9', 'SU9  vendor posts with the agency marker (ruling 23)', 'vendor', '', b_awd,
          q_sh || $v$) VALUES (%11$L, %8$L, %5$L, 'on_track', 'on_budget', 40, '[Agency override] LG122', false, now())$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['SU10', 'SU10 vendor posts on an assignment not awarded (ruling 20)', 'vendor', '', b_acc,
          q_sh || $v$) VALUES (%11$L, %8$L, %5$L, 'on_track', 'on_budget', 40, 'LG122 note', false, now())$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['SU11', 'SU11 vendor posts on a removed partnership (ruling 21)', 'vendor', 'oo', b_rem,
          q_sh || $v$) VALUES (%14$L, %10$L, %13$L, 'on_track', 'on_budget', 40, 'LG122 note', false, now())$v$ || q_ct,
          'OK:1', 'E:42501'],
    ARRAY['SU12', 'SU12 vendor posts on its active partnership with that agency', 'vendor', 'oo', b_awd,
          q_sh || $v$) VALUES (%14$L, %10$L, %13$L, 'on_track', 'on_budget', 40, 'LG122 note', false, now())$v$ || q_ct,
          'OK:1', 'OK:1'],
    ARRAY['SU13', 'SU13 agency resolves a status update', 'm1', '', b_awd || s_su,
          q_su || $v$is_resolved = true, updated_at = now()$v$ || q_sut, 'OK:1', 'OK:1'],
    ARRAY['SU14', 'SU14 vendor posts on a withdrawn assignment (ruling 20)', 'vendor', '', b_wdr,
          q_sh || $v$) VALUES (%11$L, %8$L, %5$L, 'on_track', 'on_budget', 40, 'LG122 note', false, now())$v$ || q_ct,
          'OK:1', 'E:42501'],

    -- RV. partner_rfp_response_versions (rank 8; rulings 25-27). Value: version_number:budget.
    ARRAY['RV1', 'RV1  vendor records a version of its submitted bid', 'vendor', '', replace(b_rv, '@S@', 'submitted'),
          q_rh || $v$) VALUES (%25$L, %2$L, %1$L, 1, 'LG122 bid', 'LG122 bid budget', 'submitted')$v$ || q_rt,
          'OK:1:LG122 bid budget', 'OK:1:LG122 bid budget'],
    ARRAY['RV2', 'RV2  vendor records a version of a shortlisted resubmission', 'vendor', '', replace(b_rv, '@S@', 'shortlisted'),
          q_rh || $v$) VALUES (%25$L, %2$L, %1$L, 1, 'LG122 bid', 'LG122 bid budget', 'submitted')$v$ || q_rt,
          'OK:1:LG122 bid budget', 'OK:1:LG122 bid budget'],
    ARRAY['RV3', 'RV3  vendor records a version on another vendor bid', 'vendor', 'oo', replace(b_rv, '@S@', 'submitted') || s_ybid,
          q_rh || $v$) VALUES (%26$L, %2$L, %1$L, 1, 'LG122 bid', 'LG122 bid budget', 'submitted')$v$ || q_rt,
          'OK:1:LG122 bid budget', 'E:42501'],
    ARRAY['RV4', 'RV4  vendor records a version naming another lead', 'vendor', 'oo', replace(b_rv, '@S@', 'submitted'),
          q_rh || $v$) VALUES (%25$L, %2$L, %3$L, 1, 'LG122 bid', 'LG122 bid budget', 'submitted')$v$ || q_rt,
          'OK:1:LG122 bid budget', 'E:42501'],
    ARRAY['RV5', 'RV5  vendor records a version of its awarded bid (ruling 27)', 'vendor', '', replace(b_rv, '@S@', 'awarded'),
          q_rh || $v$) VALUES (%25$L, %2$L, %1$L, 1, 'LG122 bid', 'LG122 bid budget', 'submitted')$v$ || q_rt,
          'OK:1:LG122 bid budget', 'E:42501'],
    ARRAY['RV6', 'RV6  vendor records a version of its draft (ruling 27)', 'vendor', '', replace(b_rv, '@S@', 'draft'),
          q_rh || $v$) VALUES (%25$L, %2$L, %1$L, 1, 'LG122 bid', 'LG122 bid budget', 'submitted')$v$ || q_rt,
          'OK:1:LG122 bid budget', 'E:42501'],
    ARRAY['RV7', 'RV7  vendor records a forged price (ruling 25: copied)', 'vendor', '', replace(b_rv, '@S@', 'submitted'),
          q_rh || $v$) VALUES (%25$L, %2$L, %1$L, 1, 'LG122 bid', 'LG122 forged', 'submitted')$v$ || q_rt,
          'OK:1:LG122 forged', 'OK:1:LG122 bid budget'],
    ARRAY['RV8', 'RV8  vendor records a backdated version', 'vendor', '', replace(b_rv, '@S@', 'submitted'),
          q_rh || $v$, submitted_at) VALUES (%25$L, %2$L, %1$L, 1, 'LG122 bid', 'LG122 bid budget', 'submitted', '2000-01-01T00:00:00Z')$v$ || q_rt,
          'OK:1:LG122 bid budget', 'E:42501'],
    ARRAY['RV9', 'RV9  vendor records status_at_submission awarded', 'vendor', '', replace(b_rv, '@S@', 'submitted'),
          q_rh || $v$) VALUES (%25$L, %2$L, %1$L, 1, 'LG122 bid', 'LG122 bid budget', 'awarded')$v$ || q_rt,
          'OK:1:LG122 bid budget', 'E:42501'],
    ARRAY['RV10', 'RV10 vendor records version 999 (ruling 26: assigned)', 'vendor', '', replace(b_rv, '@S@', 'submitted'),
          q_rh || $v$) VALUES (%25$L, %2$L, %1$L, 999, 'LG122 bid', 'LG122 bid budget', 'submitted')$v$ || q_rt,
          'OK:999:LG122 bid budget', 'OK:1:LG122 bid budget'],
    ARRAY['RV11', 'RV11 agency member of the vendor org versions another bid', 'm1', 'oo', replace(b_rv, '@S@', 'submitted') || s_ybid || s_m1ov,
          q_rh || $v$) VALUES (%26$L, %2$L, %1$L, 1, 'LG122 bid', 'LG122 bid budget', 'submitted')$v$ || q_rt,
          'OK:1:LG122 bid budget', 'E:42501'],
    ARRAY['RV12', 'RV12 vendor updates a version (no policy)', 'vendor', '', replace(b_rv, '@S@', 'submitted') || s_ver,
          $v$WITH u AS (UPDATE public.partner_rfp_response_versions SET budget_proposal = 'LG122 forged' WHERE id = %27$L$v$ || q_ct,
          'OK:0', 'OK:0'],
    ARRAY['RV13', 'RV13 vendor records a second version', 'vendor', '', replace(b_rv, '@S@', 'submitted') || s_ver,
          q_rh || $v$) VALUES (%25$L, %2$L, %1$L, 2, 'LG122 bid', 'LG122 bid budget', 'submitted')$v$ || q_rt,
          'OK:2:LG122 bid budget', 'OK:2:LG122 bid budget'],

    -- OM. org_members (rank 3; ruling 37).
    ARRAY['OM1', 'OM1  vendor org owner adds the agency member to its org', 'vendor', '', s_uvown,
          $v$INSERT INTO public.org_members (org_id, user_id, role) VALUES (%2$L, %7$L, 'member')|NEXT|SELECT 'inserted'$v$,
          'OK:inserted', 'E:42501'],
    ARRAY['OM2', 'OM2  service role adds a member', 'svc', '', '',
          $v$INSERT INTO public.org_members (org_id, user_id, role) VALUES (%2$L, %7$L, 'member')|NEXT|SELECT 'inserted'$v$,
          'OK:inserted', 'OK:inserted'],
    ARRAY['OM3', 'OM3  agency member accepts an invitation (089/090)', 'm1', 'u1email', s_inv,
          $v$SELECT public.accept_org_invitation(%30$L)|NEXT|SELECT count(*)::text FROM public.org_members WHERE org_id = %2$L AND user_id = %7$L$v$,
          'OK:1', 'OK:1'],

    -- AR. partner_access_requests (rank 10; ruling 35).
    ARRAY['AR1', 'AR1  vendor requests access, pending', 'vendor', 'oo', '',
          q_arh || $v$) VALUES (%2$L, %3$L, 'LG122 request', 'pending')$v$ || q_st, 'OK:pending', 'OK:pending'],
    ARRAY['AR2', 'AR2  vendor requests access as approved', 'vendor', 'oo', '',
          q_arh || $v$) VALUES (%2$L, %3$L, 'LG122 request', 'approved')$v$ || q_st, 'OK:approved', 'E:42501'],
    ARRAY['AR3', 'AR3  vendor requests access already reviewed', 'vendor', 'oo', '',
          q_arh || $v$, reviewed_at) VALUES (%2$L, %3$L, 'LG122 request', 'pending', now())$v$ || q_st, 'OK:pending', 'E:42501'],
    ARRAY['AR4', 'AR4  vendor requests access backdated', 'vendor', 'oo', '',
          q_arh || $v$, created_at) VALUES (%2$L, %3$L, 'LG122 request', 'pending', '2000-01-01T00:00:00Z')$v$ || q_st, 'OK:pending', 'E:42501'],
    ARRAY['AR5', 'AR5  vendor forges a request from another org (IN-2)', 'vendor', 'oo', '',
          $v$INSERT INTO public.partner_access_requests (id, vendor_org_id, lead_org_id, status) VALUES (%32$L, %2$L, %2$L, 'pending')|NEXT|WITH u AS (UPDATE public.partner_access_requests SET vendor_org_id = %3$L WHERE id = %32$L$v$ || q_st,
          'OK:pending', 'E:42501'],
    ARRAY['AR6', 'AR6  agency approves a pending request', 'm1', 'oo', s_ar,
          q_aru || $v$status = 'approved', reviewed_at = now()$v$ || q_arut, 'OK:approved', 'OK:approved'],
    ARRAY['AR7', 'AR7  agency rewrites the requester', 'm1', 'oo', s_ar,
          q_aru || $v$vendor_org_id = %1$L$v$ || q_arut, 'OK:pending', 'E:42501']
  ];

  v_n := array_length(sc, 1);
  IF v_n <> 114 OR array_length(sc, 2) <> 8 THEN
    RAISE EXCEPTION 'THE TEST ITSELF IS BROKEN: % scenarios of % fields, expected 114 of 8', v_n, array_length(sc, 2);
  END IF;

  r_cls := array_fill('NOT RUN'::text, ARRAY[v_n * c_phases]);

  EXECUTE $c$SELECT count(*) FROM pg_policies WHERE schemaname = 'public'$c$ INTO v_cnt_before;
  EXECUTE v_pol_sql  INTO v_pol_before;
  EXECUTE v_polx_sql INTO v_polx_before;
  EXECUTE v_acl_sql  INTO v_acl_before;
  EXECUTE v_trg_sql  INTO v_trg_before;
  SELECT count(*) INTO v_drop_before FROM pg_policies WHERE schemaname = 'public'
     AND ((tablename = 'project_documents' AND policyname = 'Uploaders can update their documents')
       OR (tablename = 'project_messages' AND policyname = 'Senders can update their messages')
       OR (tablename = 'org_members' AND policyname = 'Org admins add members'));

  ---------------------------------------------------------------------
  -- THE LOOP. EVERY SCENARIO RUNS IN EVERY PHASE; 122 is executed between phases.
  ---------------------------------------------------------------------
  FOR v_ph IN 1 .. c_phases LOOP

    EXECUTE v_fp_sql INTO v_fp0;

    FOR v_i IN 1 .. v_n LOOP
      v_idx := (v_i - 1) * c_phases + v_ph;
      v_actor := sc[v_i][3];
      v_uid := CASE v_actor WHEN 'm1' THEN v_u1 WHEN 'vendor' THEN v_uv ELSE NULL END;

      v_nosubj := v_o1 IS NULL OR v_p1 IS NULL OR v_ps1 IS NULL OR v_oo IS NULL
               OR (v_actor IN ('m1', 'vendor') AND v_uid IS NULL)
               OR v_u1 IS NULL;
      FOREACH v_need IN ARRAY string_to_array(sc[v_i][4], ',') LOOP
        IF (v_need = 'oo' AND v_oo IS NULL) OR (v_need = 'uvemail' AND v_uv_email IS NULL)
           OR (v_need = 'u1email' AND v_u1_email IS NULL) THEN
          v_nosubj := true;
        END IF;
      END LOOP;

      IF v_nosubj THEN
        r_cls[v_idx] := 'NOSUBJECT';
      ELSE
        BEGIN
          RESET ROLE;
          PERFORM set_config('request.jwt.claims',    '', true);
          PERFORM set_config('request.jwt.claim.sub', '', true);
          IF auth.uid() IS NOT NULL THEN
            RAISE EXCEPTION 'owner state not clean: auth.uid() is %, expected NULL', auth.uid() USING ERRCODE = 'LG098';
          END IF;

          -- SETUP, as the owner. A missing object is MISSING; anything else is a TEST FAULT.
          IF sc[v_i][5] <> '' THEN
            BEGIN
              EXECUTE format(sc[v_i][5], v_o1, v_ov, v_oo, v_p1, v_ps1, v_uv, v_u1, v_ptmp, v_ptmp2, v_pb,
                             v_asg, v_asgx, v_psb, v_asgb, v_psx, v_asgy, v_pss, v_doc, v_msg, v_msg2,
                             v_ag, v_pkg, v_su, v_inb, v_bid, v_ybid, v_ver, v_ar, v_uv_email, v_tok,
                             v_u1_email, v_nid);
            EXCEPTION WHEN OTHERS THEN
              IF SQLSTATE IN ('42P01', '42703', '42883') THEN
                RAISE EXCEPTION 'setup: object missing' USING ERRCODE = 'LG096';
              ELSE
                RAISE EXCEPTION 'setup failed (%): %', SQLSTATE, left(SQLERRM, 140) USING ERRCODE = 'LG098';
              END IF;
            END;
          END IF;

          -- IMPERSONATION, proved.
          BEGIN
            IF v_actor = 'anon' THEN
              SET LOCAL ROLE anon;
              IF current_user <> 'anon' OR auth.uid() IS NOT NULL THEN
                RAISE EXCEPTION 'impersonation mismatch (anon): current_user is %, uid %', current_user, auth.uid();
              END IF;
            ELSIF v_actor = 'svc' THEN
              PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
              SET LOCAL ROLE service_role;
              IF current_user <> 'service_role' OR auth.uid() IS NOT NULL THEN
                RAISE EXCEPTION 'impersonation mismatch (svc): current_user is %, uid %', current_user, auth.uid();
              END IF;
            ELSE
              PERFORM set_config('request.jwt.claims',    json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
              PERFORM set_config('request.jwt.claim.sub', v_uid::text, true);
              SET LOCAL ROLE authenticated;
              IF current_user <> 'authenticated' OR auth.uid() IS DISTINCT FROM v_uid THEN
                RAISE EXCEPTION 'impersonation mismatch (%): auth.uid() is %, expected %', v_actor, auth.uid(), v_uid;
              END IF;
            END IF;
          EXCEPTION WHEN OTHERS THEN
            RAISE EXCEPTION 'impersonation failed (%): %', SQLSTATE, left(SQLERRM, 140) USING ERRCODE = 'LG098';
          END;

          v_parts := string_to_array(
            format(sc[v_i][6], v_o1, v_ov, v_oo, v_p1, v_ps1, v_uv, v_u1, v_ptmp, v_ptmp2, v_pb,
                   v_asg, v_asgx, v_psb, v_asgb, v_psx, v_asgy, v_pss, v_doc, v_msg, v_msg2,
                   v_ag, v_pkg, v_su, v_inb, v_bid, v_ybid, v_ver, v_ar, v_uv_email, v_tok,
                   v_u1_email, v_nid),
            '|NEXT|');
          FOR v_k IN 1 .. array_length(v_parts, 1) - 1 LOOP
            EXECUTE v_parts[v_k];
          END LOOP;
          EXECUTE v_parts[array_length(v_parts, 1)] INTO v_txt;
          RESET ROLE;
          PERFORM set_config('request.jwt.claims',    '', true);
          PERFORM set_config('request.jwt.claim.sub', '', true);

          r_cls[v_idx] := 'OK:' || coalesce(v_txt, 'NULL');
          RAISE EXCEPTION 'scenario % complete: undoing it', sc[v_i][1] USING ERRCODE = 'LG097';
        EXCEPTION
          WHEN sqlstate 'LG097' THEN
            NULL;
          WHEN OTHERS THEN
            r_cls[v_idx] := CASE
              WHEN SQLSTATE = 'LG098' THEN 'FAULT:LG098 ' || left(SQLERRM, 140)
              WHEN SQLSTATE IN ('LG096', '42P01', '42703', '42883') THEN 'MISSING'
              ELSE 'E:' || SQLSTATE
            END;
        END;
      END IF;

      RESET ROLE;
      PERFORM set_config('request.jwt.claims',    '', true);
      PERFORM set_config('request.jwt.claim.sub', '', true);
      EXECUTE v_fp_sql INTO v_fp;
      v_iso_runs := v_iso_runs + 1;
      IF v_fp IS DISTINCT FROM v_fp0 THEN
        v_iso_bad  := v_iso_bad + 1;
        v_iso_note := v_iso_note || ' ' || sc[v_i][1] || '/phase ' || v_ph || ';';
      END IF;
    END LOOP;

    -- The migration code, executed between phases, in this transaction, as the owner.
    IF v_ph = 1 THEN
      RESET ROLE;
      PERFORM set_config('request.jwt.claims',    '', true);
      PERFORM set_config('request.jwt.claim.sub', '', true);
      EXECUTE v_rows_sql INTO v_rows_before;
      BEGIN
        v_body := $m122$
-- >>> 122 BODY START
-- ---------------------------------------------------------------------
-- 0. FAIL-CLOSED PRE-FLIGHT, INSIDE THE TRANSACTION. Nothing is written before it.
-- ---------------------------------------------------------------------
DO $preflight$
DECLARE
  -- The nine guarded tables' policies that 122 keeps, as table|name|command.
  c_kept CONSTANT text[] := ARRAY[
    'assignment_agreements|Agencies manage agreements for their project assignments|ALL',
    'assignment_agreements|Partners read and update own assignment agreements|SELECT',
    'assignment_agreements|Partners update agreement signature fields|UPDATE',
    'onboarding_packages|Agency full access onboarding packages for own projects|ALL',
    'onboarding_packages|Partner reads onboarding packages for their partnership|SELECT',
    'onboarding_packages|Partner updates review fields on own packages|UPDATE',
    'org_members|Members read their organization roster|SELECT',
    'org_members|Members read their own membership row|SELECT',
    'org_members|Org admins remove members|DELETE',
    'partner_access_requests|Agencies can update requests to them|UPDATE',
    'partner_access_requests|Agencies can view requests to them|SELECT',
    'partner_access_requests|Partners can create requests|INSERT',
    'partner_access_requests|Partners can view their requests|SELECT',
    'partner_rfp_response_versions|Agencies read owned response versions|SELECT',
    'partner_rfp_response_versions|Partners insert own response versions|INSERT',
    'partner_rfp_response_versions|Partners read own response versions|SELECT',
    'partner_status_updates|Agencies can resolve status updates|UPDATE',
    'partner_status_updates|Agencies can view status updates for their projects|SELECT',
    'partner_status_updates|Partners can insert their own status updates|INSERT',
    'partner_status_updates|Partners can update their own status updates|UPDATE',
    'partner_status_updates|Partners can view their own status updates|SELECT',
    'project_assignments|assignments_agency_all|ALL',
    'project_assignments|assignments_partner_select|SELECT',
    'project_assignments|assignments_partner_update|UPDATE',
    'project_documents|Agencies can view documents for their projects|SELECT',
    'project_documents|Partners can view documents for their assignments|SELECT',
    'project_documents|Uploaders can delete their documents|DELETE',
    'project_documents|Users can upload documents to projects they are on|INSERT',
    'project_messages|Agencies can view messages for their projects|SELECT',
    'project_messages|Partners can view messages for their assignments|SELECT',
    'project_messages|Users can send messages on projects they are on|INSERT'];
  -- The three 122 drops (rulings 9 (a) and 37 (a)).
  c_dropped CONSTANT text[] := ARRAY[
    'org_members|Org admins add members|INSERT',
    'project_documents|Uploaders can update their documents|UPDATE',
    'project_messages|Senders can update their messages|UPDATE'];
  c_tables CONSTANT text[] := ARRAY['assignment_agreements', 'onboarding_packages', 'org_members',
    'partner_access_requests', 'partner_rfp_response_versions', 'partner_status_updates',
    'project_assignments', 'project_documents', 'project_messages'];
  c_guards CONSTANT text[] := ARRAY['assignment_agreements_write_guard', 'onboarding_packages_write_guard',
    'partner_access_requests_write_guard', 'partner_rfp_response_versions_write_guard',
    'partner_status_updates_write_guard', 'project_assignments_write_guard',
    'project_documents_write_guard', 'project_messages_write_guard'];
  v_present boolean;
  v_list    text;
  v_def     text;
  v_n       bigint;
  r         record;
BEGIN
  -- 118's trusted path. Never weaken a guard to make this pass.
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '122 refuses to run: it must run with no end-user session (the SQL Editor role). auth.uid() is %, current_user is %.', auth.uid(), current_user
      USING ERRCODE = 'LG122';
  END IF;

  -- 121 is applied; 079's helpers exist.
  IF to_regprocedure('public.partner_rfp_responses_vendor_write_guard()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.partner_rfp_responses'::regclass
                     AND t.tgname = 'partner_rfp_responses_vendor_write_guard' AND t.tgenabled::text = 'O') THEN
    RAISE EXCEPTION '122 refuses to run: 121 is not applied (partner_rfp_responses_vendor_write_guard is missing or disabled). Apply 121 first.'
      USING ERRCODE = 'LG122';
  END IF;
  IF to_regprocedure('public.current_user_org_ids()') IS NULL OR to_regprocedure('public.current_user_admin_org_ids()') IS NULL THEN
    RAISE EXCEPTION '122 refuses to run: current_user_org_ids() or current_user_admin_org_ids() does not exist (079).' USING ERRCODE = 'LG122';
  END IF;

  -- A previous run is recognised by its first trigger.
  v_present := EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.project_assignments'::regclass
                        AND t.tgname = 'project_assignments_write_guard');

  -- The public policy count step 0 recorded: 161 after 121, 158 after 122. A CASE inside an IF
  -- condition must be in parentheses: PL/pgSQL ends the condition at the first THEN outside them (42601).
  SELECT count(*) INTO v_n FROM pg_policies WHERE schemaname = 'public';
  IF v_n <> (CASE WHEN v_present THEN 158 ELSE 161 END) THEN
    RAISE EXCEPTION '122 refuses to run: there are % public policies, not the % recorded (%). Find what changed first.',
      v_n, CASE WHEN v_present THEN 158 ELSE 161 END, CASE WHEN v_present THEN 'after 122' ELSE 'after 121' END
      USING ERRCODE = 'LG122';
  END IF;

  -- The nine guarded tables carry exactly the policies the design lists, TO authenticated.
  SELECT string_agg(tablename || '."' || policyname || '" (' || cmd || ')', ', ' ORDER BY tablename, policyname) INTO v_list
    FROM pg_policies
   WHERE schemaname = 'public' AND tablename = ANY (c_tables)
     AND NOT ((tablename || '|' || policyname || '|' || cmd) = ANY (c_kept || c_dropped));
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '122 refuses to run: a policy the design does not list is on a guarded table: %. Read P2.', v_list USING ERRCODE = 'LG122';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND (tablename || '|' || policyname || '|' || cmd) = ANY (c_kept))
       <> array_length(c_kept, 1)
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND (tablename || '|' || policyname || '|' || cmd) = ANY (c_dropped))
       <> (CASE WHEN v_present THEN 0 ELSE 3 END)
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = ANY (c_tables)
                 AND (roles <> ARRAY['authenticated']::name[] OR permissive <> 'PERMISSIVE')) THEN
    RAISE EXCEPTION '122 refuses to run: the guarded tables do not carry the % policies the design lists (one is missing, renamed, not PERMISSIVE TO authenticated, or a drop target is in the wrong state). Read P2.',
      array_length(c_kept, 1) + CASE WHEN v_present THEN 0 ELSE 3 END
      USING ERRCODE = 'LG122';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partnerships'
                  AND policyname = 'Agencies can create partnerships' AND cmd = 'INSERT'
                  AND with_check LIKE '%org_has_member_with_email%' AND with_check LIKE '%current_user_org_ids%')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_documents'
                     AND policyname = 'Partners can view documents for their assignments'
                     AND qual LIKE '%all_partners%' AND qual LIKE '%assignment_id%')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_messages'
                     AND policyname = 'Partners can view messages for their assignments' AND qual LIKE '%assignment_id%')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partner_rfp_response_versions'
                     AND policyname = 'Partners insert own response versions' AND with_check LIKE '%vendor_org_id%') THEN
    RAISE EXCEPTION '122 refuses to run: a policy 122 alters does not read as 079 or 087 wrote it. Read P2.' USING ERRCODE = 'LG122';
  END IF;

  -- No trigger on the eight guarded tables except 122's own (the design found none on disk).
  SELECT string_agg(c.relname::text || '.' || t.tgname::text, ', ' ORDER BY c.relname, t.tgname) INTO v_list
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
   WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
     AND c.relname = ANY (c_tables) AND c.relname <> 'org_members'
     AND NOT (t.tgname::text = ANY (c_guards));
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '122 refuses to run: unexpected trigger on a guarded table: %. Its writes must be classified first.', v_list USING ERRCODE = 'LG122';
  END IF;
  SELECT string_agg(t.tgname::text, ', ') INTO v_list
    FROM pg_trigger t WHERE t.tgrelid = 'public.org_members'::regclass AND NOT t.tgisinternal;
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '122 refuses to run: org_members has a trigger the design did not read: %.', v_list USING ERRCODE = 'LG122';
  END IF;

  -- The exact columns of the six deny-by-default tables. project_assignments is the LIVE list the
  -- owner measured on 2026-12-22 (scripts/010 does not describe it: production has no completed_at and
  -- no bid_* column). The other five were written from the scripts and match the live structure read on
  -- 2026-12-22. A column outside them has no place in an allow-list.
  FOR r IN
    SELECT * FROM (VALUES
      ('project_assignments', ARRAY['awarded_at', 'created_at', 'id', 'invited_at', 'notes', 'partnership_id',
                                    'project_id', 'responded_at', 'status', 'updated_at']),
      ('assignment_agreements', ARRAY['agreement_type', 'assignment_id', 'created_at', 'external_document_url', 'id',
                                      'signed_at', 'signed_by', 'status', 'template_label', 'updated_at']),
      ('onboarding_packages', ARRAY['created_at', 'custom_message', 'id', 'kickoff_availability', 'kickoff_type',
                                    'kickoff_url', 'org_id', 'partner_reviewed_at', 'partnership_id', 'project_id',
                                    'status', 'updated_at']),
      ('partner_status_updates', ARRAY['budget_status', 'completion_pct', 'created_at', 'id', 'is_resolved', 'notes',
                                       'partnership_id', 'project_assignment_id', 'project_id', 'status', 'updated_at']),
      ('partner_rfp_response_versions', ARRAY['attachments', 'budget_proposal', 'change_notes', 'created_at', 'id',
                                              'lead_org_id', 'proposal_text', 'response_id', 'status_at_submission',
                                              'submitted_at', 'timeline_proposal', 'vendor_org_id', 'version_number']),
      ('partner_access_requests', ARRAY['created_at', 'id', 'lead_org_id', 'request_message', 'reviewed_at', 'status',
                                        'updated_at', 'vendor_org_id'])
    ) AS x(tname, cols)
  LOOP
    SELECT array_to_string(array_agg(a.attname::text ORDER BY a.attname::text COLLATE "C"), ', ') INTO v_list
      FROM pg_attribute a
     WHERE a.attrelid = to_regclass('public.' || r.tname) AND a.attnum > 0 AND NOT a.attisdropped;
    IF v_list IS DISTINCT FROM array_to_string(ARRAY(SELECT c FROM unnest(r.cols) c ORDER BY c COLLATE "C"), ', ') THEN
      RAISE EXCEPTION '122 refuses to run: %''s live columns are (%), not the % the design classified. Classify the difference first (drift check section 3).',
        r.tname, coalesce(v_list, 'table missing'), array_length(r.cols, 1)
        USING ERRCODE = 'LG122';
    END IF;
  END LOOP;

  -- The columns the document and message guards and the lead lookups read.
  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public'
         AND ((table_name = 'project_documents' AND column_name IN ('id', 'project_id', 'assignment_id', 'uploaded_by', 'blob_path', 'blob_url', 'visibility', 'created_at'))
           OR (table_name = 'project_messages'  AND column_name IN ('id', 'project_id', 'assignment_id', 'sender_id', 'parent_id', 'created_at'))
           OR (table_name = 'projects'          AND column_name IN ('id', 'org_id'))
           OR (table_name = 'partnerships'      AND column_name IN ('id', 'lead_org_id', 'vendor_org_id', 'status'))
           OR (table_name = 'partner_rfp_responses' AND column_name IN ('id', 'status', 'vendor_org_id', 'lead_org_id')))) <> 24 THEN
    RAISE EXCEPTION '122 refuses to run: a column a guard reads is missing (project_documents, project_messages, projects, partnerships, partner_rfp_responses).' USING ERRCODE = 'LG122';
  END IF;

  -- Where a guard compares a timestamp with now(), the column default must be now().
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_list
    FROM (VALUES ('project_documents', 'created_at'), ('project_messages', 'created_at'),
                 ('partner_status_updates', 'created_at'), ('partner_rfp_response_versions', 'submitted_at'),
                 ('partner_rfp_response_versions', 'created_at'), ('partner_access_requests', 'created_at'),
                 ('partner_access_requests', 'updated_at')) AS x(t, c)
   WHERE NOT EXISTS (SELECT 1 FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
                      WHERE d.adrelid = to_regclass('public.' || x.t) AND a.attname = x.c
                        AND pg_get_expr(d.adbin, d.adrelid) ILIKE '%now()%');
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '122 refuses to run: these columns do not default to now(), so "must be the default" cannot be tested: %.', v_list USING ERRCODE = 'LG122';
  END IF;

  -- Ruling 25: the four columns the version guard copies from the bid have the same types.
  SELECT string_agg(a.attname::text, ', ') INTO v_list
    FROM pg_attribute a
    LEFT JOIN pg_attribute b ON b.attrelid = 'public.partner_rfp_responses'::regclass AND b.attname = a.attname AND NOT b.attisdropped
   WHERE a.attrelid = 'public.partner_rfp_response_versions'::regclass
     AND a.attname IN ('proposal_text', 'budget_proposal', 'timeline_proposal', 'attachments')
     AND (b.attnum IS NULL OR format_type(a.atttypid, a.atttypmod) <> format_type(b.atttypid, b.atttypmod));
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '122 refuses to run: partner_rfp_response_versions and partner_rfp_responses differ in type on %, so ruling 25''s copy is not exact.', v_list
      USING ERRCODE = 'LG122';
  END IF;

  -- The status vocabularies each transition rule places (the CHECK on the status column).
  FOR r IN
    SELECT * FROM (VALUES
      -- Six values, read from production on 2026-12-22. No script or migration on disk writes 'withdrawn'.
      ('project_assignments', ARRAY['accepted', 'awarded', 'completed', 'declined', 'invited', 'withdrawn']),
      ('assignment_agreements', ARRAY['declined', 'pending', 'sent', 'signed', 'viewed']),
      ('onboarding_packages', ARRAY['reviewed', 'sent']),
      ('partner_access_requests', ARRAY['approved', 'declined', 'pending']),
      ('partnerships', ARRAY['active', 'pending', 'removed', 'suspended', 'terminated'])
    ) AS x(tname, vals)
  LOOP
    SELECT string_agg(pg_get_constraintdef(k.oid), ' ') INTO v_def
      FROM pg_constraint k
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
     WHERE k.conrelid = to_regclass('public.' || r.tname) AND k.contype = 'c' AND a.attname = 'status';
    IF v_def IS NULL
       OR (SELECT array_agg(DISTINCT m[1] ORDER BY m[1]) FROM regexp_matches(v_def, '''([a-z_]+)''', 'g') AS m)
          IS DISTINCT FROM r.vals THEN
      RAISE EXCEPTION '122 refuses to run: %.status is constrained to (%), not the % values the transition rules place. Re-rule first.',
        r.tname, coalesce(v_def, 'no CHECK'), array_length(r.vals, 1)
        USING ERRCODE = 'LG122';
    END IF;
  END LOOP;

  -- Ruling 37: every real writer of org_members runs with its owner's rights, so dropping the
  -- INSERT policy cannot break it.
  IF NOT coalesce((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = to_regprocedure('public.accept_org_invitation(text)')), false)
     OR NOT coalesce((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = to_regprocedure('public.handle_new_user()')), false)
     OR NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = to_regclass('auth.users')
                     AND t.tgfoid = to_regprocedure('public.handle_new_user()') AND t.tgenabled::text <> 'D') THEN
    RAISE EXCEPTION '122 refuses to run: accept_org_invitation(text) or handle_new_user() is missing or not SECURITY DEFINER, or no enabled trigger on auth.users calls handle_new_user(). Dropping "Org admins add members" could break a real writer (ruling 37).'
      USING ERRCODE = 'LG122';
  END IF;
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_list
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND NOT p.prosecdef
     AND p.prosrc ~* 'insert\s+into\s+(public\.)?org_members';
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '122 refuses to run: these SECURITY INVOKER functions insert into org_members and need "Org admins add members": %.', v_list
      USING ERRCODE = 'LG122';
  END IF;

  -- DRIFT (supabase/sql-checks/122-drift.sql, B1-B13). Every row that already breaks a new rule.
  SELECT string_agg(x, '; ') INTO v_list FROM (
    SELECT x FROM (
      SELECT 'B1 assignment ' || pa.id::text AS x FROM public.project_assignments pa
        LEFT JOIN public.projects pr ON pr.id = pa.project_id
        LEFT JOIN public.partnerships p ON p.id = pa.partnership_id
       WHERE pr.org_id IS DISTINCT FROM p.lead_org_id
      UNION ALL
      SELECT 'B2 partnership ' || p.id::text FROM public.partnerships p WHERE p.vendor_org_id = p.lead_org_id
      UNION ALL
      SELECT 'B3 package ' || o.id::text FROM public.onboarding_packages o
        LEFT JOIN public.projects pr ON pr.id = o.project_id
       WHERE pr.org_id IS DISTINCT FROM o.org_id
      UNION ALL
      SELECT 'B4 document ' || d.id::text FROM public.project_documents d
       WHERE d.blob_path IS NULL
          OR lower(left(d.blob_path, length('projects/' || d.project_id::text || '/')))
             IS DISTINCT FROM 'projects/' || d.project_id::text || '/'
      UNION ALL
      SELECT 'B5 document ' || d.id::text FROM public.project_documents d
       WHERE d.blob_url IS NULL OR d.blob_path IS NULL
          OR right(d.blob_url, length(d.blob_path) + 1) IS DISTINCT FROM '/' || d.blob_path
      UNION ALL
      SELECT 'B6 document ' || d.id::text FROM public.project_documents d
        JOIN public.project_assignments pa ON pa.id = d.assignment_id
       WHERE pa.project_id IS DISTINCT FROM d.project_id
      UNION ALL
      SELECT 'B7 message ' || m.id::text FROM public.project_messages m
        JOIN public.project_assignments pa ON pa.id = m.assignment_id
       WHERE pa.project_id IS DISTINCT FROM m.project_id
      UNION ALL
      SELECT 'B8 message ' || m.id::text FROM public.project_messages m
        JOIN public.project_messages pm ON pm.id = m.parent_id
       WHERE pm.project_id IS DISTINCT FROM m.project_id
      UNION ALL
      SELECT 'B9 status update ' || s.id::text FROM public.partner_status_updates s
        LEFT JOIN public.projects pr ON pr.id = s.project_id
        LEFT JOIN public.partnerships p ON p.id = s.partnership_id
       WHERE NOT EXISTS (SELECT 1 FROM public.project_assignments pa
                          WHERE pa.id = s.project_assignment_id AND pa.project_id = s.project_id
                            AND pa.partnership_id = s.partnership_id)
          OR p.lead_org_id IS DISTINCT FROM pr.org_id
      UNION ALL
      SELECT 'B10 version ' || v.id::text FROM public.partner_rfp_response_versions v
        LEFT JOIN public.partner_rfp_responses b ON b.id = v.response_id
       WHERE b.lead_org_id IS DISTINCT FROM v.lead_org_id OR b.vendor_org_id IS DISTINCT FROM v.vendor_org_id
      UNION ALL
      SELECT 'B11 agreement ' || a.id::text FROM public.assignment_agreements a
       WHERE a.status = 'signed' AND (a.signed_at IS NULL OR a.signed_by IS NULL)
      UNION ALL
      SELECT 'B12 package ' || o.id::text FROM public.onboarding_packages o
       WHERE (o.status = 'reviewed' AND o.partner_reviewed_at IS NULL) OR o.partner_reviewed_at > now()
      UNION ALL
      SELECT 'B13 access request ' || q.id::text FROM public.partner_access_requests q
       WHERE q.status IS DISTINCT FROM 'pending' AND q.reviewed_at IS NULL
    ) d
    ORDER BY x
    LIMIT 50) m;
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '122 refuses to run: existing rows already break a 122 rule: %. Run supabase/sql-checks/122-drift.sql; the owner decides these rows before apply.', v_list
      USING ERRCODE = 'LG122';
  END IF;

  -- Captured for the post-check and the result.
  PERFORM set_config('ligament.m122_present', CASE WHEN v_present THEN '1' ELSE '0' END, true);
  PERFORM set_config('ligament.m122_policies', v_n::text, true);
END
$preflight$;


-- ---------------------------------------------------------------------
-- 1. project_assignments (rank 1 PA-1, PA-2 and the self-partnership insert; rank 9 PA-3).
--    Rulings 4 (B), 5 (a), 7 (yes), 8 (no). The lead is partnerships.lead_org_id through
--    partnership_id, read under the caller's row level security.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.project_assignments_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  -- The vendor allow-list (ruling 4 (B)). Everything else is refused for a vendor, including
  -- awarded_at, invited_at, notes and responded_at (ruling 7), and any column added later.
  v_allow    CONSTANT text[] := ARRAY['status', 'updated_at'];
  v_lead     uuid;
  v_proj_org uuid;
  v_off      text;
BEGIN
  -- 118's trusted path: the service role, migrations, the SQL Editor. Untouched.
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Ruling 5 (a), every session, the agency included: the link columns are fixed once inserted.
  IF TG_OP = 'UPDATE' THEN
    v_off := CASE WHEN NEW.created_at     IS DISTINCT FROM OLD.created_at     THEN 'created_at'
                  WHEN NEW.id             IS DISTINCT FROM OLD.id             THEN 'id'
                  WHEN NEW.partnership_id IS DISTINCT FROM OLD.partnership_id THEN 'partnership_id'
                  WHEN NEW.project_id     IS DISTINCT FROM OLD.project_id     THEN 'project_id' END;
    IF v_off IS NOT NULL THEN
      RAISE EXCEPTION 'project_assignments.% cannot be changed once the assignment exists.', v_off
        USING ERRCODE = '42501',
              DETAIL  = 'An assignment''s project, partnership and creation time are fixed for every session, the agency included (migration 122, ruling 5).';
    END IF;
  END IF;

  SELECT p.lead_org_id INTO v_lead FROM public.partnerships p WHERE p.id = NEW.partnership_id;

  -- Ruling 5 (a), every session: a new assignment's project belongs to the partnership's lead.
  IF TG_OP = 'INSERT' THEN
    SELECT pr.org_id INTO v_proj_org FROM public.projects pr WHERE pr.id = NEW.project_id;
    IF v_lead IS NULL OR v_proj_org IS NULL OR v_proj_org <> v_lead THEN
      RAISE EXCEPTION 'That project does not belong to the partnership''s lead agency.'
        USING ERRCODE = '42501',
              DETAIL  = 'project_assignments: projects.org_id of project_id must equal partnerships.lead_org_id of partnership_id, both visible to the caller (migration 122, ruling 5).';
    END IF;
  END IF;

  -- A member of the partnership's lead organization: the agency. The partnership is fixed, so
  -- before and after are the same organization.
  IF coalesce(v_lead IN (SELECT public.current_user_org_ids()), false) THEN
    RETURN NEW;
  END IF;

  -- Everyone else is a vendor session here.
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'A vendor cannot create a project assignment.'
      USING ERRCODE = '42501',
            DETAIL  = 'Assignments are created by the lead agency (migration 122).';
  END IF;

  SELECT o.key INTO v_off
    FROM jsonb_each(to_jsonb(OLD) - v_allow) o
    LEFT JOIN jsonb_each(to_jsonb(NEW) - v_allow) n ON n.key = o.key
   WHERE n.value IS DISTINCT FROM o.value
   ORDER BY o.key
   LIMIT 1;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot change project_assignments.%.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor may change only status and updated_at on its assignment (migration 122, rulings 4 and 7).';
  END IF;

  -- Withdrawn belongs to the agency: a vendor can neither set it nor move out of it. RECOMMENDED,
  -- OWNER CONFIRMATION REQUIRED BEFORE APPLY. The next rule refuses the same writes; this one says why.
  IF OLD.status = 'withdrawn' OR NEW.status = 'withdrawn' THEN
    RAISE EXCEPTION 'Only the lead agency can withdraw an assignment or change a withdrawn one.'
      USING ERRCODE = '42501',
            DETAIL  = 'The status withdrawn is the agency''s to set and to leave (migration 122).';
  END IF;

  -- Rulings 4 (B) and 8: the only vendor move is from invited, to accepted or declined.
  IF OLD.status IS DISTINCT FROM 'invited' OR NEW.status IS NULL OR NEW.status NOT IN ('accepted', 'declined') THEN
    RAISE EXCEPTION 'A vendor can only accept or decline an invitation, not move an assignment from % to %.',
      coalesce(OLD.status, 'NULL'), coalesce(NEW.status, 'NULL')
      USING ERRCODE = '42501',
            DETAIL  = 'Awarded, completed, a reversed decline and a withdrawn acceptance are the agency''s (migration 122, rulings 4 and 8).';
  END IF;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.project_assignments_write_guard() IS
  'Migration 122. BEFORE INSERT OR UPDATE on project_assignments. Every non-trusted session: id, project_id, '
  'partnership_id and created_at are fixed once inserted, and a new row''s project belongs to the '
  'partnership''s lead (ruling 5). Vendor sessions (not a member of the partnership''s lead): no insert; '
  'only status and updated_at change, and only invited -> accepted or declined (rulings 4, 7, 8). '
  'withdrawn is set and left by the agency only.';

REVOKE EXECUTE ON FUNCTION public.project_assignments_write_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.project_assignments_write_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.project_assignments_write_guard() FROM authenticated;

CREATE OR REPLACE TRIGGER project_assignments_write_guard
  BEFORE INSERT OR UPDATE ON public.project_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.project_assignments_write_guard();


-- ---------------------------------------------------------------------
-- 2. project_documents (rank 2 PD-2, PD-3; rank 6 PD-1; rank 15's PD-5 rides with ruling 13).
--    Rulings 9 (a), 10 (a: the trigger half; the route half is the parallel build), 13 (a).
--    The lead is projects.org_id through project_id, read under the caller's row level security.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.project_documents_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_prefix text;
  v_lead   uuid;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Ruling 9 (a): nothing updates a document. With the self-row UPDATE policy dropped, row level
  -- security already refuses; this is defence in depth if a permissive policy is ever added back.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A document cannot be changed after upload.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_documents rows are written once, by upload (migration 122, ruling 9).';
  END IF;

  -- Ruling 10 (a), every session: the file is the project's, and the row names it consistently.
  v_prefix := 'projects/' || NEW.project_id::text || '/';
  IF NEW.blob_path IS NULL OR lower(left(NEW.blob_path, length(v_prefix))) IS DISTINCT FROM v_prefix THEN
    RAISE EXCEPTION 'A document''s file must be stored under its own project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_documents.blob_path must start with projects/{project_id}/ (migration 122, ruling 10).';
  END IF;
  IF NEW.blob_url IS NULL OR right(NEW.blob_url, length(NEW.blob_path) + 1) IS DISTINCT FROM '/' || NEW.blob_path THEN
    RAISE EXCEPTION 'A document''s file address does not match its stored path.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_documents.blob_url must end in ''/'' || blob_path (migration 122, ruling 10).';
  END IF;
  IF NEW.created_at IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'project_documents.created_at is set by the database.'
      USING ERRCODE = '42501',
            DETAIL  = 'created_at must be the default, now() (migration 122).';
  END IF;

  SELECT pr.org_id INTO v_lead FROM public.projects pr WHERE pr.id = NEW.project_id;
  IF coalesce(v_lead IN (SELECT public.current_user_org_ids()), false) THEN
    RETURN NEW;
  END IF;

  -- Ruling 13 (a): a vendor files a document on one of its own assignments on that project.
  IF NEW.assignment_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.project_assignments pa
                      JOIN public.partnerships p ON p.id = pa.partnership_id
                     WHERE pa.id = NEW.assignment_id
                       AND pa.project_id = NEW.project_id
                       AND p.vendor_org_id IN (SELECT public.current_user_org_ids())) THEN
    RAISE EXCEPTION 'A vendor can file a document only on its own assignment on that project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_documents.assignment_id must be one of the caller''s assignments on project_id (migration 122, ruling 13).';
  END IF;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.project_documents_write_guard() IS
  'Migration 122. BEFORE INSERT OR UPDATE on project_documents. Every non-trusted session: no update '
  '(ruling 9); on insert blob_path is under projects/{project_id}/, blob_url ends in ''/'' || blob_path '
  '(ruling 10) and created_at is the default. Vendor sessions: assignment_id is one of the caller''s own '
  'assignments on that project (ruling 13).';

REVOKE EXECUTE ON FUNCTION public.project_documents_write_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.project_documents_write_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.project_documents_write_guard() FROM authenticated;

CREATE OR REPLACE TRIGGER project_documents_write_guard
  BEFORE INSERT OR UPDATE ON public.project_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.project_documents_write_guard();


-- ---------------------------------------------------------------------
-- 3. project_messages (rank 6 PD-1 for messages; PD-4's rewrite). Rulings 9 (a), 13 (a).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.project_messages_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_lead uuid;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A sent message cannot be changed.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_messages rows are written once (migration 122, ruling 9).';
  END IF;

  IF NEW.created_at IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'project_messages.created_at is set by the database.'
      USING ERRCODE = '42501',
            DETAIL  = 'created_at must be the default, now() (migration 122).';
  END IF;
  IF NEW.parent_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.project_messages m
                      WHERE m.id = NEW.parent_id AND m.project_id = NEW.project_id) THEN
    RAISE EXCEPTION 'A reply must answer a message on the same project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_messages.parent_id must name a message of the same project, visible to the caller (migration 122).';
  END IF;

  SELECT pr.org_id INTO v_lead FROM public.projects pr WHERE pr.id = NEW.project_id;
  IF coalesce(v_lead IN (SELECT public.current_user_org_ids()), false) THEN
    RETURN NEW;
  END IF;

  -- Ruling 13 (a). Today such an insert already fails on the route's read-back (the partner SELECT
  -- policy matches assignment_id only); now it fails loudly.
  IF NEW.assignment_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.project_assignments pa
                      JOIN public.partnerships p ON p.id = pa.partnership_id
                     WHERE pa.id = NEW.assignment_id
                       AND pa.project_id = NEW.project_id
                       AND p.vendor_org_id IN (SELECT public.current_user_org_ids())) THEN
    RAISE EXCEPTION 'A vendor can post a message only on its own assignment on that project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_messages.assignment_id must be one of the caller''s assignments on project_id (migration 122, ruling 13).';
  END IF;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.project_messages_write_guard() IS
  'Migration 122. BEFORE INSERT OR UPDATE on project_messages. Every non-trusted session: no update '
  '(ruling 9); on insert created_at is the default and a parent is on the same project. Vendor sessions: '
  'assignment_id is one of the caller''s own assignments on that project (ruling 13).';

REVOKE EXECUTE ON FUNCTION public.project_messages_write_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.project_messages_write_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.project_messages_write_guard() FROM authenticated;

CREATE OR REPLACE TRIGGER project_messages_write_guard
  BEFORE INSERT OR UPDATE ON public.project_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.project_messages_write_guard();


-- ---------------------------------------------------------------------
-- 4. assignment_agreements (rank 5 AG-1 to AG-3). Rulings 14 (a), 15, 16 (b), 17 (a). The lead is
--    projects.org_id through project_assignments, for OLD and NEW.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assignment_agreements_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_allow    CONSTANT text[] := ARRAY['status', 'signed_at', 'signed_by', 'updated_at'];
  v_lead_new uuid;
  v_lead_old uuid;
  v_off      text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  SELECT pr.org_id INTO v_lead_new
    FROM public.project_assignments pa JOIN public.projects pr ON pr.id = pa.project_id
   WHERE pa.id = NEW.assignment_id;
  IF TG_OP = 'UPDATE' THEN
    SELECT pr.org_id INTO v_lead_old
      FROM public.project_assignments pa JOIN public.projects pr ON pr.id = pa.project_id
     WHERE pa.id = OLD.assignment_id;
  END IF;

  -- The agency (a member of the project's organization before and after).
  IF coalesce(v_lead_new IN (SELECT public.current_user_org_ids()), false)
     AND (TG_OP = 'INSERT' OR coalesce(v_lead_old IN (SELECT public.current_user_org_ids()), false)) THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.status IS NULL OR NEW.status NOT IN ('pending', 'sent') OR NEW.signed_at IS NOT NULL OR NEW.signed_by IS NOT NULL THEN
        RAISE EXCEPTION 'An agency creates an agreement as pending or sent, unsigned.'
          USING ERRCODE = '42501',
                DETAIL  = 'Only the vendor signs, and the database stamps the signature (migration 122, rulings 15 and 16).';
      END IF;
      RETURN NEW;
    END IF;
    -- Ruling 17 (a): a re-deploy (or any agency write) never moves a signed agreement.
    IF OLD.status = 'signed' AND NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'This agreement is signed, so it cannot be sent again.'
        USING ERRCODE = '42501',
              DETAIL  = 'A signed agreement keeps its status and signature (migration 122, ruling 17).';
    END IF;
    -- Ruling 16 (b): the agency sets only pending or sent.
    IF NEW.status IS DISTINCT FROM OLD.status AND (NEW.status IS NULL OR NEW.status NOT IN ('pending', 'sent')) THEN
      RAISE EXCEPTION 'An agency can set an agreement only to pending or sent, not %.', coalesce(NEW.status, 'NULL')
        USING ERRCODE = '42501',
              DETAIL  = 'Viewed, signed and declined are the vendor''s (migration 122, ruling 16).';
    END IF;
    IF NEW.signed_at IS DISTINCT FROM OLD.signed_at OR NEW.signed_by IS DISTINCT FROM OLD.signed_by THEN
      RAISE EXCEPTION 'An agency cannot change an agreement''s signature.'
        USING ERRCODE = '42501',
              DETAIL  = 'signed_at and signed_by are stamped by the database when the vendor signs (migration 122, ruling 15).';
    END IF;
    RETURN NEW;
  END IF;

  -- Everyone else is a vendor session here.
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'A vendor cannot create an agreement.'
      USING ERRCODE = '42501',
            DETAIL  = 'Agreements are deployed by the lead agency (migration 122).';
  END IF;

  SELECT o.key INTO v_off
    FROM jsonb_each(to_jsonb(OLD) - v_allow) o
    LEFT JOIN jsonb_each(to_jsonb(NEW) - v_allow) n ON n.key = o.key
   WHERE n.value IS DISTINCT FROM o.value
   ORDER BY o.key
   LIMIT 1;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot change assignment_agreements.%.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor may change only status, signed_at, signed_by and updated_at (migration 122, ruling 14).';
  END IF;

  -- Ruling 15: sent or viewed -> viewed, signed or declined. Signed and declined are final.
  IF OLD.status IS NULL OR OLD.status NOT IN ('sent', 'viewed')
     OR NEW.status IS NULL OR NEW.status NOT IN ('viewed', 'signed', 'declined') THEN
    RAISE EXCEPTION 'A vendor cannot move an agreement from % to %.', coalesce(OLD.status, 'NULL'), coalesce(NEW.status, 'NULL')
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor views, signs or declines a sent agreement; signed and declined are final (migration 122, ruling 15).';
  END IF;

  IF NEW.status = 'signed' THEN
    -- The database's clock and the caller's identity, whatever the request sent.
    NEW.signed_at := now();
    NEW.signed_by := auth.uid();
  ELSIF NEW.signed_at IS DISTINCT FROM OLD.signed_at OR NEW.signed_by IS DISTINCT FROM OLD.signed_by THEN
    RAISE EXCEPTION 'A vendor sets the signature only by signing.'
      USING ERRCODE = '42501',
            DETAIL  = 'signed_at and signed_by are stamped by the database on the move to signed (migration 122, ruling 15).';
  END IF;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.assignment_agreements_write_guard() IS
  'Migration 122. BEFORE INSERT OR UPDATE on assignment_agreements. Vendor sessions (not a member of the '
  'project''s organization before and after): no insert; only status, signed_at, signed_by, updated_at; sent '
  'or viewed -> viewed, signed or declined; signing stamps signed_at := now(), signed_by := auth.uid() '
  '(ruling 15). Agency sessions: status only pending or sent (ruling 16), a signed agreement never moves '
  '(ruling 17), the signature fields are never the agency''s.';

REVOKE EXECUTE ON FUNCTION public.assignment_agreements_write_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.assignment_agreements_write_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.assignment_agreements_write_guard() FROM authenticated;

CREATE OR REPLACE TRIGGER assignment_agreements_write_guard
  BEFORE INSERT OR UPDATE ON public.assignment_agreements
  FOR EACH ROW
  EXECUTE FUNCTION public.assignment_agreements_write_guard();


-- ---------------------------------------------------------------------
-- 5. onboarding_packages (rank 4 OB-1, OB-2; OB-3). Rulings 18 (a), 19. The lead is org_id, for OLD
--    and NEW (121:347-350); org_id is fixed, so they are the same.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.onboarding_packages_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_allow    CONSTANT text[] := ARRAY['status', 'partner_reviewed_at', 'updated_at'];
  v_proj_org uuid;
  v_off      text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Ruling 19, every session, the agency included.
  IF TG_OP = 'UPDATE' THEN
    v_off := CASE WHEN NEW.created_at     IS DISTINCT FROM OLD.created_at     THEN 'created_at'
                  WHEN NEW.id             IS DISTINCT FROM OLD.id             THEN 'id'
                  WHEN NEW.org_id         IS DISTINCT FROM OLD.org_id         THEN 'org_id'
                  WHEN NEW.partnership_id IS DISTINCT FROM OLD.partnership_id THEN 'partnership_id'
                  WHEN NEW.project_id     IS DISTINCT FROM OLD.project_id     THEN 'project_id' END;
    IF v_off IS NOT NULL THEN
      RAISE EXCEPTION 'onboarding_packages.% cannot be changed once the package is sent.', v_off
        USING ERRCODE = '42501',
              DETAIL  = 'A package''s project, partnership, organization and creation time are fixed for every session (migration 122, ruling 19).';
    END IF;
  ELSE
    SELECT pr.org_id INTO v_proj_org FROM public.projects pr WHERE pr.id = NEW.project_id;
    IF v_proj_org IS NULL OR v_proj_org IS DISTINCT FROM NEW.org_id THEN
      RAISE EXCEPTION 'A package''s organization must be the project''s organization.'
        USING ERRCODE = '42501',
              DETAIL  = 'onboarding_packages.org_id must equal projects.org_id of project_id (migration 122, ruling 19).';
    END IF;
  END IF;

  IF coalesce(NEW.org_id IN (SELECT public.current_user_org_ids()), false) THEN
    RETURN NEW;
  END IF;

  -- Everyone else is a vendor session here.
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'A vendor cannot create an onboarding package.'
      USING ERRCODE = '42501',
            DETAIL  = 'Packages are sent by the lead agency (migration 122).';
  END IF;

  -- Ruling 18 (a): a reviewed package refuses every vendor change.
  IF OLD.status IS DISTINCT FROM 'sent' THEN
    RAISE EXCEPTION 'This onboarding package is already reviewed.'
      USING ERRCODE = '42501',
            DETAIL  = 'The only vendor move is sent -> reviewed, once (migration 122, ruling 18).';
  END IF;

  SELECT o.key INTO v_off
    FROM jsonb_each(to_jsonb(OLD) - v_allow) o
    LEFT JOIN jsonb_each(to_jsonb(NEW) - v_allow) n ON n.key = o.key
   WHERE n.value IS DISTINCT FROM o.value
   ORDER BY o.key
   LIMIT 1;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot change onboarding_packages.%.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor may only mark a package reviewed (migration 122).';
  END IF;

  IF NEW.status IS DISTINCT FROM 'reviewed' THEN
    RAISE EXCEPTION 'A vendor can only mark a package reviewed, not %.', coalesce(NEW.status, 'NULL')
      USING ERRCODE = '42501',
            DETAIL  = 'The only vendor move is sent -> reviewed (migration 122).';
  END IF;

  -- The database's clock, whatever the request sent.
  NEW.partner_reviewed_at := now();
  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.onboarding_packages_write_guard() IS
  'Migration 122. BEFORE INSERT OR UPDATE on onboarding_packages. Every non-trusted session: id, project_id, '
  'partnership_id, org_id, created_at fixed once; a new package''s org_id is the project''s (ruling 19). '
  'Vendor sessions (not a member of org_id): no insert; only sent -> reviewed, with partner_reviewed_at := '
  'now(); a reviewed package refuses every vendor change (ruling 18).';

REVOKE EXECUTE ON FUNCTION public.onboarding_packages_write_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.onboarding_packages_write_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.onboarding_packages_write_guard() FROM authenticated;

CREATE OR REPLACE TRIGGER onboarding_packages_write_guard
  BEFORE INSERT OR UPDATE ON public.onboarding_packages
  FOR EACH ROW
  EXECUTE FUNCTION public.onboarding_packages_write_guard();


-- ---------------------------------------------------------------------
-- 6. partner_status_updates (rank 7 SU-1 to SU-3; SU-4, SU-5). Rulings 20 (b), 21, 22 (a), 23 (a).
--    The lead is projects.org_id through project_id, read under the caller's row level security.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.partner_status_updates_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  -- The vendor content allow-list, and the links the chain below ties together.
  v_allow     CONSTANT text[] := ARRAY['status', 'budget_status', 'completion_pct', 'notes', 'updated_at'];
  v_links     CONSTANT text[] := ARRAY['id', 'project_assignment_id', 'project_id', 'partnership_id'];
  v_lead_new  uuid;
  v_lead_old  uuid;
  v_pa_status text;
  v_ps_status text;
  v_ps_lead   uuid;
  v_off       text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  SELECT pr.org_id INTO v_lead_new FROM public.projects pr WHERE pr.id = NEW.project_id;
  IF TG_OP = 'UPDATE' THEN
    SELECT pr.org_id INTO v_lead_old FROM public.projects pr WHERE pr.id = OLD.project_id;
  END IF;

  -- The agency (it resolves). Untouched.
  IF coalesce(v_lead_new IN (SELECT public.current_user_org_ids()), false)
     AND (TG_OP = 'INSERT' OR coalesce(v_lead_old IN (SELECT public.current_user_org_ids()), false)) THEN
    RETURN NEW;
  END IF;

  -- Ruling 22 (a): a vendor's status update is never edited. The policy stays, so this is loud.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A posted status update cannot be changed.'
      USING ERRCODE = '42501',
            DETAIL  = 'Post a new status update instead (migration 122, ruling 22).';
  END IF;

  SELECT n.key INTO v_off
    FROM jsonb_each(to_jsonb(NEW) - v_allow - v_links - 'is_resolved'::text - 'created_at'::text) n
   WHERE n.value <> 'null'::jsonb
   ORDER BY n.key
   LIMIT 1;
  IF v_off IS NULL AND NEW.is_resolved IS DISTINCT FROM false THEN
    v_off := 'is_resolved';
  END IF;
  IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
    v_off := 'created_at';
  END IF;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot set partner_status_updates.%.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor posts status, budget status, completion and notes; is_resolved is false and created_at is the default (migration 122).';
  END IF;

  -- One chain: the assignment is on this project and partnership, the partnership is the caller's,
  -- and it is led by the project's organization.
  SELECT pa.status, p.status, p.lead_org_id INTO v_pa_status, v_ps_status, v_ps_lead
    FROM public.project_assignments pa
    JOIN public.partnerships p ON p.id = pa.partnership_id
   WHERE pa.id = NEW.project_assignment_id
     AND pa.project_id = NEW.project_id
     AND pa.partnership_id = NEW.partnership_id
     AND p.vendor_org_id IN (SELECT public.current_user_org_ids());
  IF NOT FOUND OR v_lead_new IS NULL OR v_ps_lead IS DISTINCT FROM v_lead_new THEN
    RAISE EXCEPTION 'A status update must be on your own assignment on that project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_assignment_id, project_id and partnership_id must name one assignment of the caller''s partnership, led by the project''s organization (migration 122).';
  END IF;
  IF v_pa_status IS DISTINCT FROM 'awarded' THEN
    RAISE EXCEPTION 'Status updates are posted on awarded work only.'
      USING ERRCODE = '42501',
            DETAIL  = format('The assignment is %s; it must be awarded (migration 122, ruling 20).', coalesce(v_pa_status, 'NULL'));
  END IF;
  IF v_ps_status = 'removed' THEN
    RAISE EXCEPTION 'This partnership was removed, so it cannot post status updates.'
      USING ERRCODE = '42501',
            DETAIL  = 'partnerships.status is removed (migration 122, ruling 21).';
  END IF;
  -- Ruling 23 (a): the agency UI marks notes with this prefix as "Agency set".
  IF left(ltrim(coalesce(NEW.notes, '')), 17) = '[Agency override]' THEN
    RAISE EXCEPTION 'Notes cannot start with [Agency override].'
      USING ERRCODE = '42501',
            DETAIL  = 'That prefix marks an agency-set status (migration 122, ruling 23).';
  END IF;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.partner_status_updates_write_guard() IS
  'Migration 122. BEFORE INSERT OR UPDATE on partner_status_updates, vendor sessions only (not a member of '
  'the project''s organization before and after). Insert: content columns only, is_resolved false, created_at '
  'the default; the assignment, project and partnership form one chain led by the project''s organization; '
  'the assignment is awarded (ruling 20); the partnership is not removed (ruling 21); notes do not start with '
  '[Agency override] (ruling 23). Update: refused (ruling 22).';

REVOKE EXECUTE ON FUNCTION public.partner_status_updates_write_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.partner_status_updates_write_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.partner_status_updates_write_guard() FROM authenticated;

CREATE OR REPLACE TRIGGER partner_status_updates_write_guard
  BEFORE INSERT OR UPDATE ON public.partner_status_updates
  FOR EACH ROW
  EXECUTE FUNCTION public.partner_status_updates_write_guard();


-- ---------------------------------------------------------------------
-- 7. partner_rfp_response_versions (rank 8 RV-1, RV-2; RV-3). Rulings 25 (a), 26 (a), 27. Section 7.4
--    applies it to every non-trusted session; the ALTER POLICY in part 9 binds the links.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.partner_rfp_response_versions_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  -- What a session may choose; the links are tied by the policy; the rest the database sets.
  v_allow  CONSTANT text[] := ARRAY['change_notes'];
  v_links  CONSTANT text[] := ARRAY['id', 'response_id', 'vendor_org_id', 'lead_org_id'];
  v_system CONSTANT text[] := ARRAY['version_number', 'proposal_text', 'budget_proposal', 'timeline_proposal',
                                    'attachments', 'status_at_submission', 'submitted_at', 'created_at'];
  v_status text;
  v_off    text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A bid version cannot be changed.'
      USING ERRCODE = '42501',
            DETAIL  = 'partner_rfp_response_versions rows are written once, at submission (migration 122).';
  END IF;

  SELECT n.key INTO v_off
    FROM jsonb_each(to_jsonb(NEW) - v_allow - v_links - v_system) n
   WHERE n.value <> 'null'::jsonb
   ORDER BY n.key
   LIMIT 1;
  IF v_off IS NULL AND NEW.status_at_submission IS DISTINCT FROM 'submitted' THEN
    v_off := 'status_at_submission';
  END IF;
  IF v_off IS NULL AND NEW.submitted_at IS DISTINCT FROM now() THEN
    v_off := 'submitted_at';
  END IF;
  IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
    v_off := 'created_at';
  END IF;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'partner_rfp_response_versions.% is set by the database.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A version records a submission: status_at_submission is submitted, and submitted_at and created_at are the default (migration 122).';
  END IF;

  -- The parent, locked: concurrent submits are serialised, and the copy below is of this state.
  SELECT b.status, b.proposal_text, b.budget_proposal, b.timeline_proposal, b.attachments
    INTO v_status, NEW.proposal_text, NEW.budget_proposal, NEW.timeline_proposal, NEW.attachments
    FROM public.partner_rfp_responses b
   WHERE b.id = NEW.response_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That bid could not be found.'
      USING ERRCODE = '42501',
            DETAIL  = 'response_id must name a bid the caller may update (migration 122).';
  END IF;
  -- Ruling 27: the states a submit can leave under 121's ruling S1.
  IF v_status IS NULL OR v_status NOT IN ('submitted', 'shortlisted', 'meeting_requested') THEN
    RAISE EXCEPTION 'A version is recorded only for a submitted bid, not one that is %.', coalesce(v_status, 'without a status')
      USING ERRCODE = '42501',
            DETAIL  = 'The bid must be submitted, shortlisted or meeting_requested (migration 122, ruling 27).';
  END IF;

  -- Ruling 26 (a): the next number, under the parent lock.
  SELECT coalesce(max(v.version_number), 0) + 1 INTO NEW.version_number
    FROM public.partner_rfp_response_versions v
   WHERE v.response_id = NEW.response_id;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.partner_rfp_response_versions_write_guard() IS
  'Migration 122. BEFORE INSERT OR UPDATE on partner_rfp_response_versions, every non-trusted session. Update: '
  'refused. Insert: the bid is locked FOR UPDATE and must be submitted, shortlisted or meeting_requested '
  '(ruling 27); status_at_submission is submitted; submitted_at and created_at are the default; '
  'version_number is the maximum plus one (ruling 26); proposal_text, budget_proposal, timeline_proposal and '
  'attachments are copied from the bid (ruling 25).';

REVOKE EXECUTE ON FUNCTION public.partner_rfp_response_versions_write_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.partner_rfp_response_versions_write_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.partner_rfp_response_versions_write_guard() FROM authenticated;

CREATE OR REPLACE TRIGGER partner_rfp_response_versions_write_guard
  BEFORE INSERT OR UPDATE ON public.partner_rfp_response_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.partner_rfp_response_versions_write_guard();


-- ---------------------------------------------------------------------
-- 8. partner_access_requests (rank 10 IN-2; IN-3). Ruling 35; ruling 36 (no discoverability rule).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.partner_access_requests_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_vendor CONSTANT text[] := ARRAY['request_message'];
  v_links  CONSTANT text[] := ARRAY['id', 'vendor_org_id', 'lead_org_id'];
  v_agency CONSTANT text[] := ARRAY['status', 'reviewed_at', 'updated_at'];
  v_off    text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Ruling 35, every session: the organization columns are fixed. This closes IN-2.
  IF TG_OP = 'UPDATE' THEN
    v_off := CASE WHEN NEW.created_at    IS DISTINCT FROM OLD.created_at    THEN 'created_at'
                  WHEN NEW.id            IS DISTINCT FROM OLD.id            THEN 'id'
                  WHEN NEW.lead_org_id   IS DISTINCT FROM OLD.lead_org_id   THEN 'lead_org_id'
                  WHEN NEW.vendor_org_id IS DISTINCT FROM OLD.vendor_org_id THEN 'vendor_org_id' END;
    IF v_off IS NOT NULL THEN
      RAISE EXCEPTION 'partner_access_requests.% cannot be changed once the request exists.', v_off
        USING ERRCODE = '42501',
              DETAIL  = 'Who asked, and whom, are fixed for every session (migration 122, ruling 35).';
    END IF;
  END IF;

  -- The agency: a member of lead_org_id (fixed, so before and after are the same).
  IF coalesce(NEW.lead_org_id IN (SELECT public.current_user_org_ids()), false) THEN
    IF TG_OP = 'UPDATE' THEN
      SELECT o.key INTO v_off
        FROM jsonb_each(to_jsonb(OLD) - v_agency) o
        LEFT JOIN jsonb_each(to_jsonb(NEW) - v_agency) n ON n.key = o.key
       WHERE n.value IS DISTINCT FROM o.value
       ORDER BY o.key
       LIMIT 1;
      IF v_off IS NOT NULL THEN
        RAISE EXCEPTION 'An agency cannot change partner_access_requests.%.', v_off
          USING ERRCODE = '42501',
                DETAIL  = 'An agency approves or declines a request: status, reviewed_at and updated_at only (migration 122, ruling 35).';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status
         AND (OLD.status IS DISTINCT FROM 'pending' OR NEW.status IS NULL OR NEW.status NOT IN ('approved', 'declined')) THEN
        RAISE EXCEPTION 'An agency can only approve or decline a pending request (% to %).', coalesce(OLD.status, 'NULL'), coalesce(NEW.status, 'NULL')
          USING ERRCODE = '42501',
                DETAIL  = 'partner_access_requests.status moves only pending -> approved or declined (migration 122, ruling 35).';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Everyone else is a vendor session here.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A vendor cannot change an access request once sent.'
      USING ERRCODE = '42501',
            DETAIL  = 'The agency decides it (migration 122, ruling 35).';
  END IF;

  SELECT n.key INTO v_off
    FROM jsonb_each(to_jsonb(NEW) - v_vendor - v_links - 'status'::text - 'reviewed_at'::text
                    - 'created_at'::text - 'updated_at'::text) n
   WHERE n.value <> 'null'::jsonb
   ORDER BY n.key
   LIMIT 1;
  IF v_off IS NULL AND NEW.status IS DISTINCT FROM 'pending' THEN
    v_off := 'status';
  END IF;
  IF v_off IS NULL AND NEW.reviewed_at IS NOT NULL THEN
    v_off := 'reviewed_at';
  END IF;
  IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
    v_off := 'created_at';
  END IF;
  IF v_off IS NULL AND NEW.updated_at IS DISTINCT FROM now() THEN
    v_off := 'updated_at';
  END IF;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot set partner_access_requests.%.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor''s request is pending, unreviewed, with the default timestamps and its own message (migration 122, ruling 35).';
  END IF;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.partner_access_requests_write_guard() IS
  'Migration 122. BEFORE INSERT OR UPDATE on partner_access_requests. Every non-trusted session: id, '
  'vendor_org_id, lead_org_id, created_at fixed once (ruling 35). Vendor sessions (not a member of '
  'lead_org_id): insert pending only, reviewed_at NULL, default timestamps; no update. Agency sessions: only '
  'status, reviewed_at, updated_at; status only pending -> approved or declined.';

REVOKE EXECUTE ON FUNCTION public.partner_access_requests_write_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.partner_access_requests_write_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.partner_access_requests_write_guard() FROM authenticated;

CREATE OR REPLACE TRIGGER partner_access_requests_write_guard
  BEFORE INSERT OR UPDATE ON public.partner_access_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.partner_access_requests_write_guard();


-- ---------------------------------------------------------------------
-- 9. POLICIES. Three drops (161 -> 158) and four predicates rewritten in place (ALTER POLICY keeps
--    the name, command and roles, and does not move the count).
-- ---------------------------------------------------------------------
-- Ruling 9 (a): no code updates either table (design 4.2).
DROP POLICY IF EXISTS "Uploaders can update their documents" ON public.project_documents;
DROP POLICY IF EXISTS "Senders can update their messages" ON public.project_messages;

-- Ruling 37 (a): every real writer is a trusted path or SECURITY DEFINER (pre-flight above).
DROP POLICY IF EXISTS "Org admins add members" ON public.org_members;

-- Ruling 12: the assignment arm also requires the assignment to be on the row's project. 079:1607-1621
-- otherwise verbatim. Consistent rows lose nothing (drift B6 = 0).
ALTER POLICY "Partners can view documents for their assignments" ON public.project_documents
  USING (
    (visibility = 'all_partners'::text AND EXISTS (
      SELECT 1 FROM public.project_assignments pa
      JOIN public.partnerships p ON pa.partnership_id = p.id
      WHERE pa.project_id = project_documents.project_id
        AND p.vendor_org_id IN (SELECT public.current_user_org_ids())))
    OR
    (visibility = 'assignment'::text AND EXISTS (
      SELECT 1 FROM public.project_assignments pa
      JOIN public.partnerships p ON pa.partnership_id = p.id
      WHERE pa.id = project_documents.assignment_id
        AND pa.project_id = project_documents.project_id
        AND p.vendor_org_id IN (SELECT public.current_user_org_ids())))
  );

-- Ruling 12, for messages. 079:1631-1637 otherwise verbatim (drift B7 = 0).
ALTER POLICY "Partners can view messages for their assignments" ON public.project_messages
  USING (EXISTS (
    SELECT 1 FROM public.project_assignments pa
    JOIN public.partnerships p ON pa.partnership_id = p.id
    WHERE pa.id = project_messages.assignment_id
      AND pa.project_id = project_messages.project_id
      AND p.vendor_org_id IN (SELECT public.current_user_org_ids())));

-- Section 7.4: a version names a bid of the same vendor and lead. The subquery runs under the
-- caller's row level security, so a vendor sees only its own bids; a guest bid never qualifies.
-- It runs after the BEFORE trigger, on the row the guard returns.
ALTER POLICY "Partners insert own response versions" ON public.partner_rfp_response_versions
  WITH CHECK (
    vendor_org_id IN (SELECT public.current_user_org_ids())
    AND EXISTS (SELECT 1 FROM public.partner_rfp_responses b
                 WHERE b.id = partner_rfp_response_versions.response_id
                   AND b.vendor_org_id = partner_rfp_response_versions.vendor_org_id
                   AND b.lead_org_id = partner_rfp_response_versions.lead_org_id)
  );

-- Ruling 6 (a): 087:566-578 kept whole, plus one AND. Nothing is widened.
ALTER POLICY "Agencies can create partnerships" ON public.partnerships
  WITH CHECK (
    lead_org_id IN (SELECT public.current_user_org_ids())
    AND (
      vendor_org_id IS NULL
      OR public.org_has_member_with_email(vendor_org_id, partner_email)
    )
    AND (vendor_org_id IS NULL OR vendor_org_id <> lead_org_id)
  );


-- ---------------------------------------------------------------------
-- 10. POST-CHECK AND RESULT. Any shortfall aborts the file: nothing is committed.
-- ---------------------------------------------------------------------
DO $post$
DECLARE
  v_before  text := current_setting('ligament.m122_policies', true);
  v_present boolean := current_setting('ligament.m122_present', true) = '1';
  v_after   bigint;
  v_n       bigint;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  IF v_after <> 158 OR v_before IS DISTINCT FROM (CASE WHEN v_present THEN '158' ELSE '161' END) THEN
    RAISE EXCEPTION '122 stopped: the public policy count is % (before %), not 158. Nothing was committed.', v_after, v_before
      USING ERRCODE = 'LG122';
  END IF;

  SELECT count(*) INTO v_n
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
   WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
     AND t.tgname::text = c.relname::text || '_write_guard' AND p.proname = t.tgname
     AND t.tgenabled::text = 'O' AND t.tgtype = 23
     AND c.relname IN ('project_assignments', 'project_documents', 'project_messages', 'assignment_agreements',
                       'onboarding_packages', 'partner_status_updates', 'partner_rfp_response_versions',
                       'partner_access_requests');
  IF v_n <> 8 THEN
    RAISE EXCEPTION '122 stopped: % of the eight guards are present, enabled and BEFORE INSERT OR UPDATE FOR EACH ROW. Nothing was committed.', v_n
      USING ERRCODE = 'LG122';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
              AND ((tablename = 'project_documents' AND policyname = 'Uploaders can update their documents')
                OR (tablename = 'project_messages' AND policyname = 'Senders can update their messages')
                OR (tablename = 'org_members' AND policyname = 'Org admins add members')))
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_documents'
                     AND policyname = 'Partners can view documents for their assignments'
                     AND qual LIKE '%pa.project_id = project_documents.project_id%')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_messages'
                     AND policyname = 'Partners can view messages for their assignments'
                     AND qual LIKE '%pa.project_id = project_messages.project_id%')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partner_rfp_response_versions'
                     AND policyname = 'Partners insert own response versions' AND cmd = 'INSERT'
                     AND with_check LIKE '%partner_rfp_responses%')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partnerships'
                     AND policyname = 'Agencies can create partnerships' AND cmd = 'INSERT'
                     AND with_check LIKE '%org_has_member_with_email%'
                     AND with_check LIKE '%vendor_org_id <> lead_org_id%') THEN
    RAISE EXCEPTION '122 stopped: a policy drop or rewrite did not take. Nothing was committed.' USING ERRCODE = 'LG122';
  END IF;

  IF v_present THEN
    RAISE NOTICE '122 already applied: the eight guards and four policies were re-set to identical definitions; % public policies (unchanged).', v_after;
  ELSE
    RAISE NOTICE E'122 APPLIED.\n  eight write guards: project_assignments, project_documents, project_messages, assignment_agreements, onboarding_packages, partner_status_updates, partner_rfp_response_versions, partner_access_requests\n  dropped: "Uploaders can update their documents", "Senders can update their messages", "Org admins add members"\n  altered: the two partner SELECT policies (ruling 12), "Partners insert own response versions", "Agencies can create partnerships" (ruling 6)\n  public policies: % before, % after',
      v_before, v_after;
  END IF;
END
$post$;
-- <<< 122 BODY END
        $m122$;
        EXECUTE v_body;
      EXCEPTION WHEN OTHERS THEN
        -- The migration did not run, so phase 2 would only repeat the old behavior. Stop here and
        -- report this one error, whole. The context quotes the migration's text; it is abbreviated.
        GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT, v_err_detail = PG_EXCEPTION_DETAIL,
                                v_err_hint = PG_EXCEPTION_HINT, v_err_context = PG_EXCEPTION_CONTEXT;
        RAISE EXCEPTION '%', E'\n=====================================================\n'
          || E'DO NOT APPLY 122.  THE MIGRATION ITSELF RAISED, so phase 2 did not run and nothing else is reported.\n'
          || E'=====================================================\n'
          || 'SQLSTATE : ' || v_err_state || E'\n'
          || 'MESSAGE  : ' || v_err_msg || E'\n'
          || 'DETAIL   : ' || coalesce(nullif(v_err_detail, ''), '(none)') || E'\n'
          || 'HINT     : ' || coalesce(nullif(v_err_hint, ''), '(none)') || E'\n'
          || 'CONTEXT  : ' || coalesce(nullif(replace(v_err_context, v_body, '(the inlined 122 body)'), ''), '(none)') || E'\n'
          || E'LG122 is the pre-flight or post-check refusing on purpose: read the message. Any other code is a fault in the file.\n'
          || E'If it is a syntax error with no line above: run the migration file itself with COMMIT changed to ROLLBACK, which shows the line.\n'
          || E'The transaction is rolled back with this error.\n';
      END;
      EXECUTE v_rows_sql INTO v_rows_after;
    END IF;
  END LOOP;

  RESET ROLE;
  PERFORM set_config('request.jwt.claims',    '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  EXECUTE $c$SELECT count(*) FROM pg_policies WHERE schemaname = 'public'$c$ INTO v_cnt_after;
  EXECUTE v_pol_sql  INTO v_pol_after;
  EXECUTE v_polx_sql INTO v_polx_after;
  EXECUTE v_acl_sql  INTO v_acl_after;
  EXECUTE v_trg_sql  INTO v_trg_after;

  ---------------------------------------------------------------------
  -- JUDGEMENT, exactly 118's: phase 1 mismatch INCONCLUSIVE, phase 2 mismatch FAIL.
  -- An expectation may list several accepted values separated by ' OR '.
  ---------------------------------------------------------------------
  FOR v_i IN 1 .. v_n LOOP
    v_ran := v_ran + 1;
    v_logged := v_logged + 1;
    v_ba := v_ba || '  ' || sc[v_i][2] || E'\n';
    v_st := 'PASS';
    v_detail := '';
    v_same := true;
    v_all_nosubj := true;
    FOR v_k IN 1 .. c_phases LOOP
      v_idx := (v_i - 1) * c_phases + v_k;
      v_cls := r_cls[v_idx];
      v_exp := sc[v_i][6 + v_k];
      IF v_exp IS DISTINCT FROM sc[v_i][7] THEN v_same := false; END IF;
      IF v_cls <> 'NOSUBJECT' THEN v_all_nosubj := false; END IF;
      v_ba := v_ba || format(E'      phase %s : %s   (expected %s)\n', v_k, v_cls, v_exp);
      IF v_cls LIKE 'FAULT%' OR v_cls = 'NOSUBJECT' OR v_cls = 'NOT RUN' THEN
        IF v_st = 'PASS' THEN v_st := 'INCONCLUSIVE'; END IF;
        v_detail := v_detail || format(' [phase %s: %s]', v_k, CASE WHEN v_cls = 'NOSUBJECT' THEN 'NO SUBJECT' ELSE v_cls END);
      ELSIF NOT (v_cls = ANY (string_to_array(v_exp, ' OR '))) THEN
        IF v_k = 1 THEN
          IF v_st = 'PASS' THEN v_st := 'INCONCLUSIVE'; END IF;
          v_detail := v_detail || format(' [BEFORE state is not what the test assumes: got %s, expected %s]', v_cls, v_exp);
        ELSE
          v_st := 'FAIL';
          v_detail := v_detail || format(' [phase %s: got %s, expected %s]', v_k, v_cls, v_exp);
        END IF;
      END IF;
    END LOOP;
    IF v_st = 'PASS' AND v_same THEN v_detail := v_detail || ' (NOT DISCRIMINATING: same expectation in every phase)'; END IF;
    IF v_st = 'INCONCLUSIVE' AND v_all_nosubj AND sc[v_i][1] = ANY (c_by_design) THEN
      v_inconc_dsg := v_inconc_dsg + 1;
      v_dsg_ids := v_dsg_ids || CASE WHEN v_dsg_ids = '' THEN '' ELSE ', ' END || sc[v_i][1];
    END IF;
    IF v_st = 'PASS' THEN v_pass := v_pass + 1;
    ELSIF v_st = 'FAIL' THEN v_fail := v_fail + 1;
    ELSE v_inconc := v_inconc + 1; END IF;
    v_lines := v_lines || E'\n  ' || rpad(sc[v_i][2], 66) || rpad(v_st, 14) || v_detail;
  END LOOP;

  -- S1. The public policy count is 161 before and 158 after (rulings 9 and 37: minus 3).
  v_ok := v_cnt_before = 161 AND v_cnt_after = 158;
  v_detail := format('(before %s ; after %s ; expected 161 and 158)', v_cnt_before, v_cnt_after);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S1  public policy count 161 before, 158 after', 66) || rpad('PASS', 14) || v_detail;
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S1  public policy count 161 before, 158 after', 66) || rpad('FAIL', 14) || v_detail; END IF;

  -- S2. No policy other than the seven ruled changed.
  v_ok := v_pol_before IS NOT DISTINCT FROM v_pol_after;
  v_detail := format('(before %s ; after %s)', v_pol_before, v_pol_after);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S2  no other policy changed', 66) || rpad('PASS', 14) || v_detail;
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S2  no other policy changed', 66) || rpad('FAIL', 14) || v_detail; END IF;

  -- S3. The four altered policies keep command, kind, roles and the untouched half, and carry the
  --     new predicate.
  SELECT v_polx_before IS NOT DISTINCT FROM v_polx_after
         AND count(*) = 4
         AND bool_and(CASE
               WHEN tablename = 'project_documents' THEN qual LIKE '%pa.project_id = project_documents.project_id%' AND qual LIKE '%all_partners%'
               WHEN tablename = 'project_messages' THEN qual LIKE '%pa.project_id = project_messages.project_id%'
               WHEN tablename = 'partner_rfp_response_versions' THEN with_check LIKE '%partner_rfp_responses%' AND with_check LIKE '%current_user_org_ids%'
               WHEN tablename = 'partnerships' THEN with_check LIKE '%vendor_org_id <> lead_org_id%' AND with_check LIKE '%org_has_member_with_email%'
               ELSE false END)
    INTO v_ok
  FROM pg_policies WHERE schemaname = 'public'
    AND ((tablename = 'project_documents' AND policyname = 'Partners can view documents for their assignments')
      OR (tablename = 'project_messages' AND policyname = 'Partners can view messages for their assignments')
      OR (tablename = 'partner_rfp_response_versions' AND policyname = 'Partners insert own response versions')
      OR (tablename = 'partnerships' AND policyname = 'Agencies can create partnerships'));
  v_ok := coalesce(v_ok, false);
  v_detail := format('(command, kind, roles, untouched half before %s ; after %s)', v_polx_before, v_polx_after);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S3  four altered policies: same shape, new predicate', 66) || rpad('PASS', 14) || v_detail;
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S3  four altered policies: same shape, new predicate', 66) || rpad('FAIL', 14) || v_detail || ' (read 122''s V3)'; END IF;

  -- S4. No table, column or function grant changed outside the eight new functions.
  v_ok := v_acl_before IS NOT DISTINCT FROM v_acl_after;
  v_detail := format('(before %s ; after %s)', v_acl_before, v_acl_after);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S4  no grant outside the new functions changed', 66) || rpad('PASS', 14) || v_detail;
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S4  no grant outside the new functions changed', 66) || rpad('FAIL', 14) || v_detail; END IF;

  -- S5. The eight guard functions: SECURITY INVOKER, search_path pinned, no EXECUTE for anon,
  --     authenticated or PUBLIC.
  SELECT count(*) = 8
         AND bool_and(NOT p.prosecdef
                      AND array_to_string(p.proconfig, ',') = 'search_path=public, pg_temp'
                      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
                      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
                      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0))
    INTO v_ok
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (c_guards) AND p.pronargs = 0;
  v_ok := coalesce(v_ok, false);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S5  eight guards: invoker, pinned; no anon/auth/PUBLIC EXECUTE', 66) || rpad('PASS', 14);
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S5  eight guards: invoker, pinned; no anon/auth/PUBLIC EXECUTE', 66) || rpad('FAIL', 14) || '(read 122''s V2)'; END IF;

  -- S6. The eight triggers: enabled, BEFORE INSERT OR UPDATE FOR EACH ROW (tgtype 23), each on its
  --     table calling its function; every other trigger on the ten tables unchanged.
  SELECT count(*) = 8
         AND bool_and(t.tgenabled::text = 'O' AND t.tgtype = 23 AND p.proname = t.tgname)
    INTO v_ok
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
  WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
    AND t.tgname::text = c.relname::text || '_write_guard' AND t.tgname::text = ANY (c_guards);
  v_ok := coalesce(v_ok, false) AND v_trg_before IS NOT DISTINCT FROM v_trg_after;
  v_detail := format('(other triggers before %s ; after %s)', v_trg_before, v_trg_after);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S6  eight triggers BEFORE INS/UPD row, enabled; others unchanged', 66) || rpad('PASS', 14) || v_detail;
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S6  eight triggers BEFORE INS/UPD row, enabled; others unchanged', 66) || rpad('FAIL', 14) || v_detail || ' (read 122''s V1)'; END IF;

  -- S7. 122 writes no row of any table it touches.
  v_ok := v_rows_before IS NOT NULL AND v_rows_before IS NOT DISTINCT FROM v_rows_after;
  v_detail := format('(before %s ; after %s)', coalesce(v_rows_before, 'unread'), coalesce(v_rows_after, 'unread'));
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S7  rows of the ten tables unchanged by the migration', 66) || rpad('PASS', 14) || v_detail;
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S7  rows of the ten tables unchanged by the migration', 66) || rpad('FAIL', 14) || v_detail; END IF;

  -- S8. Ruling 37: the org_members writers are SECURITY DEFINER; the three dropped policies were there
  --     before and are gone after.
  v_ok := coalesce((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = to_regprocedure('public.accept_org_invitation(text)')), false)
          AND coalesce((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = to_regprocedure('public.handle_new_user()')), false)
          AND v_drop_before = 3
          AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                           AND ((tablename = 'project_documents' AND policyname = 'Uploaders can update their documents')
                             OR (tablename = 'project_messages' AND policyname = 'Senders can update their messages')
                             OR (tablename = 'org_members' AND policyname = 'Org admins add members')));
  v_detail := format('(dropped policies present before: %s, expected 3)', v_drop_before);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S8  org_members writers definer; three drops gone', 66) || rpad('PASS', 14) || v_detail;
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S8  org_members writers definer; three drops gone', 66) || rpad('FAIL', 14) || v_detail; END IF;

  ---------------------------------------------------------------------
  -- VERDICT + REPORT. Self-checks outrank everything.
  ---------------------------------------------------------------------
  -- M. Reached only when the inlined migration ran to the end: any error stops the test at the apply.
  v_pass := v_pass + 1;
  v_lines := v_lines || E'\n  ' || rpad('M   the migration code ran without error', 66) || rpad('PASS', 14) || '(the inlined migration executed to the end)';
  v_ran := v_ran + 1; v_logged := v_logged + 1;

  IF v_logged <> v_ran OR v_pass + v_fail + v_inconc <> v_logged OR v_ran <> c_expected + 1 OR v_iso_bad > 0 THEN
    v_verdict_text := 'THE TEST ITSELF IS BROKEN. No verdict below can be trusted, including a clean one.';
    v_headline := format('DO NOT APPLY 122.  THE TEST ITSELF IS BROKEN: ran=%s logged=%s pass=%s fail=%s inconclusive=%s (expected ran %s); isolation failures=%s%s.',
                         v_ran, v_logged, v_pass, v_fail, v_inconc, c_expected + 1, v_iso_bad,
                         CASE WHEN v_iso_bad > 0 THEN ' [a scenario leaked into the next:' || v_iso_note || ']' ELSE '' END);
  ELSIF v_fail = 0 AND v_inconc = 0 AND v_pass = c_expected + 1 THEN
    v_verdict_text := 'SAFE TO APPLY 122.';
    v_headline := format('SAFE TO APPLY 122.  All %s assertions passed.', v_pass);
  ELSIF v_fail = 0 THEN
    v_verdict_text := 'nothing is BROKEN, but an assertion could not be exercised (none is INCONCLUSIVE by design). Settle it before applying.';
    v_headline := format('DO NOT APPLY 122 YET.  %s assertion(s) INCONCLUSIVE - nothing FAILED, but the run does NOT show 122 does what it claims.', v_inconc);
  ELSE
    v_verdict_text := 'DO NOT APPLY. Read every FAIL row below.';
    v_headline := format('DO NOT APPLY 122.  %s assertion(s) FAILED.', v_fail);
  END IF;

  v_report :=
       E'\n=====================================================\n'
    || v_headline || E'\n'
    || E'=====================================================\n'
    || format(E'assertions run  : %s   (expected %s: 114 scenarios + 8 self-checks + M)\n', v_ran, c_expected + 1)
    || format(E'PASS            : %s\n', v_pass)
    || format(E'FAIL            : %s   (expected 0)\n', v_fail)
    || format(E'INCONCLUSIVE    : %s   (expected 0; none by design; NO SUBJECT counts here)\n', v_inconc)
    || format(E'isolation check : %s scenario run(s) compared to the pre-phase fingerprint of the nine guarded tables and the projects, partnerships, bids, inbox and invitation ids: %s\n',
              v_iso_runs, CASE WHEN v_iso_bad = 0 THEN 'OK' ELSE 'BROKEN' || v_iso_note END)
    || format(E'policies        : %s public before, %s after (expected 161 and 158)\n', v_cnt_before, v_cnt_after)
    || format(E'SUBJECT         : lead org %s, project %s, agency member %s (email %s); vendor %s (email %s) of org %s on partnership %s; third org %s\n',
              coalesce(v_o1::text, 'NONE'), coalesce(v_p1::text, 'NONE'), coalesce(v_u1::text, 'NONE'),
              CASE WHEN v_u1_email IS NULL THEN 'NONE' ELSE 'present' END,
              coalesce(v_uv::text, 'NONE'), CASE WHEN v_uv_email IS NULL THEN 'NONE' ELSE 'present' END,
              coalesce(v_ov::text, 'NONE'), coalesce(v_ps1::text, 'NONE'), coalesce(v_oo::text, 'NONE'))
    || 'VERDICT         : ' || v_verdict_text || E'\n'
    || E'\nEVERY SCENARIO, IN EVERY PHASE\n  phase 1 = BEFORE 122\n  phase 2 = AFTER 122\n'
    || v_ba
    || E'-----------------------------------------------------'
    || v_lines
    || E'\n=====================================================\n'
    || E'This error IS the result. The transaction is rolled back with it.\n';

  RAISE EXCEPTION '%', v_report;
END
$test$;

-- THE BACKSTOP. Not reached on the expected path (the DO block ends in RAISE EXCEPTION).
ROLLBACK;
