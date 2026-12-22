-- =====================================================================
-- 126. PROJECT VENDOR VISIBILITY: a vendor no longer reads public.projects.
--
-- AUTHORED 2026-12-22 on fix/project-vendor-visibility (unattended run). NOT APPLIED. Run only against
-- a local embedded Postgres (PGlite), never against the live database. OWNER-RUN, in the Supabase SQL
-- Editor. Report: docs/126-project-vendor-visibility-report.md.
--
-- WHAT IT CLOSES (open in production, confirmed by the owner 2026-12-22). The row policy
-- "projects_partner_select_assigned" (079:1657-1663) lets a vendor read the WHOLE project row when any
-- project_assignments row links the project to one of its partnerships. It reads no status, so an
-- invited or declined vendor qualifies, and every column comes with the row: budget_range,
-- description, client_id, client_name and the rest.
--
-- OWNER RULINGS (2026-12-22)
--   * Vendors never see the agency's master budget: budget_range reaches no vendor in any state.
--   * The client name is hidden from a vendor by default, per RFP (Request for Proposal). An awarded
--     vendor may see it.
--   * A vendor sees only what the agency released to it.
--   * Ending a relationship cuts future work only: a vendor keeps its view of work already awarded.
--   * description has no ruling. It is treated as agency-only here and flagged in the report.
--
-- WHAT IT DOES
--   1. public.vendor_awarded_projects(p_project_ids uuid[] DEFAULT NULL), SECURITY DEFINER, STABLE,
--      search_path pinned, EXECUTE to authenticated only. One jsonb object per project with exactly
--      eight keys: id, org_id, name, client_name, status, start_date, end_date, updated_at. A project
--      is returned when an assignment of the caller's vendor organization is 'awarded', or 'completed'
--      with an awarded_at, AND the project belongs to that partnership's lead organization.
--      partnerships.status is deliberately not read (the relationship ruling).
--   2. public.project_assignments_vendor_award_guard(), BEFORE INSERT OR UPDATE on
--      project_assignments. The function above trusts the award, and today a vendor can write its own:
--      "assignments_partner_update" (079:1585-1592) pins partnership_id only, so an invited vendor can
--      set status = 'awarded' or point project_id at another project. The guard acts on vendor sessions
--      only (118's definition). A vendor may move its own invited assignment to accepted or declined
--      and touch updated_at. Everything else is refused (42501), a column added later included.
--      This is the vendor half of docs/vendor-write-pass-2-design.md section 3.4, under its own name,
--      so it neither needs nor replaces a guard another migration may have added.
--   3. DROP POLICY "projects_partner_select_assigned". The public policy count goes DOWN BY ONE.
--   No row is written. No table, column or table grant changes.
--
-- WHY NOT A COLUMN REVOKE: both sides sign in as `authenticated`, which holds a table-wide grant. A
-- column REVOKE would hide the budget from the agency too.
--
-- THE PRE-FLIGHT (LG126, fail-closed, inside the transaction; nothing is written when it refuses):
--   * the trusted path (no end-user session: the SQL Editor role);
--   * current_user_org_ids() exists, and every column the function and the guard name exists;
--   * row level security is enabled on projects and project_assignments;
--   * projects carries EXACTLY 079's four agency policies, plus the vendor policy (or, on a re-run,
--     126's function in its place). ANY OTHER POLICY REFUSES: dropping one policy closes nothing if a
--     second one still admits a vendor (scripts/030 once created such a policy);
--   * no view or materialized view a signed-in user can read selects from projects with its owner's
--     rights: such a view would bypass every policy.
--
-- IDEMPOTENCY: CREATE OR REPLACE and DROP POLICY IF EXISTS. A second run changes nothing and its
-- NOTICE says "126 already applied".
--
-- DOWN: 126_project_vendor_visibility_down.sql. IT REOPENS THE LEAK. Read its header first.
--
-- KNOWN CONSEQUENCE. source_documents_guard (104:605-621) looks the project up with the caller's
-- rights, so a vendor session can no longer insert a source_documents row through raw PostgREST (23514).
-- No policy lets a vendor insert there and no code does, so nothing in use changes. A future vendor
-- upload must go through trusted server code, which 104:814 already says.
--
-- =====================================================================
-- STOP-GATE. EVERY ONE OF THESE MUST BE TRUE BEFORE YOU PASTE THIS FILE.
-- =====================================================================
--   [ ] The 126 code (lib/server/vendor-projects.ts and the routes that use it) is DEPLOYED. If this
--       file runs first, vendor project names, client names and document downloads disappear until the
--       code ships. Nothing leaks in that state.
--   [ ] supabase/sql-checks/126-project-vendor-visibility-inventory.sql has been run and read.
--   [ ] P1 and P2 below answer as EXPECTED.
--   [ ] The pre-apply test's first line reads "SAFE TO APPLY 126.".
--   [ ] The DRY RUN has been done and PROVED to have rolled back (P2 unchanged).
--
-- =====================================================================
-- APPLY SEQUENCE
-- =====================================================================
--   1. Deploy the code. Run the inventory query, P1 and P2; record the answers.
--   2. Paste supabase/migrations/126_preapply_test.sql and run it ONCE. The result is a red error box;
--      its first line must read "SAFE TO APPLY 126.".
--   3. DRY RUN: replace the final COMMIT statement (line number at the foot of this header) with
--      ROLLBACK and run the file. Prove it rolled back: P2 must answer exactly as in step 1.
--   4. Restore the COMMIT statement and run the file for real.
--   5. Run V1 to V4. Each must return EXACTLY the EXPECTED values.
--   6. Update the migrations table in LIGAMENT_CONTEXT.md and the state of record.
--   Rollback: supabase/migrations/126_project_vendor_visibility_down.sql.
--
-- =====================================================================
-- PRE-FLIGHT CAPTURE. READ-ONLY.
-- =====================================================================
--
-- P1. 126 IS NOT THERE YET. EXPECTED: null, null.
--   SELECT to_regprocedure('public.vendor_awarded_projects(uuid[])'),
--          to_regprocedure('public.project_assignments_vendor_award_guard()');
--
-- P2. THE POLICIES ON projects, AND THE PUBLIC TOTAL (write the total down). EXPECTED: five rows,
--     projects_agency_delete, _insert, _select, _update and projects_partner_select_assigned.
--   SELECT policyname, cmd, roles, qual, (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS public_total
--   FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projects' ORDER BY 1;
--
-- =====================================================================
-- VERIFICATION. RUN AFTER THE REAL COMMIT.
-- =====================================================================
--
-- V1. THE POLICIES. EXPECTED: four rows, the agency's; public_total is P2's total minus 1.
--   (P2's query again.)
--
-- V2. THE FUNCTION. EXPECTED: prosecdef t; provolatile s; proconfig {"search_path=public, pg_temp"};
--     anon_x f; auth_x t.
--   SELECT p.prosecdef, p.provolatile::text, p.proconfig, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
--   FROM pg_proc p WHERE p.oid = 'public.vendor_awarded_projects(uuid[])'::regprocedure;
--
-- V3. THE GUARD. EXPECTED: one row, enabled O, tgtype 23, prosecdef f, auth_x f.
--   SELECT t.tgenabled::text, t.tgtype, p.prosecdef, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
--   FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
--   WHERE t.tgrelid = 'public.project_assignments'::regclass AND t.tgname = 'project_assignments_vendor_award_guard';
--
-- V4. IN THE BROWSER, as the vendor test account: Active Projects lists the awarded projects with their
--     names; as the agency account, the dashboard still shows project budgets.
--
-- BEGIN, COMMIT and body-marker line numbers of the transaction below (BODY START 125, BODY END 371):
-- BEGIN is at line 124 and COMMIT is at line 372. Requires PostgreSQL 14+ (CREATE OR REPLACE TRIGGER).

BEGIN;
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
-- 2. A VENDOR CANNOT WRITE ITS OWN AWARD. See the header.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.project_assignments_vendor_award_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_offending text;
BEGIN
  -- 118's trusted path: the service role, migrations, the SQL Editor. Untouched.
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- A member of the partnership's lead organization, before AND after the write: the agency. Untouched.
  IF EXISTS (SELECT 1 FROM public.partnerships ps
              WHERE ps.id = NEW.partnership_id AND ps.lead_org_id IN (SELECT public.current_user_org_ids()))
     AND (TG_OP = 'INSERT'
          OR EXISTS (SELECT 1 FROM public.partnerships ps
                      WHERE ps.id = OLD.partnership_id AND ps.lead_org_id IN (SELECT public.current_user_org_ids()))) THEN
    RETURN NEW;
  END IF;

  -- Everyone else is a vendor session here.
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Only the lead agency can assign a project.' USING ERRCODE = '42501';
  END IF;

  SELECT o.key INTO v_offending
    FROM jsonb_each(to_jsonb(OLD) - ARRAY['status', 'updated_at']) o
    LEFT JOIN jsonb_each(to_jsonb(NEW) - ARRAY['status', 'updated_at']) n ON n.key = o.key
   WHERE n.value IS DISTINCT FROM o.value
   ORDER BY o.key
   LIMIT 1;
  IF v_offending IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot change project_assignments.%.', v_offending
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor may only accept or decline its own invitation (migration 126).';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT coalesce(OLD.status = 'invited' AND NEW.status IN ('accepted', 'declined'), false) THEN
    RAISE EXCEPTION 'A vendor cannot move an assignment from % to %.', coalesce(OLD.status::text, 'NULL'), coalesce(NEW.status::text, 'NULL')
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor may only accept or decline its own invitation. The award is the agency''s (migration 126).';
  END IF;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.project_assignments_vendor_award_guard() IS
  'Migration 126. BEFORE INSERT OR UPDATE on project_assignments, vendor sessions only. A vendor may move '
  'its own invited assignment to accepted or declined and touch updated_at; everything else is 42501. '
  'vendor_awarded_projects() trusts the award, so a vendor must not be able to write it.';

REVOKE EXECUTE ON FUNCTION public.project_assignments_vendor_award_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.project_assignments_vendor_award_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.project_assignments_vendor_award_guard() FROM authenticated;

CREATE OR REPLACE TRIGGER project_assignments_vendor_award_guard
  BEFORE INSERT OR UPDATE ON public.project_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.project_assignments_vendor_award_guard();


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

  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = 'public.project_assignments'::regclass AND t.tgname = 'project_assignments_vendor_award_guard'
                    AND t.tgenabled::text = 'O' AND t.tgtype = 23) THEN
    RAISE EXCEPTION '126 stopped: project_assignments_vendor_award_guard is missing, disabled or not BEFORE INSERT OR UPDATE FOR EACH ROW. Nothing was committed.'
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
COMMIT;
