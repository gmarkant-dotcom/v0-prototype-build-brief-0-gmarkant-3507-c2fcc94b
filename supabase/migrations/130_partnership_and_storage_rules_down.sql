-- =====================================================================
-- 130 DOWN. Puts the three rules back as they were before 130.
--
-- AUTHORED 2026-12-23 on fix/security-urgent. NOT RUN on the live database. OWNER-RUN, in the Supabase SQL
-- Editor. No row is changed or lost.
--
-- IT REOPENS THREE DOORS. A company that has not paid can again create a partnership directly in the
-- database, anyone can again list every file in the avatars bucket, and handle_new_user() can again be
-- called. Use it only if 130 itself breaks something. If only one part has to go back, run that part's
-- statements alone, inside one transaction.
--
-- VERIFICATION AFTER IT RUNS: P1 of 130 answers f, t.

BEGIN;
DO $preflight$
DECLARE
  v_store boolean := false;
BEGIN
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '130 down refuses to run: it must run with no end-user session (the SQL Editor role).' USING ERRCODE = 'LG130';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partnerships'
                  AND policyname = 'Agencies can create partnerships' AND cmd = 'INSERT'
                  AND with_check LIKE '%current_user_entitled_lead_org_ids()%') THEN
    RAISE EXCEPTION '130 down refuses to run: 130 is not applied here.' USING ERRCODE = 'LG130';
  END IF;
  IF to_regclass('storage.objects') IS NOT NULL THEN
    SELECT count(*) FILTER (WHERE policyname = 'People can list their own avatar files') = 1
           AND count(*) FILTER (WHERE policyname = 'Avatar images are publicly accessible') = 0
      INTO v_store FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects';
  END IF;
  PERFORM set_config('ligament.m130_store', CASE WHEN v_store THEN 'swap' ELSE 'none' END, true);
  PERFORM set_config('ligament.m130_policies', (SELECT count(*) FROM pg_policies)::text, true);
END
$preflight$;

-- A.
DROP POLICY "Agencies can create partnerships" ON public.partnerships;
CREATE POLICY "Agencies can create partnerships"
  ON public.partnerships AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    lead_org_id IN (SELECT public.current_user_org_ids())
    AND (vendor_org_id IS NULL OR public.org_has_member_with_email(vendor_org_id, partner_email))
    AND (vendor_org_id IS NULL OR vendor_org_id <> lead_org_id)
  );

-- B. Only where 130 put its own rule.
DO $storage$
BEGIN
  IF current_setting('ligament.m130_store', true) = 'swap' THEN
    DROP POLICY "People can list their own avatar files" ON storage.objects;
    CREATE POLICY "Avatar images are publicly accessible"
      ON storage.objects AS PERMISSIVE FOR SELECT TO public
      USING (bucket_id = 'avatars');
  END IF;
END
$storage$;

-- C.
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO PUBLIC, anon, authenticated, service_role;

DO $post$
DECLARE
  v_after bigint;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies;
  IF v_after IS DISTINCT FROM current_setting('ligament.m130_policies', true)::bigint THEN
    RAISE EXCEPTION '130 down stopped: the number of rules changed. Nothing was committed.' USING ERRCODE = 'LG130';
  END IF;
  RAISE NOTICE '130 REMOVED. Photo rule: %.', CASE current_setting('ligament.m130_store', true) WHEN 'swap' THEN 'put back' ELSE 'not here, left alone' END;
END
$post$;
COMMIT;
