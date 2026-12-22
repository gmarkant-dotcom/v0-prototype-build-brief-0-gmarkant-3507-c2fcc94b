-- =====================================================================
-- 126 PRE-APPLY TEST. ONE PASTE. APPLIES 126, WRITES, READS, THEN ROLLS BACK.
--
-- AUTHORED 2026-12-22 on fix/project-vendor-visibility, CORRECTED the same day to sit on top of 122
-- (unattended runs). Run against a local copy of the live structure with fictional rows, never against
-- the live database. 122, 123 AND 125 GO FIRST; without 122 the pre-flight refuses. OWNER-RUN, in the Supabase SQL
-- Editor.
--
-- The migration code inside the $m126$ string is 126_project_vendor_visibility.sql from the line
-- "-- >>> 126 BODY START" to the line "-- <<< 126 BODY END" inclusive, byte for byte: the whole body
-- between BEGIN; and COMMIT;. Both files carry those two marker lines. If you edit the migration,
-- re-copy the marked block here.
--
-- HOW TO READ THE RESULT. It ALWAYS ends in a red error box: that is the rollback. Read the first line.
--   SAFE TO APPLY 126.      every assertion passed.
--   DO NOT APPLY 126 ...    read the FAIL or INCONCLUSIVE rows.
--                           If it says THE MIGRATION ITSELF RAISED, the migration refused or failed:
--                           nothing else was judged; the box holds the database's own error with its
--                           code, detail, hint and context.
--
-- WHAT IT DOES. It picks one live agency and vendor pair, adds eight throwaway projects of that agency
-- (one owned by a third organization) with marked budgets, descriptions and client names, and links
-- them to the vendor as awarded, invited, accepted, declined, completed after an award, completed with
-- no award, and awarded by the wrong organization; the eighth has no link. It then runs every scenario
-- BEFORE 126 and AFTER 126, each in its own savepoint. No live row is changed, and all of it is rolled
-- back. No live name, client or budget is printed.
--
-- WHAT 126 MUST SHOW
--   V  an awarded vendor reads no budget_range or description by any path, and still reads the eight
--      fields its pages need, after the relationship ends too; an invited, accepted or declined vendor
--      reads nothing of the project.
--   W  a vendor cannot write its own award or move an assignment, and can still accept or decline (122's
--      guard, before and after); it still posts a status update on awarded work, and on nothing else.
--   U, N  an unrelated signed-in user and anon read nothing.
--   A, G  the agency and the service role are unchanged.
--   S  the scan of every readable table, the policies, the grants, the function, 122's guards, the rows.
--
-- LESSONS APPLIED (118-121): subjects come from partnerships.vendor_org_id; every "char" catalog column
-- is cast to text; no TEMP table and no pg_temp function; the final RAISE carries the whole result.
-- =====================================================================

DO $test$
DECLARE
  c_expected CONSTANT integer := 65;
  v_body     CONSTANT text := $m126$
-- >>> 126 BODY START
-- ---------------------------------------------------------------------
-- 0. FAIL-CLOSED PRE-FLIGHT, INSIDE THE TRANSACTION. Nothing is written before it.
-- ---------------------------------------------------------------------
DO $preflight$
DECLARE
  v_list    text;
  v_present boolean := to_regprocedure('public.vendor_awarded_projects(uuid[])') IS NOT NULL;
BEGIN
  -- 118's trusted path. Never weaken a guard to make this pass.
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '126 refuses to run: it must run with no end-user session (the SQL Editor role). auth.uid() is %, current_user is %.', auth.uid(), current_user
      USING ERRCODE = 'LG126';
  END IF;

  IF to_regprocedure('public.current_user_org_ids()') IS NULL THEN
    RAISE EXCEPTION '126 refuses to run: public.current_user_org_ids() does not exist (079).' USING ERRCODE = 'LG126';
  END IF;

  -- 122 is applied. Its assignment guard keeps a vendor from writing the award this file trusts, and its
  -- status update guard is re-created below, so both must be the ones 122 wrote (or 126, on a re-run).
  SELECT string_agg(w.g, ', ' ORDER BY w.g) INTO v_list
    FROM (VALUES ('project_assignments', 'project_assignments_write_guard', '%NEW.status NOT IN (''accepted'', ''declined'')%'),
                 ('partner_status_updates', 'partner_status_updates_write_guard', '%v_ps_lead IS DISTINCT FROM v_lead_new%')) AS w(t, g, has)
   WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                      WHERE t.tgrelid = to_regclass('public.' || w.t) AND t.tgname::text = w.g
                        AND t.tgenabled::text = 'O' AND t.tgtype = 23
                        AND p.pronamespace = 'public'::regnamespace AND p.proname::text = w.g AND p.prosrc LIKE w.has);
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '126 refuses to run: migration 122 is not applied as written (missing, disabled or different: %). Apply 122 first.', v_list
      USING ERRCODE = 'LG126';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.project_assignments'::regclass
              AND t.tgname = 'project_assignments_vendor_award_guard') THEN
    RAISE EXCEPTION '126 refuses to run: project_assignments_vendor_award_guard exists (the first version of 126). Two guards would disagree. Run that version''s down file first.'
      USING ERRCODE = 'LG126';
  END IF;

  SELECT string_agg(w.t || '.' || w.c, ', ' ORDER BY w.t, w.c) INTO v_list
    FROM (VALUES ('projects', 'id'), ('projects', 'org_id'), ('projects', 'name'), ('projects', 'client_name'),
                 ('projects', 'status'), ('projects', 'start_date'), ('projects', 'end_date'), ('projects', 'updated_at'),
                 ('project_assignments', 'project_id'), ('project_assignments', 'partnership_id'),
                 ('project_assignments', 'status'), ('project_assignments', 'awarded_at'),
                 ('project_assignments', 'updated_at'),
                 ('partnerships', 'id'), ('partnerships', 'lead_org_id'), ('partnerships', 'vendor_org_id')) AS w(t, c)
   WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k
                      WHERE k.table_schema = 'public' AND k.table_name = w.t AND k.column_name = w.c);
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '126 refuses to run: missing column(s): %.', v_list USING ERRCODE = 'LG126';
  END IF;

  IF (SELECT count(*) FROM pg_class c WHERE c.oid IN ('public.projects'::regclass, 'public.project_assignments'::regclass)
       AND c.relrowsecurity) <> 2 THEN
    RAISE EXCEPTION '126 refuses to run: row level security is not enabled on projects and project_assignments. Read the schema first.'
      USING ERRCODE = 'LG126';
  END IF;

  -- Dropping one policy closes nothing if another one still admits a vendor.
  SELECT string_agg(policyname || ' (' || cmd || ')', ', ' ORDER BY policyname) INTO v_list
    FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'projects'
     AND (policyname::text, cmd::text) NOT IN (('projects_agency_select', 'SELECT'), ('projects_agency_insert', 'INSERT'),
                                               ('projects_agency_update', 'UPDATE'), ('projects_agency_delete', 'DELETE'),
                                               ('projects_partner_select_assigned', 'SELECT'));
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '126 refuses to run: unexpected policy on projects: %. Read it: a second policy may still show the row to a vendor.', v_list
      USING ERRCODE = 'LG126';
  END IF;
  IF (SELECT count(*) FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'projects' AND policyname LIKE 'projects\_agency\_%'
         AND roles = ARRAY['authenticated']::name[] AND permissive = 'PERMISSIVE'
         AND regexp_replace(lower(coalesce(qual, with_check)), '[\s()]|public\.', '', 'g')
             ~ '^org_idinselectcurrent_user_org_ids(\.current_user_org_ids)?ascurrent_user_org_ids$') <> 4 THEN
    RAISE EXCEPTION '126 refuses to run: the four agency policies on projects are not as 079 wrote them (org_id in current_user_org_ids(), TO authenticated). Read P2.'
      USING ERRCODE = 'LG126';
  END IF;
  IF NOT v_present AND NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'public' AND tablename = 'projects' AND policyname = 'projects_partner_select_assigned'
                    AND qual LIKE '%project_assignments%' AND qual LIKE '%vendor_org_id%') THEN
    RAISE EXCEPTION '126 refuses to run: "projects_partner_select_assigned" is missing or is not 079''s, and 126 is not applied. Something else changed vendor access. Read P2.'
      USING ERRCODE = 'LG126';
  END IF;

  -- A view with its owner's rights ignores every policy on projects.
  SELECT string_agg(DISTINCT c.oid::regclass::text, ', ') INTO v_list
    FROM pg_depend d
    JOIN pg_rewrite r ON r.oid = d.objid AND d.classid = 'pg_rewrite'::regclass
    JOIN pg_class c ON c.oid = r.ev_class AND c.relkind IN ('v', 'm')
   WHERE d.refclassid = 'pg_class'::regclass AND d.refobjid = 'public.projects'::regclass
     AND (has_table_privilege('authenticated', c.oid, 'SELECT') OR has_table_privilege('anon', c.oid, 'SELECT'))
     AND (c.relkind = 'm' OR NOT coalesce(c.reloptions && ARRAY['security_invoker=true', 'security_invoker=on', 'security_invoker=1'], false));
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '126 refuses to run: signed-in users can read projects through a view that bypasses row level security: %.', v_list
      USING ERRCODE = 'LG126';
  END IF;

  PERFORM set_config('ligament.m126_present', CASE WHEN v_present THEN '1' ELSE '0' END, true);
  PERFORM set_config('ligament.m126_policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')::text, true);
  PERFORM set_config('ligament.m126_had_policy',
                     (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projects'
                       AND policyname = 'projects_partner_select_assigned')::text, true);
END
$preflight$;


-- ---------------------------------------------------------------------
-- 1. THE VENDOR'S ONLY READ OF A PROJECT. An allow-list of keys: a column added to projects later
--    does not appear here by itself.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vendor_awarded_projects(p_project_ids uuid[] DEFAULT NULL)
RETURNS SETOF jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  SELECT jsonb_build_object(
           'id',          pr.id,
           'org_id',      pr.org_id,
           'name',        pr.name,
           'client_name', pr.client_name,
           'status',      pr.status,
           'start_date',  pr.start_date,
           'end_date',    pr.end_date,
           'updated_at',  pr.updated_at)
  FROM public.projects pr
  WHERE auth.uid() IS NOT NULL
    AND (p_project_ids IS NULL OR pr.id = ANY (p_project_ids))
    AND EXISTS (
      SELECT 1
      FROM public.project_assignments pa
      JOIN public.partnerships ps ON ps.id = pa.partnership_id
      WHERE pa.project_id = pr.id
        AND (pa.status = 'awarded' OR (pa.status = 'completed' AND pa.awarded_at IS NOT NULL))
        -- The award must come from the organization that owns the project.
        AND ps.lead_org_id = pr.org_id
        AND ps.vendor_org_id IN (SELECT public.current_user_org_ids()))
  ORDER BY pr.updated_at DESC NULLS LAST, pr.id;
$fn$;

COMMENT ON FUNCTION public.vendor_awarded_projects(uuid[]) IS
  'Migration 126. The only way a vendor reads a project. Projects awarded to the caller''s organization '
  '(awarded, or completed after an award) by the organization that owns them, vendor-safe fields only: '
  'id, org_id, name, client_name, status, start_date, end_date, updated_at. Never the budget, the '
  'description or the client id. partnerships.status is not read: a vendor keeps its view of awarded '
  'work after the relationship ends (owner ruling). Replaces "projects_partner_select_assigned".';

REVOKE ALL     ON FUNCTION public.vendor_awarded_projects(uuid[]) FROM PUBLIC;
REVOKE ALL     ON FUNCTION public.vendor_awarded_projects(uuid[]) FROM anon;
GRANT  EXECUTE ON FUNCTION public.vendor_awarded_projects(uuid[]) TO authenticated;


-- ---------------------------------------------------------------------
-- 2. 122's STATUS UPDATE GUARD, reading the project's organization where a vendor still can. See the
--    header. CREATE OR REPLACE keeps its owner, its trigger and its revoked EXECUTE.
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
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A status update must be on your own assignment on that project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_assignment_id, project_id and partnership_id must name one assignment of the caller''s partnership, led by the project''s organization (migration 122).';
  END IF;
  IF v_pa_status IS DISTINCT FROM 'awarded' THEN
    RAISE EXCEPTION 'Status updates are posted on awarded work only.'
      USING ERRCODE = '42501',
            DETAIL  = format('The assignment is %s; it must be awarded (migration 122, ruling 20).', coalesce(v_pa_status, 'NULL'));
  END IF;
  -- Migration 126: a vendor no longer reads public.projects, so the project's organization comes from the
  -- one function that shows a vendor its awarded projects. The rule is 122's, unchanged: the project
  -- belongs to the partnership's lead. No row means it does not, and the write is refused.
  SELECT (v ->> 'org_id')::uuid INTO v_lead_new FROM public.vendor_awarded_projects(ARRAY[NEW.project_id]) v;
  IF v_lead_new IS NULL OR v_ps_lead IS DISTINCT FROM v_lead_new THEN
    RAISE EXCEPTION 'A status update must be on your own assignment on that project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_assignment_id, project_id and partnership_id must name one assignment of the caller''s partnership, led by the project''s organization (migration 122).';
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
  'Migrations 122 and 126 (126: a vendor''s project owner is read through vendor_awarded_projects). BEFORE INSERT OR UPDATE on partner_status_updates, vendor sessions only (not a member of '
  'the project''s organization before and after). Insert: content columns only, is_resolved false, created_at '
  'the default; the assignment, project and partnership form one chain led by the project''s organization; '
  'the assignment is awarded (ruling 20); the partnership is not removed (ruling 21); notes do not start with '
  '[Agency override] (ruling 23). Update: refused (ruling 22).';


-- ---------------------------------------------------------------------
-- 3. CLOSE THE LEAK.
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "projects_partner_select_assigned" ON public.projects;


-- ---------------------------------------------------------------------
-- 4. POST-CHECK AND RESULT. Any shortfall aborts the file: nothing is committed.
-- ---------------------------------------------------------------------
DO $post$
DECLARE
  v_before  bigint := current_setting('ligament.m126_policies', true)::bigint;
  v_had     bigint := current_setting('ligament.m126_had_policy', true)::bigint;
  v_present boolean := current_setting('ligament.m126_present', true) = '1';
  v_after   bigint;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  IF v_before - v_had IS DISTINCT FROM v_after THEN
    RAISE EXCEPTION '126 stopped: the public policy count is %, expected % (before %, minus the vendor policy). Nothing was committed.', v_after, v_before - v_had, v_before
      USING ERRCODE = 'LG126';
  END IF;

  IF (SELECT array_agg(policyname::text ORDER BY policyname COLLATE "C") FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projects')
     IS DISTINCT FROM ARRAY['projects_agency_delete', 'projects_agency_insert', 'projects_agency_select', 'projects_agency_update'] THEN
    RAISE EXCEPTION '126 stopped: projects does not carry exactly the four agency policies. Nothing was committed.' USING ERRCODE = 'LG126';
  END IF;

  IF (SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
       WHERE t.tgenabled::text = 'O' AND t.tgtype = 23 AND NOT p.prosecdef
         AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
         AND ((t.tgrelid = 'public.project_assignments'::regclass AND t.tgname = 'project_assignments_write_guard')
           OR (t.tgrelid = 'public.partner_status_updates'::regclass AND t.tgname = 'partner_status_updates_write_guard'
               AND p.prosrc LIKE '%vendor_awarded_projects%'))) <> 2 THEN
    RAISE EXCEPTION '126 stopped: a 122 guard is missing, disabled, executable by users, or does not read as this file wrote it. Nothing was committed.'
      USING ERRCODE = 'LG126';
  END IF;

  IF has_function_privilege('anon', 'public.vendor_awarded_projects(uuid[])', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.vendor_awarded_projects(uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION '126 stopped: EXECUTE on vendor_awarded_projects is wrong (anon must not hold it, authenticated must). Nothing was committed.'
      USING ERRCODE = 'LG126';
  END IF;

  RAISE NOTICE '126 %: vendors read projects only through vendor_awarded_projects(); public policies % before, % after.',
    CASE WHEN v_present AND v_had = 0 THEN 'already applied' ELSE 'APPLIED' END, v_before, v_after;
END
$post$;
-- <<< 126 BODY END
$m126$;

  -- Subjects.
  v_uv uuid; v_ov uuid; v_ps uuid; v_o1 uuid; v_u1 uuid; v_p1 uuid; v_ox uuid; v_un uuid;
  -- Throwaway projects.
  c_aw  CONSTANT uuid := '12600000-0000-4000-8000-000000000001';
  c_inv CONSTANT uuid := '12600000-0000-4000-8000-000000000002';
  c_acc CONSTANT uuid := '12600000-0000-4000-8000-000000000003';
  c_dec CONSTANT uuid := '12600000-0000-4000-8000-000000000004';
  c_com CONSTANT uuid := '12600000-0000-4000-8000-000000000005';
  c_con CONSTANT uuid := '12600000-0000-4000-8000-000000000006';
  c_non CONSTANT uuid := '12600000-0000-4000-8000-000000000007';
  c_x   CONSTANT uuid := '12600000-0000-4000-8000-000000000008';

  -- Scenario SQL shapes. Each returns ONE text value. {TOKENS} are replaced below.
  q_bud  CONSTANT text := $q$SELECT coalesce((SELECT budget_range::text FROM public.projects WHERE id = '{P}'), 'NO ROW')$q$;
  q_row  CONSTANT text := $q$SELECT count(*)::text FROM public.projects WHERE id = '{P}'$q$;
  q_fn   CONSTANT text := $q$SELECT count(*)::text FROM public.vendor_awarded_projects(ARRAY['{P}']::uuid[])$q$;
  q_ours CONSTANT text := $q$SELECT count(*)::text FROM public.projects WHERE id::text LIKE '12600000-0000-4000-8000-%'$q$;
  q_set  CONSTANT text := $q$WITH u AS (UPDATE public.project_assignments SET {SET} WHERE project_id = '{P}' AND partnership_id = '{PS}' RETURNING 1) SELECT count(*)::text FROM u$q$;
  s_end  CONSTANT text := $q$UPDATE public.partnerships SET status = 'terminated' WHERE id = '{PS}'$q$;

  -- id, label, actor, needs, setup (trusted), act (as the actor), sql (as the actor), BEFORE, AFTER.
  -- ' OR ' separates accepted values.
  sc text[];
  v_n integer; v_i integer; v_phase integer; v_stage text; v_res text; v_cls text; v_exp text; v_sql text;
  r_cls text[];
  v_actor uuid; v_role text; v_k integer;

  -- Self-checks.
  v_scan text[] := ARRAY['', '', '', '', '', ''];  v_scan_skip text := '';
  v_rel record; v_cnt bigint; v_hits text; v_idx integer;
  v_pol_before text; v_pol_after text; v_cnt_before bigint; v_cnt_after bigint; v_cnt_again bigint;
  v_acl_before text; v_acl_after text; v_rows_before text; v_rows_after text; v_live_before text; v_live_after text;
  v_txt text; v_ok boolean;
  c_pol CONSTANT text := $q$SELECT md5(coalesce(string_agg(tablename || '|' || policyname || '|' || cmd || '|' || array_to_string(roles, ',') || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''), E'\n' ORDER BY tablename, policyname), ''))
       FROM pg_policies WHERE schemaname = 'public' AND NOT (tablename = 'projects' AND policyname = 'projects_partner_select_assigned')$q$;
  c_acl CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(c.relname || ':' || coalesce(c.relacl::text, ''), E'\n' ORDER BY c.relname) FROM pg_class c
         WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p', 'f')), ''))
       || md5(coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, ''), E'\n' ORDER BY p.oid::regprocedure::text) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace AND p.proname <> 'vendor_awarded_projects'), ''))$q$;
  c_rows CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.projects x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.project_assignments x), ''))$q$;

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
    RAISE EXCEPTION E'DO NOT APPLY 126 YET.  NO SUBJECT: no active partnership with a vendor user outside the lead organization and an agency user outside the vendor organization. Nothing was tested.';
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
  -- THROWAWAY ROWS, cloned from one project of the agency.
  ---------------------------------------------------------------------
  INSERT INTO public.projects
  SELECT (jsonb_populate_record(NULL::public.projects, to_jsonb(p) || jsonb_build_object(
            'id', w.id, 'org_id', CASE WHEN w.id = c_x THEN v_ox ELSE v_o1 END, 'client_id', NULL,
            'name', 'LG126-NAME', 'client_name', 'LG126-CLIENT', 'budget_range', 'LG126-BUDGET', 'description', 'LG126-DESC'))).*
    FROM public.projects p, unnest(ARRAY[c_aw, c_inv, c_acc, c_dec, c_com, c_con, c_non, c_x]) AS w(id)
   WHERE p.id = v_p1 AND (w.id <> c_x OR v_ox IS NOT NULL);
  INSERT INTO public.project_assignments (project_id, partnership_id, status, awarded_at)
  SELECT w.p, v_ps, w.s, w.a
    FROM (VALUES (c_aw, 'awarded', now()), (c_inv, 'invited', NULL), (c_acc, 'accepted', NULL), (c_dec, 'declined', NULL),
                 (c_com, 'completed', now()), (c_con, 'completed', NULL), (c_x, 'awarded', now())) AS w(p, s, a)
   WHERE w.p <> c_x OR v_ox IS NOT NULL;

  ---------------------------------------------------------------------
  -- THE SCENARIOS.
  ---------------------------------------------------------------------
  sc := ARRAY[
    -- V. What a vendor reads.
    ARRAY['V1',  'awarded vendor reads budget_range from the row', 'vendor', '', '', '', replace(q_bud, '{P}', '{AW}'), 'OK:LG126-BUDGET', 'OK:NO ROW'],
    ARRAY['V2',  'awarded vendor reads description from the row', 'vendor', '', '', '', replace(replace(q_bud, '{P}', '{AW}'), 'budget_range', 'description'), 'OK:LG126-DESC', 'OK:NO ROW'],
    ARRAY['V3',  'awarded vendor reads the budget through a join', 'vendor', '', '', '', $q$SELECT coalesce((SELECT p.budget_range::text FROM public.project_assignments a JOIN public.projects p ON p.id = a.project_id WHERE a.project_id = '{AW}'), 'NO ROW')$q$, 'OK:LG126-BUDGET', 'OK:NO ROW'],
    ARRAY['V4',  'invited vendor reads the project row', 'vendor', '', '', '', replace(q_row, '{P}', '{INV}'), 'OK:1', 'OK:0'],
    ARRAY['V5',  'accepted, not awarded, vendor reads the project row', 'vendor', '', '', '', replace(q_row, '{P}', '{ACC}'), 'OK:1', 'OK:0'],
    ARRAY['V6',  'declined vendor reads the project row', 'vendor', '', '', '', replace(q_row, '{P}', '{DEC}'), 'OK:1', 'OK:0'],
    ARRAY['V7',  'vendor reads any of the eight rows', 'vendor', 'ox', '', '', q_ours, 'OK:7', 'OK:0'],
    ARRAY['V8',  'function: awarded vendor gets what its pages need', 'vendor', '', '', '', $q$SELECT coalesce((SELECT (f ->> 'name') || '/' || (f ->> 'client_name') || '/' || (f ->> 'org_id' = '{O1}')::text || '/' || (f ? 'start_date' AND f ? 'end_date' AND f ? 'status')::text FROM public.vendor_awarded_projects(ARRAY['{AW}']::uuid[]) f), 'NO ROW')$q$, 'E:42883', 'OK:LG126-NAME/LG126-CLIENT/true/true'],
    ARRAY['V9',  'function: exactly the eight allowed keys', 'vendor', '', '', '', $q$SELECT string_agg(k, ',' ORDER BY k COLLATE "C") FROM public.vendor_awarded_projects(ARRAY['{AW}']::uuid[]) f, jsonb_object_keys(f) k$q$, 'E:42883', 'OK:client_name,end_date,id,name,org_id,start_date,status,updated_at'],
    ARRAY['V10', 'function, no filter: no budget or description anywhere', 'vendor', '', '', '', $q$SELECT count(*)::text FROM public.vendor_awarded_projects() f WHERE f::text LIKE '%LG126-BUDGET%' OR f::text LIKE '%LG126-DESC%'$q$, 'E:42883', 'OK:0'],
    ARRAY['V11', 'function: invited', 'vendor', '', '', '', replace(q_fn, '{P}', '{INV}'), 'E:42883', 'OK:0'],
    ARRAY['V12', 'function: accepted, not awarded', 'vendor', '', '', '', replace(q_fn, '{P}', '{ACC}'), 'E:42883', 'OK:0'],
    ARRAY['V13', 'function: declined', 'vendor', '', '', '', replace(q_fn, '{P}', '{DEC}'), 'E:42883', 'OK:0'],
    ARRAY['V14', 'function: completed after an award', 'vendor', '', '', '', replace(q_fn, '{P}', '{COM}'), 'E:42883', 'OK:1'],
    ARRAY['V15', 'function: completed with no award', 'vendor', '', '', '', replace(q_fn, '{P}', '{CON}'), 'E:42883', 'OK:0'],
    ARRAY['V16', 'function: no assignment at all', 'vendor', '', '', '', replace(q_fn, '{P}', '{NON}'), 'E:42883', 'OK:0'],
    ARRAY['V17', 'function: awarded by an organization that does not own it', 'vendor', 'ox', '', '', replace(q_fn, '{P}', '{X}'), 'E:42883', 'OK:0'],
    ARRAY['V18', 'function: awarded, relationship ended, still visible', 'vendor', '', s_end, '', replace(q_fn, '{P}', '{AW}'), 'E:42883', 'OK:1'],
    ARRAY['V19', 'relationship ended: the budget', 'vendor', '', s_end, '', replace(q_bud, '{P}', '{AW}'), 'OK:LG126-BUDGET', 'OK:NO ROW'],
    ARRAY['V21', 'function: awarded, then withdrawn by the agency', 'vendor', '', $q$UPDATE public.project_assignments SET status = 'withdrawn' WHERE project_id = '{AW}' AND partnership_id = '{PS}'$q$, '', replace(q_fn, '{P}', '{AW}'), 'E:42883', 'OK:0'],
    ARRAY['V20', 'vendor still reads its own assignment', 'vendor', '', '', '', $q$SELECT status::text FROM public.project_assignments WHERE project_id = '{INV}'$q$, 'OK:invited', 'OK:invited'],
    -- W. What a vendor writes.
    ARRAY['W1',  'invited vendor awards itself, then reads the client', 'vendor', '', '', replace(replace(q_set, '{P}', '{INV}'), '{SET}', $q$status = 'awarded', awarded_at = now()$q$), $q$SELECT client_name FROM public.projects WHERE id = '{INV}'$q$, 'E:42501', 'E:42501'],
    ARRAY['W2',  'declined vendor sets its status to awarded', 'vendor', '', '', '', replace(replace(q_set, '{P}', '{DEC}'), '{SET}', $q$status = 'awarded'$q$), 'E:42501', 'E:42501'],
    ARRAY['W3',  'accepted vendor sets its status to completed', 'vendor', '', '', '', replace(replace(q_set, '{P}', '{ACC}'), '{SET}', $q$status = 'completed'$q$), 'E:42501', 'E:42501'],
    ARRAY['W4',  'vendor sets awarded_at', 'vendor', '', '', '', replace(replace(q_set, '{P}', '{CON}'), '{SET}', $q$awarded_at = now()$q$), 'E:42501', 'E:42501'],
    ARRAY['W5',  'vendor moves its award to another project', 'vendor', '', '', '', replace(replace(q_set, '{P}', '{AW}'), '{SET}', $q$project_id = '{NON}'$q$), 'E:42501', 'E:42501'],
    ARRAY['W6',  'vendor reopens a declined invitation', 'vendor', '', '', '', replace(replace(q_set, '{P}', '{DEC}'), '{SET}', $q$status = 'invited'$q$), 'E:42501', 'E:42501'],
    ARRAY['W7',  'vendor inserts an assignment', 'vendor', '', '', '', $q$WITH i AS (INSERT INTO public.project_assignments (project_id, partnership_id, status) VALUES ('{NON}', '{PS}', 'awarded') RETURNING 1) SELECT count(*)::text FROM i$q$, 'E:42501', 'E:42501'],
    ARRAY['W8',  'vendor accepts an invitation (the app''s write)', 'vendor', '', '', '', replace(replace(q_set, '{P}', '{INV}'), '{SET}', $q$status = 'accepted', updated_at = now()$q$), 'OK:1', 'OK:1'],
    ARRAY['W9',  'vendor declines an invitation (the app''s write)', 'vendor', '', '', '', replace(replace(q_set, '{P}', '{INV}'), '{SET}', $q$status = 'declined', updated_at = now()$q$), 'OK:1', 'OK:1'],
    ARRAY['W10', 'vendor updates the project', 'vendor', '', '', '', $q$WITH u AS (UPDATE public.projects SET name = 'x' WHERE id = '{AW}' RETURNING 1) SELECT count(*)::text FROM u$q$, 'OK:0', 'OK:0'],
    ARRAY['W11', 'vendor withdraws its awarded assignment', 'vendor', '', '', '', replace(replace(q_set, '{P}', '{AW}'), '{SET}', $q$status = 'withdrawn'$q$), 'E:42501', 'E:42501'],
    ARRAY['W12', 'vendor moves a withdrawn assignment back to awarded', 'vendor', '', $q$UPDATE public.project_assignments SET status = 'withdrawn' WHERE project_id = '{AW}' AND partnership_id = '{PS}'$q$, '', replace(replace(q_set, '{P}', '{AW}'), '{SET}', $q$status = 'awarded'$q$), 'E:42501', 'E:42501'],
    ARRAY['W13', 'vendor posts a status update on awarded work', 'vendor', '', '', '', $q$WITH i AS (INSERT INTO public.partner_status_updates (project_assignment_id, project_id, partnership_id, status, budget_status, completion_pct, notes) SELECT a.id, '{AW}', a.partnership_id, 'on_track', 'on_budget', 40, 'LG126 note' FROM public.project_assignments a WHERE a.project_id = '{AW}' AND a.partnership_id = '{PS}' RETURNING 1) SELECT count(*)::text FROM i$q$, 'OK:1', 'OK:1'],
    ARRAY['W14', 'vendor posts after the relationship ended', 'vendor', '', s_end, '', $q$WITH i AS (INSERT INTO public.partner_status_updates (project_assignment_id, project_id, partnership_id, status, budget_status, completion_pct, notes) SELECT a.id, '{AW}', a.partnership_id, 'on_track', 'on_budget', 40, 'LG126 note' FROM public.project_assignments a WHERE a.project_id = '{AW}' AND a.partnership_id = '{PS}' RETURNING 1) SELECT count(*)::text FROM i$q$, 'OK:1', 'OK:1'],
    ARRAY['W15', 'vendor posts on a removed partnership', 'vendor', '', $q$UPDATE public.partnerships SET status = 'removed' WHERE id = '{PS}'$q$, '', $q$WITH i AS (INSERT INTO public.partner_status_updates (project_assignment_id, project_id, partnership_id, status, budget_status, completion_pct, notes) SELECT a.id, '{AW}', a.partnership_id, 'on_track', 'on_budget', 40, 'LG126 note' FROM public.project_assignments a WHERE a.project_id = '{AW}' AND a.partnership_id = '{PS}' RETURNING 1) SELECT count(*)::text FROM i$q$, 'E:42501', 'E:42501'],
    ARRAY['W16', 'vendor posts on an accepted, not awarded, assignment', 'vendor', '', '', '', $q$WITH i AS (INSERT INTO public.partner_status_updates (project_assignment_id, project_id, partnership_id, status, budget_status, completion_pct, notes) SELECT a.id, '{ACC}', a.partnership_id, 'on_track', 'on_budget', 40, 'LG126 note' FROM public.project_assignments a WHERE a.project_id = '{ACC}' AND a.partnership_id = '{PS}' RETURNING 1) SELECT count(*)::text FROM i$q$, 'E:42501', 'E:42501'],
    ARRAY['W17', 'vendor posts naming another project', 'vendor', '', '', '', $q$WITH i AS (INSERT INTO public.partner_status_updates (project_assignment_id, project_id, partnership_id, status, budget_status, completion_pct, notes) SELECT a.id, '{NON}', a.partnership_id, 'on_track', 'on_budget', 40, 'LG126 note' FROM public.project_assignments a WHERE a.project_id = '{AW}' AND a.partnership_id = '{PS}' RETURNING 1) SELECT count(*)::text FROM i$q$, 'E:42501', 'E:42501'],
    ARRAY['W18', 'vendor posts on an award the project owner did not make', 'vendor', 'ox', '', '', $q$WITH i AS (INSERT INTO public.partner_status_updates (project_assignment_id, project_id, partnership_id, status, budget_status, completion_pct, notes) SELECT a.id, '{X}', a.partnership_id, 'on_track', 'on_budget', 40, 'LG126 note' FROM public.project_assignments a WHERE a.project_id = '{X}' AND a.partnership_id = '{PS}' RETURNING 1) SELECT count(*)::text FROM i$q$, 'E:42501', 'E:42501'],
    -- U. A signed-in user of neither organization. N. anon.
    ARRAY['U1',  'unrelated user reads any of the eight rows', 'other', 'un', '', '', q_ours, 'OK:0', 'OK:0'],
    ARRAY['U2',  'unrelated user calls the function', 'other', 'un', '', '', replace(q_fn, '{P}', '{AW}'), 'E:42883', 'OK:0'],
    ARRAY['N1',  'anon reads any of the eight rows', 'anon', '', '', '', q_ours, 'OK:0 OR E:42501', 'OK:0 OR E:42501'],
    ARRAY['N2',  'anon calls the function', 'anon', '', '', '', replace(q_fn, '{P}', '{AW}'), 'E:42883', 'E:42501'],
    -- A. The agency, unchanged.
    ARRAY['A1',  'agency reads budget, description and client', 'agency', '', '', '', $q$SELECT budget_range::text || '/' || description || '/' || client_name FROM public.projects WHERE id = '{AW}'$q$, 'OK:LG126-BUDGET/LG126-DESC/LG126-CLIENT', 'OK:LG126-BUDGET/LG126-DESC/LG126-CLIENT'],
    ARRAY['A2',  'agency reads its seven throwaway projects', 'agency', '', '', '', $q$SELECT count(*)::text FROM public.projects WHERE id::text LIKE '12600000-0000-4000-8000-%' AND org_id = '{O1}'$q$, 'OK:7', 'OK:7'],
    ARRAY['A3',  'agency changes the budget', 'agency', '', '', '', $q$WITH u AS (UPDATE public.projects SET budget_range = 'LG126-NEW' WHERE id = '{AW}' RETURNING budget_range::text) SELECT string_agg(budget_range, ',') FROM u$q$, 'OK:LG126-NEW', 'OK:LG126-NEW'],
    ARRAY['A4',  'agency awards an invited vendor', 'agency', '', '', '', replace(replace(q_set, '{P}', '{INV}'), '{SET}', $q$status = 'awarded', awarded_at = now(), updated_at = now()$q$), 'OK:1', 'OK:1'],
    ARRAY['A5',  'agency assigns a vendor', 'agency', '', '', '', $q$WITH i AS (INSERT INTO public.project_assignments (project_id, partnership_id, status) VALUES ('{NON}', '{PS}', 'invited') RETURNING 1) SELECT count(*)::text FROM i$q$, 'OK:1', 'OK:1'],
    ARRAY['A6',  'agency marks awarded work completed', 'agency', '', '', '', replace(replace(q_set, '{P}', '{AW}'), '{SET}', $q$status = 'completed'$q$), 'OK:1', 'OK:1'],
    ARRAY['A7',  'agency deletes a project', 'agency', '', '', '', $q$WITH d AS (DELETE FROM public.projects WHERE id = '{NON}' RETURNING 1) SELECT count(*)::text FROM d$q$, 'OK:1', 'OK:1'],
    ARRAY['A8',  'agency reads through the join', 'agency', '', '', '', $q$SELECT count(*)::text FROM public.project_assignments a JOIN public.projects p ON p.id = a.project_id WHERE a.partnership_id = '{PS}' AND p.budget_range::text = 'LG126-BUDGET' AND p.org_id = '{O1}'$q$, 'OK:6', 'OK:6'],
    ARRAY['A9',  'agency award becomes visible to the vendor', 'vendor', '', $q$UPDATE public.project_assignments SET status = 'awarded', awarded_at = now() WHERE project_id = '{INV}' AND partnership_id = '{PS}'$q$, '', replace(q_fn, '{P}', '{INV}'), 'E:42883', 'OK:1'],
    -- G. The service role, unchanged.
    ARRAY['G1',  'service role reads the budget', 'svc', '', '', '', replace(q_bud, '{P}', '{AW}'), 'OK:LG126-BUDGET', 'OK:LG126-BUDGET'],
    ARRAY['G2',  'service role awards an assignment', 'svc', '', '', '', replace(replace(q_set, '{P}', '{INV}'), '{SET}', $q$status = 'awarded', awarded_at = now()$q$), 'OK:1', 'OK:1']
  ];
  v_n := array_length(sc, 1);
  r_cls := array_fill('NOT RUN'::text, ARRAY[v_n * 2]);

  EXECUTE c_pol INTO v_pol_before;
  EXECUTE c_acl INTO v_acl_before;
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
          v_sql := replace(replace(v_sql, '{PS}', v_ps::text), '{O1}', v_o1::text);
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

    -- EVERY READABLE TABLE AND VIEW IN public, as the vendor, the unrelated user and anon: is any
    -- throwaway name, client, budget or description anywhere in a row they can read?
    FOR v_k IN 1 .. 3 LOOP
      v_actor := CASE v_k WHEN 1 THEN v_uv WHEN 2 THEN v_un END;
      v_role  := CASE v_k WHEN 3 THEN 'anon' ELSE 'authenticated' END;
      v_idx   := (v_phase - 1) * 3 + v_k;
      v_hits  := '';
      IF v_k = 2 AND v_un IS NULL THEN v_scan[v_idx] := 'NO SUBJECT'; CONTINUE; END IF;
      FOR v_rel IN SELECT c.oid::regclass::text AS name FROM pg_class c
                    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
                      AND has_table_privilege(v_role, c.oid, 'SELECT') ORDER BY 1 LOOP
        BEGIN
          PERFORM set_config('request.jwt.claims', CASE WHEN v_actor IS NULL THEN '' ELSE jsonb_build_object('sub', v_actor, 'role', v_role)::text END, true);
          PERFORM set_config('request.jwt.claim.sub', coalesce(v_actor::text, ''), true);
          EXECUTE format('SET LOCAL ROLE %I', v_role);
          EXECUTE format('SELECT count(*) FROM %s t WHERE to_jsonb(t)::text LIKE %L', v_rel.name, '%LG126-%') INTO v_cnt;
          RAISE EXCEPTION USING ERRCODE = 'LGROL', MESSAGE = v_cnt::text;
        EXCEPTION WHEN OTHERS THEN
          IF SQLSTATE <> 'LGROL' THEN
            v_scan_skip := v_scan_skip || format(' %s as %s: %s;', v_rel.name, v_role, SQLSTATE);
          ELSIF SQLERRM <> '0' THEN
            v_hits := v_hits || v_rel.name || '=' || SQLERRM || ' ';
          END IF;
        END;
      END LOOP;
      v_scan[v_idx] := coalesce(nullif(btrim(v_hits), ''), 'NOTHING');
    END LOOP;

    IF v_phase = 1 THEN
      -----------------------------------------------------------------
      -- APPLY 126, THEN APPLY IT AGAIN. If it raises, stop here with its full error.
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
        RAISE EXCEPTION '%', E'\n=====================================================\n'
          || E'DO NOT APPLY 126.  THE MIGRATION ITSELF RAISED, so phase 2 did not run and nothing else is reported.\n'
          || E'=====================================================\n'
          || 'SQLSTATE : ' || v_state || E'\n'
          || 'MESSAGE  : ' || v_msg || E'\n'
          || 'DETAIL   : ' || coalesce(nullif(v_detail, ''), '(none)') || E'\n'
          || 'HINT     : ' || coalesce(nullif(v_hint, ''), '(none)') || E'\n'
          || 'CONTEXT  : ' || coalesce(nullif(replace(v_ctx, v_body, '(the inlined 126 body)'), ''), '(none)') || E'\n'
          || E'LG126 is the pre-flight or post-check refusing on purpose: read the message. Any other code is a fault in the file.\n'
          || E'If it is a syntax error with no line above: run the migration file itself with COMMIT changed to ROLLBACK, which shows the line.\n'
          || E'The transaction is rolled back with this error.\n';
      END;
      EXECUTE c_rows INTO v_rows_after;
    END IF;
  END LOOP;
  EXECUTE c_pol INTO v_pol_after;
  EXECUTE c_acl INTO v_acl_after;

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
  SELECT coalesce(string_agg(p.oid::regprocedure::text, ', '), 'none') INTO v_txt FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND p.prosrc ILIKE '%budget_range%'
     AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'));
  SELECT count(*) = 1 AND bool_and(p.prosecdef AND p.provolatile::text = 's' AND array_to_string(p.proconfig, ',') = 'search_path=public, pg_temp'
           AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)) INTO v_ok
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'vendor_awarded_projects';
  s_id := ARRAY['S1  scan as the vendor: found in projects before, nowhere after', 'S2  scan as the unrelated user: nowhere, before and after',
                'S3  scan as anon: nowhere, before and after', 'S4  no elevated function open to users names budget_range',
                'S5  public policy count down by exactly one; second run changes none', 'S6  no other policy changed', 'S7  projects carries exactly the four agency policies',
                'S8  function: definer, stable, pinned, authenticated only', 'S9  one assignment guard, 122''s; both 122 guards invoker, pinned, no EXECUTE',
                'S10 no other grant changed', 'S11 no project or assignment row changed by 126'];
  s_ok := ARRAY[
    -- Before: projects must be among the hits (a view with the caller's rights may repeat them). After: none anywhere.
    (' ' || v_scan[1]) LIKE '% projects=%' AND v_scan[4] = 'NOTHING',
    CASE WHEN v_un IS NULL THEN NULL ELSE v_scan[2] = 'NOTHING' AND v_scan[5] = 'NOTHING' END,
    v_scan[3] = 'NOTHING' AND v_scan[6] = 'NOTHING',
    v_txt = 'none',
    v_cnt_after = v_cnt_before - 1 AND v_cnt_again = v_cnt_after,
    v_pol_before = v_pol_after,
    (SELECT string_agg(policyname::text, ',' ORDER BY policyname COLLATE "C") FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projects')
      = 'projects_agency_delete,projects_agency_insert,projects_agency_select,projects_agency_update',
    coalesce(v_ok, false),
    coalesce((SELECT count(*) = 2 AND bool_and(NOT p.prosecdef AND array_to_string(p.proconfig, ',') = 'search_path=public, pg_temp'
                AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
                AND t.tgenabled::text = 'O' AND t.tgtype = 23 AND p.proname = t.tgname
                AND (p.prosrc LIKE '%vendor_awarded_projects%') = (t.tgname = 'partner_status_updates_write_guard'))
                FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
               WHERE t.tgrelid IN ('public.project_assignments'::regclass, 'public.partner_status_updates'::regclass) AND NOT t.tgisinternal), false),
    v_acl_before = v_acl_after,
    v_rows_before = v_rows_after];
  s_note := ARRAY[format('(before %s ; after %s)', v_scan[1], v_scan[4]), format('(before %s ; after %s)', v_scan[2], v_scan[5]),
                  format('(before %s ; after %s)', v_scan[3], v_scan[6]), format('(%s)', v_txt),
                  format('(before %s ; after %s ; after a second run %s)', v_cnt_before, v_cnt_after, v_cnt_again), '', '', '', '', '', ''];
  FOR v_i IN 1 .. array_length(s_id, 1) LOOP
    v_ran := v_ran + 1;
    IF s_ok[v_i] IS NULL THEN v_inc := v_inc + 1; v_st := 'INCONCLUSIVE [NO SUBJECT]';
    ELSIF s_ok[v_i] THEN v_pass := v_pass + 1; v_st := 'PASS';
    ELSE v_fail := v_fail + 1; v_st := 'FAIL'; END IF;
    v_lines := v_lines || E'\n  ' || rpad(s_id[v_i], 80) || v_st || ' ' || s_note[v_i];
  END LOOP;

  v_head := CASE
    WHEN v_ran <> c_expected OR v_pass + v_fail + v_inc <> v_ran THEN
      format('DO NOT APPLY 126.  THE TEST ITSELF IS BROKEN: ran %s of %s.', v_ran, c_expected)
    WHEN v_fail > 0 THEN format('DO NOT APPLY 126.  %s assertion(s) FAILED, %s inconclusive.', v_fail, v_inc)
    WHEN v_inc > 0 THEN format('DO NOT APPLY 126 YET.  Nothing failed, but %s assertion(s) INCONCLUSIVE. Settle each one first.', v_inc)
    ELSE format('SAFE TO APPLY 126.  All %s assertions passed.', v_pass) END;

  RAISE EXCEPTION E'%\n\nran % (expected %) ; PASS % ; FAIL % ; INCONCLUSIVE %\nEverything above this line was rolled back, 126 included.\nSUBJECT: lead org %, agency user %, vendor org %, vendor user %, partnership %, third org %, unrelated user %\ntables the scan could not read:%\n%\n\nEVERY SCENARIO, BEFORE AND AFTER 126\n%',
    v_head, v_ran, c_expected, v_pass, v_fail, v_inc, v_o1, v_u1, v_ov, v_uv, v_ps, coalesce(v_ox::text, 'NONE'), coalesce(v_un::text, 'NONE'),
    coalesce(nullif(v_scan_skip, ''), ' none'), v_lines, v_ba
    USING ERRCODE = 'LG126';
END
$test$;
