-- =====================================================================
-- 122 DOWN. Removes the eight write guards, re-creates the three policies 122 dropped and restores
-- the four it rewrote, exactly as the baseline, 079 and 087 wrote them.
--
-- AUTHORED 2026-11-06. RUN ONLY LOCALLY (2026-12-22, report section 11). OWNER-RUN, in the Supabase SQL Editor.
--
-- READ THIS FIRST. Running it REOPENS every finding 122 closes: a vendor can again move its
-- assignment, agreement, package or status update into another agency's project, self-award, forge a
-- signature, rewrite a version's price, point a document at any stored file, and impersonate another
-- vendor's access request, or set and leave the withdrawn status; any organization owner can again add any user to its organization; a
-- vendor-only organization can again partner with itself. No row is written. No other policy, grant
-- or trigger changes; the public policy count goes from 158 back to 161. A row that is withdrawn stays
-- withdrawn.
--
-- ORDER. Migrations 123, 125 and 126 come after 122, so their down files run first: 126, 125, 123, then
-- this one. 126 relies on 122's assignment guard, so this file refuses while 126 is applied.
--
-- VERIFICATION AFTER IT RUNS:
--   SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
--   WHERE c.relnamespace = 'public'::regnamespace AND t.tgname::text = c.relname::text || '_write_guard'
--     AND c.relname <> 'partner_rfp_responses';                                        -- EXPECTED: 0
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'public';                       -- EXPECTED: 161
--   SELECT with_check FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partnerships'
--     AND policyname = 'Agencies can create partnerships';
--     EXPECTED: names org_has_member_with_email and does not contain "<> lead_org_id".
--
-- BEGIN is at line 30 and COMMIT is at line 147.
-- =====================================================================

BEGIN;

DO $preflight$
BEGIN
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '122 down refuses to run: it must run with no end-user session (the SQL Editor role).'
      USING ERRCODE = 'LG122';
  END IF;
  IF to_regprocedure('public.vendor_awarded_projects(uuid[])') IS NOT NULL THEN
    RAISE EXCEPTION '122 down refuses to run: 126 is applied and trusts the assignment guard this file removes. Run the 126 down file first.'
      USING ERRCODE = 'LG122';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') <> 158 THEN
    RAISE EXCEPTION '122 down refuses to run: there are % public policies, not the 158 122 leaves. Find what changed first.',
      (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')
      USING ERRCODE = 'LG122';
  END IF;
END
$preflight$;

DROP TRIGGER IF EXISTS project_assignments_write_guard           ON public.project_assignments;
DROP TRIGGER IF EXISTS project_documents_write_guard             ON public.project_documents;
DROP TRIGGER IF EXISTS project_messages_write_guard              ON public.project_messages;
DROP TRIGGER IF EXISTS assignment_agreements_write_guard         ON public.assignment_agreements;
DROP TRIGGER IF EXISTS onboarding_packages_write_guard           ON public.onboarding_packages;
DROP TRIGGER IF EXISTS partner_status_updates_write_guard        ON public.partner_status_updates;
DROP TRIGGER IF EXISTS partner_rfp_response_versions_write_guard ON public.partner_rfp_response_versions;
DROP TRIGGER IF EXISTS partner_access_requests_write_guard       ON public.partner_access_requests;

DROP FUNCTION IF EXISTS public.project_assignments_write_guard();
DROP FUNCTION IF EXISTS public.project_documents_write_guard();
DROP FUNCTION IF EXISTS public.project_messages_write_guard();
DROP FUNCTION IF EXISTS public.assignment_agreements_write_guard();
DROP FUNCTION IF EXISTS public.onboarding_packages_write_guard();
DROP FUNCTION IF EXISTS public.partner_status_updates_write_guard();
DROP FUNCTION IF EXISTS public.partner_rfp_response_versions_write_guard();
DROP FUNCTION IF EXISTS public.partner_access_requests_write_guard();

-- docs/schema-baseline-2026-08-13.sql:1134-1139, verbatim.
CREATE POLICY "Uploaders can update their documents"
  ON public.project_documents
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((uploaded_by = auth.uid()));

-- docs/schema-baseline-2026-08-13.sql:1183-1188, verbatim.
CREATE POLICY "Senders can update their messages"
  ON public.project_messages
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((sender_id = auth.uid()));

-- 079:1740-1742, verbatim.
CREATE POLICY "Org admins add members"
  ON public.org_members AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT public.current_user_admin_org_ids()));

-- 079:1607-1621, verbatim.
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
        AND p.vendor_org_id IN (SELECT public.current_user_org_ids())))
  );

-- 079:1631-1637, verbatim.
ALTER POLICY "Partners can view messages for their assignments" ON public.project_messages
  USING (EXISTS (
    SELECT 1 FROM public.project_assignments pa
    JOIN public.partnerships p ON pa.partnership_id = p.id
    WHERE pa.id = project_messages.assignment_id
      AND p.vendor_org_id IN (SELECT public.current_user_org_ids())));

-- 079:1371-1373, verbatim.
ALTER POLICY "Partners insert own response versions" ON public.partner_rfp_response_versions
  WITH CHECK (vendor_org_id IN (SELECT public.current_user_org_ids()));

-- 087:566-578, verbatim.
ALTER POLICY "Agencies can create partnerships" ON public.partnerships
  WITH CHECK (
    lead_org_id IN (SELECT public.current_user_org_ids())
    AND (
      vendor_org_id IS NULL
      OR public.org_has_member_with_email(vendor_org_id, partner_email)
    )
  );

DO $post$
DECLARE
  v_n bigint;
BEGIN
  SELECT count(*) INTO v_n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
   WHERE c.relnamespace = 'public'::regnamespace AND t.tgname::text = c.relname::text || '_write_guard'
     AND c.relname IN ('project_assignments', 'project_documents', 'project_messages', 'assignment_agreements',
                       'onboarding_packages', 'partner_status_updates', 'partner_rfp_response_versions',
                       'partner_access_requests');
  IF v_n <> 0 THEN
    RAISE EXCEPTION '122 down stopped: % guard trigger(s) are still there. Nothing was committed.', v_n USING ERRCODE = 'LG122';
  END IF;
  SELECT count(*) INTO v_n FROM pg_policies WHERE schemaname = 'public';
  IF v_n <> 161 THEN
    RAISE EXCEPTION '122 down stopped: % public policies, not 161. Nothing was committed.', v_n USING ERRCODE = 'LG122';
  END IF;
  RAISE NOTICE '122 DOWN DONE: eight write guards removed; three policies re-created; four restored to 079 and 087; % public policies.', v_n;
END
$post$;

COMMIT;
