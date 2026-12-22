-- =====================================================================
-- 122. VENDOR WRITE GUARDS, PASS 2: ranks 1 to 10 of docs/vendor-write-pass-2-design.md section 13,
-- plus org_members (ruling 37) and the self-partnership refusal (ruling 6).
--
-- AUTHORED 2026-11-06, REPAIRED 2026-12-22 on feat/122-vendor-write-guards (unattended runs). NOT
-- APPLIED. Its second live test (2026-12-22) refused in the pre-flight: project_assignments.status has a
-- sixth live value, withdrawn. Corrected the same day against the live structure and run on a LOCAL
-- copy of it, which holds no live row (report section 11). OWNER-RUN, in the Supabase SQL Editor.
-- Specification: docs/vendor-write-pass-2-design.md (merged at c2ce27f). Report:
-- docs/122-vendor-write-guards-report.md.
--
-- EVERY RULING IS BUILT ON ITS RECOMMENDED OPTION. RECOMMENDED, OWNER CONFIRMATION REQUIRED BEFORE
-- APPLY. Scope per rulings 1 (b) and 2 (b); everything else in the design is 124.
--
-- VENDOR SESSION (ruling 3 (a)): 118's definition everywhere (118:113-118, 118:792-796; 121:342-350).
-- A caller who is NOT on the trusted path (auth.uid() IS NULL AND current_user NOT IN ('anon',
-- 'authenticated'): the service role, migrations, the SQL Editor) and is NOT a member of the row's
-- lead organization before AND after the write (current_user_org_ids()). A member of both sides is
-- the agency. Where the table has no lead_org_id, the lead is read through a join that runs under the
-- CALLER's row level security (projects.org_id, or partnerships.lead_org_id); a lookup that returns
-- nothing makes the caller a vendor (fail closed).
--
-- WHAT IT DOES. Eight functions, each BEFORE INSERT OR UPDATE FOR EACH ROW, SECURITY INVOKER,
-- search_path pinned, EXECUTE revoked from PUBLIC, anon and authenticated. Deny by default: on a
-- vendor UPDATE, to_jsonb(OLD) and to_jsonb(NEW) minus the allow-list must be equal; on a vendor
-- INSERT, every column outside the allow-list and the link columns must be NULL. Anything else raises
-- 42501 naming the first offending column, alphabetically. A column added later is refused for
-- vendors automatically. No exception to SECURITY INVOKER is taken.
--   1. project_assignments_write_guard (rank 1 PA-1/PA-2, rank 9 PA-3; rulings 4 (B), 5 (a), 7, 8)
--        every session: id, project_id, partnership_id, created_at fixed once; on INSERT the
--        project's org_id must be the partnership's lead_org_id.
--        vendor: INSERT refused; UPDATE only status and updated_at, and only invited -> accepted or
--        declined. The live status list has a sixth value, withdrawn, that no file in the repository
--        writes: it belongs to the agency. A vendor can neither set it nor move out of it; an agency
--        can. RECOMMENDED, OWNER CONFIRMATION REQUIRED BEFORE APPLY.
--   2. project_documents_write_guard and 3. project_messages_write_guard (ranks 2 and 6; rulings 9,
--        10 (a, the trigger half), 13 (a))
--        every session: UPDATE refused; on INSERT created_at is the default, documents' blob_path is
--        under projects/{project_id}/ and blob_url ends in '/' || blob_path, a message's parent is on
--        the same project.
--        vendor INSERT: assignment_id is one of the caller's own assignments on that project.
--   4. assignment_agreements_write_guard (rank 5; rulings 14 (a), 15, 16 (b), 17 (a))
--        vendor: INSERT refused; UPDATE only status, signed_at, signed_by, updated_at; sent or viewed
--        -> viewed, signed or declined; on signing the database stamps signed_at := now() and
--        signed_by := auth.uid(); otherwise the signature fields are frozen.
--        agency: sets status only to pending or sent; never moves a signed agreement; never writes
--        the signature fields.
--   5. onboarding_packages_write_guard (rank 4; rulings 18 (a), 19)
--        every session: id, project_id, partnership_id, org_id, created_at fixed once; on INSERT
--        org_id must be the project's org_id.
--        vendor: INSERT refused; UPDATE only sent -> reviewed (status, partner_reviewed_at,
--        updated_at), with partner_reviewed_at := now(); a reviewed package refuses every vendor
--        change.
--   6. partner_status_updates_write_guard (rank 7; rulings 20 (b), 21, 22 (a), 23 (a))
--        vendor INSERT: content columns only; is_resolved false; created_at the default; the
--        assignment, project and partnership form one chain, the partnership is the caller's and
--        led by the project's organization, the assignment is awarded, the partnership is not
--        removed, and notes do not start with "[Agency override]". Vendor UPDATE refused.
--   7. partner_rfp_response_versions_write_guard (rank 8; rulings 25 (a), 26 (a), 27)
--        every session: UPDATE refused. INSERT: the parent bid is locked FOR UPDATE and must be
--        submitted, shortlisted or meeting_requested; status_at_submission is 'submitted';
--        submitted_at and created_at are the default; the database assigns version_number (maximum
--        plus one) and copies proposal_text, budget_proposal, timeline_proposal and attachments from
--        the bid.
--   8. partner_access_requests_write_guard (rank 10; ruling 35, ruling 36 (no))
--        every session: id, vendor_org_id, lead_org_id, created_at fixed once.
--        vendor: INSERT pending only, reviewed_at NULL, timestamps the default; UPDATE refused.
--        agency: UPDATE only status, reviewed_at, updated_at; status only pending -> approved or
--        declined.
--   POLICIES (161 -> 158):
--     DROP "Uploaders can update their documents" ON project_documents         (ruling 9 (a))
--     DROP "Senders can update their messages" ON project_messages             (ruling 9 (a))
--     DROP "Org admins add members" ON org_members                             (ruling 37 (a))
--     ALTER "Partners can view documents for their assignments" USING          (ruling 12)
--     ALTER "Partners can view messages for their assignments" USING           (ruling 12)
--     ALTER "Partners insert own response versions" WITH CHECK                 (section 7.4)
--     ALTER "Agencies can create partnerships" WITH CHECK                      (ruling 6 (a))
--   Ruling 11 (a): the documents DELETE policy is kept. Ruling 43: no grant changes.
--   No other policy, grant, table or column changes. No row is written.
--
-- THE PRE-FLIGHT (LG122, fail-closed, inside the transaction; nothing is written when it refuses):
--   * the trusted path; 121 applied; current_user_org_ids() and current_user_admin_org_ids() exist;
--   * the public policy count is 161 (158 on a re-run), and the nine guarded tables carry exactly the
--     policies the design's section 3-10 tables list (names, commands, roles {authenticated});
--     "Agencies can create partnerships" carries 087's check;
--   * no trigger on the eight guarded tables other than 122's own;
--   * the exact column lists of the six deny-by-default tables, the columns the document and message
--     guards read, now() defaults where a guard compares with now(), the four copied columns' types,
--     and the status vocabularies each transition rule names;
--   * ruling 37: accept_org_invitation(text) and handle_new_user() are SECURITY DEFINER, a trigger on
--     auth.users calls handle_new_user(), and no non-definer public function inserts into org_members;
--   * DRIFT: every count B1-B13 of supabase/sql-checks/122-drift.sql is 0. The refusal lists the rows.
--
-- IDEMPOTENCY: CREATE OR REPLACE for functions and triggers, DROP POLICY IF EXISTS, ALTER POLICY. A
-- second run changes nothing and its NOTICE says "122 already applied".
--
-- DOWN: 122_vendor_write_guards_pass2_down.sql drops the eight guards, re-creates the three dropped
-- policies and restores the four altered ones exactly as 079, 087 and the baseline wrote them.
--
-- =====================================================================
-- STOP-GATE. EVERY ONE OF THESE MUST BE TRUE BEFORE YOU PASTE THIS FILE.
-- =====================================================================
--   [ ] The owner has confirmed every ruling as built (report section 3). They are recommended
--       options, not confirmed ones.
--   [ ] The code changes in report section 6 that must go first are DEPLOYED (the document route
--       path checks, ruling 10, are the parallel build's). None is needed for a legitimate write to
--       keep working; they map refusals to the right status and close what a trigger cannot.
--   [ ] supabase/sql-checks/122-drift.sql has been run and read. B1-B13 are 0, or the owner has
--       decided every listed row. The pre-flight enforces B1-B13.
--   [ ] The drift check's 3 COLUMNS rows match the lists pinned in the pre-flight below.
--   [ ] P1 to P3 below answer as EXPECTED.
--   [ ] The pre-apply test's first line reads "SAFE TO APPLY 122." (expected count in its header).
--   [ ] The DRY RUN has been done and PROVED to have rolled back (P3 unchanged).
--
-- =====================================================================
-- APPLY SEQUENCE
-- =====================================================================
--   1. Deploy the code changes of report section 6. Run the drift check and P1 to P3; record them.
--   2. Paste supabase/migrations/122_preapply_test.sql and run it ONCE. The result is a red error
--      box; its first line must read "SAFE TO APPLY 122.".
--   3. DRY RUN: replace the final COMMIT statement (line number at the foot of this header) with
--      ROLLBACK and run the file. Prove it rolled back: P3 must answer exactly as in step 1.
--   4. Restore the COMMIT statement and run the file for real.
--   5. Run V1 to V4. Each must return EXACTLY the EXPECTED values.
--   6. Update the migrations table in LIGAMENT_CONTEXT.md and the state of record. Next free: 124
--      (123 is the actuals feeder).
--   Rollback: supabase/migrations/122_vendor_write_guards_pass2_down.sql.
--
-- =====================================================================
-- PRE-FLIGHT CAPTURE. READ-ONLY.
-- =====================================================================
--
-- P1. 121 IS PRESENT AND 122 IS NOT. EXPECTED: non-null, null, 161.
--   SELECT to_regprocedure('public.partner_rfp_responses_vendor_write_guard()'),
--          to_regprocedure('public.project_assignments_write_guard()'),
--          (SELECT count(*) FROM pg_policies WHERE schemaname = 'public');
--
-- P2. THE POLICIES 122 READS. EXPECTED: 35 rows, matching the design's tables in sections 3-10, and
--     "Agencies can create partnerships" INSERT on partnerships with a with_check naming
--     org_has_member_with_email.
--   SELECT tablename, policyname, cmd, roles, qual, with_check FROM pg_policies
--   WHERE schemaname = 'public' AND (tablename IN ('project_assignments', 'project_documents', 'project_messages',
--     'assignment_agreements', 'onboarding_packages', 'partner_status_updates', 'partner_rfp_response_versions',
--     'partner_access_requests', 'org_members') OR (tablename = 'partnerships' AND policyname = 'Agencies can create partnerships'))
--   ORDER BY 1, 2;
--
-- P3. A FINGERPRINT TO PROVE THE DRY RUN ROLLED BACK (policies and triggers of the ten tables).
--   SELECT md5(string_agg(tablename || policyname || coalesce(qual, '') || coalesce(with_check, ''), ',' ORDER BY tablename, policyname))
--   FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('project_assignments', 'project_documents',
--     'project_messages', 'assignment_agreements', 'onboarding_packages', 'partner_status_updates',
--     'partner_rfp_response_versions', 'partner_access_requests', 'org_members', 'partnerships');
--   SELECT string_agg(c.relname::text || '.' || t.tgname::text || ':' || t.tgenabled::text, ',' ORDER BY c.relname, t.tgname)
--   FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
--   WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
--     AND c.relname IN ('project_assignments', 'project_documents', 'project_messages', 'assignment_agreements',
--       'onboarding_packages', 'partner_status_updates', 'partner_rfp_response_versions', 'partner_access_requests',
--       'org_members', 'partnerships');
--
-- =====================================================================
-- VERIFICATION. RUN AFTER THE REAL COMMIT.
-- =====================================================================
--
-- V1. THE GUARDS. EXPECTED: eight rows, one per table, named <table>_write_guard, all O, tgtype 23.
--   SELECT c.relname, t.tgname, t.tgenabled::text, t.tgtype FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
--   WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal AND t.tgname LIKE '%\_write\_guard'
--     AND c.relname <> 'partner_rfp_responses' ORDER BY 1;
--
-- V2. THE FUNCTIONS. EXPECTED: eight rows; prosecdef f; proconfig {"search_path=public, pg_temp"};
--     anon_x f; auth_x f.
--   SELECT p.proname, p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
--   FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('project_assignments_write_guard',
--     'project_documents_write_guard', 'project_messages_write_guard', 'assignment_agreements_write_guard',
--     'onboarding_packages_write_guard', 'partner_status_updates_write_guard',
--     'partner_rfp_response_versions_write_guard', 'partner_access_requests_write_guard') ORDER BY 1;
--
-- V3. THE POLICIES. EXPECTED: the three dropped are gone; the two partner SELECT policies name
--     pa.project_id; the version INSERT check names partner_rfp_responses; the partnerships INSERT
--     check names vendor_org_id <> lead_org_id. Re-run P2: 32 rows.
--
-- V4. POLICY COUNT. EXPECTED: 158.
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'public';
--
-- BEGIN, COMMIT and body-marker line numbers of the transaction below (BODY START 188, BODY END 1413):
-- BEGIN is at line 187 and COMMIT is at line 1414. Requires PostgreSQL 14+ (CREATE OR REPLACE TRIGGER).

BEGIN;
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
COMMIT;
