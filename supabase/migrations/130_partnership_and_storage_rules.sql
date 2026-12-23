-- =====================================================================
-- 130. PARTNERSHIPS NEED A PAID LEAD AGENCY, PHOTOS ARE NOT LISTED, SIGN-UP CODE IS NOT CALLABLE.
--
-- AUTHORED 2026-12-23 on fix/security-urgent (unattended run). NOT APPLIED. Run only against a local copy
-- of the live structure, never against the live database. OWNER-RUN, in the Supabase SQL Editor.
--
-- ORDER. Works before or after 129: it reads nothing of 129 and no total. It checks the rules it names.
--
-- WHAT IT DOES
--   A. PARTNERSHIPS. The rule "Agencies can create partnerships" (INSERT) now asks for the PAID lead agency
--      the person is working as (current_user_entitled_lead_org_ids(), migration 118), as every route
--      already does. Before, any company the person belongs to was enough. The other two conditions stay
--      word for word: a named vendor must have a member with the invited address, and is not the agency
--      itself. Reading, accepting, claiming and changing a partnership are not touched.
--   B. PHOTOS. The storage rule "Avatar images are publicly accessible" let anyone list every file in the
--      "avatars" bucket. It is replaced by "People can list their own avatar files": a signed-in person,
--      their own folder only. That much is needed, because the app uploads with "replace if it exists",
--      which reads the row. A photo opens by its public address without any rule, because the bucket is
--      public. Uploading, replacing and deleting keep their own rules, which this file does not touch.
--   C. SIGN-UP. handle_new_user() runs only from its trigger on auth.users, and a trigger needs nobody's
--      right to call it. That right is taken from everyone, the server included.
--   No row is changed.
--
-- THE PRE-FLIGHT (LG130, fail-closed, inside the transaction; nothing is written when it refuses):
--   * the trusted path; the three helper functions are in place; row level security is on;
--   * "Agencies can create partnerships" is exactly the rule of today, or exactly 130's, and no other rule
--     lets a signed-in person insert a partnership;
--   * handle_new_user() has its trigger on auth.users, enabled;
--   * if the photo rule is there, it is exactly the one described above, the bucket is public, and no other
--     rule would still list the bucket.
--   FILE STORAGE MAY BE MISSING. If there is no file storage, or neither rule is there (a staging copy),
--   part B is left alone and the NOTICE says so. That is not a failure.
--
-- IDEMPOTENCY. A second run changes nothing. The NOTICE says, for each part, applied or already applied.
--
-- DOWN: 130_partnership_and_storage_rules_down.sql.
--
-- WHO NOTICES. One case only: a person who belongs to several companies and awards a bid of a company they
-- are not working as at that moment, when no partnership with that vendor exists yet. They switch company
-- and award again.
--
-- =====================================================================
-- STOP-GATE. EVERY ONE OF THESE MUST BE TRUE BEFORE YOU PASTE THIS FILE.
-- =====================================================================
--   [ ] Migration 118 is applied. The pre-flight enforces it.
--   [ ] P1 and P2 below answer as EXPECTED. Keep the answer of P2: it is the only copy of those rules.
--   [ ] The pre-apply test's first line starts with "SAFE TO APPLY 130".
--
-- =====================================================================
-- APPLY SEQUENCE. No code depends on this file: before or after the release of the branch is the same.
-- =====================================================================
--   1. Run P1 and P2; record the answers.
--   2. Paste supabase/migrations/130_preapply_test.sql and run it ONCE. The result is a red error box;
--      its first line must start with "SAFE TO APPLY 130".
--   3. DRY RUN: replace the final COMMIT statement with ROLLBACK and run the file. P1 must answer as in 1.
--   4. Restore the COMMIT statement and run the file for real.
--   5. Run V1 to V3. Each must return EXACTLY the EXPECTED values.
--   6. Update the migrations table in LIGAMENT_CONTEXT.md.
--   Rollback: supabase/migrations/130_partnership_and_storage_rules_down.sql.
--
-- =====================================================================
-- PRE-FLIGHT CAPTURE. READ-ONLY.
-- =====================================================================
--
-- P1. TODAY'S STATE. EXPECTED: f, t.
--   SELECT (SELECT with_check LIKE '%current_user_entitled_lead_org_ids%' FROM pg_policies
--            WHERE schemaname = 'public' AND tablename = 'partnerships' AND policyname = 'Agencies can create partnerships'),
--          has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE');
--
-- P2. EVERY STORAGE RULE, IN FULL. EXPECTED on production: one row "Avatar images are publicly accessible",
--     SELECT, {public}, (bucket_id = 'avatars'::text), and the rules for uploading. Read the others too: each
--     should name the person's own folder. This file does not change them.
--   SELECT policyname, cmd, permissive, roles, qual, with_check FROM pg_policies
--    WHERE schemaname = 'storage' AND tablename = 'objects' ORDER BY policyname;
--
-- =====================================================================
-- VERIFICATION. RUN AFTER THE REAL COMMIT.
-- =====================================================================
--
-- V1. EXPECTED: t, f.   (P1's query again.)
--
-- V2. NOBODY CALLS THE SIGN-UP FUNCTION. EXPECTED: f, f, f.
--   SELECT has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE'),
--          has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE'),
--          has_function_privilege('service_role', 'public.handle_new_user()', 'EXECUTE');
--
-- V3. THE LISTING RULE. EXPECTED on production: one row, "People can list their own avatar files", {authenticated}.
--   SELECT policyname, roles FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd = 'SELECT';
--
-- Requires PostgreSQL 14+.

BEGIN;
-- >>> 130 BODY START
-- ---------------------------------------------------------------------
-- 0. FAIL-CLOSED PRE-FLIGHT, INSIDE THE TRANSACTION. Nothing is written before it.
-- ---------------------------------------------------------------------
DO $preflight$
DECLARE
  -- The rule on partnerships as the database prints it, without spaces or "public.".
  c_old   CONSTANT text := '((lead_org_idIN(SELECTcurrent_user_org_ids()AScurrent_user_org_ids))AND((vendor_org_idISNULL)ORorg_has_member_with_email(vendor_org_id,partner_email))AND((vendor_org_idISNULL)OR(vendor_org_id<>lead_org_id)))';
  c_new   CONSTANT text := replace(c_old, 'current_user_org_ids', 'current_user_entitled_lead_org_ids');
  c_list  CONSTANT text := 'Avatar images are publicly accessible';
  c_own   CONSTANT text := 'People can list their own avatar files';
  v_check text;
  v_part  text;
  v_text  text;
  v_old   boolean := false;
  v_own   boolean := false;
  v_store text;
  v_public boolean;
BEGIN
  -- 118's trusted path. Never weaken a guard to make this pass.
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '130 refuses to run: it must run with no end-user session (the SQL Editor role). auth.uid() is %, current_user is %.', auth.uid(), current_user
      USING ERRCODE = 'LG130';
  END IF;

  IF to_regprocedure('public.current_user_org_ids()') IS NULL
     OR to_regprocedure('public.org_has_member_with_email(uuid, text)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.current_user_entitled_lead_org_ids()') AND p.prosecdef
                     AND p.prosrc LIKE '%is_paid IS TRUE%' AND p.prosrc LIKE '%is_lead_agency IS TRUE%') THEN
    RAISE EXCEPTION '130 refuses to run: current_user_org_ids() (079), org_has_member_with_email() or current_user_entitled_lead_org_ids() (118) is missing or not as written.'
      USING ERRCODE = 'LG130';
  END IF;

  -- A. The rule on partnerships.
  IF NOT coalesce((SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass('public.partnerships')), false) THEN
    RAISE EXCEPTION '130 refuses to run: row level security is off on partnerships.' USING ERRCODE = 'LG130';
  END IF;
  SELECT replace(regexp_replace(with_check, '\s', '', 'g'), 'public.', '') INTO v_check FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'partnerships' AND policyname = 'Agencies can create partnerships'
     AND cmd = 'INSERT' AND permissive = 'PERMISSIVE' AND roles = ARRAY['authenticated']::name[];
  v_part := CASE v_check WHEN c_old THEN 'APPLIED' WHEN c_new THEN 'already applied' END;
  IF v_part IS NULL THEN
    RAISE EXCEPTION '130 refuses to run: the rule "Agencies can create partnerships" is not the one it was written for: %.', coalesce(v_check, 'no such rule')
      USING ERRCODE = 'LG130';
  END IF;
  SELECT string_agg(policyname::text, '; ') INTO v_text FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'partnerships' AND cmd IN ('INSERT', 'ALL') AND permissive = 'PERMISSIVE'
     AND policyname <> 'Agencies can create partnerships';
  IF v_text IS NOT NULL THEN
    RAISE EXCEPTION '130 refuses to run: another rule also lets partnerships be inserted: %. Read it first.', v_text USING ERRCODE = 'LG130';
  END IF;

  -- C. The sign-up function and its trigger.
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = 'auth.users'::regclass AND NOT t.tgisinternal AND t.tgenabled::text = 'O'
                    AND t.tgfoid = to_regprocedure('public.handle_new_user()')
                    AND (t.tgtype & 1) = 1 AND (t.tgtype & 2) = 0 AND (t.tgtype & 4) = 4) THEN
    RAISE EXCEPTION '130 refuses to run: handle_new_user() is not run by an enabled trigger after an insert into auth.users.' USING ERRCODE = 'LG130';
  END IF;

  -- B. File storage, when there is any.
  IF to_regclass('storage.objects') IS NULL OR to_regclass('storage.buckets') IS NULL THEN
    v_store := 'not here (no file storage on this database)';
  ELSE
    SELECT count(*) FILTER (WHERE policyname = c_list) = 1, count(*) FILTER (WHERE policyname = c_own) = 1 INTO v_old, v_own
      FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects';
    IF v_old AND v_own THEN
      RAISE EXCEPTION '130 refuses to run: both the old and the new photo rule are here. Read the storage rules first.' USING ERRCODE = 'LG130';
    END IF;
    IF NOT v_old AND NOT v_own THEN
      v_store := 'not here (the rule "' || c_list || '" is not on this database)';
    ELSE
      v_store := CASE WHEN v_own THEN 'already applied' ELSE 'APPLIED' END;
      IF NOT coalesce((SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'storage.objects'::regclass), false) THEN
        RAISE EXCEPTION '130 refuses to run: row level security is off on storage.objects.' USING ERRCODE = 'LG130';
      END IF;
      IF v_old THEN
        SELECT format('%s, %s, to %s, using %s', permissive, cmd, array_to_string(roles, ','), regexp_replace(coalesce(qual, 'nothing'), '\s', '', 'g'))
          INTO v_text FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = c_list;
        IF v_text IS DISTINCT FROM 'PERMISSIVE, SELECT, to public, using (bucket_id=''avatars''::text)' THEN
          RAISE EXCEPTION '130 refuses to run: the rule "%" is not the one it was written for: %.', c_list, v_text USING ERRCODE = 'LG130';
        END IF;
      END IF;
      -- Another rule that lists the bucket would leave the door open. One that names another bucket is fine.
      SELECT string_agg(format('%s (%s, using %s)', policyname, cmd, coalesce(qual, 'nothing')), '; ') INTO v_text FROM pg_policies
       WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd IN ('SELECT', 'ALL') AND permissive = 'PERMISSIVE'
         AND policyname NOT IN (c_list, c_own)
         AND (coalesce(qual, '') LIKE '%avatars%' OR coalesce(qual, '') NOT LIKE '%bucket_id = %');
      IF v_text IS NOT NULL THEN
        RAISE EXCEPTION '130 refuses to run: another storage rule also lists files of the avatars bucket: %. Read it first.', v_text USING ERRCODE = 'LG130';
      END IF;
      -- Photos open without a rule only while the bucket is public.
      SELECT b.public INTO v_public FROM storage.buckets b WHERE b.id = 'avatars';
      IF v_public IS FALSE THEN
        RAISE EXCEPTION '130 refuses to run: the avatars bucket is not public, so photos would stop opening.' USING ERRCODE = 'LG130';
      END IF;
    END IF;
  END IF;

  PERFORM set_config('ligament.m130_part', v_part, true);
  PERFORM set_config('ligament.m130_store', v_store, true);
  PERFORM set_config('ligament.m130_policies', (SELECT count(*) FROM pg_policies)::text, true);
END
$preflight$;

-- ---------------------------------------------------------------------
-- 1. A. ONLY A PAID LEAD AGENCY CREATES A PARTNERSHIP.
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "Agencies can create partnerships" ON public.partnerships;
CREATE POLICY "Agencies can create partnerships"
  ON public.partnerships AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    lead_org_id IN (SELECT public.current_user_entitled_lead_org_ids())
    AND (vendor_org_id IS NULL OR public.org_has_member_with_email(vendor_org_id, partner_email))
    AND (vendor_org_id IS NULL OR vendor_org_id <> lead_org_id)
  );

-- ---------------------------------------------------------------------
-- 2. B. A PERSON LISTS ONLY THEIR OWN PHOTOS. Files are stored as {user id}/{time}.{ending}.
-- ---------------------------------------------------------------------
DO $storage$
BEGIN
  IF current_setting('ligament.m130_store', true) = 'APPLIED' THEN
    DROP POLICY "Avatar images are publicly accessible" ON storage.objects;
    CREATE POLICY "People can list their own avatar files"
      ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
      USING (bucket_id = 'avatars' AND split_part(name, '/', 1) = (SELECT auth.uid())::text);
  END IF;
END
$storage$;

-- ---------------------------------------------------------------------
-- 3. C. NOBODY CALLS THE SIGN-UP FUNCTION. Its trigger still runs it.
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. POST-CHECK. Nothing is committed unless all of it holds.
-- ---------------------------------------------------------------------
DO $post$
DECLARE
  v_store text := current_setting('ligament.m130_store', true);
  v_after bigint;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies;
  IF v_after IS DISTINCT FROM current_setting('ligament.m130_policies', true)::bigint THEN
    RAISE EXCEPTION '130 stopped: % rules before, % after. The number must not change. Nothing was committed.', current_setting('ligament.m130_policies', true), v_after
      USING ERRCODE = 'LG130';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partnerships'
                  AND policyname = 'Agencies can create partnerships' AND cmd = 'INSERT' AND roles = ARRAY['authenticated']::name[]
                  AND with_check LIKE '%current_user_entitled_lead_org_ids()%' AND with_check NOT LIKE '%current_user_org_ids()%'
                  AND with_check LIKE '%org_has_member_with_email(vendor_org_id, partner_email)%' AND with_check LIKE '%vendor_org_id <> lead_org_id%') THEN
    RAISE EXCEPTION '130 stopped: the rule on partnerships is not as this file wrote it. Nothing was committed.' USING ERRCODE = 'LG130';
  END IF;

  IF v_store NOT LIKE 'not here%' AND (
       EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Avatar images are publicly accessible')
       OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                       AND policyname = 'People can list their own avatar files' AND cmd = 'SELECT' AND roles = ARRAY['authenticated']::name[]
                       AND qual LIKE '%avatars%' AND qual LIKE '%split_part(name, ''/''::text, 1)%' AND qual LIKE '%auth.uid()%')) THEN
    RAISE EXCEPTION '130 stopped: the photo rule is not as this file wrote it. Nothing was committed.' USING ERRCODE = 'LG130';
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r WHERE has_function_privilege(r, 'public.handle_new_user()', 'EXECUTE'))
     OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                 WHERE p.oid = 'public.handle_new_user()'::regprocedure AND a.grantee = 0) THEN
    RAISE EXCEPTION '130 stopped: somebody can still call handle_new_user(). Nothing was committed.' USING ERRCODE = 'LG130';
  END IF;

  RAISE NOTICE '130. Partnerships need a paid lead agency: %. Photo listing: %. handle_new_user() callable by nobody: done.',
    current_setting('ligament.m130_part', true), v_store;
END
$post$;
-- <<< 130 BODY END
COMMIT;
