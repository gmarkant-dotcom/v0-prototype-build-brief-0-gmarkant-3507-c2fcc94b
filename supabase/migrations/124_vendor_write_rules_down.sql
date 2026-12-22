-- =====================================================================
-- 124 DOWN. Removes the two write guards, re-creates the four policies 124 dropped and restores the four
-- it altered, exactly as the baseline, 079 and 080 wrote them.
--
-- AUTHORED 2026-12-22 on feat/124-write-rules. RUN ONLY LOCALLY. OWNER-RUN, in the Supabase SQL Editor.
--
-- READ THIS FIRST. Running it REOPENS every finding 124 closes: a vendor can again post a feed entry about
-- another company's RFP or bid, with any date and any text; can post an accepted line for an invitation it
-- never accepted; anyone whose email is on an invitation request can rewrite who asked; an organization can
-- vouch for itself; and an agency can attach a payment milestone or an onboarding deployment to a vendor of
-- another agency. No row is written. The public policy count goes UP BY FOUR.
--
-- ORDER. Run this BEFORE the 126 and 122 down files. The feed guard calls vendor_awarded_projects(), which
-- 126's down file removes; 126's down file does not check for 124, so the order is yours to keep. 125 and
-- 127 do not matter here.
--
-- VERIFICATION AFTER IT RUNS:
--   SELECT to_regprocedure('public.milestone_events_write_guard()'), to_regprocedure('public.invitation_requests_write_guard()');
--     EXPECTED: null, null.
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'public';     EXPECTED: the count before, plus 4.
--
-- BEGIN is at line 25 and COMMIT is at line 116.
-- =====================================================================

BEGIN;

DO $preflight$
BEGIN
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '124 down refuses to run: it must run with no end-user session (the SQL Editor role).'
      USING ERRCODE = 'LG124';
  END IF;
  IF to_regprocedure('public.milestone_events_write_guard()') IS NULL THEN
    RAISE EXCEPTION '124 down refuses to run: 124 is not applied (milestone_events_write_guard() is missing).' USING ERRCODE = 'LG124';
  END IF;
  PERFORM set_config('ligament.m124_policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')::text, true);
END
$preflight$;

DROP TRIGGER IF EXISTS milestone_events_write_guard    ON public.milestone_events;
DROP TRIGGER IF EXISTS invitation_requests_write_guard ON public.invitation_requests;
DROP FUNCTION IF EXISTS public.milestone_events_write_guard();
DROP FUNCTION IF EXISTS public.invitation_requests_write_guard();

-- docs/schema-baseline-2026-08-13.sql, the two email-keyed policies.
CREATE POLICY "Agencies can view requests to their email"
  ON public.invitation_requests
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((agency_email = ( SELECT profiles.email
    FROM profiles
    WHERE (profiles.id = auth.uid()))));

CREATE POLICY "Agencies can update requests to their email"
  ON public.invitation_requests
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((agency_email = ( SELECT profiles.email
    FROM profiles
    WHERE (profiles.id = auth.uid()))));

-- 079:1139-1151, verbatim.
CREATE POLICY "Partners can view their received invitations"
  ON public.agency_partner_invitations AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    vendor_org_id IN (SELECT public.current_user_org_ids())
    OR partner_email = (SELECT pr.email FROM public.profiles pr WHERE pr.id = auth.uid())
  );

CREATE POLICY "Partners can update received invitations"
  ON public.agency_partner_invitations AS PERMISSIVE FOR UPDATE TO authenticated
  USING (
    vendor_org_id IN (SELECT public.current_user_org_ids())
    OR partner_email = (SELECT pr.email FROM public.profiles pr WHERE pr.id = auth.uid())
  );

-- 080:377-381, verbatim.
ALTER POLICY "Members insert own company milestone events" ON public.milestone_events
  WITH CHECK (
    actor_side = 'agency'
    AND org_id IN (SELECT public.current_user_org_ids())
    AND (actor_id IS NULL OR actor_id = auth.uid())
  );

-- 079:1457, verbatim.
ALTER POLICY "Agencies can vouch" ON public.partner_vouches
  WITH CHECK (lead_org_id IN (SELECT public.current_user_org_ids()));

-- 079:1510-1512, verbatim.
ALTER POLICY "Agency can manage payment milestones" ON public.payment_milestones
  WITH CHECK (project_id IN (
    SELECT pr.id FROM public.projects pr
    WHERE pr.org_id IN (SELECT public.current_user_org_ids())));

-- 079:1267-1269, verbatim.
ALTER POLICY "Agencies manage onboarding deployments for own projects" ON public.onboarding_deployments
  WITH CHECK (project_id IN (
    SELECT pr.id FROM public.projects pr
    WHERE pr.org_id IN (SELECT public.current_user_org_ids())));

DO $post$
DECLARE
  v_before bigint := current_setting('ligament.m124_policies', true)::bigint;
  v_n      bigint;
BEGIN
  SELECT count(*) INTO v_n FROM pg_policies WHERE schemaname = 'public';
  IF v_n IS DISTINCT FROM v_before + 4 THEN
    RAISE EXCEPTION '124 down stopped: % public policies, not %. Nothing was committed.', v_n, v_before + 4 USING ERRCODE = 'LG124';
  END IF;
  RAISE NOTICE '124 DOWN DONE: two write guards removed; four policies re-created; four restored; public policies % before, % after.', v_before, v_n;
END
$post$;

COMMIT;
