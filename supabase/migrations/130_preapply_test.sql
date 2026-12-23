-- =====================================================================
-- 130 PRE-APPLY TEST. ONE PASTE. APPLIES 130, READS AND WRITES, THEN ROLLS BACK.
--
-- AUTHORED 2026-12-23 on fix/security-urgent (unattended run). Run against a local copy of the live
-- structure with fictional rows, never against the live database. OWNER-RUN, in the Supabase SQL Editor.
--
-- The migration code inside the $m130$ string is 130_partnership_and_storage_rules.sql from the line
-- "-- >>> 130 BODY START" to the line "-- <<< 130 BODY END" inclusive, byte for byte. If you edit the
-- migration, re-copy the marked block here.
--
-- HOW TO READ THE RESULT. It ALWAYS ends in a red error box: that is the rollback. Read the first line.
--   SAFE TO APPLY 130 ...   every assertion passed. If file storage or its rule is not on this database,
--                           the same line says so: those assertions were not needed.
--   DO NOT APPLY 130 ...    read the FAIL rows.
--   130 ITSELF RAISED ...   the migration refused or failed. Nothing else was judged; the box holds the
--                           database's own error.
--   There is no "inconclusive" answer. Anything the test cannot do is a FAIL.
--
-- WHAT IT NEEDS FROM THE LIVE DATABASE: nothing. It signs up seven people of its own, addresses ending in
-- "lg130.invalid", through the real sign-up trigger, and makes its own companies, partnerships and photo
-- rows. No live name, address or file name is read into the result, and all of it is rolled back.
--
-- It runs every scenario BEFORE and AFTER 130, each in its own savepoint. Where the rules for replacing and
-- deleting photos are not known in advance (they are not in the repository), both answers are accepted
-- before 130, and after 130 the person's own photos must answer exactly as before.
--
-- WHAT 130 MUST SHOW
--   A  a partnership is created only by the paid lead agency the person works as; the vendor's side is as before.
--   B  a person lists their own photos and nobody else's; uploading, replacing and deleting are as before.
--   C  nobody calls the sign-up function; signing up still makes the person, the company and the membership.
--   S  no other rule, right or function changed.
-- =====================================================================

DO $test$
DECLARE
  c_expected CONSTANT integer := 46;
  v_body     CONSTANT text := $m130$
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
$m130$;
  v_me text := current_user;

  -- The people, by the number at the end of their id. 01 works at A. 02 belongs to A and B and works as B.
  -- 03 is the vendor. 04 works at the company that has not paid. 05 works at a paid company that is not a
  -- lead agency. 06 is a second vendor, invited by address only.
  u CONSTANT text := '13000000-0000-4000-8000-0000000000';

  -- A partnership from {lead} to the vendor's company, naming the vendor's own address.
  q_in  CONSTANT text := $q$INSERT INTO public.partnerships (id, lead_org_id, vendor_org_id, partner_email, status) VALUES ('{99}', '%s', %s, '%s', 'pending')$q$;
  q_got CONSTANT text := $q$SELECT count(*)::text FROM public.partnerships WHERE id = '{99}'$q$;
  q_tax CONSTANT text := $q$SELECT coalesce((SELECT legal_ein FROM public.profiles WHERE id = '{03}'), 'nothing')$q$;
  q_ls  CONSTANT text := $q$SELECT coalesce(string_agg(split_part(name, '/', 2), ',' ORDER BY name COLLATE "C"), 'nothing') FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '13000000-%'$q$;
  q_up  CONSTANT text := $q$INSERT INTO storage.objects (bucket_id, name, owner, metadata) VALUES ('avatars', '%s', '{03}', '{"v": 1}') ON CONFLICT (bucket_id, name) DO UPDATE SET metadata = '{"v": 2}' RETURNING id$q$;
  q_obj CONSTANT text := $q$SELECT coalesce((SELECT metadata ->> 'v' FROM storage.objects WHERE bucket_id = 'avatars' AND name = '%s'), 'none')$q$;
  q_new CONSTANT text := $q$SELECT (SELECT count(*) FROM public.profiles WHERE id = '{09}' AND email = 'nine@lg130.invalid' AND role = 'partner') || ' ' ||
                                   (SELECT count(*) FROM public.org_members m JOIN public.organizations o ON o.id = m.org_id WHERE m.user_id = '{09}' AND m.role = 'owner' AND o.name = 'LG130 Nine' AND o.is_vendor)$q$;
  q_sign CONSTANT text := $q$INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('{09}', 'nine@lg130.invalid', '{"role": "partner", "company_name": "LG130 Nine"}')$q$;

  -- code, what, who, setup (owner), action (the person), read back, before, after.
  -- 'SAME' as the after value means: exactly as before, whatever that was.
  sc     text[][];
  r_cls  text[];
  v_n int; v_i int; v_k int; v_phase int; v_sql text; v_res text; v_stage text; v_cls text; v_exp text;
  v_actor text; v_role text;
  v_store boolean; v_store_why text; v_signer text;

  -- Everything 130 must not change. Counted over every schema it could touch.
  c_pol CONSTANT text := $q$SELECT md5(string_agg(schemaname || '|' || tablename || '|' || policyname || '|' || permissive || '|' || cmd || '|' || array_to_string(roles, ',') || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''), E'\n' ORDER BY schemaname, tablename, policyname))
     FROM pg_policies WHERE policyname <> ALL (ARRAY['Agencies can create partnerships', 'Avatar images are publicly accessible', 'People can list their own avatar files'])$q$;
  c_fun CONSTANT text := $q$SELECT md5(string_agg(p.oid::regprocedure::text || ':' || p.prosecdef || ':' || md5(p.prosrc) || ':' || coalesce(array_to_string(p.proconfig, ','), '') || ':' ||
            CASE WHEN p.proname = 'handle_new_user' THEN '' ELSE coalesce(p.proacl::text, '') END, E'\n' ORDER BY p.oid::regprocedure::text))
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace$q$;
  c_tab CONSTANT text := $q$SELECT md5(string_agg(c.oid::regclass::text || ':' || coalesce(c.relacl::text, '') || ':' || c.relrowsecurity, E'\n' ORDER BY c.oid::regclass::text)) ||
            (SELECT md5(string_agg(pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text, E'\n' ORDER BY pg_get_triggerdef(t.oid))) FROM pg_trigger t WHERE NOT t.tgisinternal)
     FROM pg_class c WHERE c.relkind IN ('r', 'v', 'm', 'p') AND c.relnamespace::regnamespace::text IN ('public', 'storage')$q$;
  v_pol text[] := '{}'; v_fun text[] := '{}'; v_tab text[] := '{}'; v_cnt bigint[] := '{}'; v_one text; v_big bigint;

  v_state text; v_msg text; v_detail text; v_hint text; v_ctx text;
  v_pass integer := 0; v_fail integer := 0; v_skip integer := 0; v_ran integer := 0;
  v_lines text := ''; v_ba text := ''; v_st text; v_note text; v_head text;
  s_id text[]; s_ok boolean[];
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partnerships' AND policyname = 'Agencies can create partnerships'
              AND with_check LIKE '%current_user_entitled_lead_org_ids()%') THEN
    RAISE EXCEPTION E'130 IS ALREADY APPLIED. This test is for a database without it. Nothing was tested.' USING ERRCODE = 'LG130';
  END IF;

  ---------------------------------------------------------------------
  -- THE TEST'S OWN ROWS. Six people sign up; the trigger makes a company for each. Those six companies then
  -- get fixed ids by being replaced with companies the scenarios can name:
  --   11 A, 12 B: paid lead agencies. 13 V, 16 W: vendors. 14 F: a lead agency that has not paid.
  --   15 P: paid, but not a lead agency.
  ---------------------------------------------------------------------
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  SELECT (u || w.n)::uuid, 'person' || w.n || '@lg130.invalid', jsonb_build_object('role', w.r, 'company_name', 'LG130 ' || w.n)
    FROM (VALUES ('01', 'agency'), ('02', 'agency'), ('03', 'partner'), ('04', 'agency'), ('05', 'partner'), ('06', 'partner')) AS w(n, r);
  INSERT INTO public.organizations (id, name, is_lead_agency, is_vendor, is_paid)
  SELECT (u || w.n)::uuid, 'LG130', w.lead, NOT w.lead, w.paid
    FROM (VALUES ('11', true, true), ('12', true, true), ('13', false, false), ('14', true, false), ('15', false, true), ('16', false, false)) AS w(n, lead, paid);
  DELETE FROM public.org_members WHERE user_id::text LIKE '13000000-0000-4000-8000-%';
  INSERT INTO public.org_members (org_id, user_id, role)
  SELECT (u || w.o)::uuid, (u || w.p)::uuid, 'owner'
    FROM (VALUES ('11', '01'), ('11', '02'), ('12', '02'), ('13', '03'), ('14', '04'), ('15', '05'), ('16', '06')) AS w(o, p);
  UPDATE public.profiles SET active_org_id = (u || w.o)::uuid, legal_ein = 'LG130-TAX'
    FROM (VALUES ('01', '11'), ('02', '12'), ('03', '13'), ('04', '14'), ('05', '15'), ('06', '16')) AS w(p, o) WHERE id = (u || w.p)::uuid;
  -- 21: A invited W's address, unclaimed. 22: B and V, waiting for V. 23: F and W, from when F was paid.
  INSERT INTO public.partnerships (id, lead_org_id, vendor_org_id, partner_email, status) VALUES
    ((u || '21')::uuid, (u || '11')::uuid, NULL, 'person06@lg130.invalid', 'pending'),
    ((u || '22')::uuid, (u || '12')::uuid, (u || '13')::uuid, 'person03@lg130.invalid', 'pending'),
    ((u || '23')::uuid, (u || '14')::uuid, (u || '16')::uuid, 'person06@lg130.invalid', 'active');

  -- File storage: judged only where the photo rule is. The rest of 130 is judged everywhere.
  v_store := false;
  v_store_why := 'there is no file storage on this database';
  IF to_regclass('storage.objects') IS NOT NULL AND to_regclass('storage.buckets') IS NOT NULL THEN
    v_store := EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Avatar images are publicly accessible');
    v_store_why := 'the photo listing rule is not on this database';
  END IF;
  IF v_store THEN
    -- The platform refuses direct deletes from this table unless it is told they are meant.
    PERFORM set_config('storage.allow_delete_query', 'true', true);
    INSERT INTO storage.buckets (id, name, public) VALUES ('avatars', 'avatars', true) ON CONFLICT (id) DO NOTHING;
    INSERT INTO storage.objects (bucket_id, name, owner, metadata) VALUES
      ('avatars', u || '01/one.png', (u || '01')::uuid, '{"v": 1}'),
      ('avatars', u || '03/mine.png', (u || '03')::uuid, '{"v": 1}'),
      ('avatars', u || '06/six.png', (u || '06')::uuid, '{"v": 1}');
  END IF;

  -- Signing up is tried as the account service itself where this session may act as it.
  v_signer := v_me;
  BEGIN
    IF to_regrole('supabase_auth_admin') IS NOT NULL THEN
      SET LOCAL ROLE supabase_auth_admin;
      v_signer := 'supabase_auth_admin';
      EXECUTE format('SET LOCAL ROLE %I', v_me);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_signer := v_me;
  END;

  sc := ARRAY[
    -- A. Partnerships.
    ARRAY['A1',  'paid lead agency invites a vendor company', '01', '', format(q_in, '{11}', '''{13}''', 'person03@lg130.invalid'), q_got, 'OK:1', 'OK:1'],
    ARRAY['A2',  'paid lead agency invites an address only', '01', '', format(q_in, '{11}', 'NULL', 'new@lg130.invalid'), q_got, 'OK:1', 'OK:1'],
    ARRAY['A3',  'the address is not the vendor company''s', '01', '', format(q_in, '{11}', '''{13}''', 'person06@lg130.invalid'), q_got, 'E:42501', 'E:42501'],
    ARRAY['A4',  'the agency names itself as the vendor', '01', '', format(q_in, '{11}', '''{11}''', 'person01@lg130.invalid'), q_got, 'E:42501', 'E:42501'],
    ARRAY['A5',  'in another agency''s name', '01', '', format(q_in, '{12}', '''{13}''', 'person03@lg130.invalid'), q_got, 'E:42501', 'E:42501'],
    ARRAY['A6',  'a company that has not paid', '04', '', format(q_in, '{14}', '''{13}''', 'person03@lg130.invalid'), q_got, 'OK:1', 'E:42501'],
    ARRAY['A7',  'the same, an address only', '04', '', format(q_in, '{14}', 'NULL', 'new@lg130.invalid'), q_got, 'OK:1', 'E:42501'],
    ARRAY['A8',  'paid, but not a lead agency', '05', '', format(q_in, '{15}', '''{13}''', 'person03@lg130.invalid'), q_got, 'OK:1', 'E:42501'],
    ARRAY['A9',  'a vendor company', '03', '', format(q_in, '{13}', '''{16}''', 'person06@lg130.invalid'), q_got, 'OK:1', 'E:42501'],
    ARRAY['A10', 'a member of A and B, working as B, for B', '02', '', format(q_in, '{12}', '''{16}''', 'person06@lg130.invalid'), q_got, 'OK:1', 'OK:1'],
    ARRAY['A11', 'the same person for A, not working as it', '02', '', format(q_in, '{11}', '''{16}''', 'person06@lg130.invalid'), q_got, 'OK:1', 'E:42501'],
    ARRAY['A12', 'not signed in', 'anon', '', format(q_in, '{14}', '''{13}''', 'person03@lg130.invalid'), q_got, 'E:42501', 'E:42501'],
    ARRAY['A13', 'the server', 'svc', '', format(q_in, '{14}', '''{13}''', 'person03@lg130.invalid'), q_got, 'OK:1', 'OK:1'],
    ARRAY['A14', 'the unpaid company reads the vendor''s tax number', '04', '', '', q_tax, 'OK:nothing', 'OK:nothing'],
    ARRAY['A19', 'the same, after inserting a partnership first', '04', '', format(q_in, '{14}', '''{13}''', 'person03@lg130.invalid') || '; SELECT set_config(''lg130.tax'', (' || q_tax || '), true)', $q$SELECT current_setting('lg130.tax')$q$, 'OK:LG130-TAX', 'E:42501'],
    ARRAY['A15','the server attaches an invited vendor''s company', 'svc', '', $q$UPDATE public.partnerships SET vendor_org_id = '{16}' WHERE id = '{21}'$q$, $q$SELECT right(vendor_org_id::text, 2) FROM public.partnerships WHERE id = '{21}'$q$, 'OK:16', 'OK:16'],
    ARRAY['A16', 'the vendor accepts', '03', '', $q$UPDATE public.partnerships SET status = 'active' WHERE id = '{22}'$q$, $q$SELECT status FROM public.partnerships WHERE id = '{22}'$q$, 'OK:active', 'OK:active'],
    ARRAY['A17', 'an unpaid company still sees its own', '04', '', '', $q$SELECT count(*)::text FROM public.partnerships WHERE id = '{23}'$q$, 'OK:1', 'OK:1'],
    ARRAY['A18', 'the paid agency still removes a vendor', '02', $q$UPDATE public.partnerships SET status = 'active' WHERE id = '{22}'$q$, $q$UPDATE public.partnerships SET status = 'removed' WHERE id = '{22}'$q$, $q$SELECT status FROM public.partnerships WHERE id = '{22}'$q$, 'OK:removed', 'OK:removed'],
    -- B. Photos.
    ARRAY['B1',  'a signed-in person lists the photos', '03', '', '', q_ls, 'OK:one.png,mine.png,six.png', 'OK:mine.png'],
    ARRAY['B2',  'not signed in, lists the photos', 'anon', '', '', q_ls, 'OK:one.png,mine.png,six.png', 'OK:nothing'],
    ARRAY['B3',  'the server lists the photos', 'svc', '', '', q_ls, 'OK:one.png,mine.png,six.png', 'OK:one.png,mine.png,six.png'],
    ARRAY['B4',  'uploads a photo, as the app does', '03', '', format(q_up, '{03}/new.png'), format(q_obj, '{03}/new.png'), 'OK:1', 'OK:1'],
    ARRAY['B5',  'replaces its own photo', '03', '', format(q_up, '{03}/mine.png'), format(q_obj, '{03}/mine.png'), 'OK:2 OR E:42501', 'SAME'],
    ARRAY['B6',  'deletes its own photo', '03', '', $q$DELETE FROM storage.objects WHERE bucket_id = 'avatars' AND name = '{03}/mine.png'$q$, format(q_obj, '{03}/mine.png'), 'OK:none OR OK:1', 'SAME'],
    ARRAY['B7',  'replaces another person''s photo', '03', '', format(q_up, '{06}/six.png'), format(q_obj, '{06}/six.png'), 'E:42501 OR OK:2', 'E:42501'],
    ARRAY['B8',  'deletes another person''s photo', '03', '', $q$DELETE FROM storage.objects WHERE bucket_id = 'avatars' AND name = '{06}/six.png'$q$, format(q_obj, '{06}/six.png'), 'OK:1 OR OK:none', 'OK:1'],
    ARRAY['B9',  'the bucket stays public, so photos open', 'svc', '', '', $q$SELECT public::text FROM storage.buckets WHERE id = 'avatars'$q$, 'OK:true', 'OK:true'],
    -- C. Signing up.
    ARRAY['C1',  'a new person signs up', 'sign', '', q_sign, q_new, 'OK:1 1', 'OK:1 1'],
    ARRAY['C2',  'not signed in, calls the function', 'anon', '', 'SELECT public.handle_new_user()', '', 'E:0A000', 'E:42501'],
    ARRAY['C3',  'a signed-in person calls it', '03', '', 'SELECT public.handle_new_user()', '', 'E:0A000', 'E:42501'],
    ARRAY['C4',  'the server calls it', 'svc', '', 'SELECT public.handle_new_user()', '', 'E:0A000', 'E:42501'],
    ARRAY['C5',  'a signed-in person puts it on a table of its own', '03', '', $q$CREATE TEMP TABLE lg130_t (id uuid); CREATE TRIGGER t AFTER INSERT ON lg130_t FOR EACH ROW EXECUTE FUNCTION public.handle_new_user()$q$, '', 'OK:NULL OR E:42501', 'E:42501']
  ];
  v_n := array_length(sc, 1);
  r_cls := array_fill('NOT RUN'::text, ARRAY[v_n * 2]);

  FOR v_phase IN 1 .. 2 LOOP
    IF v_phase = 2 THEN
      -----------------------------------------------------------------
      -- APPLY 130, THEN APPLY IT AGAIN. If it raises, stop here with its full error.
      -----------------------------------------------------------------
      BEGIN
        FOR v_k IN 0 .. 2 LOOP
          IF v_k > 0 THEN EXECUTE v_body; END IF;
          EXECUTE c_pol INTO v_one; v_pol := v_pol || v_one;
          EXECUTE c_fun INTO v_one; v_fun := v_fun || v_one;
          EXECUTE c_tab INTO v_one; v_tab := v_tab || v_one;
          SELECT count(*) INTO v_big FROM pg_policies; v_cnt := v_cnt || v_big;
        END LOOP;
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL,
                                v_hint = PG_EXCEPTION_HINT, v_ctx = PG_EXCEPTION_CONTEXT;
        RAISE EXCEPTION E'130 ITSELF RAISED. DO NOT APPLY.  Nothing else was judged, and everything was rolled back.\nSQLSTATE : %\nMESSAGE  : %\nDETAIL   : %\nHINT     : %\nCONTEXT  : %',
          v_state, v_msg, coalesce(nullif(v_detail, ''), '-'), coalesce(nullif(v_hint, ''), '-'), left(v_ctx, 400)
          USING ERRCODE = 'LG130';
      END;
    END IF;

    FOR v_i IN 1 .. v_n LOOP
      CONTINUE WHEN sc[v_i][1] LIKE 'B%' AND NOT v_store;
      v_actor := CASE WHEN sc[v_i][3] ~ '^[0-9]' THEN u || sc[v_i][3] END;
      v_role  := CASE sc[v_i][3] WHEN 'anon' THEN 'anon' WHEN 'svc' THEN 'service_role' WHEN 'sign' THEN v_signer ELSE 'authenticated' END;
      v_stage := 'setup';
      v_res := NULL;
      BEGIN
        FOR v_k IN 4 .. 6 LOOP
          v_sql := regexp_replace(sc[v_i][v_k], '\{([0-9][0-9])\}', u || '\1', 'g');
          IF v_k = 5 THEN
            v_stage := 'actor';
            PERFORM set_config('request.jwt.claims', CASE WHEN v_actor IS NULL THEN '' ELSE jsonb_build_object('sub', v_actor, 'role', v_role)::text END, true);
            PERFORM set_config('request.jwt.claim.sub', coalesce(v_actor, ''), true);
            EXECUTE format('SET LOCAL ROLE %I', v_role);
          END IF;
          IF v_k = 6 AND v_sql <> '' THEN
            -- A write is judged by what the database holds afterwards, read with the owner's rights.
            IF sc[v_i][5] <> '' THEN
              v_stage := 'read back';
              EXECUTE format('SET LOCAL ROLE %I', v_me);
              PERFORM set_config('request.jwt.claims', '', true);
              PERFORM set_config('request.jwt.claim.sub', '', true);
            END IF;
            EXECUTE v_sql INTO v_res;
          ELSIF v_sql <> '' THEN
            EXECUTE v_sql;
          END IF;
        END LOOP;
        RAISE EXCEPTION USING ERRCODE = 'LGROL', MESSAGE = coalesce(v_res, 'NULL');
      EXCEPTION WHEN OTHERS THEN
        v_cls := CASE WHEN SQLSTATE = 'LGROL' THEN 'OK:' || SQLERRM
                      WHEN v_stage <> 'actor' THEN 'FAULT in ' || v_stage || ' ' || SQLSTATE || ': ' || left(SQLERRM, 160)
                      ELSE 'E:' || SQLSTATE END;
      END;
      r_cls[(v_i - 1) * 2 + v_phase] := v_cls;
    END LOOP;
  END LOOP;

  ---------------------------------------------------------------------
  -- JUDGEMENT. PASS or FAIL; a photo scenario is NOT NEEDED where the photo rule does not exist.
  ---------------------------------------------------------------------
  FOR v_i IN 1 .. v_n LOOP
    v_ran := v_ran + 1;
    IF sc[v_i][1] LIKE 'B%' AND NOT v_store THEN
      v_skip := v_skip + 1;
      v_lines := v_lines || E'\n  ' || rpad(sc[v_i][1], 5) || rpad(sc[v_i][2], 54) || 'NOT NEEDED (' || v_store_why || ')';
      CONTINUE;
    END IF;
    v_st := 'PASS'; v_note := '';
    v_ba := v_ba || format(E'  %s  before %s ; after %s\n', rpad(sc[v_i][1], 4), r_cls[(v_i - 1) * 2 + 1], r_cls[(v_i - 1) * 2 + 2]);
    FOR v_phase IN 1 .. 2 LOOP
      v_cls := r_cls[(v_i - 1) * 2 + v_phase];
      v_exp := sc[v_i][6 + v_phase];
      IF v_exp = 'SAME' THEN v_exp := r_cls[(v_i - 1) * 2 + 1]; END IF;
      IF NOT (v_cls = ANY (string_to_array(v_exp, ' OR '))) THEN
        v_st := 'FAIL';
        v_note := v_note || format(' [%s 130: got %s, expected %s]', CASE v_phase WHEN 1 THEN 'before' ELSE 'after' END, v_cls, v_exp);
      END IF;
    END LOOP;
    IF v_st = 'PASS' THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; END IF;
    v_lines := v_lines || E'\n  ' || rpad(sc[v_i][1], 5) || rpad(sc[v_i][2], 54) || v_st || v_note;
  END LOOP;

  s_id := ARRAY['S1  the number of rules is the same, both runs', 'S2  no other rule changed, in any schema',
                'S3  no other function or right to call one changed', 'S4  no table right, row security or trigger changed',
                'S5  the partnership rule names the paid lead agency', 'S6  it keeps both conditions on the vendor',
                'S7  nobody may call the sign-up function', 'S8  the sign-up trigger is there and enabled',
                'S9  no other rule lets partnerships be inserted', 'S10 the photo rules are as this database needs',
                'S11 the first and second runs leave the same', 'S12 the sign-up function itself is the same',
                'S13 the partnership rules keep their number'];
  s_ok := ARRAY[
    v_cnt[1] = v_cnt[2] AND v_cnt[2] = v_cnt[3],
    v_pol[1] = v_pol[2],
    v_fun[1] = v_fun[2],
    v_tab[1] = v_tab[2],
    (SELECT with_check LIKE '%current_user_entitled_lead_org_ids()%' AND with_check NOT LIKE '%current_user_org_ids()%' FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partnerships' AND policyname = 'Agencies can create partnerships'),
    (SELECT with_check LIKE '%org_has_member_with_email(vendor_org_id, partner_email)%' AND with_check LIKE '%vendor_org_id <> lead_org_id%' FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partnerships' AND policyname = 'Agencies can create partnerships'),
    NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r WHERE has_function_privilege(r, 'public.handle_new_user()', 'EXECUTE')),
    EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'auth.users'::regclass AND t.tgenabled::text = 'O' AND t.tgfoid = 'public.handle_new_user()'::regprocedure),
    (SELECT count(*) = 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partnerships' AND cmd IN ('INSERT', 'ALL')),
    (SELECT (count(*) FILTER (WHERE policyname = 'People can list their own avatar files') = CASE WHEN v_store THEN 1 ELSE 0 END)
            AND count(*) FILTER (WHERE policyname = 'Avatar images are publicly accessible') = 0 FROM pg_policies WHERE schemaname = 'storage'),
    v_pol[2] = v_pol[3] AND v_fun[2] = v_fun[3] AND v_tab[2] = v_tab[3],
    (SELECT p.prosecdef AND p.prosrc LIKE '%INSERT INTO public.org_members (org_id, user_id, role)%' FROM pg_proc p WHERE p.oid = 'public.handle_new_user()'::regprocedure),
    (SELECT count(*) >= 6 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partnerships')];
  FOR v_i IN 1 .. array_length(s_id, 1) LOOP
    v_ran := v_ran + 1;
    IF coalesce(s_ok[v_i], false) THEN v_pass := v_pass + 1; v_st := 'PASS'; ELSE v_fail := v_fail + 1; v_st := 'FAIL'; END IF;
    v_lines := v_lines || E'\n  ' || rpad(s_id[v_i], 59) || v_st;
  END LOOP;

  v_head := CASE
    WHEN v_ran <> c_expected OR v_pass + v_fail + v_skip <> v_ran THEN format('DO NOT APPLY 130.  THE TEST ITSELF IS BROKEN: ran %s of %s.', v_ran, c_expected)
    WHEN v_fail > 0 THEN format('DO NOT APPLY 130.  %s assertion(s) FAILED.', v_fail)
    WHEN v_skip > 0 THEN format('SAFE TO APPLY 130.  All %s assertions passed. %s about photos were not needed: %s.', v_pass, v_skip, v_store_why)
    ELSE format('SAFE TO APPLY 130.  All %s assertions passed.', v_pass) END;

  RAISE EXCEPTION E'%\n\nran % (expected %) ; PASS % ; FAIL % ; NOT NEEDED %\nThe new person signed up as the role %.\nEverything above this line was rolled back, 130 included.\n%\n\nEVERY SCENARIO, BEFORE AND AFTER 130\n%',
    v_head, v_ran, c_expected, v_pass, v_fail, v_skip, v_signer, v_lines, v_ba
    USING ERRCODE = 'LG130';
END
$test$;
