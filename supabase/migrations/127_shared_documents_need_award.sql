-- =====================================================================
-- 127. DOCUMENTS SHARED WITH ALL VENDORS REQUIRE AN AWARD.
--
-- AUTHORED 2026-12-22 on fix/budget-followups, CORRECTED the same day on release/dec22 to match the
-- corrected 126 (unattended runs). NOT APPLIED. Run only against a local copy of the live structure with
-- fictional rows, never against the live database. OWNER-RUN, in the Supabase SQL Editor.
-- Report: docs/budget-followups-report.md.
--
-- WHAT IT CLOSES. "Partners can view documents for their assignments" on public.project_documents
-- (079:1607-1621, rewritten by 122) shows a document whose visibility is 'all_partners' to any vendor
-- with an assignment on the project. It reads no status, so an invited or declined vendor reads it.
--
-- OWNER RULING (2026-12-22): a document shared with all vendors is for awarded vendors only.
--
-- WHAT IT DOES. One ALTER POLICY. The name, command and role stay, so the policy count does not move.
--   * visibility 'all_partners': the project must be one that 126's vendor_awarded_projects() returns to
--     the caller. That IS the ruled test (awarded, or completed with an awarded_at, by the organization
--     that owns the project), from its one definition. It cannot be written inline: a vendor cannot read
--     projects.org_id after 126, and a second copy of the rule could drift from the first.
--   * visibility 'assignment': exactly as 122 wrote it, including 122's added condition that the
--     assignment is on the document's own project. Any status, as before.
--   No row is written. No table, column, function or grant changes. The agency's own rule is untouched.
--
-- ORDER: 122, THEN 126, THEN 127. The pre-flight refuses without both. 123 may go in before or after 126,
-- and 125 last: 122, 123, 126, 127, 125 and 122, 126, 123, 127, 125 were both run on the local copy.
--   * 122 GOES BEFORE 126: the corrected 126 refuses without 122's guards.
--   * Never re-run 122 after 127: 122 would rewrite this rule without the award. Its pre-flight refuses,
--     because it accepts only 161 public policies (first run) or 158 (re-run), and 126 leaves neither.
--   * To undo 126, run 127's down file first. This rule depends on 126's function, so 126's down file
--     stops with 2BP01 while 127 is in place.
--
-- WHAT A VENDOR LOSES. An invited, accepted, declined, or completed-without-an-award vendor no longer
-- reads 'all_partners' documents. It also cannot upload one with visibility 'all_partners' and read it
-- back in the same request (42501). No screen does either today: no code writes 'all_partners' unless a
-- caller of /api/documents/upload asks for it, and that route has no caller in the app.
--
-- THE PRE-FLIGHT (LG127, fail-closed, inside the transaction; nothing is written when it refuses):
--   * the trusted path (no end-user session: the SQL Editor role);
--   * 126 is applied: its function (elevated, open to authenticated, closed to anon);
--   * 122 is applied: its assignment guard, without which a vendor could write its own award
--     (project_assignments_write_guard, enabled, BEFORE INSERT OR UPDATE FOR EACH ROW, reading as 122
--     wrote it: the test the corrected 126 makes); its enabled document guard; and its condition in this
--     rule. The condition's text
--     must appear TWICE. Once is 079's rule, where only the 'all_partners' half carries it. 122's own
--     post-check looks for it once, so it cannot tell the two apart;
--   * row level security is on, and project_documents carries EXACTLY the four rules 122 leaves. ANY
--     OTHER REFUSES: tightening one rule closes nothing if a second one still admits a vendor;
--   * no view a signed-in user can read selects from project_documents with its owner's rights.
--
-- IDEMPOTENCY: ALTER POLICY to the same text. A second run changes nothing and its NOTICE says
-- "127 already applied".
--
-- DOWN: 127_shared_documents_need_award_down.sql. IT REOPENS THE READ. Read its header first.
--
-- =====================================================================
-- STOP-GATE. EVERY ONE OF THESE MUST BE TRUE BEFORE YOU PASTE THIS FILE.
-- =====================================================================
--   [ ] 122 is applied, then 126 is applied, each verified by its own header.
--   [ ] P1 and P2 below answer as EXPECTED, and P3 has been read.
--   [ ] The pre-apply test's first line reads "SAFE TO APPLY 127.".
--   [ ] The DRY RUN has been done and PROVED to have rolled back (P2 unchanged).
--
-- =====================================================================
-- APPLY SEQUENCE
-- =====================================================================
--   1. Run P1, P2 and P3; record the answers. No code has to ship first: 127 needs none.
--   2. Paste supabase/migrations/127_preapply_test.sql and run it ONCE. The result is a red error box;
--      its first line must read "SAFE TO APPLY 127.".
--   3. DRY RUN: replace the final COMMIT statement (line number at the foot of this header) with
--      ROLLBACK and run the file. Prove it rolled back: P2 must answer exactly as in step 1.
--   4. Restore the COMMIT statement and run the file for real.
--   5. Run V1. It must return EXACTLY the EXPECTED values.
--   6. Update the migrations table in LIGAMENT_CONTEXT.md and the state of record.
--   Rollback: supabase/migrations/127_shared_documents_need_award_down.sql.
--
-- =====================================================================
-- PRE-FLIGHT CAPTURE. READ-ONLY.
-- =====================================================================
--
-- P1. 122 AND 126 ARE THERE. EXPECTED: three names, none null.
--   SELECT to_regprocedure('public.project_documents_write_guard()'),
--          to_regprocedure('public.vendor_awarded_projects(uuid[])'),
--          to_regprocedure('public.project_assignments_write_guard()');
--
-- P2. THE RULES ON project_documents, AND THE PUBLIC TOTAL (write it down). EXPECTED: four rows; the
--     vendor rule's qual names all_partners and does not name vendor_awarded_projects; public_total is
--     157 after 122 and 126, 160 with 123 as well, and 7 more if 125 is in too. 127 does not change it.
--   SELECT policyname, cmd, roles, qual, (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS public_total
--   FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_documents' ORDER BY 1;
--
-- P3. WHO LOSES A DOCUMENT. One row per vendor assignment that reads an 'all_partners' document today
--     and will not after 127. Ids only. Zero rows: 127 changes nothing anyone can see.
--   SELECT d.id AS document_id, d.project_id, pa.id AS assignment_id, pa.status::text, pa.awarded_at
--   FROM public.project_documents d
--   JOIN public.project_assignments pa ON pa.project_id = d.project_id
--   WHERE d.visibility = 'all_partners'
--     AND NOT EXISTS (SELECT 1 FROM public.project_assignments a
--                      JOIN public.partnerships ps ON ps.id = a.partnership_id
--                      JOIN public.projects pr ON pr.id = a.project_id AND pr.org_id = ps.lead_org_id
--                      WHERE a.project_id = d.project_id
--                        AND ps.vendor_org_id = (SELECT x.vendor_org_id FROM public.partnerships x WHERE x.id = pa.partnership_id)
--                        AND (a.status = 'awarded' OR (a.status = 'completed' AND a.awarded_at IS NOT NULL)))
--   ORDER BY 1, 3;
--
-- =====================================================================
-- VERIFICATION. RUN AFTER THE REAL COMMIT.
-- =====================================================================
--
-- V1. P2's QUERY AGAIN. EXPECTED: the same four rows and the same public_total; the vendor rule's qual
--     now names vendor_awarded_projects, and its 'assignment' half still reads
--     pa.project_id = project_documents.project_id.
--
-- BEGIN, COMMIT and body-marker line numbers of the transaction below (BODY START 117, BODY END 265):
-- BEGIN is at line 116 and COMMIT is at line 266.

BEGIN;
-- >>> 127 BODY START
-- ---------------------------------------------------------------------
-- 0. FAIL-CLOSED PRE-FLIGHT, INSIDE THE TRANSACTION. Nothing is written before it.
-- ---------------------------------------------------------------------
DO $preflight$
DECLARE
  c_same CONSTANT text := 'pa.project_id = project_documents.project_id';
  v_list text;
  v_qual text;
  v_n    integer;
BEGIN
  -- 118's trusted path. Never weaken a guard to make this pass.
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '127 refuses to run: it must run with no end-user session (the SQL Editor role). auth.uid() is %, current_user is %.', auth.uid(), current_user
      USING ERRCODE = 'LG127';
  END IF;

  -- 126: the award test this rule borrows.
  IF to_regprocedure('public.vendor_awarded_projects(uuid[])') IS NULL THEN
    RAISE EXCEPTION '127 refuses to run: 126 is not applied (vendor_awarded_projects(uuid[]) is missing). Apply 122, then 126, then 127.'
      USING ERRCODE = 'LG127';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = to_regprocedure('public.vendor_awarded_projects(uuid[])'))
     OR NOT has_function_privilege('authenticated', 'public.vendor_awarded_projects(uuid[])', 'EXECUTE')
     OR has_function_privilege('anon', 'public.vendor_awarded_projects(uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION '127 refuses to run: vendor_awarded_projects(uuid[]) is not as 126 left it (SECURITY DEFINER, EXECUTE to authenticated and not to anon).'
      USING ERRCODE = 'LG127';
  END IF;

  -- 122: its assignment guard stops a vendor writing the award this rule trusts. 126 asks the same way.
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                  WHERE t.tgrelid = to_regclass('public.project_assignments')
                    AND t.tgname::text = 'project_assignments_write_guard' AND t.tgenabled::text = 'O' AND t.tgtype = 23
                    AND p.pronamespace = 'public'::regnamespace AND p.proname::text = 'project_assignments_write_guard'
                    AND p.prosrc LIKE '%NEW.status NOT IN (''accepted'', ''declined'')%') THEN
    RAISE EXCEPTION '127 refuses to run: migration 122 is not applied as written (project_assignments_write_guard is missing, disabled or different). Apply 122 first.'
      USING ERRCODE = 'LG127';
  END IF;

  -- 122: its guard on this table. Its condition in the rule is checked below.
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = to_regclass('public.project_documents')
                    AND t.tgname = 'project_documents_write_guard' AND t.tgenabled::text = 'O') THEN
    RAISE EXCEPTION '127 refuses to run: 122 is not applied (project_documents_write_guard is missing or disabled). 122 must go in before 126.'
      USING ERRCODE = 'LG127';
  END IF;

  IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'public.project_documents'::regclass) THEN
    RAISE EXCEPTION '127 refuses to run: row level security is not enabled on project_documents.' USING ERRCODE = 'LG127';
  END IF;

  -- Tightening one rule closes nothing if another one still admits a vendor.
  SELECT string_agg(policyname || ' (' || cmd || ')', ', ' ORDER BY policyname) INTO v_list
    FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'project_documents'
     AND (policyname::text, cmd::text) NOT IN (('Agencies can view documents for their projects', 'SELECT'),
                                               ('Partners can view documents for their assignments', 'SELECT'),
                                               ('Uploaders can delete their documents', 'DELETE'),
                                               ('Users can upload documents to projects they are on', 'INSERT'));
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '127 refuses to run: unexpected policy on project_documents: %. Read it: a second policy may still show the document.', v_list
      USING ERRCODE = 'LG127';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_documents'
       AND roles = ARRAY['authenticated']::name[] AND permissive = 'PERMISSIVE') <> 4 THEN
    RAISE EXCEPTION '127 refuses to run: project_documents does not carry the four policies 122 leaves, PERMISSIVE and TO authenticated. Read P2.'
      USING ERRCODE = 'LG127';
  END IF;

  -- The agency's rule must ask who owns the project, or it may admit a vendor too.
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_documents'
                  AND policyname = 'Agencies can view documents for their projects'
                  AND qual LIKE '%p.org_id%' AND qual LIKE '%current_user_org_ids%' AND qual NOT LIKE '%vendor_org_id%') THEN
    RAISE EXCEPTION '127 refuses to run: "Agencies can view documents for their projects" is not as 079 wrote it. Read P2.' USING ERRCODE = 'LG127';
  END IF;

  -- The vendor's rule is 122's, or already 127's. How often the condition appears tells them apart.
  SELECT qual INTO v_qual FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'project_documents' AND policyname = 'Partners can view documents for their assignments';
  v_n := (length(v_qual) - length(replace(v_qual, c_same, ''))) / length(c_same);
  IF v_qual NOT LIKE '%all_partners%' OR v_qual NOT LIKE '%pa.id = project_documents.assignment_id%' THEN
    RAISE EXCEPTION '127 refuses to run: "Partners can view documents for their assignments" is not 079''s, 122''s or 127''s. Read P2.' USING ERRCODE = 'LG127';
  ELSIF v_qual NOT LIKE '%vendor_awarded_projects%' AND v_n = 1 THEN
    RAISE EXCEPTION '127 refuses to run: the vendor rule is still 079''s, without the condition 122 adds (the assignment is on the document''s own project). Apply 122 first.'
      USING ERRCODE = 'LG127';
  ELSIF v_n <> (CASE WHEN v_qual LIKE '%vendor_awarded_projects%' THEN 1 ELSE 2 END) THEN
    RAISE EXCEPTION '127 refuses to run: "Partners can view documents for their assignments" does not read as 122 or 127 wrote it. Read P2.' USING ERRCODE = 'LG127';
  END IF;

  -- A view with its owner's rights ignores every policy on project_documents.
  SELECT string_agg(DISTINCT c.oid::regclass::text, ', ') INTO v_list
    FROM pg_depend d
    JOIN pg_rewrite r ON r.oid = d.objid AND d.classid = 'pg_rewrite'::regclass
    JOIN pg_class c ON c.oid = r.ev_class AND c.relkind IN ('v', 'm')
   WHERE d.refclassid = 'pg_class'::regclass AND d.refobjid = 'public.project_documents'::regclass
     AND (has_table_privilege('authenticated', c.oid, 'SELECT') OR has_table_privilege('anon', c.oid, 'SELECT'))
     AND (c.relkind = 'm' OR NOT coalesce(c.reloptions && ARRAY['security_invoker=true', 'security_invoker=on', 'security_invoker=1'], false));
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '127 refuses to run: signed-in users can read project_documents through a view that bypasses row level security: %.', v_list
      USING ERRCODE = 'LG127';
  END IF;

  PERFORM set_config('ligament.m127_present', CASE WHEN v_qual LIKE '%vendor_awarded_projects%' THEN '1' ELSE '0' END, true);
  PERFORM set_config('ligament.m127_policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')::text, true);
END
$preflight$;


-- ---------------------------------------------------------------------
-- 1. THE RULE. The 'assignment' half is 122:1315-1320, verbatim.
-- ---------------------------------------------------------------------
ALTER POLICY "Partners can view documents for their assignments" ON public.project_documents
  USING (
    (visibility = 'all_partners'::text AND project_id IN (
      SELECT (v.project ->> 'id')::uuid FROM public.vendor_awarded_projects() AS v(project)))
    OR
    (visibility = 'assignment'::text AND EXISTS (
      SELECT 1 FROM public.project_assignments pa
      JOIN public.partnerships p ON pa.partnership_id = p.id
      WHERE pa.id = project_documents.assignment_id
        AND pa.project_id = project_documents.project_id
        AND p.vendor_org_id IN (SELECT public.current_user_org_ids())))
  );


-- ---------------------------------------------------------------------
-- 2. POST-CHECK AND RESULT. Any shortfall aborts the file: nothing is committed.
-- ---------------------------------------------------------------------
DO $post$
DECLARE
  v_before bigint := current_setting('ligament.m127_policies', true)::bigint;
  v_after  bigint;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  IF v_before IS DISTINCT FROM v_after THEN
    RAISE EXCEPTION '127 stopped: the public policy count moved from % to %. Nothing was committed.', v_before, v_after USING ERRCODE = 'LG127';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_documents'
                  AND policyname = 'Partners can view documents for their assignments' AND cmd = 'SELECT'
                  AND roles = ARRAY['authenticated']::name[]
                  AND qual LIKE '%vendor_awarded_projects%'
                  AND qual LIKE '%pa.project_id = project_documents.project_id%') THEN
    RAISE EXCEPTION '127 stopped: the vendor rule did not take. Nothing was committed.' USING ERRCODE = 'LG127';
  END IF;
  RAISE NOTICE '127 %: documents shared with all vendors need an award; public policies % before, % after.',
    CASE WHEN current_setting('ligament.m127_present', true) = '1' THEN 'already applied' ELSE 'APPLIED' END, v_before, v_after;
END
$post$;
-- <<< 127 BODY END
COMMIT;
