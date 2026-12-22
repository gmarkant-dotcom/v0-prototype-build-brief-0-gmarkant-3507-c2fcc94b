-- =====================================================================
-- 126 DOWN. Restores "projects_partner_select_assigned" exactly as 079:1657-1663 wrote it, and drops
-- vendor_awarded_projects() and project_assignments_vendor_award_guard().
--
-- AUTHORED 2026-12-22 on fix/project-vendor-visibility. Run only against a local embedded Postgres.
-- OWNER-RUN, in the Supabase SQL Editor.
--
-- READ THIS FIRST. RUNNING IT REOPENS THE LEAK: any vendor with an assignment in any status, invited
-- and declined included, can again read the whole project row, budget_range and description too, and a
-- vendor can again write its own award through raw PostgREST. The 126 code keeps showing vendors only
-- the safe fields (lib/server/vendor-projects.ts falls back to its own award check), so the screens do
-- not change; nothing else stops a direct read. Use it only if 126 breaks something worse.
-- No row is written. The public policy count goes UP BY ONE.
--
-- VERIFICATION AFTER IT RUNS:
--   SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projects' ORDER BY 1;
--     EXPECTED: five rows, projects_partner_select_assigned among them.
--   SELECT to_regprocedure('public.vendor_awarded_projects(uuid[])'),
--          to_regprocedure('public.project_assignments_vendor_award_guard()');      -- EXPECTED: null, null
--
-- BEGIN is at line 25 and COMMIT is at line 64.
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
END
$preflight$;

DROP TRIGGER IF EXISTS project_assignments_vendor_award_guard ON public.project_assignments;
DROP FUNCTION IF EXISTS public.project_assignments_vendor_award_guard();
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
