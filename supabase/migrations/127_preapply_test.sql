-- =====================================================================
-- 127 PRE-APPLY TEST. ONE PASTE. APPLIES 127, READS AND WRITES, THEN ROLLS BACK.
--
-- AUTHORED 2026-12-22 on fix/budget-followups, CORRECTED the same day on release/dec22 to match the
-- corrected 126 (unattended runs). Run against a local copy of the live structure with fictional rows,
-- never against the live database. OWNER-RUN, in the Supabase SQL Editor, after 122 and 126 are applied
-- (123 may be in or not).
--
-- The migration code inside the $m127$ string is 127_shared_documents_need_award.sql from the line
-- "-- >>> 127 BODY START" to the line "-- <<< 127 BODY END" inclusive, byte for byte: the whole body
-- between BEGIN; and COMMIT;. Both files carry those two marker lines. If you edit the migration,
-- re-copy the marked block here.
--
-- HOW TO READ THE RESULT. It ALWAYS ends in a red error box: that is the rollback. Read the first line.
--   SAFE TO APPLY 127.      every assertion passed.
--   DO NOT APPLY 127 ...    read the FAIL or INCONCLUSIVE rows.
--   127 ITSELF RAISED ...   the migration refused or failed. Nothing else was judged; the box holds the
--                           database's own error with its detail, hint and context.
--
-- WHAT IT DOES. It picks one live agency and vendor pair and adds eight throwaway projects of that
-- agency (one owned by a third organization), linked to the vendor as awarded, invited, accepted,
-- declined, completed after an award, completed with no award, and awarded by the wrong organization;
-- the eighth has no link. Each gets one document row shared with all vendors and, where there is an
-- assignment, one shared with that assignment. No file is stored: the addresses are made up. It then
-- runs every scenario BEFORE 127 and AFTER 127, each in its own savepoint. No live row is changed, and
-- all of it is rolled back. No live name is printed.
--
-- WHAT 127 MUST SHOW
--   V  a document shared with all vendors is read by an awarded vendor (and after completion, and after
--      the relationship ends), and by no invited, accepted, declined or never-awarded one.
--   K  a document shared with one assignment is read by that vendor at every status, as before; one
--      whose assignment is on another project stays hidden (122's condition).
--   W  a vendor cannot award itself to get in (122's guard, before and after), and can still upload to its
--      own assignment.
--   A, G, U, N  the agency, the service role, an unrelated user and anon are unchanged.
--   S  the policies, the grants, the functions and triggers, the rows.
--
-- LESSONS APPLIED (118-121): subjects come from partnerships.vendor_org_id; every "char" catalog column
-- is cast to text; no TEMP table and no pg_temp function; the final RAISE carries the whole result.
-- =====================================================================

DO $test$
DECLARE
  c_expected CONSTANT integer := 41;
  v_body     CONSTANT text := $m127$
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
$m127$;

  -- Subjects.
  v_uv uuid; v_ov uuid; v_ps uuid; v_o1 uuid; v_u1 uuid; v_p1 uuid; v_ox uuid; v_un uuid;
  -- Throwaway projects.
  c_aw  CONSTANT uuid := '12700000-0000-4000-8000-000000000001';
  c_inv CONSTANT uuid := '12700000-0000-4000-8000-000000000002';
  c_acc CONSTANT uuid := '12700000-0000-4000-8000-000000000003';
  c_dec CONSTANT uuid := '12700000-0000-4000-8000-000000000004';
  c_com CONSTANT uuid := '12700000-0000-4000-8000-000000000005';
  c_con CONSTANT uuid := '12700000-0000-4000-8000-000000000006';
  c_non CONSTANT uuid := '12700000-0000-4000-8000-000000000007';
  c_x   CONSTANT uuid := '12700000-0000-4000-8000-000000000008';

  -- Scenario SQL shapes. Each returns ONE text value. {TOKENS} are replaced below.
  q_all CONSTANT text := $q$SELECT count(*)::text FROM public.project_documents WHERE project_id = '{P}' AND name = 'LG127-ALL'$q$;
  q_one CONSTANT text := $q$SELECT count(*)::text FROM public.project_documents WHERE project_id = '{P}' AND name = 'LG127-ONE'$q$;
  q_any CONSTANT text := $q$SELECT count(*)::text FROM public.project_documents WHERE project_id::text LIKE '12700000-0000-4000-8000-%'$q$;
  q_ins CONSTANT text := $q$INSERT INTO public.project_documents (project_id, assignment_id, uploaded_by, name, file_type, file_size, document_type, visibility, blob_path, blob_url)
    VALUES ('{P}', (SELECT a.id FROM public.project_assignments a WHERE a.project_id = '{P}' AND a.partnership_id = '{PS}'), auth.uid(), 'LG127-UP', 'application/pdf', 1, 'other', '{VIS}',
            'projects/{P}/2_lg127.pdf', 'https://lg127.private.blob.vercel-storage.com/projects/{P}/2_lg127.pdf')$q$;
  q_up  CONSTANT text := $q$SELECT count(*)::text FROM public.project_documents WHERE name = 'LG127-UP'$q$;
  s_end CONSTANT text := $q$UPDATE public.partnerships SET status = 'terminated' WHERE id = '{PS}'$q$;

  -- id, label, actor, needs, setup (trusted), act (as the actor), sql (as the actor), BEFORE, AFTER.
  -- ' OR ' separates accepted values.
  sc text[];
  v_n integer; v_i integer; v_phase integer; v_stage text; v_res text; v_cls text; v_exp text; v_sql text;
  r_cls text[];
  v_actor uuid; v_role text; v_k integer;

  -- Self-checks.
  v_pol_before text; v_pol_after text; v_cnt_before bigint; v_cnt_after bigint; v_cnt_again bigint;
  v_acl_before text; v_acl_after text; v_code_before text; v_code_after text; v_rows_before text; v_rows_after text;
  c_pol CONSTANT text := $q$SELECT md5(coalesce(string_agg(tablename || '|' || policyname || '|' || cmd || '|' || array_to_string(roles, ',') || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''), E'\n' ORDER BY tablename, policyname), ''))
       FROM pg_policies WHERE schemaname = 'public' AND NOT (tablename = 'project_documents' AND policyname = 'Partners can view documents for their assignments')$q$;
  c_acl CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(c.relname || ':' || coalesce(c.relacl::text, ''), E'\n' ORDER BY c.relname) FROM pg_class c
         WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p', 'f')), ''))
       || md5(coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, ''), E'\n' ORDER BY p.oid::regprocedure::text) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace), ''))$q$;
  c_code CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || p.prosecdef::text || ':' || p.prosrc, E'\n' ORDER BY p.oid::regprocedure::text) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace), ''))
       || md5(coalesce((SELECT string_agg(pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text, E'\n' ORDER BY t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         WHERE c.relnamespace = 'public'::regnamespace), ''))$q$;
  c_rows CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.project_documents x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.project_assignments x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.projects x), ''))$q$;

  -- Report.
  v_state text; v_msg text; v_detail text; v_hint text; v_ctx text;
  v_pass integer := 0; v_fail integer := 0; v_inc integer := 0; v_ran integer := 0;
  v_lines text := ''; v_ba text := ''; v_st text; v_note text; v_head text;
  s_id text[]; s_ok boolean[]; s_note text[];
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  ---------------------------------------------------------------------
  -- SUBJECTS. A missing one is reported as NO SUBJECT, never passed.
  ---------------------------------------------------------------------
  SELECT vm.user_id, vm.org_id, ps.id, ps.lead_org_id INTO v_uv, v_ov, v_ps, v_o1
    FROM public.partnerships ps
    JOIN public.org_members vm ON vm.org_id = ps.vendor_org_id
   WHERE ps.vendor_org_id <> ps.lead_org_id AND ps.status = 'active'
     AND EXISTS (SELECT 1 FROM public.projects pr WHERE pr.org_id = ps.lead_org_id)
     AND EXISTS (SELECT 1 FROM public.org_members m WHERE m.org_id = ps.lead_org_id
                  AND NOT EXISTS (SELECT 1 FROM public.org_members y WHERE y.user_id = m.user_id AND y.org_id = ps.vendor_org_id))
     AND NOT EXISTS (SELECT 1 FROM public.org_members x WHERE x.user_id = vm.user_id AND x.org_id = ps.lead_org_id)
   ORDER BY ps.id, vm.user_id LIMIT 1;
  IF v_uv IS NULL THEN
    RAISE EXCEPTION E'DO NOT APPLY 127 YET.  NO SUBJECT: no active partnership with a vendor user outside the lead organization and an agency user outside the vendor organization. Nothing was tested.';
  END IF;
  SELECT m.user_id INTO v_u1 FROM public.org_members m
   WHERE m.org_id = v_o1 AND NOT EXISTS (SELECT 1 FROM public.org_members y WHERE y.user_id = m.user_id AND y.org_id = v_ov)
   ORDER BY m.user_id LIMIT 1;
  SELECT pr.id INTO v_p1 FROM public.projects pr WHERE pr.org_id = v_o1 ORDER BY pr.id LIMIT 1;
  SELECT o.id INTO v_ox FROM public.organizations o
   WHERE o.id NOT IN (v_o1, v_ov) AND NOT EXISTS (SELECT 1 FROM public.org_members m WHERE m.org_id = o.id AND m.user_id IN (v_uv, v_u1))
   ORDER BY (SELECT count(*) FROM public.org_members m WHERE m.org_id = o.id), o.id LIMIT 1;
  SELECT m.user_id INTO v_un FROM public.org_members m
   WHERE NOT EXISTS (SELECT 1 FROM public.org_members y WHERE y.user_id = m.user_id AND (y.org_id IN (v_o1, v_ov) OR y.org_id = v_ox))
   ORDER BY m.user_id LIMIT 1;

  ---------------------------------------------------------------------
  -- THROWAWAY ROWS. Projects are cloned from one project of the agency.
  ---------------------------------------------------------------------
  INSERT INTO public.projects
  SELECT (jsonb_populate_record(NULL::public.projects, to_jsonb(p) || jsonb_build_object(
            'id', w.id, 'org_id', CASE WHEN w.id = c_x THEN v_ox ELSE v_o1 END, 'client_id', NULL,
            'name', 'LG127-NAME', 'client_name', 'LG127-CLIENT', 'budget_range', NULL, 'description', NULL))).*
    FROM public.projects p, unnest(ARRAY[c_aw, c_inv, c_acc, c_dec, c_com, c_con, c_non, c_x]) AS w(id)
   WHERE p.id = v_p1 AND (w.id <> c_x OR v_ox IS NOT NULL);
  INSERT INTO public.project_assignments (project_id, partnership_id, status, awarded_at)
  SELECT w.p, v_ps, w.s, w.a
    FROM (VALUES (c_aw, 'awarded', now()), (c_inv, 'invited', NULL), (c_acc, 'accepted', NULL), (c_dec, 'declined', NULL),
                 (c_com, 'completed', now()), (c_con, 'completed', NULL), (c_x, 'awarded', now())) AS w(p, s, a)
   WHERE w.p <> c_x OR v_ox IS NOT NULL;
  -- One document for all vendors on each project; one for the assignment where there is one; and one on
  -- the unlinked project that names the awarded project's assignment.
  INSERT INTO public.project_documents (project_id, assignment_id, uploaded_by, name, file_type, file_size, document_type, visibility, blob_path, blob_url)
  SELECT d.p, d.a, v_u1, d.n, 'application/pdf', 1, 'other', d.v,
         'projects/' || d.p || '/' || d.n || '.pdf', 'https://lg127.private.blob.vercel-storage.com/projects/' || d.p || '/' || d.n || '.pdf'
    FROM (SELECT pr.id AS p, NULL::uuid AS a, 'LG127-ALL' AS n, 'all_partners' AS v FROM public.projects pr WHERE pr.id::text LIKE '12700000-0000-4000-8000-%'
          UNION ALL
          SELECT pa.project_id, pa.id, 'LG127-ONE', 'assignment' FROM public.project_assignments pa WHERE pa.project_id::text LIKE '12700000-0000-4000-8000-%'
          UNION ALL
          SELECT c_non, pa.id, 'LG127-MIX', 'assignment' FROM public.project_assignments pa WHERE pa.project_id = c_aw AND pa.partnership_id = v_ps) AS d;

  ---------------------------------------------------------------------
  -- THE SCENARIOS.
  ---------------------------------------------------------------------
  sc := ARRAY[
    -- V. A document shared with all vendors.
    ARRAY['V1',  'shared with all: awarded', 'vendor', '', '', '', replace(q_all, '{P}', '{AW}'), 'OK:1', 'OK:1'],
    ARRAY['V2',  'shared with all: completed after an award', 'vendor', '', '', '', replace(q_all, '{P}', '{COM}'), 'OK:1', 'OK:1'],
    ARRAY['V3',  'shared with all: awarded, relationship ended', 'vendor', '', s_end, '', replace(q_all, '{P}', '{AW}'), 'OK:1', 'OK:1'],
    ARRAY['V4',  'shared with all: invited', 'vendor', '', '', '', replace(q_all, '{P}', '{INV}'), 'OK:1', 'OK:0'],
    ARRAY['V5',  'shared with all: accepted, not awarded', 'vendor', '', '', '', replace(q_all, '{P}', '{ACC}'), 'OK:1', 'OK:0'],
    ARRAY['V6',  'shared with all: declined', 'vendor', '', '', '', replace(q_all, '{P}', '{DEC}'), 'OK:1', 'OK:0'],
    ARRAY['V7',  'shared with all: completed with no award', 'vendor', '', '', '', replace(q_all, '{P}', '{CON}'), 'OK:1', 'OK:0'],
    ARRAY['V8',  'shared with all: awarded by an organization not the owner', 'vendor', 'ox', '', '', replace(q_all, '{P}', '{X}'), 'OK:1', 'OK:0'],
    ARRAY['V9',  'shared with all: no assignment', 'vendor', '', '', '', replace(q_all, '{P}', '{NON}'), 'OK:0', 'OK:0'],
    ARRAY['V10', 'shared with all: invited, then the agency awards', 'vendor', '', $q$UPDATE public.project_assignments SET status = 'awarded', awarded_at = now() WHERE project_id = '{INV}' AND partnership_id = '{PS}'$q$, '', replace(q_all, '{P}', '{INV}'), 'OK:1', 'OK:1'],
    ARRAY['V11', 'shared with all: the award is withdrawn', 'vendor', '', $q$UPDATE public.project_assignments SET status = 'declined' WHERE project_id = '{AW}' AND partnership_id = '{PS}'$q$, '', replace(q_all, '{P}', '{AW}'), 'OK:1', 'OK:0'],
    ARRAY['V12', 'shared with all: every throwaway one at once', 'vendor', 'ox', '', '', q_any || $q$ AND visibility = 'all_partners'$q$, 'OK:7', 'OK:2'],
    ARRAY['V13', 'invited vendor reads the file address', 'vendor', '', '', '', $q$SELECT coalesce((SELECT blob_path FROM public.project_documents WHERE project_id = '{INV}' AND name = 'LG127-ALL'), 'NO ROW')$q$, 'OK:projects/12700000-0000-4000-8000-000000000002/LG127-ALL.pdf', 'OK:NO ROW'],
    -- K. A document shared with one assignment, unchanged.
    ARRAY['K1',  'shared with the assignment: awarded', 'vendor', '', '', '', replace(q_one, '{P}', '{AW}'), 'OK:1', 'OK:1'],
    ARRAY['K2',  'shared with the assignment: invited', 'vendor', '', '', '', replace(q_one, '{P}', '{INV}'), 'OK:1', 'OK:1'],
    ARRAY['K3',  'shared with the assignment: accepted', 'vendor', '', '', '', replace(q_one, '{P}', '{ACC}'), 'OK:1', 'OK:1'],
    ARRAY['K4',  'shared with the assignment: declined', 'vendor', '', '', '', replace(q_one, '{P}', '{DEC}'), 'OK:1', 'OK:1'],
    ARRAY['K5',  'shared with the assignment: completed after an award', 'vendor', '', '', '', replace(q_one, '{P}', '{COM}'), 'OK:1', 'OK:1'],
    ARRAY['K6',  'shared with the assignment: completed with no award', 'vendor', '', '', '', replace(q_one, '{P}', '{CON}'), 'OK:1', 'OK:1'],
    ARRAY['K7',  'shared with the assignment: relationship ended', 'vendor', '', s_end, '', replace(q_one, '{P}', '{INV}'), 'OK:1', 'OK:1'],
    ARRAY['K8',  'assignment is on another project: hidden (122)', 'vendor', '', '', '', $q$SELECT count(*)::text FROM public.project_documents WHERE name = 'LG127-MIX'$q$, 'OK:0', 'OK:0'],
    -- W. What a vendor writes.
    ARRAY['W1',  'invited vendor awards itself, then reads', 'vendor', '', '', $q$UPDATE public.project_assignments SET status = 'awarded', awarded_at = now() WHERE project_id = '{INV}' AND partnership_id = '{PS}'$q$, replace(q_all, '{P}', '{INV}'), 'E:42501', 'E:42501'],
    ARRAY['W2',  'invited vendor uploads to its assignment, reads it back', 'vendor', '', '', replace(replace(q_ins, '{P}', '{INV}'), '{VIS}', 'assignment') || ' RETURNING id', q_up, 'OK:1', 'OK:1'],
    ARRAY['W3',  'awarded vendor uploads for all vendors, reads it back', 'vendor', '', '', replace(replace(q_ins, '{P}', '{AW}'), '{VIS}', 'all_partners') || ' RETURNING id', q_up, 'OK:1', 'OK:1'],
    ARRAY['W4',  'invited vendor uploads for all vendors, reads it back', 'vendor', '', '', replace(replace(q_ins, '{P}', '{INV}'), '{VIS}', 'all_partners') || ' RETURNING id', q_up, 'OK:1', 'E:42501'],
    ARRAY['W5',  'invited vendor uploads for all vendors, no read back', 'vendor', '', '', replace(replace(q_ins, '{P}', '{INV}'), '{VIS}', 'all_partners'), q_up, 'OK:1', 'OK:0'],
    ARRAY['W6',  'vendor deletes its own upload', 'vendor', '', '', replace(replace(q_ins, '{P}', '{INV}'), '{VIS}', 'assignment'), $q$WITH d AS (DELETE FROM public.project_documents WHERE name = 'LG127-UP' RETURNING 1) SELECT count(*)::text FROM d$q$, 'OK:1', 'OK:1'],
    -- A. The agency. G. The service role. U. A signed-in user of neither organization. N. anon.
    ARRAY['A1',  'agency reads every document on its seven projects', 'agency', '', '', '', q_any, 'OK:14', 'OK:14'],
    ARRAY['A2',  'agency uploads for all vendors, reads it back', 'agency', '', '', replace(replace(q_ins, '{P}', '{NON}'), '{VIS}', 'all_partners') || ' RETURNING id', q_up, 'OK:1', 'OK:1'],
    ARRAY['A3',  'agency deletes its own document', 'agency', '', '', '', $q$WITH d AS (DELETE FROM public.project_documents WHERE project_id = '{AW}' AND name = 'LG127-ALL' RETURNING 1) SELECT count(*)::text FROM d$q$, 'OK:1', 'OK:1'],
    ARRAY['G1',  'service role reads both documents of a project', 'svc', '', '', '', q_any || $q$ AND project_id = '{INV}'$q$, 'OK:2', 'OK:2'],
    ARRAY['U1',  'unrelated user reads any throwaway document', 'other', 'un', '', '', q_any, 'OK:0', 'OK:0'],
    ARRAY['N1',  'anon reads any throwaway document', 'anon', '', '', '', q_any, 'OK:0 OR E:42501', 'OK:0 OR E:42501']
  ];
  v_n := array_length(sc, 1);
  r_cls := array_fill('NOT RUN'::text, ARRAY[v_n * 2]);

  EXECUTE c_pol INTO v_pol_before;
  EXECUTE c_acl INTO v_acl_before;
  EXECUTE c_code INTO v_code_before;
  SELECT count(*) INTO v_cnt_before FROM pg_policies WHERE schemaname = 'public';

  FOR v_phase IN 1 .. 2 LOOP
    FOR v_i IN 1 .. v_n LOOP
      IF (sc[v_i][4] = 'ox' AND v_ox IS NULL) OR (sc[v_i][4] = 'un' AND v_un IS NULL) THEN
        r_cls[(v_i - 1) * 2 + v_phase] := 'NO SUBJECT';
        CONTINUE;
      END IF;
      v_actor := CASE sc[v_i][3] WHEN 'vendor' THEN v_uv WHEN 'agency' THEN v_u1 WHEN 'other' THEN v_un END;
      v_role  := CASE sc[v_i][3] WHEN 'anon' THEN 'anon' WHEN 'svc' THEN 'service_role' ELSE 'authenticated' END;
      v_stage := 'setup';
      BEGIN
        FOR v_k IN 5 .. 7 LOOP
          v_sql := sc[v_i][v_k];
          v_sql := replace(replace(replace(replace(v_sql, '{AW}', c_aw::text), '{INV}', c_inv::text), '{ACC}', c_acc::text), '{DEC}', c_dec::text);
          v_sql := replace(replace(replace(replace(v_sql, '{COM}', c_com::text), '{CON}', c_con::text), '{NON}', c_non::text), '{X}', c_x::text);
          v_sql := replace(v_sql, '{PS}', v_ps::text);
          IF v_k = 6 THEN
            v_stage := 'actor';
            PERFORM set_config('request.jwt.claims', CASE WHEN v_actor IS NULL THEN '' ELSE jsonb_build_object('sub', v_actor, 'role', v_role)::text END, true);
            PERFORM set_config('request.jwt.claim.sub', coalesce(v_actor::text, ''), true);
            EXECUTE format('SET LOCAL ROLE %I', v_role);
          END IF;
          IF v_k = 7 THEN
            EXECUTE v_sql INTO v_res;
          ELSIF v_sql <> '' THEN
            EXECUTE v_sql;
          END IF;
        END LOOP;
        RAISE EXCEPTION USING ERRCODE = 'LGROL', MESSAGE = coalesce(v_res, 'NULL');
      EXCEPTION WHEN OTHERS THEN
        v_cls := CASE WHEN SQLSTATE = 'LGROL' THEN 'OK:' || SQLERRM
                      WHEN v_stage = 'setup' THEN 'FAULT in setup ' || SQLSTATE || ': ' || left(SQLERRM, 160)
                      ELSE 'E:' || SQLSTATE END;
      END;
      r_cls[(v_i - 1) * 2 + v_phase] := v_cls;
    END LOOP;

    IF v_phase = 1 THEN
      -----------------------------------------------------------------
      -- APPLY 127, THEN APPLY IT AGAIN. If it raises, stop here with its full error.
      -----------------------------------------------------------------
      EXECUTE c_rows INTO v_rows_before;
      BEGIN
        EXECUTE v_body;
        SELECT count(*) INTO v_cnt_after FROM pg_policies WHERE schemaname = 'public';
        EXECUTE v_body;
        SELECT count(*) INTO v_cnt_again FROM pg_policies WHERE schemaname = 'public';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL,
                                v_hint = PG_EXCEPTION_HINT, v_ctx = PG_EXCEPTION_CONTEXT;
        RAISE EXCEPTION E'127 ITSELF RAISED. DO NOT APPLY.  Nothing else was judged, and everything was rolled back.\nSQLSTATE : %\nMESSAGE  : %\nDETAIL   : %\nHINT     : %\nCONTEXT  : %',
          v_state, v_msg, coalesce(nullif(v_detail, ''), '-'), coalesce(nullif(v_hint, ''), '-'), v_ctx;
      END;
      EXECUTE c_rows INTO v_rows_after;
    END IF;
  END LOOP;
  EXECUTE c_pol INTO v_pol_after;
  EXECUTE c_acl INTO v_acl_after;
  EXECUTE c_code INTO v_code_after;

  ---------------------------------------------------------------------
  -- JUDGEMENT. A BEFORE mismatch is INCONCLUSIVE (the live state is not what the test assumes), an
  -- AFTER mismatch is a FAIL.
  ---------------------------------------------------------------------
  FOR v_i IN 1 .. v_n LOOP
    v_ran := v_ran + 1;
    v_st := 'PASS'; v_note := '';
    v_ba := v_ba || format(E'  %s  before %s ; after %s\n', rpad(sc[v_i][1], 4), r_cls[(v_i - 1) * 2 + 1], r_cls[(v_i - 1) * 2 + 2]);
    FOR v_phase IN 1 .. 2 LOOP
      v_cls := r_cls[(v_i - 1) * 2 + v_phase];
      v_exp := sc[v_i][7 + v_phase];
      IF v_cls = 'NO SUBJECT' OR v_cls LIKE 'FAULT%' OR v_cls = 'NOT RUN' THEN
        IF v_st = 'PASS' THEN v_st := 'INCONCLUSIVE'; END IF;
        v_note := v_note || format(' [phase %s: %s]', v_phase, v_cls);
      ELSIF NOT (v_cls = ANY (string_to_array(v_exp, ' OR '))) THEN
        IF v_phase = 2 THEN v_st := 'FAIL'; ELSIF v_st = 'PASS' THEN v_st := 'INCONCLUSIVE'; END IF;
        v_note := v_note || format(' [phase %s: got %s, expected %s]', v_phase, v_cls, v_exp);
      END IF;
    END LOOP;
    IF v_st = 'PASS' THEN v_pass := v_pass + 1; ELSIF v_st = 'FAIL' THEN v_fail := v_fail + 1; ELSE v_inc := v_inc + 1; END IF;
    v_lines := v_lines || E'\n  ' || rpad(sc[v_i][1], 5) || rpad(sc[v_i][2], 60) || v_st || v_note;
  END LOOP;

  -- Self-checks.
  s_id := ARRAY['S1  public policy count unchanged; second run changes none', 'S2  no other policy changed',
                'S3  project_documents carries exactly the four policies 122 left', 'S4  the vendor rule asks vendor_awarded_projects',
                'S5  the vendor rule keeps 122''s condition', 'S6  no grant changed', 'S7  no function or trigger changed',
                'S8  no document, assignment or project row changed by 127'];
  s_ok := ARRAY[
    v_cnt_after = v_cnt_before AND v_cnt_again = v_cnt_before,
    v_pol_before = v_pol_after,
    (SELECT string_agg(policyname || ':' || cmd, ',' ORDER BY policyname COLLATE "C") FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'project_documents' AND roles = ARRAY['authenticated']::name[])
      = 'Agencies can view documents for their projects:SELECT,Partners can view documents for their assignments:SELECT,Uploaders can delete their documents:DELETE,Users can upload documents to projects they are on:INSERT',
    EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_documents'
             AND policyname = 'Partners can view documents for their assignments' AND qual LIKE '%vendor_awarded_projects%'),
    EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_documents'
             AND policyname = 'Partners can view documents for their assignments' AND qual LIKE '%pa.project_id = project_documents.project_id%'),
    v_acl_before = v_acl_after,
    v_code_before = v_code_after,
    v_rows_before = v_rows_after];
  s_note := ARRAY[format('(before %s ; after %s ; after a second run %s)', v_cnt_before, v_cnt_after, v_cnt_again), '', '', '', '', '', '', ''];
  FOR v_i IN 1 .. array_length(s_id, 1) LOOP
    v_ran := v_ran + 1;
    IF coalesce(s_ok[v_i], false) THEN v_pass := v_pass + 1; v_st := 'PASS';
    ELSE v_fail := v_fail + 1; v_st := 'FAIL'; END IF;
    v_lines := v_lines || E'\n  ' || rpad(s_id[v_i], 70) || v_st || ' ' || s_note[v_i];
  END LOOP;

  v_head := CASE
    WHEN v_ran <> c_expected OR v_pass + v_fail + v_inc <> v_ran THEN
      format('DO NOT APPLY 127.  THE TEST ITSELF IS BROKEN: ran %s of %s.', v_ran, c_expected)
    WHEN v_fail > 0 THEN format('DO NOT APPLY 127.  %s assertion(s) FAILED, %s inconclusive.', v_fail, v_inc)
    WHEN v_inc > 0 THEN format('DO NOT APPLY 127 YET.  Nothing failed, but %s assertion(s) INCONCLUSIVE. Settle each one first.', v_inc)
    ELSE format('SAFE TO APPLY 127.  All %s assertions passed.', v_pass) END;

  RAISE EXCEPTION E'%\n\nran % (expected %) ; PASS % ; FAIL % ; INCONCLUSIVE %\nEverything above this line was rolled back, 127 included.\nSUBJECT: lead org %, agency user %, vendor org %, vendor user %, partnership %, third org %, unrelated user %\n%\n\nEVERY SCENARIO, BEFORE AND AFTER 127\n%',
    v_head, v_ran, c_expected, v_pass, v_fail, v_inc, v_o1, v_u1, v_ov, v_uv, v_ps, coalesce(v_ox::text, 'NONE'), coalesce(v_un::text, 'NONE'), v_lines, v_ba
    USING ERRCODE = 'LG127';
END
$test$;
