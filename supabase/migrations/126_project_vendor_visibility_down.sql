-- =====================================================================
-- 126 DOWN. Restores "projects_partner_select_assigned" exactly as 079:1657-1663 wrote it, and drops
-- vendor_awarded_projects(). Puts 122's partner_status_updates_write_guard() back exactly as 122 wrote it.
--
-- AUTHORED 2026-12-22 on fix/project-vendor-visibility, corrected the same day for 122. Run only locally.
-- OWNER-RUN, in the Supabase SQL Editor.
--
-- READ THIS FIRST. RUNNING IT REOPENS THE LEAK: any vendor with an assignment in any status, invited
-- and declined included, can again read the whole project row, budget_range and description too. A vendor
-- still cannot write its own award: that is 122's guard, which stays. ORDER: this file runs before the 125,
-- 123 and 122 down files. The 122 down file refuses while 126 is applied. The 126 code keeps showing vendors only
-- the safe fields (lib/server/vendor-projects.ts falls back to its own award check), so the screens do
-- not change; nothing else stops a direct read. Use it only if 126 breaks something worse.
-- No row is written. The public policy count goes UP BY ONE.
--
-- VERIFICATION AFTER IT RUNS:
--   SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projects' ORDER BY 1;
--     EXPECTED: five rows, projects_partner_select_assigned among them.
--   SELECT to_regprocedure('public.vendor_awarded_projects(uuid[])');                -- EXPECTED: null
--   SELECT p.prosrc LIKE '%vendor_awarded_projects%' FROM pg_proc p
--    WHERE p.oid = 'public.partner_status_updates_write_guard()'::regprocedure;      -- EXPECTED: false
--
-- BEGIN is at line 27 and COMMIT is at line 168.
-- =====================================================================


BEGIN;

DO $preflight$
BEGIN
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '126 down refuses to run: it must run with no end-user session (the SQL Editor role).'
      USING ERRCODE = 'LG126';
  END IF;
  IF to_regprocedure('public.vendor_awarded_projects(uuid[])') IS NULL THEN
    RAISE EXCEPTION '126 down refuses to run: 126 is not applied (vendor_awarded_projects(uuid[]) does not exist).'
      USING ERRCODE = 'LG126';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.partner_status_updates_write_guard()')
                  AND p.prosrc LIKE '%vendor_awarded_projects%') THEN
    RAISE EXCEPTION '126 down refuses to run: partner_status_updates_write_guard() is not the version 126 wrote. Find what changed first.'
      USING ERRCODE = 'LG126';
  END IF;
END
$preflight$;

-- 122's guard, copied from 122_vendor_write_guards_pass2.sql section 6.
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

DROP FUNCTION public.vendor_awarded_projects(uuid[]);

-- 079:1657-1663, verbatim.
DROP POLICY IF EXISTS "projects_partner_select_assigned" ON public.projects;
CREATE POLICY "projects_partner_select_assigned"
  ON public.projects AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.project_assignments pa
    JOIN public.partnerships p ON p.id = pa.partnership_id
    WHERE pa.project_id = projects.id
      AND p.vendor_org_id IN (SELECT public.current_user_org_ids())));

DO $post$
BEGIN
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projects') <> 5 THEN
    RAISE EXCEPTION '126 down stopped: projects does not carry five policies. Nothing was committed.' USING ERRCODE = 'LG126';
  END IF;
  RAISE NOTICE '126 DOWN DONE: vendors can read whole project rows again; % public policies.',
    (SELECT count(*) FROM pg_policies WHERE schemaname = 'public');
END
$post$;

COMMIT;
