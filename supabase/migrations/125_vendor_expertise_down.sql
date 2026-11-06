-- =====================================================================
-- 125 DOWN. Removes the vendor expertise vocabulary: both tables, their seven policies, and the two
-- functions.
--
-- AUTHORED 2026-11-06 on feat/vendor-expertise. NOT RUN. OWNER-RUN, in the Supabase SQL Editor.
--
-- READ THIS FIRST. Every agency's expertise tags and every vendor's assignment are deleted with the
-- tables; nothing restores them. It REFUSES while any tag exists unless, in the same transaction and
-- before it runs:
--   SET LOCAL ligament.allow_drop_vendor_expertise = 'on';
-- (118's down-file precedent.) Paste that line after BEGIN; below to override. No other table,
-- policy or grant changes. The public policy count drops by exactly 7.
-- The pool page keeps working after it: the code hides the Expertise row and the pickers when the
-- tables are missing (42P01 / PGRST205).
--
-- VERIFICATION AFTER IT RUNS:
--   SELECT to_regclass('public.vendor_expertise_tags'), to_regclass('public.vendor_expertise_assignments'),
--          to_regprocedure('public.vendor_expertise_normalize(text)'),
--          to_regprocedure('public.vendor_expertise_merge(uuid, uuid)');            -- EXPECTED: null x4
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'public';                    -- EXPECTED: N (as before 125)
--
-- BEGIN is at line 25 and COMMIT is at line 72.
-- =====================================================================

BEGIN;

DO $preflight$
DECLARE
  v_tags bigint;
  v_n    bigint;
BEGIN
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '125 down refuses to run: it must run with no end-user session (the SQL Editor role).'
      USING ERRCODE = 'LG125';
  END IF;
  IF to_regclass('public.vendor_expertise_tags') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.vendor_expertise_tags' INTO v_tags;
    IF v_tags > 0 AND current_setting('ligament.allow_drop_vendor_expertise', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION '125 down refuses to run: % expertise tag(s) exist and would be lost. Run SET LOCAL ligament.allow_drop_vendor_expertise = ''on''; first if that is intended.', v_tags
        USING ERRCODE = 'LG125';
    END IF;
  END IF;
  SELECT count(*) INTO v_n FROM pg_policies
   WHERE schemaname = 'public' AND tablename IN ('vendor_expertise_tags', 'vendor_expertise_assignments');
  PERFORM set_config('ligament.m125_down_policies', v_n::text, true);
  SELECT count(*) INTO v_n FROM pg_policies WHERE schemaname = 'public';
  PERFORM set_config('ligament.m125_down_before', v_n::text, true);
END
$preflight$;

DROP FUNCTION IF EXISTS public.vendor_expertise_merge(uuid, uuid);
DROP TABLE IF EXISTS public.vendor_expertise_assignments;
DROP TABLE IF EXISTS public.vendor_expertise_tags;
DROP FUNCTION IF EXISTS public.vendor_expertise_normalize(text);

DO $post$
DECLARE
  v_before bigint := current_setting('ligament.m125_down_before', true)::bigint;
  v_own    bigint := current_setting('ligament.m125_down_policies', true)::bigint;
  v_after  bigint;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  IF to_regclass('public.vendor_expertise_tags') IS NOT NULL OR to_regclass('public.vendor_expertise_assignments') IS NOT NULL
     OR v_after <> v_before - v_own THEN
    RAISE EXCEPTION '125 down stopped: the tables are still there or the policy count moved unexpectedly (before %, after %, own %). Nothing was committed.', v_before, v_after, v_own
      USING ERRCODE = 'LG125';
  END IF;
  RAISE NOTICE '125 DOWN DONE: vendor expertise removed; % public policies (% before).', v_after, v_before;
END
$post$;

COMMIT;
