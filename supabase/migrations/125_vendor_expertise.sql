-- =====================================================================
-- 125. VENDOR EXPERTISE: an agency-private vocabulary of free-text tags on vendor pool rows.
--
-- AUTHORED 2026-11-06 on feat/vendor-expertise (unattended run). NOT APPLIED. NOT RUN: there is no
-- Postgres and no credentials in the authoring session. The pre-apply test (125_preapply_test.sql)
-- is also the parse check. OWNER-RUN, in the Supabase SQL Editor.
-- Report: docs/vendor-expertise-report.md. Browser script: docs/test-script-vendor-expertise.md.
--
-- OWNER REQUEST (2026-11-06). On /agency/pool, an "Expertise" filter row after Designations. A term
-- is typed the first time; from then on it is an option in the filter and in the add or edit vendor
-- picker. RECOMMENDED ANSWERS BUILT HERE, OWNER CONFIRMATION REQUIRED BEFORE MERGE:
--   R1 each lead agency has its own PRIVATE vocabulary: never shared across agencies, never visible
--      to vendors;
--   R2 a vendor pool row can carry several tags;
--   R3 any member of the agency can add a tag and tag a vendor; renaming and merging tags is limited
--      to organization admins (org_members.role IN ('owner', 'admin'), 079:466-477).
--
-- WHAT A TAG HANGS ON. A pool row is a partnerships row (app/agency/pool/page.tsx:556-586, one per
-- lead organization and vendor contact, 084), so a tag is (partnership_id, tag_id) and the agency
-- is the partnership's lead_org_id. Active, Invited and Discovered rows are all partnerships rows.
--
-- WHAT IT DOES
--   1. public.vendor_expertise_normalize(text): the duplicate key. ASCII A-Z lower-cased with
--      translate() (no locale), every run of ASCII non-alphanumerics (space and punctuation) and
--      U+00A0 replaced by one space, trimmed. Non-ASCII characters are kept as typed. IMMUTABLE,
--      SECURITY INVOKER, search_path pinned. lib/vendor-expertise.ts normalizeExpertiseLabel() is
--      the same rule; the pre-apply test S9 checks both against the same vectors. Change them
--      together or not at all.
--   2. public.vendor_expertise_tags: id, lead_org_id, label (trimmed, 1-60 characters, must contain
--      a letter or digit), normalized_label (GENERATED from label, never written), created_by
--      (default auth.uid()), created_at. UNIQUE (lead_org_id, normalized_label): an exact normalized
--      duplicate is refused (23505) in the same organization only.
--   3. public.vendor_expertise_assignments: (partnership_id, tag_id) primary key, lead_org_id,
--      created_by, created_at. (tag_id, lead_org_id) references the tag's (id, lead_org_id), so a
--      tag of another organization cannot be attached (23503). The partnership's lead organization
--      is tied by the INSERT policy. A tag in use cannot be deleted (23503): only a merge removes it.
--   4. public.vendor_expertise_merge(source, target) RETURNS integer: every vendor carrying the
--      source gets the target (ON CONFLICT DO NOTHING), the source's assignments and the source are
--      deleted, the number of vendors that newly gained the target is returned. SECURITY INVOKER,
--      search_path pinned: it runs under the caller's own policies and adds no privilege. Admins of
--      the acting organization only (42501); a tag the caller cannot see is P0002; the same tag
--      twice is 22023.
--   RLS, TO authenticated only, through 118's current_user_entitled_lead_org_ids() (the caller's
--   ACTING organization when it is a PAID LEAD AGENCY; zero or one row):
--     tags         SELECT, INSERT  own organization
--                  UPDATE, DELETE  own organization AND current_user_admin_org_ids()
--     assignments  SELECT, DELETE  own organization
--                  INSERT          own organization AND the partnership's lead_org_id is the same
--     No vendor policy, no anon policy. 7 new policies.
--   GRANTS. Both tables: REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT ALL TO service_role.
--     authenticated: tags SELECT, DELETE, INSERT (lead_org_id, label), UPDATE (label);
--     assignments SELECT, DELETE, INSERT (partnership_id, tag_id, lead_org_id). No UPDATE on
--     assignments. id, created_by and created_at always take their defaults for a session.
--     Functions: EXECUTE revoked from PUBLIC and anon; granted to authenticated and service_role.
--   No existing table, policy, grant or row changes.
--
-- THE PRE-FLIGHT (LG125, fail-closed, inside the transaction; nothing is written when it refuses):
--   * the trusted path (no end-user session: the SQL Editor role);
--   * 118's current_user_entitled_lead_org_ids() and 079's current_user_admin_org_ids() exist;
--   * none of the four 125 objects exists yet (a second run is refused, not repeated);
--   * partnerships.lead_org_id exists and partnerships carries an agency SELECT policy on it (the
--     assignment INSERT check reads partnerships under the caller's policies).
--   The public policy count is NOT pinned: 122 to 124 are authored in parallel and may move it. It
--   is captured here and the post-check requires exactly 7 more.
--
-- DOWN: 125_vendor_expertise_down.sql. Refuses while any tag exists unless
--   SET LOCAL ligament.allow_drop_vendor_expertise = 'on' is run first in the same transaction.
--
-- =====================================================================
-- STOP-GATE. EVERY ONE OF THESE MUST BE TRUE BEFORE YOU PASTE THIS FILE.
-- =====================================================================
--   [ ] The owner has confirmed R1, R2 and R3 above (docs/vendor-expertise-report.md section 8).
--   [ ] The migration number is free: 122, 123 and 124 are applied or still numbered below 125, and
--       docs/ambient-capture-design.md section 7 (which sketches a "125") has been renumbered.
--   [ ] P1 below answers as EXPECTED.
--   [ ] The pre-apply test's first line reads "SAFE TO APPLY 125." or "SAFE TO APPLY 125 (3
--       INCONCLUSIVE BY DESIGN: X8, X9, X10)." (58 assertions; see its header).
--   [ ] The DRY RUN has been done and PROVED to have rolled back (P1 unchanged).
--
-- =====================================================================
-- APPLY SEQUENCE
-- =====================================================================
--   1. Run P1; record the answers. The code may be deployed before or after: it hides the Expertise
--      row and the pickers until the tables exist.
--   2. Paste supabase/migrations/125_preapply_test.sql and run it ONCE. The result is a red error
--      box; read its first line.
--   3. DRY RUN: replace the final COMMIT statement (line number at the foot of this header) with
--      ROLLBACK and run the file. Prove it rolled back: P1 must answer exactly as in step 1.
--   4. Restore the COMMIT statement and run the file for real.
--   5. Run V1 to V4. Each must return EXACTLY the EXPECTED values.
--   6. Update the migrations table in LIGAMENT_CONTEXT.md and the state of record.
--   Rollback: supabase/migrations/125_vendor_expertise_down.sql.
--
-- =====================================================================
-- PRE-FLIGHT CAPTURE. READ-ONLY.
-- =====================================================================
--
-- P1. 125 IS NOT PRESENT; THE HELPERS ARE. EXPECTED: null, null, null, null, non-null, non-null,
--     and the public policy count N (161 if nothing between 121 and 125 has moved it).
--   SELECT to_regclass('public.vendor_expertise_tags'), to_regclass('public.vendor_expertise_assignments'),
--          to_regprocedure('public.vendor_expertise_normalize(text)'),
--          to_regprocedure('public.vendor_expertise_merge(uuid, uuid)'),
--          to_regprocedure('public.current_user_entitled_lead_org_ids()'),
--          to_regprocedure('public.current_user_admin_org_ids()'),
--          (SELECT count(*) FROM pg_policies WHERE schemaname = 'public');
--
-- =====================================================================
-- VERIFICATION. RUN AFTER THE REAL COMMIT.
-- =====================================================================
--
-- V1. THE POLICIES. EXPECTED: seven rows, every one roles {authenticated}:
--     vendor_expertise_assignments  _entitled_delete DELETE, _entitled_insert INSERT, _entitled_select SELECT;
--     vendor_expertise_tags         _admin_delete DELETE, _admin_update UPDATE, _entitled_insert INSERT,
--                                   _entitled_select SELECT. And the public count is N + 7.
--   SELECT tablename, policyname, cmd, roles FROM pg_policies
--   WHERE schemaname = 'public' AND tablename LIKE 'vendor_expertise_%' ORDER BY 1, 2;
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'public';
--
-- V2. THE GRANTS. EXPECTED: t, t, f, t, f, f, t, f, f, f.
--   SELECT has_table_privilege('authenticated', 'public.vendor_expertise_tags', 'SELECT'),
--          has_column_privilege('authenticated', 'public.vendor_expertise_tags', 'label', 'UPDATE'),
--          has_column_privilege('authenticated', 'public.vendor_expertise_tags', 'lead_org_id', 'UPDATE'),
--          has_column_privilege('authenticated', 'public.vendor_expertise_tags', 'label', 'INSERT'),
--          has_column_privilege('authenticated', 'public.vendor_expertise_tags', 'created_by', 'INSERT'),
--          has_any_column_privilege('authenticated', 'public.vendor_expertise_assignments', 'UPDATE'),
--          has_table_privilege('authenticated', 'public.vendor_expertise_assignments', 'DELETE'),
--          has_table_privilege('anon', 'public.vendor_expertise_tags', 'SELECT'),
--          has_table_privilege('anon', 'public.vendor_expertise_assignments', 'SELECT'),
--          has_function_privilege('anon', 'public.vendor_expertise_merge(uuid, uuid)', 'EXECUTE');
--
-- V3. THE FUNCTIONS. EXPECTED: two rows, prosecdef f, proconfig {"search_path=public, pg_temp"};
--     merge provolatile v, normalize provolatile i.
--   SELECT p.proname, p.prosecdef, p.proconfig, p.provolatile FROM pg_proc p
--   WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'vendor_expertise_%' ORDER BY 1;
--
-- V4. NO ROW WRITTEN. EXPECTED: 0, 0.
--   SELECT (SELECT count(*) FROM public.vendor_expertise_tags), (SELECT count(*) FROM public.vendor_expertise_assignments);
--
-- BEGIN, COMMIT and body-marker line numbers of the transaction below (BODY START 143, BODY END 417):
-- BEGIN is at line 142 and COMMIT is at line 418.

BEGIN;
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
COMMIT;
