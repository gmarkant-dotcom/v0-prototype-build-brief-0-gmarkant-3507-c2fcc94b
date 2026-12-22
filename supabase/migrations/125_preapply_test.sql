-- =====================================================================
-- 125 PRE-APPLY TEST. ONE PASTE. APPLIES 125, WRITES, READS, THEN ROLLS BACK.
--
-- AUTHORED 2026-11-06 on feat/vendor-expertise (unattended run). NOT RUN: THERE IS NO LOCAL POSTGRES
-- AND NO CREDENTIALS HERE. Expect to fix a typo on the first run; a typo ends in a plain error, not in
-- "SAFE TO APPLY". OWNER-RUN, in the Supabase SQL Editor.
-- The inlined migration code below (inside the $m125$ string) is 125_vendor_expertise.sql from the
-- line "-- >>> 125 BODY START" to the line "-- <<< 125 BODY END" inclusive: the whole body between
-- BEGIN; and COMMIT;. Both files carry those two marker lines, so the copies can be compared
-- mechanically. If you edit the migration, re-copy the marked block here and re-check.
--
-- 122 GOES FIRST (its pre-flight refuses once 125 is in); 125 itself depends only on 079 and 118. This test applies
-- only 125, inside its own transaction, between phase 1 and phase 2.
--
-- LESSONS APPLIED (118-121): (1) subjects are selected through partnerships.vendor_org_id; (2) every
-- "char" catalog column is cast to text before || or comparison; (3) NO TEMP TABLE AND NO pg_temp
-- FUNCTION (42P01 in the SQL Editor): everything lives inside the one DO block; (4) the SQL Editor
-- shows only the last statement's result, so the final RAISE carries the whole result; (5) every
-- reference to a 125 object that may not exist yet goes through EXECUTE or to_regclass().
--
-- WHAT 125 MUST SHOW
--   OWN AGENCY (A). An organization admin of a paid lead agency reads, creates, attaches, removes and
--   renames its own tags; a rename recomputes the normalized key.
--   DUPLICATES (D). An exact or normalized duplicate label in the same organization is refused
--   (23505), on insert and on rename; a label with no letter or digit, or over 60 characters, is
--   refused (23514); the same tag twice on one vendor is refused (23505); the same label in ANOTHER
--   organization is accepted (the vocabulary is per agency, R1).
--   MEMBER, NOT ADMIN (M, R3). Reads, creates, attaches and removes; a rename and a delete match zero
--   rows; a merge is refused (42501).
--   MERGE (G). Every vendor carrying the source carries the target afterwards, its other tags are
--   kept, the source is gone; the return value counts the vendors that newly gained the target; the
--   same tag twice is 22023; another agency's tag is P0002; a tag in use cannot be deleted directly
--   (23503); an unused one can.
--   ANOTHER AGENCY (X). The admin cannot read, create, rename, attach to, or remove another agency's
--   tags or vendors' tags (read and write); a member of a second paid lead agency cannot read or
--   write the first agency's.
--   VENDOR (V). A member of a vendor organization on one of the agency's pool rows reads nothing and
--   writes nothing, its own pool row included.
--   ANON (Z). No read, no write, no EXECUTE on either function.
--   SELF-CHECKS: the public policy count is N before and N + 7 after; no other policy changed; the
--   seven policies are exactly as named, TO authenticated, RLS enabled on both tables; the grants are
--   exactly the ruled ones; both functions invoker, pinned, no anon or PUBLIC EXECUTE; no other grant
--   changed; the unique normalized label constraint exists; 125 writes no row; the SQL normalization
--   matches lib/vendor-expertise.ts on the shared vectors.
--
-- PHASES: phase 1 BEFORE 125, phase 2 AFTER 125. EVERY SCENARIO RUNS IN EVERY PHASE. Before 125 the
-- tables and functions do not exist, so every phase-1 expectation is MISSING. A phase-1 mismatch is
-- INCONCLUSIVE (the premise is wrong), never PASS; a phase-2 mismatch is FAIL.
--
-- =====================================================================
-- HOW TO RUN IT
-- =====================================================================
--   1. Paste THIS ENTIRE FILE into one Supabase SQL Editor tab.
--   2. Run it ONCE, as one statement batch.
--   3. READ THE ERROR MESSAGE. That is where the result is.
--
-- >>> THIS FILE ENDS IN AN ERROR. THE ERROR IS THE RESULT. <<<
-- >>> "Success. No rows returned" MEANS THE RUN DID NOT WORK. <<<
--
-- READ THE FIRST LINE:
--     "SAFE TO APPLY 125."                                              -> every assertion passed.
--     "SAFE TO APPLY 125 (3 INCONCLUSIVE BY DESIGN: X8, X9, X10)."      -> the expected production result.
--     "DO NOT APPLY 125 YET."                                           -> INCONCLUSIVE not by design.
--     "DO NOT APPLY 125."                                               -> an assertion FAILED, the test is broken, or
--         THE MIGRATION ITSELF RAISED: then only that error is shown (code, message, detail, hint, context).
--
-- EXPECTED COUNT: 48 scenarios + 9 self-checks + M = 58 assertions.
--
-- INCONCLUSIVE BY DESIGN: X8, X9, X10 (a member of a SECOND paid lead agency). On production as of
-- 2026-11-06 the only lead organization with members is the test agency (the 105 and 118 C3
-- precedent), so these three read NO SUBJECT. The same boundary is exercised from the other side by
-- X1 to X7 (the admin against another organization's rows), which need no second agency member.
--
-- =====================================================================
-- THE SUBJECTS
-- =====================================================================
-- o1     : a PAID LEAD AGENCY (is_lead_agency AND is_paid) with an owner or admin u1 whose acting
--          organization is o1, and a pool row ps1 whose vendor organization ov has a member uv who is
--          not a member of o1. ps2 is a second pool row of o1.
-- m1     : u1, the admin. Proved entitled (o1 IN current_user_entitled_lead_org_ids()) and admin.
-- m2     : uz, a profile that is not a member of o1, made a 'member' of o1 BY THE SCENARIO SETUP (and
--          given active_org_id o1 when it has other memberships), then impersonated. Proved entitled
--          and not admin. Rolled back with the scenario.
-- m3     : u3, a member of a second paid lead agency o3 acting for o3, not a member of o1.
-- vendor : uv.
-- oo     : another organization (preferably the lead organization of a pool row psx not of o1).
-- anon   : SET LOCAL ROLE anon.
-- Throwaway rows, fixed ids, created by each scenario's SETUP as the table owner (the trusted path):
--   tA 'Theatrical lighting', tB 'Rigging', tC 'Projection mapping' in o1; tX 'Theatrical lighting'
--   in oo; assignments of tA to ps1 and ps2, tB to ps2, tC to ps1, tX to psx, as each scenario names.
-- IT IMPERSONATES AND PROVES IT DID: request.jwt.claims + SET LOCAL ROLE, then auth.uid(),
-- current_user and the two org helpers are read back; a mismatch raises LG098 (TEST FAULT,
-- INCONCLUSIVE).
-- ISOLATION: every scenario runs in its own BEGIN ... EXCEPTION block ending in LG097. A fingerprint
-- of org_members, profiles.active_org_id and (after 125) both new tables is compared after each.
--
-- RESULT CODES: OK:<value> (the scenario's one text value), MISSING (42P01 / 42703 / 42883),
-- E:<sqlstate> (refused with that code).
--
-- UNVERIFIED UNTIL THE FIRST RUN (recalled, not executed):
--   * The SQL Editor role may SET ROLE anon (118's to 121's tests did).
--   * The m2 setup inserts an org_members row (org_id, user_id, role) and may set
--     profiles.active_org_id as the table owner. A trigger on org_members or profiles this repository
--     does not show (seat limits, invitation lifecycle) would make that setup a TEST FAULT
--     (INCONCLUSIVE, M1 to M7), never a PASS. 090's active-org guard accepts it: the membership exists.
--   * PostgreSQL ARE accepts \x and \u escapes inside a bracket expression (the normalize regex).
--     S9 would FAIL, and the migration's own post-check would stop it, if it did not.
-- =====================================================================


BEGIN;

DO $test$
DECLARE
  c_expected     CONSTANT integer := 57;
  c_phases       CONSTANT integer := 2;
  c_by_design    CONSTANT text[]  := ARRAY['X8', 'X9', 'X10'];
  v_o1           uuid;
  v_ov           uuid;
  v_ps1          uuid;
  v_ps2          uuid;
  v_uv           uuid;
  v_u1           uuid;
  v_uz           uuid;
  v_u3           uuid;
  v_o3           uuid;
  v_oo           uuid;
  v_psx          uuid;
  v_ta           uuid := gen_random_uuid();
  v_tb           uuid := gen_random_uuid();
  v_tc           uuid := gen_random_uuid();
  v_tx           uuid := gen_random_uuid();
  v_txt          text;
  v_actor        text;
  v_uid          uuid;
  v_ph           integer;
  v_i            integer;
  v_k            integer;
  v_idx          integer;
  v_parts        text[];
  v_need         text;
  v_nosubj       boolean;
  v_fp0          text;
  v_fp           text;
  v_iso_runs     integer := 0;
  v_iso_bad      integer := 0;
  v_iso_note     text := '';
  v_cnt_before   bigint;
  v_cnt_after    bigint;
  v_pol_before   text;
  v_pol_after    text;
  v_acl_before   text;
  v_acl_after    text;
  v_part_before  text;
  v_part_after   text;
  v_rows_after   text;
  v_ok           boolean;
  v_b1           boolean;
  v_b2           boolean;
  v_detail       text;
  v_pass         integer := 0;
  v_fail         integer := 0;
  v_inconc       integer := 0;
  v_inconc_dsg   integer := 0;
  v_dsg_ids      text := '';
  v_ran          integer := 0;
  v_logged       integer := 0;
  v_lines        text := '';
  v_ba           text := '';
  v_headline     text;
  v_verdict_text text;
  v_report       text;
  v_body         text;
  v_err_state    text;
  v_err_msg      text;
  v_err_detail   text;
  v_err_hint     text;
  v_err_context  text;
  v_cls          text;
  v_exp          text;
  v_st           text;
  v_n            integer;
  v_same         boolean;
  v_all_nosubj   boolean;
  v_norm_got     text;

  -- Isolation fingerprint. The 125 half is read only once the tables exist.
  v_fp_base_sql  CONSTANT text :=
    $f$SELECT md5(coalesce((SELECT string_agg(m.id::text || ':' || m.org_id::text || ':' || m.user_id::text || ':' || m.role, ',' ORDER BY m.id) FROM public.org_members m), ''))
           || md5(coalesce((SELECT string_agg(p.id::text || ':' || coalesce(p.active_org_id::text, ''), ',' ORDER BY p.id) FROM public.profiles p), ''))$f$;
  v_fp_125_sql   CONSTANT text :=
    $f$SELECT md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.vendor_expertise_tags x), ''))
           || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.partnership_id, x.tag_id) FROM public.vendor_expertise_assignments x), ''))$f$;
  -- Every partnerships row: 125 must change none.
  v_part_sql     CONSTANT text :=
    $f$SELECT (SELECT count(*) FROM public.partnerships)::text || ' partnerships, '
           || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.partnerships x), ''))$f$;
  -- Every policy in public except those of the two new tables.
  v_pol_sql      CONSTANT text :=
    $f$SELECT md5(coalesce(string_agg(tablename || '|' || policyname || '|' || cmd || '|' || array_to_string(roles, ',') || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''),
                                      E'\n' ORDER BY tablename, policyname), ''))
       FROM pg_policies WHERE schemaname = 'public'
         AND tablename NOT IN ('vendor_expertise_tags', 'vendor_expertise_assignments')$f$;
  -- Every table, column and function ACL in public except the four new objects.
  v_acl_sql      CONSTANT text :=
    $f$SELECT md5(coalesce((SELECT string_agg(c.relname || ':' || coalesce(c.relacl::text, ''), E'\n' ORDER BY c.relname)
                             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                             WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
                               AND c.relname NOT IN ('vendor_expertise_tags', 'vendor_expertise_assignments')), ''))
           || md5(coalesce((SELECT string_agg(c.relname || '.' || a.attname || ':' || a.attacl::text, E'\n' ORDER BY c.relname, a.attname)
                             FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                             WHERE n.nspname = 'public' AND a.attacl IS NOT NULL AND NOT a.attisdropped
                               AND c.relname NOT IN ('vendor_expertise_tags', 'vendor_expertise_assignments')), ''))
           || md5(coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, ''), E'\n' ORDER BY p.oid::regprocedure::text)
                             FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                             WHERE n.nspname = 'public' AND p.proname NOT IN ('vendor_expertise_normalize', 'vendor_expertise_merge')), ''))$f$;

  -- format() arguments everywhere:
  --   %1$L o1  %2$L ov  %3$L oo  %4$L ps1  %5$L ps2  %6$L psx  %7$L tA  %8$L tB  %9$L tC  %10$L tX  %11$L uz
  s_m2   CONSTANT text := $s$INSERT INTO public.org_members (org_id, user_id, role) VALUES (%1$L, %11$L, 'member'); UPDATE public.profiles SET active_org_id = %1$L WHERE id = %11$L AND (SELECT count(*) FROM public.org_members z WHERE z.user_id = %11$L) > 1;$s$;
  s_a    CONSTANT text := $s$INSERT INTO public.vendor_expertise_tags (id, lead_org_id, label) VALUES (%7$L, %1$L, 'Theatrical lighting');$s$;
  s_b    CONSTANT text := $s$INSERT INTO public.vendor_expertise_tags (id, lead_org_id, label) VALUES (%8$L, %1$L, 'Rigging');$s$;
  s_c    CONSTANT text := $s$INSERT INTO public.vendor_expertise_tags (id, lead_org_id, label) VALUES (%9$L, %1$L, 'Projection mapping');$s$;
  s_x    CONSTANT text := $s$INSERT INTO public.vendor_expertise_tags (id, lead_org_id, label) VALUES (%10$L, %3$L, 'Theatrical lighting');$s$;
  s_aa1  CONSTANT text := $s$INSERT INTO public.vendor_expertise_assignments (partnership_id, tag_id, lead_org_id) VALUES (%4$L, %7$L, %1$L);$s$;
  s_aa2  CONSTANT text := $s$INSERT INTO public.vendor_expertise_assignments (partnership_id, tag_id, lead_org_id) VALUES (%5$L, %7$L, %1$L);$s$;
  s_ab2  CONSTANT text := $s$INSERT INTO public.vendor_expertise_assignments (partnership_id, tag_id, lead_org_id) VALUES (%5$L, %8$L, %1$L);$s$;
  s_ac1  CONSTANT text := $s$INSERT INTO public.vendor_expertise_assignments (partnership_id, tag_id, lead_org_id) VALUES (%4$L, %9$L, %1$L);$s$;
  s_ax   CONSTANT text := $s$INSERT INTO public.vendor_expertise_assignments (partnership_id, tag_id, lead_org_id) VALUES (%6$L, %10$L, %3$L);$s$;

  -- Scenario SQL shapes. Each returns ONE text value.
  q_ti   CONSTANT text := $q$WITH i AS (INSERT INTO public.vendor_expertise_tags (lead_org_id, label) VALUES ($q$;
  q_ai   CONSTANT text := $q$WITH i AS (INSERT INTO public.vendor_expertise_assignments (partnership_id, tag_id, lead_org_id) VALUES ($q$;
  q_it   CONSTANT text := $q$) RETURNING 1) SELECT count(*)::text FROM i$q$;
  q_tu   CONSTANT text := $q$WITH u AS (UPDATE public.vendor_expertise_tags SET label = $q$;
  q_ut   CONSTANT text := $q$ RETURNING 1) SELECT count(*)::text FROM u$q$;
  q_td   CONSTANT text := $q$WITH d AS (DELETE FROM public.vendor_expertise_tags WHERE id = $q$;
  q_ad   CONSTANT text := $q$WITH d AS (DELETE FROM public.vendor_expertise_assignments WHERE $q$;
  q_dt   CONSTANT text := $q$ RETURNING 1) SELECT count(*)::text FROM d$q$;
  q_rt   CONSTANT text := $q$SELECT count(*)::text FROM public.vendor_expertise_tags WHERE id = $q$;
  q_ra   CONSTANT text := $q$SELECT count(*)::text FROM public.vendor_expertise_assignments WHERE $q$;
  q_mg   CONSTANT text := $q$SELECT public.vendor_expertise_merge($q$;
  q_g1   CONSTANT text := $q$SELECT public.vendor_expertise_merge(%7$L, %8$L)|NEXT|SELECT 'b=' || (SELECT count(*) FROM public.vendor_expertise_assignments WHERE tag_id = %8$L AND partnership_id IN (%4$L, %5$L))::text || ',a=' || (SELECT count(*) FROM public.vendor_expertise_assignments WHERE tag_id = %7$L)::text || ',tagA=' || (SELECT count(*) FROM public.vendor_expertise_tags WHERE id = %7$L)::text || ',c=' || (SELECT count(*) FROM public.vendor_expertise_assignments WHERE tag_id = %9$L AND partnership_id = %4$L)::text$q$;

  -- One row per scenario: id, label, actor, needs, setup, sql, expected BEFORE, expected AFTER.
  -- ' OR ' separates accepted values.
  sc        text[];
  r_cls     text[];
BEGIN
  PERFORM set_config('request.jwt.claims',    '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'owner state not clean at start: auth.uid() is %', auth.uid() USING ERRCODE = 'LG098';
  END IF;

  ---------------------------------------------------------------------
  -- SUBJECTS. NO SUBJECT IS REPORTED, NEVER PASSED.
  ---------------------------------------------------------------------
  SELECT ps.lead_org_id, ps.id, ps.vendor_org_id, vm.user_id
    INTO v_o1, v_ps1, v_ov, v_uv
  FROM public.partnerships ps
  JOIN public.organizations o ON o.id = ps.lead_org_id AND o.is_lead_agency IS TRUE AND o.is_paid IS TRUE
  JOIN public.org_members vm ON vm.org_id = ps.vendor_org_id
  WHERE ps.vendor_org_id IS NOT NULL AND ps.vendor_org_id <> ps.lead_org_id
    AND NOT EXISTS (SELECT 1 FROM public.org_members x WHERE x.user_id = vm.user_id AND x.org_id = ps.lead_org_id)
    AND EXISTS (SELECT 1 FROM public.org_members m
                 WHERE m.org_id = ps.lead_org_id AND m.role IN ('owner', 'admin')
                   AND NOT EXISTS (SELECT 1 FROM public.org_members y WHERE y.user_id = m.user_id AND y.org_id = ps.vendor_org_id)
                   AND ((SELECT count(*) FROM public.org_members z WHERE z.user_id = m.user_id) = 1
                        OR EXISTS (SELECT 1 FROM public.profiles pf WHERE pf.id = m.user_id AND pf.active_org_id = ps.lead_org_id)))
    AND EXISTS (SELECT 1 FROM public.partnerships q WHERE q.lead_org_id = ps.lead_org_id AND q.id <> ps.id)
  ORDER BY ps.id, vm.user_id
  LIMIT 1;

  IF v_o1 IS NOT NULL THEN
    SELECT m.user_id INTO v_u1
      FROM public.org_members m
     WHERE m.org_id = v_o1 AND m.role IN ('owner', 'admin')
       AND NOT EXISTS (SELECT 1 FROM public.org_members y WHERE y.user_id = m.user_id AND y.org_id = v_ov)
       AND ((SELECT count(*) FROM public.org_members z WHERE z.user_id = m.user_id) = 1
            OR EXISTS (SELECT 1 FROM public.profiles pf WHERE pf.id = m.user_id AND pf.active_org_id = v_o1))
     ORDER BY (SELECT count(*) FROM public.org_members z WHERE z.user_id = m.user_id), m.user_id
     LIMIT 1;
    SELECT q.id INTO v_ps2 FROM public.partnerships q WHERE q.lead_org_id = v_o1 AND q.id <> v_ps1 ORDER BY q.id LIMIT 1;

    SELECT m.user_id, m.org_id INTO v_u3, v_o3
      FROM public.org_members m
      JOIN public.organizations o ON o.id = m.org_id AND o.is_lead_agency IS TRUE AND o.is_paid IS TRUE
     WHERE m.org_id <> v_o1
       AND NOT EXISTS (SELECT 1 FROM public.org_members y WHERE y.user_id = m.user_id AND y.org_id = v_o1)
       AND ((SELECT count(*) FROM public.org_members z WHERE z.user_id = m.user_id) = 1
            OR EXISTS (SELECT 1 FROM public.profiles pf WHERE pf.id = m.user_id AND pf.active_org_id = m.org_id))
     ORDER BY m.org_id, m.user_id
     LIMIT 1;

    SELECT pf.id INTO v_uz
      FROM public.profiles pf
     WHERE pf.id IS DISTINCT FROM v_u1 AND pf.id IS DISTINCT FROM v_uv AND pf.id IS DISTINCT FROM v_u3
       AND NOT EXISTS (SELECT 1 FROM public.org_members y WHERE y.user_id = pf.id AND y.org_id = v_o1)
     ORDER BY (SELECT count(*) FROM public.org_members z WHERE z.user_id = pf.id), pf.id
     LIMIT 1;

    SELECT q.id, q.lead_org_id INTO v_psx, v_oo
      FROM public.partnerships q
     WHERE q.lead_org_id <> v_o1 AND q.lead_org_id IS DISTINCT FROM v_ov
     ORDER BY q.id
     LIMIT 1;
    IF v_oo IS NULL THEN
      SELECT o.id INTO v_oo FROM public.organizations o
       WHERE o.id <> v_o1 AND o.id IS DISTINCT FROM v_ov ORDER BY o.id LIMIT 1;
    END IF;
  END IF;

  ---------------------------------------------------------------------
  -- THE SCENARIOS.
  ---------------------------------------------------------------------
  sc := ARRAY[
    -- A. Own agency, the admin.
    ARRAY['A1', 'A1  admin reads own tag', 'm1', '', s_a,
          q_rt || '%7$L', 'MISSING', 'OK:1'],
    ARRAY['A2', 'A2  admin creates a tag', 'm1', '', '',
          q_ti || $v$%1$L, 'Stage automation'$v$ || q_it, 'MISSING', 'OK:1'],
    ARRAY['A3', 'A3  admin tags own vendor', 'm1', '', s_a,
          q_ai || $v$%4$L, %7$L, %1$L$v$ || q_it, 'MISSING', 'OK:1'],
    ARRAY['A4', 'A4  admin reads own vendor''s tags', 'm1', '', s_a || s_aa1,
          q_ra || $v$partnership_id = %4$L AND tag_id = %7$L$v$, 'MISSING', 'OK:1'],
    ARRAY['A5', 'A5  admin removes a tag from a vendor', 'm1', '', s_a || s_aa1,
          q_ad || $v$partnership_id = %4$L AND tag_id = %7$L$v$ || q_dt, 'MISSING', 'OK:1'],
    ARRAY['A6', 'A6  admin renames own tag (key recomputed)', 'm1', '', s_a,
          $v$WITH u AS (UPDATE public.vendor_expertise_tags SET label = 'Stage Lighting' WHERE id = %7$L RETURNING normalized_label) SELECT coalesce(string_agg(normalized_label, ','), 'NONE') FROM u$v$,
          'MISSING', 'OK:stage lighting'],
    -- D. Duplicates and label shape.
    ARRAY['D1', 'D1  exact duplicate label refused', 'm1', '', s_a,
          q_ti || $v$%1$L, 'Theatrical lighting'$v$ || q_it, 'MISSING', 'E:23505'],
    ARRAY['D2', 'D2  normalized duplicate label refused', 'm1', '', s_a,
          q_ti || $v$%1$L, 'THEATRICAL--Lighting!!'$v$ || q_it, 'MISSING', 'E:23505'],
    ARRAY['D3', 'D3  rename onto an existing label refused', 'm1', '', s_a || s_b,
          q_tu || $v$'theatrical  LIGHTING' WHERE id = %8$L$v$ || q_ut, 'MISSING', 'E:23505'],
    ARRAY['D4', 'D4  punctuation-only label refused', 'm1', '', '',
          q_ti || $v$%1$L, '!!!'$v$ || q_it, 'MISSING', 'E:23514'],
    ARRAY['D5', 'D5  61-character label refused', 'm1', '', '',
          q_ti || $v$%1$L, repeat('x', 61)$v$ || q_it, 'MISSING', 'E:23514'],
    ARRAY['D6', 'D6  same tag twice on one vendor refused', 'm1', '', s_a || s_aa1,
          q_ai || $v$%4$L, %7$L, %1$L$v$ || q_it, 'MISSING', 'E:23505'],
    ARRAY['D7', 'D7  label another agency has: accepted', 'm1', 'oo', s_x,
          q_ti || $v$%1$L, 'Theatrical lighting'$v$ || q_it, 'MISSING', 'OK:1'],
    -- M. A member who is not an admin (R3).
    ARRAY['M1', 'M1  member reads own tag', 'm2', '', s_m2 || s_a,
          q_rt || '%7$L', 'MISSING', 'OK:1'],
    ARRAY['M2', 'M2  member creates a tag', 'm2', '', s_m2,
          q_ti || $v$%1$L, 'Stage automation'$v$ || q_it, 'MISSING', 'OK:1'],
    ARRAY['M3', 'M3  member tags a vendor', 'm2', '', s_m2 || s_a,
          q_ai || $v$%4$L, %7$L, %1$L$v$ || q_it, 'MISSING', 'OK:1'],
    ARRAY['M4', 'M4  member removes a tag from a vendor', 'm2', '', s_m2 || s_a || s_aa1,
          q_ad || $v$partnership_id = %4$L AND tag_id = %7$L$v$ || q_dt, 'MISSING', 'OK:1'],
    ARRAY['M5', 'M5  member rename matches no row', 'm2', '', s_m2 || s_a,
          q_tu || $v$'Stage Lighting' WHERE id = %7$L$v$ || q_ut, 'MISSING', 'OK:0'],
    ARRAY['M6', 'M6  member merge refused', 'm2', '', s_m2 || s_a || s_b,
          q_mg || $v$%7$L, %8$L)::text$v$, 'MISSING', 'E:42501'],
    ARRAY['M7', 'M7  member delete of an unused tag matches no row', 'm2', '', s_m2 || s_b,
          q_td || $v$%8$L$v$ || q_dt, 'MISSING', 'OK:0'],
    -- G. The merge (admin).
    ARRAY['G1', 'G1  merge keeps every vendor''s tags', 'm1', 'ps2', s_a || s_b || s_c || s_aa1 || s_aa2 || s_ab2 || s_ac1,
          q_g1, 'MISSING', 'OK:b=2,a=0,tagA=0,c=1'],
    ARRAY['G2', 'G2  merge returns vendors newly tagged', 'm1', 'ps2', s_a || s_b || s_c || s_aa1 || s_aa2 || s_ab2 || s_ac1,
          q_mg || $v$%7$L, %8$L)::text$v$, 'MISSING', 'OK:1'],
    ARRAY['G3', 'G3  merge a tag into itself refused', 'm1', '', s_a,
          q_mg || $v$%7$L, %7$L)::text$v$, 'MISSING', 'E:22023'],
    ARRAY['G4', 'G4  merge another agency''s tag refused', 'm1', 'oo', s_a || s_x,
          q_mg || $v$%10$L, %7$L)::text$v$, 'MISSING', 'E:P0002'],
    ARRAY['G5', 'G5  delete of a tag in use refused', 'm1', '', s_a || s_aa1,
          q_td || $v$%7$L$v$ || q_dt, 'MISSING', 'E:23503'],
    ARRAY['G6', 'G6  delete of an unused tag', 'm1', '', s_b,
          q_td || $v$%8$L$v$ || q_dt, 'MISSING', 'OK:1'],
    -- X. Another agency, read and write.
    ARRAY['X1', 'X1  admin reads another agency''s tag', 'm1', 'oo', s_x,
          q_rt || '%10$L', 'MISSING', 'OK:0'],
    ARRAY['X2', 'X2  admin reads another agency''s vendor tags', 'm1', 'psx', s_x || s_ax,
          q_ra || $v$partnership_id = %6$L$v$, 'MISSING', 'OK:0'],
    ARRAY['X3', 'X3  admin creates a tag in another agency', 'm1', 'oo', '',
          q_ti || $v$%3$L, 'Stage automation'$v$ || q_it, 'MISSING', 'E:42501'],
    ARRAY['X4', 'X4  admin renames another agency''s tag', 'm1', 'oo', s_x,
          q_tu || $v$'Forged' WHERE id = %10$L$v$ || q_ut, 'MISSING', 'OK:0'],
    ARRAY['X5', 'X5  admin tags another agency''s vendor', 'm1', 'psx', s_a,
          q_ai || $v$%6$L, %7$L, %1$L$v$ || q_it, 'MISSING', 'E:42501'],
    ARRAY['X6', 'X6  admin attaches another agency''s tag', 'm1', 'oo', s_x,
          q_ai || $v$%4$L, %10$L, %1$L$v$ || q_it, 'MISSING', 'E:23503 OR E:42501'],
    ARRAY['X7', 'X7  admin removes another agency''s vendor tag', 'm1', 'psx', s_x || s_ax,
          q_ad || $v$partnership_id = %6$L$v$ || q_dt, 'MISSING', 'OK:0'],
    ARRAY['X8', 'X8  second agency member reads o1''s tag', 'm3', '', s_a,
          q_rt || '%7$L', 'MISSING', 'OK:0'],
    ARRAY['X9', 'X9  second agency member creates a tag in o1', 'm3', '', '',
          q_ti || $v$%1$L, 'Stage automation'$v$ || q_it, 'MISSING', 'E:42501'],
    ARRAY['X10', 'X10 second agency member tags o1''s vendor', 'm3', '', s_a,
          q_ai || $v$%4$L, %7$L, %1$L$v$ || q_it, 'MISSING', 'E:42501'],
    -- V. The vendor.
    ARRAY['V1', 'V1  vendor reads the agency''s tag', 'vendor', '', s_a,
          q_rt || '%7$L', 'MISSING', 'OK:0'],
    ARRAY['V2', 'V2  vendor reads tags on its own pool row', 'vendor', '', s_a || s_aa1,
          q_ra || $v$partnership_id = %4$L$v$, 'MISSING', 'OK:0'],
    ARRAY['V3', 'V3  vendor creates a tag in the agency', 'vendor', '', '',
          q_ti || $v$%1$L, 'Stage automation'$v$ || q_it, 'MISSING', 'E:42501'],
    ARRAY['V4', 'V4  vendor tags its own pool row', 'vendor', '', s_a,
          q_ai || $v$%4$L, %7$L, %1$L$v$ || q_it, 'MISSING', 'E:42501'],
    ARRAY['V5', 'V5  vendor renames the agency''s tag', 'vendor', '', s_a,
          q_tu || $v$'Forged' WHERE id = %7$L$v$ || q_ut, 'MISSING', 'OK:0'],
    ARRAY['V6', 'V6  vendor merges the agency''s tags', 'vendor', '', s_a || s_b,
          q_mg || $v$%7$L, %8$L)::text$v$, 'MISSING', 'E:P0002 OR E:42501'],
    ARRAY['V7', 'V7  vendor removes a tag from its pool row', 'vendor', '', s_a || s_aa1,
          q_ad || $v$partnership_id = %4$L$v$ || q_dt, 'MISSING', 'OK:0'],
    -- Z. anon.
    ARRAY['Z1', 'Z1  anon reads tags', 'anon', '', s_a,
          $v$SELECT count(*)::text FROM public.vendor_expertise_tags$v$, 'MISSING', 'OK:0 OR E:42501'],
    ARRAY['Z2', 'Z2  anon reads vendor tags', 'anon', '', s_a || s_aa1,
          $v$SELECT count(*)::text FROM public.vendor_expertise_assignments$v$, 'MISSING', 'OK:0 OR E:42501'],
    ARRAY['Z3', 'Z3  anon creates a tag', 'anon', '', '',
          q_ti || $v$%1$L, 'Stage automation'$v$ || q_it, 'MISSING', 'E:42501'],
    ARRAY['Z4', 'Z4  anon calls the merge', 'anon', '', s_a || s_b,
          q_mg || $v$%7$L, %8$L)::text$v$, 'MISSING', 'E:42501'],
    ARRAY['Z5', 'Z5  anon calls the normalization', 'anon', '', '',
          $v$SELECT public.vendor_expertise_normalize('x')$v$, 'MISSING', 'E:42501']
  ];

  v_n := array_length(sc, 1);
  IF v_n <> 48 OR array_length(sc, 2) <> 8 THEN
    RAISE EXCEPTION 'THE TEST ITSELF IS BROKEN: % scenarios of % fields, expected 48 of 8', v_n, array_length(sc, 2);
  END IF;

  r_cls := array_fill('NOT RUN'::text, ARRAY[v_n * c_phases]);

  EXECUTE $c$SELECT count(*) FROM pg_policies WHERE schemaname = 'public'$c$ INTO v_cnt_before;
  EXECUTE v_pol_sql INTO v_pol_before;
  EXECUTE v_acl_sql INTO v_acl_before;

  ---------------------------------------------------------------------
  -- THE LOOP. EVERY SCENARIO RUNS IN EVERY PHASE; 125 is executed between phases.
  ---------------------------------------------------------------------
  FOR v_ph IN 1 .. c_phases LOOP

    EXECUTE v_fp_base_sql INTO v_fp0;
    IF to_regclass('public.vendor_expertise_tags') IS NOT NULL THEN
      EXECUTE v_fp_125_sql INTO v_txt;
      v_fp0 := v_fp0 || v_txt;
    END IF;

    FOR v_i IN 1 .. v_n LOOP
      v_idx := (v_i - 1) * c_phases + v_ph;
      v_actor := sc[v_i][3];
      v_uid := CASE v_actor WHEN 'm1' THEN v_u1 WHEN 'm2' THEN v_uz WHEN 'm3' THEN v_u3 WHEN 'vendor' THEN v_uv ELSE NULL END;

      v_nosubj := v_o1 IS NULL OR v_ps1 IS NULL OR v_u1 IS NULL
               OR (v_actor IN ('m1', 'm2', 'm3', 'vendor') AND v_uid IS NULL);
      FOREACH v_need IN ARRAY string_to_array(sc[v_i][4], ',') LOOP
        IF (v_need = 'oo' AND v_oo IS NULL) OR (v_need = 'psx' AND v_psx IS NULL)
           OR (v_need = 'ps2' AND v_ps2 IS NULL) THEN
          v_nosubj := true;
        END IF;
      END LOOP;

      IF v_nosubj THEN
        r_cls[v_idx] := 'NOSUBJECT';
      ELSE
        BEGIN
          RESET ROLE;
          PERFORM set_config('request.jwt.claims',    '', true);
          PERFORM set_config('request.jwt.claim.sub', '', true);
          IF auth.uid() IS NOT NULL THEN
            RAISE EXCEPTION 'owner state not clean: auth.uid() is %, expected NULL', auth.uid() USING ERRCODE = 'LG098';
          END IF;

          -- SETUP, as the owner. A missing object is MISSING; anything else is a TEST FAULT.
          IF sc[v_i][5] <> '' THEN
            BEGIN
              EXECUTE format(sc[v_i][5], v_o1, v_ov, v_oo, v_ps1, v_ps2, v_psx, v_ta, v_tb, v_tc, v_tx, v_uz);
            EXCEPTION WHEN OTHERS THEN
              IF SQLSTATE IN ('42P01', '42703', '42883') THEN
                RAISE EXCEPTION 'setup: object missing' USING ERRCODE = 'LG096';
              ELSE
                RAISE EXCEPTION 'setup failed (%): %', SQLSTATE, left(SQLERRM, 140) USING ERRCODE = 'LG098';
              END IF;
            END;
          END IF;

          -- IMPERSONATION, proved: identity, and for agency actors the two org helpers.
          BEGIN
            IF v_actor = 'anon' THEN
              SET LOCAL ROLE anon;
              IF current_user <> 'anon' OR auth.uid() IS NOT NULL THEN
                RAISE EXCEPTION 'impersonation mismatch (anon): current_user is %, uid %', current_user, auth.uid();
              END IF;
            ELSE
              PERFORM set_config('request.jwt.claims',    json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
              PERFORM set_config('request.jwt.claim.sub', v_uid::text, true);
              SET LOCAL ROLE authenticated;
              IF current_user <> 'authenticated' OR auth.uid() IS DISTINCT FROM v_uid THEN
                RAISE EXCEPTION 'impersonation mismatch (%): auth.uid() is %, expected %', v_actor, auth.uid(), v_uid;
              END IF;
              v_b1 := v_o1 IN (SELECT public.current_user_entitled_lead_org_ids());
              v_b2 := v_o1 IN (SELECT public.current_user_admin_org_ids());
              IF (v_actor = 'm1' AND NOT (v_b1 AND v_b2))
                 OR (v_actor = 'm2' AND NOT (v_b1 AND NOT v_b2))
                 OR (v_actor IN ('m3', 'vendor') AND v_b1)
                 OR (v_actor = 'm3' AND NOT (v_o3 IN (SELECT public.current_user_entitled_lead_org_ids()))) THEN
                RAISE EXCEPTION 'subject mismatch (%): entitled for o1 %, admin of o1 %', v_actor, v_b1, v_b2;
              END IF;
            END IF;
          EXCEPTION WHEN OTHERS THEN
            RAISE EXCEPTION 'impersonation failed (%): %', SQLSTATE, left(SQLERRM, 140) USING ERRCODE = 'LG098';
          END;

          v_parts := string_to_array(
            format(sc[v_i][6], v_o1, v_ov, v_oo, v_ps1, v_ps2, v_psx, v_ta, v_tb, v_tc, v_tx, v_uz),
            '|NEXT|');
          FOR v_k IN 1 .. array_length(v_parts, 1) - 1 LOOP
            EXECUTE v_parts[v_k];
          END LOOP;
          EXECUTE v_parts[array_length(v_parts, 1)] INTO v_txt;
          RESET ROLE;
          PERFORM set_config('request.jwt.claims',    '', true);
          PERFORM set_config('request.jwt.claim.sub', '', true);

          r_cls[v_idx] := 'OK:' || coalesce(v_txt, 'NULL');
          RAISE EXCEPTION 'scenario % complete: undoing it', sc[v_i][1] USING ERRCODE = 'LG097';
        EXCEPTION
          WHEN sqlstate 'LG097' THEN
            NULL;
          WHEN OTHERS THEN
            r_cls[v_idx] := CASE
              WHEN SQLSTATE = 'LG098' THEN 'FAULT:LG098 ' || left(SQLERRM, 140)
              WHEN SQLSTATE IN ('LG096', '42P01', '42703', '42883') THEN 'MISSING'
              ELSE 'E:' || SQLSTATE
            END;
        END;
      END IF;

      RESET ROLE;
      PERFORM set_config('request.jwt.claims',    '', true);
      PERFORM set_config('request.jwt.claim.sub', '', true);
      EXECUTE v_fp_base_sql INTO v_fp;
      IF to_regclass('public.vendor_expertise_tags') IS NOT NULL THEN
        EXECUTE v_fp_125_sql INTO v_txt;
        v_fp := v_fp || v_txt;
      END IF;
      v_iso_runs := v_iso_runs + 1;
      IF v_fp IS DISTINCT FROM v_fp0 THEN
        v_iso_bad  := v_iso_bad + 1;
        v_iso_note := v_iso_note || ' ' || sc[v_i][1] || '/phase ' || v_ph || ';';
      END IF;
    END LOOP;

    -- The migration code, executed between phases, in this transaction, as the owner.
    IF v_ph = 1 THEN
      RESET ROLE;
      PERFORM set_config('request.jwt.claims',    '', true);
      PERFORM set_config('request.jwt.claim.sub', '', true);
      EXECUTE v_part_sql INTO v_part_before;
      BEGIN
        v_body := $m125$
-- >>> 125 BODY START
-- ---------------------------------------------------------------------
-- 0. FAIL-CLOSED PRE-FLIGHT, INSIDE THE TRANSACTION. Nothing is written before it.
-- ---------------------------------------------------------------------
DO $preflight$
DECLARE
  v_n bigint;
BEGIN
  -- 118's trusted path. Never weaken a guard to make this pass.
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '125 refuses to run: it must run with no end-user session (the SQL Editor role). auth.uid() is %, current_user is %.', auth.uid(), current_user
      USING ERRCODE = 'LG125';
  END IF;

  IF to_regprocedure('public.current_user_entitled_lead_org_ids()') IS NULL
     OR to_regprocedure('public.current_user_admin_org_ids()') IS NULL THEN
    RAISE EXCEPTION '125 refuses to run: current_user_entitled_lead_org_ids() (118) or current_user_admin_org_ids() (079) is missing.'
      USING ERRCODE = 'LG125';
  END IF;

  IF to_regclass('public.vendor_expertise_tags') IS NOT NULL
     OR to_regclass('public.vendor_expertise_assignments') IS NOT NULL
     OR to_regprocedure('public.vendor_expertise_normalize(text)') IS NOT NULL
     OR to_regprocedure('public.vendor_expertise_merge(uuid, uuid)') IS NOT NULL THEN
    RAISE EXCEPTION '125 refuses to run: a vendor_expertise table or function already exists. 125 is applied once; read the schema before going further.'
      USING ERRCODE = 'LG125';
  END IF;

  IF to_regclass('public.partnerships') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_attribute a
                     WHERE a.attrelid = 'public.partnerships'::regclass AND a.attname = 'lead_org_id'
                       AND a.attnum > 0 AND NOT a.attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_policies
                     WHERE schemaname = 'public' AND tablename = 'partnerships' AND cmd = 'SELECT'
                       AND qual LIKE '%lead_org_id%current_user_org_ids%') THEN
    RAISE EXCEPTION '125 refuses to run: partnerships.lead_org_id or the agency SELECT policy on it (079 "Agencies can view their partnerships") is missing.'
      USING ERRCODE = 'LG125';
  END IF;

  -- Captured for the post-check: exactly 7 policies are added.
  SELECT count(*) INTO v_n FROM pg_policies WHERE schemaname = 'public';
  PERFORM set_config('ligament.m125_policies', v_n::text, true);
END
$preflight$;


-- ---------------------------------------------------------------------
-- 1. THE NORMALIZATION. The duplicate key; lib/vendor-expertise.ts is the same rule.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.vendor_expertise_normalize(p_label text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT btrim(regexp_replace(translate(p_label, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'),
                              '[\x01-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f ]+', ' ', 'g'));
$fn$;

COMMENT ON FUNCTION public.vendor_expertise_normalize(text) IS
  'Migration 125. The duplicate key of an expertise label: ASCII A-Z lower-cased (translate, no locale), '
  'every run of ASCII non-alphanumerics and U+00A0 replaced by one space, trimmed; non-ASCII kept. '
  'lib/vendor-expertise.ts normalizeExpertiseLabel() is the same rule. Change both together or not at all.';

REVOKE EXECUTE ON FUNCTION public.vendor_expertise_normalize(text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.vendor_expertise_normalize(text) FROM anon;
GRANT  EXECUTE ON FUNCTION public.vendor_expertise_normalize(text) TO authenticated;
GRANT  EXECUTE ON FUNCTION public.vendor_expertise_normalize(text) TO service_role;


-- ---------------------------------------------------------------------
-- 2. THE TABLES.
-- ---------------------------------------------------------------------
CREATE TABLE public.vendor_expertise_tags (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_org_id      uuid        NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  label            text        NOT NULL,
  normalized_label text        GENERATED ALWAYS AS (public.vendor_expertise_normalize(label)) STORED,
  created_by       uuid        DEFAULT auth.uid() REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vendor_expertise_tags_label_shape
    CHECK (label = btrim(label) AND char_length(label) BETWEEN 1 AND 60),
  CONSTRAINT vendor_expertise_tags_label_has_text
    CHECK (public.vendor_expertise_normalize(label) <> ''),
  CONSTRAINT vendor_expertise_tags_org_label_unique UNIQUE (lead_org_id, normalized_label),
  CONSTRAINT vendor_expertise_tags_id_org_unique UNIQUE (id, lead_org_id)
);

COMMENT ON TABLE public.vendor_expertise_tags IS
  'Migration 125. One lead agency''s private expertise vocabulary (owner request 2026-11-06, R1). Never '
  'shared across organizations, never visible to vendors. One row per normalized label per organization.';

CREATE TABLE public.vendor_expertise_assignments (
  partnership_id uuid        NOT NULL REFERENCES public.partnerships (id) ON DELETE CASCADE,
  tag_id         uuid        NOT NULL,
  lead_org_id    uuid        NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  created_by     uuid        DEFAULT auth.uid() REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vendor_expertise_assignments_pkey PRIMARY KEY (partnership_id, tag_id),
  CONSTRAINT vendor_expertise_assignments_tag_fkey FOREIGN KEY (tag_id, lead_org_id)
    REFERENCES public.vendor_expertise_tags (id, lead_org_id)
);

COMMENT ON TABLE public.vendor_expertise_assignments IS
  'Migration 125. Which vendor pool rows (partnerships) carry which expertise tag (R2: several per row). '
  'The tag and the partnership belong to the same lead organization. A tag in use is removed only by '
  'vendor_expertise_merge().';

CREATE INDEX vendor_expertise_assignments_tag_idx ON public.vendor_expertise_assignments (tag_id);
CREATE INDEX vendor_expertise_assignments_org_idx ON public.vendor_expertise_assignments (lead_org_id);

REVOKE ALL ON TABLE public.vendor_expertise_tags        FROM PUBLIC;
REVOKE ALL ON TABLE public.vendor_expertise_tags        FROM anon;
REVOKE ALL ON TABLE public.vendor_expertise_tags        FROM authenticated;
REVOKE ALL ON TABLE public.vendor_expertise_assignments FROM PUBLIC;
REVOKE ALL ON TABLE public.vendor_expertise_assignments FROM anon;
REVOKE ALL ON TABLE public.vendor_expertise_assignments FROM authenticated;
GRANT SELECT, DELETE                          ON TABLE public.vendor_expertise_tags        TO authenticated;
GRANT INSERT (lead_org_id, label)             ON TABLE public.vendor_expertise_tags        TO authenticated;
GRANT UPDATE (label)                          ON TABLE public.vendor_expertise_tags        TO authenticated;
GRANT SELECT, DELETE                          ON TABLE public.vendor_expertise_assignments TO authenticated;
GRANT INSERT (partnership_id, tag_id, lead_org_id) ON TABLE public.vendor_expertise_assignments TO authenticated;
GRANT ALL ON TABLE public.vendor_expertise_tags        TO service_role;
GRANT ALL ON TABLE public.vendor_expertise_assignments TO service_role;


-- ---------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY. Agency only, through the paid lead agency helper (118). Seven policies.
-- ---------------------------------------------------------------------
ALTER TABLE public.vendor_expertise_tags        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_expertise_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "vendor_expertise_tags_entitled_select"
  ON public.vendor_expertise_tags AS PERMISSIVE FOR SELECT TO authenticated
  USING (lead_org_id IN (SELECT public.current_user_entitled_lead_org_ids()));

CREATE POLICY "vendor_expertise_tags_entitled_insert"
  ON public.vendor_expertise_tags AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (lead_org_id IN (SELECT public.current_user_entitled_lead_org_ids()));

-- R3: renaming is an organization admin's.
CREATE POLICY "vendor_expertise_tags_admin_update"
  ON public.vendor_expertise_tags AS PERMISSIVE FOR UPDATE TO authenticated
  USING      (lead_org_id IN (SELECT public.current_user_entitled_lead_org_ids())
              AND lead_org_id IN (SELECT public.current_user_admin_org_ids()))
  WITH CHECK (lead_org_id IN (SELECT public.current_user_entitled_lead_org_ids())
              AND lead_org_id IN (SELECT public.current_user_admin_org_ids()));

-- R3: deleting (the last step of a merge) is an organization admin's. A tag in use is refused by
-- the assignment foreign key (23503), so an admin cannot drop vendors' tags by deleting one.
CREATE POLICY "vendor_expertise_tags_admin_delete"
  ON public.vendor_expertise_tags AS PERMISSIVE FOR DELETE TO authenticated
  USING (lead_org_id IN (SELECT public.current_user_entitled_lead_org_ids())
         AND lead_org_id IN (SELECT public.current_user_admin_org_ids()));

CREATE POLICY "vendor_expertise_assignments_entitled_select"
  ON public.vendor_expertise_assignments AS PERMISSIVE FOR SELECT TO authenticated
  USING (lead_org_id IN (SELECT public.current_user_entitled_lead_org_ids()));

-- The partnership is read under the caller's own policies (079 "Agencies can view their
-- partnerships"), and must belong to the same lead organization as the tag.
CREATE POLICY "vendor_expertise_assignments_entitled_insert"
  ON public.vendor_expertise_assignments AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    lead_org_id IN (SELECT public.current_user_entitled_lead_org_ids())
    AND EXISTS (SELECT 1 FROM public.partnerships p
                 WHERE p.id = vendor_expertise_assignments.partnership_id
                   AND p.lead_org_id = vendor_expertise_assignments.lead_org_id)
  );

-- R3: any member may take a tag off a vendor, as they may put one on.
CREATE POLICY "vendor_expertise_assignments_entitled_delete"
  ON public.vendor_expertise_assignments AS PERMISSIVE FOR DELETE TO authenticated
  USING (lead_org_id IN (SELECT public.current_user_entitled_lead_org_ids()));


-- ---------------------------------------------------------------------
-- 4. THE MERGE. Invoker rights: every statement below runs under the caller's own policies.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.vendor_expertise_merge(p_source uuid, p_target uuid)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_source_org uuid;
  v_target_org uuid;
  v_added      integer;
  v_deleted    integer;
BEGIN
  IF p_source IS NULL OR p_target IS NULL OR p_source = p_target THEN
    RAISE EXCEPTION 'Choose two different expertise tags to merge.' USING ERRCODE = '22023';
  END IF;

  SELECT t.lead_org_id INTO v_source_org FROM public.vendor_expertise_tags t WHERE t.id = p_source;
  SELECT t.lead_org_id INTO v_target_org FROM public.vendor_expertise_tags t WHERE t.id = p_target;
  IF v_source_org IS NULL OR v_target_org IS NULL OR v_source_org <> v_target_org THEN
    RAISE EXCEPTION 'That expertise tag could not be found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT coalesce(v_source_org IN (SELECT public.current_user_admin_org_ids()), false) THEN
    RAISE EXCEPTION 'Only an organization admin can merge expertise tags.'
      USING ERRCODE = '42501',
            DETAIL  = 'Any member can add a tag; renaming and merging are limited to owners and admins (migration 125, R3).';
  END IF;

  -- Every vendor carrying the source keeps the meaning: it gets the target.
  INSERT INTO public.vendor_expertise_assignments (partnership_id, tag_id, lead_org_id)
  SELECT a.partnership_id, p_target, a.lead_org_id
    FROM public.vendor_expertise_assignments a
   WHERE a.tag_id = p_source
  ON CONFLICT (partnership_id, tag_id) DO NOTHING;
  GET DIAGNOSTICS v_added = ROW_COUNT;

  DELETE FROM public.vendor_expertise_assignments a WHERE a.tag_id = p_source;

  DELETE FROM public.vendor_expertise_tags t WHERE t.id = p_source;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted <> 1 THEN
    RAISE EXCEPTION 'The merge did not complete: the source tag could not be removed.' USING ERRCODE = '42501';
  END IF;

  RETURN v_added;
END;
$fn$;

COMMENT ON FUNCTION public.vendor_expertise_merge(uuid, uuid) IS
  'Migration 125 (R3). Merge one expertise tag into another of the same organization: every vendor '
  'carrying the source gets the target, then the source is removed. Returns how many vendors newly '
  'gained the target. SECURITY INVOKER: runs under the caller''s policies. Organization admins only '
  '(42501); unknown or foreign tag P0002; same tag twice 22023.';

REVOKE EXECUTE ON FUNCTION public.vendor_expertise_merge(uuid, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.vendor_expertise_merge(uuid, uuid) FROM anon;
GRANT  EXECUTE ON FUNCTION public.vendor_expertise_merge(uuid, uuid) TO authenticated;
GRANT  EXECUTE ON FUNCTION public.vendor_expertise_merge(uuid, uuid) TO service_role;


-- ---------------------------------------------------------------------
-- 5. POST-CHECK AND RESULT. Any shortfall aborts the file: nothing is committed.
-- ---------------------------------------------------------------------
DO $post$
DECLARE
  v_before text := current_setting('ligament.m125_policies', true);
  v_after  bigint;
  v_new    bigint;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  SELECT count(*) INTO v_new FROM pg_policies
   WHERE schemaname = 'public' AND tablename IN ('vendor_expertise_tags', 'vendor_expertise_assignments')
     AND roles = ARRAY['authenticated']::name[];
  IF v_before IS NULL OR v_after <> v_before::bigint + 7 OR v_new <> 7 THEN
    RAISE EXCEPTION '125 stopped: expected exactly 7 new policies, all TO authenticated (before %, after %, new %). Nothing was committed.', v_before, v_after, v_new
      USING ERRCODE = 'LG125';
  END IF;

  IF NOT (SELECT bool_and(c.relrowsecurity) FROM pg_class c
           WHERE c.oid IN ('public.vendor_expertise_tags'::regclass, 'public.vendor_expertise_assignments'::regclass)) THEN
    RAISE EXCEPTION '125 stopped: row level security is not enabled on both tables. Nothing was committed.' USING ERRCODE = 'LG125';
  END IF;

  IF public.vendor_expertise_normalize('  Theatrical--LIGHTING!! ') IS DISTINCT FROM 'theatrical lighting' THEN
    RAISE EXCEPTION '125 stopped: vendor_expertise_normalize() does not produce the documented key. Nothing was committed.' USING ERRCODE = 'LG125';
  END IF;

  RAISE NOTICE E'125 APPLIED.\n  vendor_expertise_tags, vendor_expertise_assignments: RLS through current_user_entitled_lead_org_ids(); rename and merge admins only\n  vendor_expertise_normalize(text), vendor_expertise_merge(uuid, uuid): SECURITY INVOKER, pinned, no anon EXECUTE\n  public policies: % before, % after (+7)',
    v_before, v_after;
END
$post$;
-- <<< 125 BODY END
        $m125$;
        EXECUTE v_body;
      EXCEPTION WHEN OTHERS THEN
        -- The migration did not run, so phase 2 would only repeat the old behavior. Stop here and
        -- report this one error, whole. The context quotes the migration's text; it is abbreviated.
        GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT, v_err_detail = PG_EXCEPTION_DETAIL,
                                v_err_hint = PG_EXCEPTION_HINT, v_err_context = PG_EXCEPTION_CONTEXT;
        RAISE EXCEPTION '%', E'\n=====================================================\n'
          || E'DO NOT APPLY 125.  THE MIGRATION ITSELF RAISED, so phase 2 did not run and nothing else is reported.\n'
          || E'=====================================================\n'
          || 'SQLSTATE : ' || v_err_state || E'\n'
          || 'MESSAGE  : ' || v_err_msg || E'\n'
          || 'DETAIL   : ' || coalesce(nullif(v_err_detail, ''), '(none)') || E'\n'
          || 'HINT     : ' || coalesce(nullif(v_err_hint, ''), '(none)') || E'\n'
          || 'CONTEXT  : ' || coalesce(nullif(replace(v_err_context, v_body, '(the inlined 125 body)'), ''), '(none)') || E'\n'
          || E'LG125 is the pre-flight or post-check refusing on purpose: read the message. Any other code is a fault in the file.\n'
          || E'If it is a syntax error with no line above: run the migration file itself with COMMIT changed to ROLLBACK, which shows the line.\n'
          || E'The transaction is rolled back with this error.\n';
      END;
      EXECUTE v_part_sql INTO v_part_after;
      IF to_regclass('public.vendor_expertise_tags') IS NOT NULL THEN
        EXECUTE $c$SELECT (SELECT count(*) FROM public.vendor_expertise_tags)::text || ' tags, '
                       || (SELECT count(*) FROM public.vendor_expertise_assignments)::text || ' assignments'$c$
          INTO v_rows_after;
      END IF;
    END IF;
  END LOOP;

  RESET ROLE;
  PERFORM set_config('request.jwt.claims',    '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  EXECUTE $c$SELECT count(*) FROM pg_policies WHERE schemaname = 'public'$c$ INTO v_cnt_after;
  EXECUTE v_pol_sql INTO v_pol_after;
  EXECUTE v_acl_sql INTO v_acl_after;

  ---------------------------------------------------------------------
  -- JUDGEMENT, exactly 121's: phase 1 mismatch INCONCLUSIVE, phase 2 mismatch FAIL.
  -- An expectation may list several accepted values separated by ' OR '.
  ---------------------------------------------------------------------
  FOR v_i IN 1 .. v_n LOOP
    v_ran := v_ran + 1;
    v_logged := v_logged + 1;
    v_ba := v_ba || '  ' || sc[v_i][2] || E'\n';
    v_st := 'PASS';
    v_detail := '';
    v_same := true;
    v_all_nosubj := true;
    FOR v_k IN 1 .. c_phases LOOP
      v_idx := (v_i - 1) * c_phases + v_k;
      v_cls := r_cls[v_idx];
      v_exp := sc[v_i][6 + v_k];
      IF v_exp IS DISTINCT FROM sc[v_i][7] THEN v_same := false; END IF;
      IF v_cls <> 'NOSUBJECT' THEN v_all_nosubj := false; END IF;
      v_ba := v_ba || format(E'      phase %s : %s   (expected %s)\n', v_k, v_cls, v_exp);
      IF v_cls LIKE 'FAULT%' OR v_cls = 'NOSUBJECT' OR v_cls = 'NOT RUN' THEN
        IF v_st = 'PASS' THEN v_st := 'INCONCLUSIVE'; END IF;
        v_detail := v_detail || format(' [phase %s: %s]', v_k, CASE WHEN v_cls = 'NOSUBJECT' THEN 'NO SUBJECT' ELSE v_cls END);
      ELSIF NOT (v_cls = ANY (string_to_array(v_exp, ' OR '))) THEN
        IF v_k = 1 THEN
          IF v_st = 'PASS' THEN v_st := 'INCONCLUSIVE'; END IF;
          v_detail := v_detail || format(' [BEFORE state is not what the test assumes: got %s, expected %s]', v_cls, v_exp);
        ELSE
          v_st := 'FAIL';
          v_detail := v_detail || format(' [phase %s: got %s, expected %s]', v_k, v_cls, v_exp);
        END IF;
      END IF;
    END LOOP;
    IF v_st = 'PASS' AND v_same THEN v_detail := v_detail || ' (NOT DISCRIMINATING: same expectation in every phase)'; END IF;
    IF v_st = 'INCONCLUSIVE' AND v_all_nosubj AND sc[v_i][1] = ANY (c_by_design) THEN
      v_inconc_dsg := v_inconc_dsg + 1;
      v_dsg_ids := v_dsg_ids || CASE WHEN v_dsg_ids = '' THEN '' ELSE ', ' END || sc[v_i][1];
      v_detail := v_detail || ' (BY DESIGN)';
    END IF;
    IF v_st = 'PASS' THEN v_pass := v_pass + 1;
    ELSIF v_st = 'FAIL' THEN v_fail := v_fail + 1;
    ELSE v_inconc := v_inconc + 1; END IF;
    v_lines := v_lines || E'\n  ' || rpad(sc[v_i][2], 66) || rpad(v_st, 14) || v_detail;
  END LOOP;

  -- S1. The public policy count is N before and N + 7 after.
  v_ok := v_cnt_after = v_cnt_before + 7;
  v_detail := format('(before %s ; after %s ; expected after = before + 7)', v_cnt_before, v_cnt_after);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S1  public policy count N before, N + 7 after', 66) || rpad('PASS', 14) || v_detail;
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S1  public policy count N before, N + 7 after', 66) || rpad('FAIL', 14) || v_detail; END IF;

  -- S2. No policy outside the two new tables changed.
  v_ok := v_pol_before IS NOT DISTINCT FROM v_pol_after;
  v_detail := format('(before %s ; after %s)', v_pol_before, v_pol_after);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S2  no other policy changed', 66) || rpad('PASS', 14) || v_detail;
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S2  no other policy changed', 66) || rpad('FAIL', 14) || v_detail; END IF;

  -- S3. Exactly the seven named policies, TO authenticated; RLS enabled on both tables.
  SELECT count(*) = 7
         AND bool_and(roles = ARRAY['authenticated']::name[])
         AND bool_and((tablename::text, policyname::text, cmd::text) IN (
               ('vendor_expertise_tags', 'vendor_expertise_tags_entitled_select', 'SELECT'),
               ('vendor_expertise_tags', 'vendor_expertise_tags_entitled_insert', 'INSERT'),
               ('vendor_expertise_tags', 'vendor_expertise_tags_admin_update', 'UPDATE'),
               ('vendor_expertise_tags', 'vendor_expertise_tags_admin_delete', 'DELETE'),
               ('vendor_expertise_assignments', 'vendor_expertise_assignments_entitled_select', 'SELECT'),
               ('vendor_expertise_assignments', 'vendor_expertise_assignments_entitled_insert', 'INSERT'),
               ('vendor_expertise_assignments', 'vendor_expertise_assignments_entitled_delete', 'DELETE')))
    INTO v_ok
  FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('vendor_expertise_tags', 'vendor_expertise_assignments');
  v_ok := coalesce(v_ok, false)
          AND coalesce((SELECT count(*) = 2 AND bool_and(c.relrowsecurity) FROM pg_class c
                         WHERE c.oid IN (to_regclass('public.vendor_expertise_tags'), to_regclass('public.vendor_expertise_assignments'))), false);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S3  seven named policies TO authenticated; RLS on both tables', 66) || rpad('PASS', 14);
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S3  seven named policies TO authenticated; RLS on both tables', 66) || rpad('FAIL', 14) || '(read 125''s V1)'; END IF;

  -- S4. The grants, exactly the ruled ones.
  v_ok := false;
  IF to_regclass('public.vendor_expertise_tags') IS NOT NULL AND to_regclass('public.vendor_expertise_assignments') IS NOT NULL THEN
    v_ok := has_table_privilege('authenticated', 'public.vendor_expertise_tags', 'SELECT')
        AND has_table_privilege('authenticated', 'public.vendor_expertise_tags', 'DELETE')
        AND NOT has_table_privilege('authenticated', 'public.vendor_expertise_tags', 'UPDATE')
        AND NOT has_table_privilege('authenticated', 'public.vendor_expertise_tags', 'INSERT')
        AND has_column_privilege('authenticated', 'public.vendor_expertise_tags', 'label', 'UPDATE')
        AND NOT has_column_privilege('authenticated', 'public.vendor_expertise_tags', 'lead_org_id', 'UPDATE')
        AND has_column_privilege('authenticated', 'public.vendor_expertise_tags', 'label', 'INSERT')
        AND has_column_privilege('authenticated', 'public.vendor_expertise_tags', 'lead_org_id', 'INSERT')
        AND NOT has_column_privilege('authenticated', 'public.vendor_expertise_tags', 'id', 'INSERT')
        AND NOT has_column_privilege('authenticated', 'public.vendor_expertise_tags', 'created_by', 'INSERT')
        AND has_table_privilege('authenticated', 'public.vendor_expertise_assignments', 'SELECT')
        AND has_table_privilege('authenticated', 'public.vendor_expertise_assignments', 'DELETE')
        AND NOT has_any_column_privilege('authenticated', 'public.vendor_expertise_assignments', 'UPDATE')
        AND has_column_privilege('authenticated', 'public.vendor_expertise_assignments', 'tag_id', 'INSERT')
        AND NOT has_column_privilege('authenticated', 'public.vendor_expertise_assignments', 'created_by', 'INSERT')
        AND NOT has_any_column_privilege('anon', 'public.vendor_expertise_tags', 'SELECT, INSERT, UPDATE')
        AND NOT has_table_privilege('anon', 'public.vendor_expertise_tags', 'DELETE')
        AND NOT has_any_column_privilege('anon', 'public.vendor_expertise_assignments', 'SELECT, INSERT, UPDATE')
        AND NOT has_table_privilege('anon', 'public.vendor_expertise_assignments', 'DELETE');
  END IF;
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S4  grants exactly as ruled; anon nothing', 66) || rpad('PASS', 14);
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S4  grants exactly as ruled; anon nothing', 66) || rpad('FAIL', 14) || '(read 125''s V2)'; END IF;

  -- S5. Both functions: SECURITY INVOKER, search_path pinned, no EXECUTE for anon or PUBLIC;
  --     authenticated may execute; merge VOLATILE, normalize IMMUTABLE.
  SELECT count(*) = 2
         AND bool_and(NOT p.prosecdef
                      AND array_to_string(p.proconfig, ',') = 'search_path=public, pg_temp'
                      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
                      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
                      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
                      AND p.provolatile::text = CASE p.proname WHEN 'vendor_expertise_merge' THEN 'v' ELSE 'i' END)
    INTO v_ok
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('vendor_expertise_normalize', 'vendor_expertise_merge');
  v_ok := coalesce(v_ok, false);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S5  functions: invoker, pinned; anon and PUBLIC no EXECUTE', 66) || rpad('PASS', 14);
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S5  functions: invoker, pinned; anon and PUBLIC no EXECUTE', 66) || rpad('FAIL', 14) || '(read 125''s V3)'; END IF;

  -- S6. No table, column or function grant changed outside the four new objects.
  v_ok := v_acl_before IS NOT DISTINCT FROM v_acl_after;
  v_detail := format('(before %s ; after %s)', v_acl_before, v_acl_after);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S6  no grant outside the new objects changed', 66) || rpad('PASS', 14) || v_detail;
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S6  no grant outside the new objects changed', 66) || rpad('FAIL', 14) || v_detail; END IF;

  -- S7. One normalized label per organization: the unique constraint exists as written.
  SELECT count(*) = 1 INTO v_ok
    FROM pg_constraint k
   WHERE k.conrelid = to_regclass('public.vendor_expertise_tags')
     AND k.conname = 'vendor_expertise_tags_org_label_unique' AND k.contype::text = 'u'
     AND pg_get_constraintdef(k.oid) = 'UNIQUE (lead_org_id, normalized_label)';
  v_ok := coalesce(v_ok, false);
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S7  UNIQUE (lead_org_id, normalized_label)', 66) || rpad('PASS', 14);
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S7  UNIQUE (lead_org_id, normalized_label)', 66) || rpad('FAIL', 14); END IF;

  -- S8. 125 writes no row: no tag, no assignment, every partnerships row unchanged.
  v_ok := v_part_before IS NOT NULL AND v_part_before IS NOT DISTINCT FROM v_part_after
          AND v_rows_after IS NOT DISTINCT FROM '0 tags, 0 assignments';
  v_detail := format('(partnerships before %s ; after %s ; new tables %s)', coalesce(v_part_before, 'unread'),
                     coalesce(v_part_after, 'unread'), coalesce(v_rows_after, 'unread'));
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S8  the migration writes no row', 66) || rpad('PASS', 14) || v_detail;
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S8  the migration writes no row', 66) || rpad('FAIL', 14) || v_detail; END IF;

  -- S9. The SQL key equals lib/vendor-expertise.ts on the shared vectors
  --     (lib/vendor-expertise.test.ts, SHARED_NORMALIZATION_VECTORS).
  v_ok := false;
  v_norm_got := 'not run';
  IF to_regprocedure('public.vendor_expertise_normalize(text)') IS NOT NULL THEN
    EXECUTE $c$SELECT string_agg(coalesce(public.vendor_expertise_normalize(v.i), 'NULL'), '|' ORDER BY v.n)
                 FROM (VALUES (1, 'Theatrical Lighting'), (2, '  theatrical-LIGHTING!! '), (3, 'AV/Lighting & Sound'),
                              (4, '3D  projection'), (5, 'Caf' || chr(233) || '_Cr' || chr(232) || 'me'), (6, '!!!'),
                              (7, 'a' || chr(160) || 'b'), (8, 'Rigging (Motors)')) AS v(n, i)$c$
      INTO v_norm_got;
    v_ok := v_norm_got = 'theatrical lighting|theatrical lighting|av lighting sound|3d projection|caf' || chr(233)
                         || ' cr' || chr(232) || 'me||a b|rigging motors';
  END IF;
  v_ran := v_ran + 1; v_logged := v_logged + 1;
  IF v_ok THEN v_pass := v_pass + 1; v_lines := v_lines || E'\n  ' || rpad('S9  SQL normalization equals the TypeScript vectors', 66) || rpad('PASS', 14);
  ELSE v_fail := v_fail + 1; v_lines := v_lines || E'\n  ' || rpad('S9  SQL normalization equals the TypeScript vectors', 66) || rpad('FAIL', 14) || '(got ' || v_norm_got || ')'; END IF;

  ---------------------------------------------------------------------
  -- VERDICT + REPORT. Self-checks outrank everything.
  ---------------------------------------------------------------------
  -- M. Reached only when the inlined migration ran to the end: any error stops the test at the apply.
  v_pass := v_pass + 1;
  v_lines := v_lines || E'\n  ' || rpad('M   the migration code ran without error', 66) || rpad('PASS', 14) || '(the inlined migration executed to the end)';
  v_ran := v_ran + 1; v_logged := v_logged + 1;

  IF v_logged <> v_ran OR v_pass + v_fail + v_inconc <> v_logged OR v_ran <> c_expected + 1 OR v_iso_bad > 0 THEN
    v_verdict_text := 'THE TEST ITSELF IS BROKEN. No verdict below can be trusted, including a clean one.';
    v_headline := format('DO NOT APPLY 125.  THE TEST ITSELF IS BROKEN: ran=%s logged=%s pass=%s fail=%s inconclusive=%s (expected ran %s); isolation failures=%s%s.',
                         v_ran, v_logged, v_pass, v_fail, v_inconc, c_expected + 1, v_iso_bad,
                         CASE WHEN v_iso_bad > 0 THEN ' [a scenario leaked into the next:' || v_iso_note || ']' ELSE '' END);
  ELSIF v_fail = 0 AND v_inconc = 0 AND v_pass = c_expected + 1 THEN
    v_verdict_text := 'SAFE TO APPLY 125.';
    v_headline := format('SAFE TO APPLY 125.  All %s assertions passed.', v_pass);
  ELSIF v_fail = 0 AND v_inconc = v_inconc_dsg AND v_pass + v_inconc = c_expected + 1 THEN
    v_verdict_text := 'SAFE TO APPLY 125. Every INCONCLUSIVE row is a by-design NO SUBJECT (no member of a second paid lead agency).';
    v_headline := format('SAFE TO APPLY 125 (%s INCONCLUSIVE BY DESIGN: %s).  %s assertions passed.', v_inconc_dsg, v_dsg_ids, v_pass);
  ELSIF v_fail = 0 THEN
    v_verdict_text := 'nothing is BROKEN, but an assertion not INCONCLUSIVE by design could not be exercised. Settle it before applying.';
    v_headline := format('DO NOT APPLY 125 YET.  %s assertion(s) INCONCLUSIVE (%s by design) - nothing FAILED, but the run does NOT show 125 does what it claims.', v_inconc, v_inconc_dsg);
  ELSE
    v_verdict_text := 'DO NOT APPLY. Read every FAIL row below.';
    v_headline := format('DO NOT APPLY 125.  %s assertion(s) FAILED.', v_fail);
  END IF;

  v_report :=
       E'\n=====================================================\n'
    || v_headline || E'\n'
    || E'=====================================================\n'
    || format(E'assertions run  : %s   (expected %s: 48 scenarios + 9 self-checks + M)\n', v_ran, c_expected + 1)
    || format(E'PASS            : %s\n', v_pass)
    || format(E'FAIL            : %s   (expected 0)\n', v_fail)
    || format(E'INCONCLUSIVE    : %s   (%s by design: X8, X9, X10 when there is no second paid lead agency member; NO SUBJECT counts here)\n', v_inconc, v_inconc_dsg)
    || format(E'isolation check : %s scenario run(s) compared to the pre-phase fingerprint of org_members, profiles.active_org_id and the two new tables: %s\n',
              v_iso_runs, CASE WHEN v_iso_bad = 0 THEN 'OK' ELSE 'BROKEN' || v_iso_note END)
    || format(E'policies        : %s public before, %s after (expected after = before + 7)\n', v_cnt_before, v_cnt_after)
    || format(E'SUBJECT         : lead org %s, admin %s, pool rows %s and %s; vendor %s of org %s; member stand-in %s; second agency %s member %s; other org %s pool row %s\n',
              coalesce(v_o1::text, 'NONE'), coalesce(v_u1::text, 'NONE'), coalesce(v_ps1::text, 'NONE'),
              coalesce(v_ps2::text, 'NONE'), coalesce(v_uv::text, 'NONE'), coalesce(v_ov::text, 'NONE'),
              coalesce(v_uz::text, 'NONE'), coalesce(v_o3::text, 'NONE'), coalesce(v_u3::text, 'NONE'),
              coalesce(v_oo::text, 'NONE'), coalesce(v_psx::text, 'NONE'))
    || 'VERDICT         : ' || v_verdict_text || E'\n'
    || E'\nEVERY SCENARIO, IN EVERY PHASE\n  phase 1 = BEFORE 125\n  phase 2 = AFTER 125\n'
    || v_ba
    || E'-----------------------------------------------------'
    || v_lines
    || E'\n=====================================================\n'
    || E'This error IS the result. The transaction is rolled back with it.\n';

  RAISE EXCEPTION '%', v_report;
END
$test$;

-- THE BACKSTOP. Not reached on the expected path (the DO block ends in RAISE EXCEPTION).
ROLLBACK;
