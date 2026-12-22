-- =====================================================================
-- 127 DOWN. Puts "Partners can view documents for their assignments" back exactly as 122 wrote it
-- (122:1307-1321), which is the rule 127 replaced. It does NOT go back to 079's rule: 122's condition
-- on the 'assignment' half stays.
--
-- AUTHORED 2026-12-22 on fix/budget-followups, header corrected the same day on release/dec22. Run only
-- against a local copy of the live structure. OWNER-RUN, in the Supabase SQL Editor.
--
-- READ THIS FIRST. RUNNING IT REOPENS THE READ: any vendor with an assignment on a project, invited and
-- declined included, can again read that project's 'all_partners' documents. Run it before 126's down
-- file, which cannot drop its function while 127's rule uses it. A vendor still cannot write its own
-- award: that is 122's guard, which stays until 122's down file.
-- No row is written. The public policy count does not change.
--
-- VERIFICATION AFTER IT RUNS:
--   SELECT qual FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_documents'
--     AND policyname = 'Partners can view documents for their assignments';
--     EXPECTED: does not name vendor_awarded_projects; reads pa.project_id = project_documents.project_id twice.
--
-- BEGIN is at line 23 and COMMIT is at line 67.
-- =====================================================================

BEGIN;

DO $preflight$
BEGIN
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '127 down refuses to run: it must run with no end-user session (the SQL Editor role).'
      USING ERRCODE = 'LG127';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_documents'
                  AND policyname = 'Partners can view documents for their assignments' AND qual LIKE '%vendor_awarded_projects%') THEN
    RAISE EXCEPTION '127 down refuses to run: 127 is not applied (the vendor rule does not name vendor_awarded_projects).'
      USING ERRCODE = 'LG127';
  END IF;
END
$preflight$;

-- 122:1307-1321, verbatim.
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

DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_documents'
              AND policyname = 'Partners can view documents for their assignments' AND qual LIKE '%vendor_awarded_projects%') THEN
    RAISE EXCEPTION '127 down stopped: the vendor rule still names vendor_awarded_projects. Nothing was committed.' USING ERRCODE = 'LG127';
  END IF;
  RAISE NOTICE '127 DOWN DONE: any assigned vendor reads all_partners documents again; % public policies.',
    (SELECT count(*) FROM pg_policies WHERE schemaname = 'public');
END
$post$;

COMMIT;
