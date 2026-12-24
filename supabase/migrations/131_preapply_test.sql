-- =====================================================================
-- 131 PRE-APPLY TEST. ONE PASTE. APPLIES 131, READS AND WRITES, THEN ROLLS BACK.
--
-- AUTHORED 2026-12-24 on feat/131-confidentiality (unattended run). Run against a local copy of the live
-- structure with fictional rows, never against the live database. OWNER-RUN, in the Supabase SQL Editor.
--
-- The migration code inside the $m131$ string is 131_confidentiality.sql from the line "-- >>> 131 BODY START" to
-- the line "-- <<< 131 BODY END" inclusive, byte for byte. If you edit the migration, re-copy the marked block here.
--
-- HOW TO READ THE RESULT. It ALWAYS ends in a red error box: that is the rollback. Read the first line.
--   SAFE TO APPLY 131 ...   every assertion passed. Without a photo bucket on this database (staging), the same
--                           line says that one assertion was not needed.
--   DO NOT APPLY 131 ...    read the FAIL rows.
--   131 ITSELF RAISED ...   the migration refused or failed. Nothing else was judged; the box holds the
--                           database's own error.
--   There is no "inconclusive" answer. Anything the test cannot do is a FAIL.
--
-- WHAT IT NEEDS FROM THE LIVE DATABASE: nothing. It signs up eight people of its own, addresses ending in
-- "lg131.invalid", through the real sign-up trigger, and makes its own companies, projects, payments and bids. No
-- live name, address or amount is read into the result, and all of it is rolled back. While it runs (a few
-- seconds) it holds the locks of 131. Run it in a quiet minute.
--
-- Every scenario runs BEFORE and AFTER 131, each in its own savepoint. The letters are those of the migration.
-- =====================================================================

DO $test$
DECLARE
  c_expected CONSTANT integer := 108;
  v_body     CONSTANT text := $m131$
-- >>> 131 BODY START
-- ---------------------------------------------------------------------
-- 0. FAIL-CLOSED PRE-FLIGHT, INSIDE THE TRANSACTION. Nothing is written before it.
-- ---------------------------------------------------------------------
DO $preflight$
DECLARE
  v_have  int;
  v_n     bigint;
  v_text  text;
  v_store text;
  v_size  bigint;
  v_types text[];
BEGIN
  -- 118's trusted path. Never weaken a guard to make this pass.
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '131 refuses to run: it must run with no end-user session (the SQL Editor role). auth.uid() is %, current_user is %.', auth.uid(), current_user
      USING ERRCODE = 'LG131';
  END IF;

  IF to_regprocedure('public.current_user_org_ids()') IS NULL OR to_regprocedure('public.current_user_email()') IS NULL
     OR to_regprocedure('public.org_has_member_with_email(uuid, text)') IS NULL
     OR to_regprocedure('public.current_user_entitled_lead_org_ids()') IS NULL
     OR to_regprocedure('public.set_payment_received(uuid, boolean)') IS NULL OR to_regclass('public.payment_milestone_receipts') IS NULL
     OR to_regclass('public.vendor_invoices') IS NULL THEN
    RAISE EXCEPTION '131 refuses to run: something of 079, 118, 128 or 129 is missing. Apply those first.' USING ERRCODE = 'LG131';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'partnerships'
                  AND policyname = 'Agencies can create partnerships' AND with_check LIKE '%current_user_entitled_lead_org_ids()%') THEN
    RAISE EXCEPTION '131 refuses to run: 130 is not applied.' USING ERRCODE = 'LG131';
  END IF;
  SELECT string_agg(c.relname::text, ', ') INTO v_text FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity;
  IF v_text IS NOT NULL THEN
    RAISE EXCEPTION '131 refuses to run: row level security is off on: %.', v_text USING ERRCODE = 'LG131';
  END IF;
  IF to_regclass('auth.mfa_factors') IS NULL OR NOT has_table_privilege(current_user, 'auth.mfa_factors', 'SELECT') THEN
    RAISE EXCEPTION '131 refuses to run: this role cannot read auth.mfa_factors, so it cannot tell who set up two-step sign-in.' USING ERRCODE = 'LG131';
  END IF;
  -- A role that reads the table but sees no rows would find "nobody has a factor", and the second step would never be asked.
  IF row_security_active('auth.mfa_factors') THEN
    RAISE EXCEPTION '131 refuses to run: row level security hides auth.mfa_factors from this role, so it cannot tell who set up two-step sign-in.' USING ERRCODE = 'LG131';
  END IF;

  -- All of 131, or nothing of it.
  v_have := (to_regclass('public.organization_legal_details') IS NOT NULL)::int + (to_regclass('public.payment_milestone_private') IS NOT NULL)::int
          + (to_regclass('public.project_assignment_private') IS NOT NULL)::int + (to_regclass('public.money_history') IS NOT NULL)::int
          + (to_regclass('public.file_opens') IS NOT NULL)::int + (to_regclass('public.invitation_counts') IS NOT NULL)::int
          + (to_regprocedure('public.my_profile()') IS NOT NULL)::int + (to_regprocedure('public.second_step_ok()') IS NOT NULL)::int
          + (to_regprocedure('public.crossed_reference_guard()') IS NOT NULL)::int + (to_regprocedure('public.reserve_ai_analysis(uuid, boolean)') IS NOT NULL)::int;
  IF v_have NOT IN (0, 10) THEN
    RAISE EXCEPTION '131 refuses to run: % of its 10 parts are here. Something else made them, or 131 was half removed. Read the database first.', v_have
      USING ERRCODE = 'LG131';
  END IF;

  -- B. Nothing may be left where this file cannot see whose it is.
  SELECT count(*) INTO v_n FROM public.partnerships WHERE partnership_notes IS NOT NULL OR reliability_summary IS NOT NULL OR reliability_summary_generated_at IS NOT NULL;
  IF v_n > 0 THEN
    RAISE EXCEPTION '131 refuses to run: % partnerships still hold private notes or a reliability summary in the old columns. Run 106 and 108 first; they move them.', v_n USING ERRCODE = 'LG131';
  END IF;
  SELECT count(*) INTO v_n FROM public.partner_rfp_responses
   WHERE composite_score IS NOT NULL OR ai_summary_short IS NOT NULL OR ai_summary_detailed IS NOT NULL OR ai_summary_generated_at IS NOT NULL;
  IF v_n > 0 THEN
    RAISE EXCEPTION '131 refuses to run: % bids still hold the agency''s score or summary in the old columns. Run 110 first; it moves them.', v_n USING ERRCODE = 'LG131';
  END IF;

  -- A. Legal details: one company, one truth.
  SELECT count(*) INTO v_n FROM public.profiles p
   WHERE coalesce(nullif(btrim(legal_entity_name), ''), nullif(btrim(legal_entity_type), ''), nullif(btrim(legal_ein), ''), nullif(btrim(legal_address), ''), nullif(btrim(legal_state_of_incorporation), '')) IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.org_members m WHERE m.user_id = p.id);
  IF v_n > 0 THEN
    RAISE EXCEPTION '131 refuses to run: % people have legal details and belong to no company.', v_n USING ERRCODE = 'LG131';
  END IF;
  WITH held AS (
    SELECT DISTINCT ON (p.id) m.org_id, concat_ws('|', coalesce(btrim(legal_entity_name), ''), coalesce(btrim(legal_entity_type), ''), coalesce(btrim(legal_ein), ''), coalesce(btrim(legal_address), ''), coalesce(btrim(legal_state_of_incorporation), '')) AS said
      FROM public.profiles p JOIN public.org_members m ON m.user_id = p.id
     ORDER BY p.id, (m.org_id = p.active_org_id) DESC NULLS LAST, (m.role = 'owner') DESC, m.created_at, m.id)
  SELECT count(*) INTO v_n FROM (SELECT org_id FROM held WHERE said <> '||||' GROUP BY org_id HAVING count(DISTINCT said) > 1) x;
  IF v_n > 0 THEN
    RAISE EXCEPTION '131 refuses to run: in % companies, two people wrote different legal details. P3 in the header lists them.', v_n USING ERRCODE = 'LG131';
  END IF;

  -- K. File storage, when there is any.
  IF to_regclass('storage.buckets') IS NULL THEN
    v_store := 'not needed (no file storage on this database)';
  ELSE
    SELECT b.file_size_limit, b.allowed_mime_types INTO v_size, v_types FROM storage.buckets b WHERE b.id = 'avatars';
    IF NOT FOUND THEN
      v_store := 'not needed (no avatars bucket on this database)';
    ELSIF v_size IS NULL AND v_types IS NULL THEN
      v_store := 'APPLIED';
    ELSIF v_size = 5242880 AND v_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'] THEN
      v_store := 'already applied';
    ELSE
      RAISE EXCEPTION '131 refuses to run: the avatars bucket already has other limits (%, %). Read them first.', v_size, v_types USING ERRCODE = 'LG131';
    END IF;
  END IF;

  PERFORM set_config('ligament.m131_state', CASE v_have WHEN 0 THEN 'APPLIED' ELSE 'already applied' END, true);
  PERFORM set_config('ligament.m131_store', v_store, true);
  PERFORM set_config('ligament.m131_policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND policyname <> 'Second sign-in step when set up')::text, true);
END
$preflight$;

-- ---------------------------------------------------------------------
-- 1. L. THE SECOND STEP. True for everybody without a verified factor, and for the server's own key.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.second_step_ok()
  RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      OR NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified');
$fn$;
REVOKE ALL ON FUNCTION public.second_step_ok() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.second_step_ok() TO authenticated, service_role;

-- The three helpers every other rule and function asks. Same answers as before, for a finished sign-in.
CREATE OR REPLACE FUNCTION public.current_user_org_ids()
  RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT m.org_id
  FROM public.org_members m
  WHERE m.user_id = auth.uid()
    AND (SELECT public.second_step_ok());
$fn$;

CREATE OR REPLACE FUNCTION public.current_user_email()
  RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT p.email
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND (SELECT public.second_step_ok());
$fn$;

CREATE OR REPLACE FUNCTION public.current_user_entitled_lead_org_ids()
  RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  WITH memberships AS (
    SELECT m.org_id
    FROM public.org_members m
    WHERE m.user_id = auth.uid()
  ),
  acting AS (
    SELECT ms.org_id
    FROM memberships ms
    WHERE (SELECT count(*) FROM memberships) = 1
    UNION
    SELECT ms.org_id
    FROM memberships ms
    JOIN public.profiles p ON p.id = auth.uid() AND p.active_org_id = ms.org_id
    WHERE (SELECT count(*) FROM memberships) > 1
  )
  SELECT o.id
  FROM public.organizations o
  JOIN acting a ON a.org_id = o.id
  WHERE o.is_lead_agency IS TRUE
    AND o.is_paid IS TRUE
    AND (SELECT public.second_step_ok());
$fn$;

-- For functions that change these two tables with the owner's rights: set_active_org(), set_active_role(), set_project_lead().
CREATE OR REPLACE FUNCTION public.second_step_write_guard()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.second_step_ok() THEN
    RAISE EXCEPTION 'Enter the code from your authenticator app first.' USING ERRCODE = '42501',
      DETAIL = 'This person set up two-step sign-in and this session has not finished it (migration 131).';
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.second_step_write_guard() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER profiles_second_step_guard BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.second_step_write_guard();
CREATE OR REPLACE TRIGGER project_leads_second_step_guard BEFORE INSERT OR UPDATE ON public.project_leads
  FOR EACH ROW EXECUTE FUNCTION public.second_step_write_guard();

CREATE OR REPLACE FUNCTION public.current_user_is_admin()
  RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.is_admin IS TRUE) AND (SELECT public.second_step_ok());
$fn$;
REVOKE ALL ON FUNCTION public.current_user_is_admin() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_user_is_admin() TO authenticated, service_role;

-- The companies this person's companies have an ACTIVE partnership with, either way round.
CREATE OR REPLACE FUNCTION public.current_user_active_counterparty_org_ids()
  RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT p.vendor_org_id FROM public.partnerships p
   WHERE p.status = 'active' AND p.vendor_org_id IS NOT NULL AND p.lead_org_id IN (SELECT public.current_user_org_ids())
  UNION
  SELECT p.lead_org_id FROM public.partnerships p
   WHERE p.status = 'active' AND p.vendor_org_id IN (SELECT public.current_user_org_ids());
$fn$;
REVOKE ALL ON FUNCTION public.current_user_active_counterparty_org_ids() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_user_active_counterparty_org_ids() TO authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. A. LEGAL DETAILS OF A COMPANY
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organization_legal_details (
  org_id                       uuid        PRIMARY KEY REFERENCES public.organizations (id) ON DELETE CASCADE,
  legal_entity_name            text,
  legal_entity_type            text,
  legal_ein                    text,
  legal_address                text,
  legal_state_of_incorporation text,
  updated_by                   uuid        DEFAULT auth.uid() REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at                   timestamptz NOT NULL DEFAULT now(),
  updated_at                   timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.organization_legal_details IS 'Tax number, legal name and address of a company. Members read and write; the other company reads while the partnership is active (migration 131).';
ALTER TABLE public.organization_legal_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_legal_details FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.organization_legal_details TO authenticated;
GRANT ALL ON public.organization_legal_details TO service_role;
DROP POLICY IF EXISTS "Members keep their company's legal details" ON public.organization_legal_details;
CREATE POLICY "Members keep their company's legal details" ON public.organization_legal_details AS PERMISSIVE FOR ALL TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids())) WITH CHECK (org_id IN (SELECT public.current_user_org_ids()));
DROP POLICY IF EXISTS "Active partners read legal details" ON public.organization_legal_details;
CREATE POLICY "Active partners read legal details" ON public.organization_legal_details AS PERMISSIVE FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.current_user_active_counterparty_org_ids()));

-- The company a person's details belong to: the one they work as, else the one they own. The company's main
-- contact is believed first; the pre-flight made sure nobody else says something different.
INSERT INTO public.organization_legal_details (org_id, legal_entity_name, legal_entity_type, legal_ein, legal_address, legal_state_of_incorporation, updated_by)
SELECT DISTINCT ON (h.org_id) h.org_id, h.n, h.t, h.e, h.a, h.s, h.id
  FROM (SELECT DISTINCT ON (p.id) p.id, m.org_id, nullif(btrim(p.legal_entity_name), '') AS n, nullif(btrim(p.legal_entity_type), '') AS t,
               nullif(btrim(p.legal_ein), '') AS e, nullif(btrim(p.legal_address), '') AS a, nullif(btrim(p.legal_state_of_incorporation), '') AS s
          FROM public.profiles p JOIN public.org_members m ON m.user_id = p.id
         ORDER BY p.id, (m.org_id = p.active_org_id) DESC NULLS LAST, (m.role = 'owner') DESC, m.created_at, m.id) h
  JOIN public.organizations o ON o.id = h.org_id
 WHERE coalesce(h.n, h.t, h.e, h.a, h.s) IS NOT NULL
 ORDER BY h.org_id, (o.primary_contact_user_id = h.id) DESC NULLS LAST, h.id
ON CONFLICT (org_id) DO NOTHING;

UPDATE public.profiles SET legal_entity_name = NULL, legal_entity_type = NULL, legal_ein = NULL, legal_address = NULL, legal_state_of_incorporation = NULL
 WHERE coalesce(legal_entity_name, legal_entity_type, legal_ein, legal_address, legal_state_of_incorporation) IS NOT NULL;

-- A rate card that an old version kept at the end of the bio goes to its own column. The bio is public.
DO $rates$
DECLARE
  c_mark CONSTANT text := E'\n\n__LIGAMENT_PARTNER_RATE_V1__\n';
  r      record;
  v_card jsonb;
BEGIN
  FOR r IN SELECT p.id, p.bio, p.rate_info FROM public.profiles p WHERE strpos(p.bio, c_mark) > 0 FOR UPDATE LOOP
    BEGIN
      v_card := substr(r.bio, strpos(r.bio, c_mark) + length(c_mark))::jsonb;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION '131 refuses to run: the rate card inside the bio of profile % cannot be read.', r.id USING ERRCODE = 'LG131';
    END;
    IF jsonb_typeof(v_card) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION '131 refuses to run: the rate card inside the bio of profile % cannot be read.', r.id USING ERRCODE = 'LG131';
    END IF;
    -- As the app reads it: where both name a partnership, the one in the bio wins.
    UPDATE public.profiles p
       SET rate_info = CASE
             WHEN p.rate_info IS NULL THEN v_card
             WHEN jsonb_typeof(v_card -> 'by_partnership_id') = 'object' AND jsonb_typeof(p.rate_info -> 'by_partnership_id') = 'object'
               THEN jsonb_set(p.rate_info, '{by_partnership_id}', (p.rate_info -> 'by_partnership_id') || (v_card -> 'by_partnership_id'))
             ELSE p.rate_info END,
           bio = nullif(rtrim(left(p.bio, strpos(p.bio, c_mark) - 1), E' \t\r\n'), '')
     WHERE p.id = r.id;
  END LOOP;
END
$rates$;

CREATE OR REPLACE FUNCTION public.profiles_moved_columns_guard()
  RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF coalesce(NEW.legal_entity_name, NEW.legal_entity_type, NEW.legal_ein, NEW.legal_address, NEW.legal_state_of_incorporation) IS NOT NULL THEN
    RAISE EXCEPTION 'That is not a field that can be stored on a profile.' USING ERRCODE = 'LG131',
      DETAIL = 'Legal details live in organization_legal_details since migration 131. This guard refuses every caller, the service role included.';
  END IF;
  IF strpos(NEW.bio, '__LIGAMENT_PARTNER_RATE_V1__') > 0 THEN
    RAISE EXCEPTION 'A rate card cannot be stored in the bio, which is public.' USING ERRCODE = 'LG131',
      DETAIL = 'Rate cards live in profiles.rate_info (migration 131).';
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.profiles_moved_columns_guard() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER profiles_moved_columns_guard BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_moved_columns_guard();

-- ---------------------------------------------------------------------
-- 3. A. RATES, TERMS AND CREDENTIALS. The table no longer answers for them; two functions do.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_profile()
  RETURNS SETOF public.profiles LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT p.* FROM public.profiles p WHERE p.id = auth.uid() AND (SELECT public.second_step_ok());
$fn$;
REVOKE ALL ON FUNCTION public.my_profile() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_profile() TO authenticated;

-- One person's rates, terms and credentials, for a colleague (all of it) or an ACTIVE counterpart (the rate card
-- of their own partnership only). Nobody else gets a row.
CREATE OR REPLACE FUNCTION public.profile_commercial_terms(p_profile_id uuid)
  RETURNS TABLE (id uuid, rate_info jsonb, payment_terms text, payment_terms_custom text, credentials jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  WITH mine AS (SELECT public.current_user_org_ids() AS org_id),
  theirs AS (SELECT m.org_id FROM public.org_members m WHERE m.user_id = p_profile_id),
  colleague AS (SELECT EXISTS (SELECT 1 FROM theirs t WHERE t.org_id IN (SELECT org_id FROM mine)) AS yes),
  active AS (
    SELECT ps.id FROM public.partnerships ps
     WHERE ps.status = 'active'
       AND ((ps.lead_org_id IN (SELECT org_id FROM mine) AND ps.vendor_org_id IN (SELECT org_id FROM theirs))
         OR (ps.vendor_org_id IN (SELECT org_id FROM mine) AND ps.lead_org_id IN (SELECT org_id FROM theirs)))
  )
  SELECT p.id,
         CASE WHEN c.yes OR jsonb_typeof(p.rate_info -> 'by_partnership_id') IS DISTINCT FROM 'object' THEN p.rate_info
              ELSE jsonb_build_object('by_partnership_id', coalesce(
                (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(p.rate_info -> 'by_partnership_id') e WHERE e.key IN (SELECT a.id::text FROM active a)), '{}'::jsonb)) END,
         p.payment_terms, p.payment_terms_custom, p.credentials
    FROM public.profiles p CROSS JOIN colleague c
   WHERE p.id = p_profile_id AND (c.yes OR EXISTS (SELECT 1 FROM active));
$fn$;
REVOKE ALL ON FUNCTION public.profile_commercial_terms(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.profile_commercial_terms(uuid) TO authenticated;

-- Column by column. A column added later is closed until somebody opens it on purpose.
REVOKE SELECT ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, email, full_name, company_name, role, created_at, updated_at, is_paid, linked_agency_id, is_discoverable, bio, location, website,
              agency_type, avatar_url, display_name, meeting_url, capabilities_overview_url, work_examples, reel_url, capabilities, active_role,
              company_website, secondary_role, company_logo_url, company_linkedin_url, personal_linkedin_url, default_nda_url, business_criteria, title, active_org_id)
  ON public.profiles TO anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. B. THE LAST OLD COLUMN WITHOUT A GUARD
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.moved_note_guard()
  RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp
AS $fn$
BEGIN
  -- The argument is the column that must stay empty.
  IF to_jsonb(NEW) ->> TG_ARGV[0] IS NOT NULL THEN
    RAISE EXCEPTION 'That is not a field that can be stored here: the vendor could read it.' USING ERRCODE = 'LG131',
      DETAIL = format('%s.%s must stay empty. The agency''s notes live in a private table since migrations 105 and 131. This guard refuses every caller, the service role included.', TG_TABLE_NAME, TG_ARGV[0]);
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.moved_note_guard() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER partnerships_notes_column_guard BEFORE INSERT OR UPDATE ON public.partnerships
  FOR EACH ROW EXECUTE FUNCTION public.moved_note_guard('partnership_notes');

-- ---------------------------------------------------------------------
-- 5. C. NOTES ON A PAYMENT AND ON AN ASSIGNMENT ARE THE AGENCY'S
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payment_milestone_private (
  milestone_id uuid        PRIMARY KEY REFERENCES public.payment_milestones (id) ON DELETE CASCADE,
  notes        text        NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.project_assignment_private (
  assignment_id uuid        PRIMARY KEY REFERENCES public.project_assignments (id) ON DELETE CASCADE,
  notes         text        NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.payment_milestone_private IS 'The agency''s own notes on a payment. The vendor cannot read them (migration 131).';
COMMENT ON TABLE public.project_assignment_private IS 'The agency''s own notes on an assignment. The vendor cannot read them (migration 131).';
ALTER TABLE public.payment_milestone_private ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_assignment_private ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_milestone_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.project_assignment_private FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_milestone_private TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_assignment_private TO authenticated;
GRANT ALL ON public.payment_milestone_private TO service_role;
GRANT ALL ON public.project_assignment_private TO service_role;

DROP POLICY IF EXISTS "The agency reads its payment notes" ON public.payment_milestone_private;
CREATE POLICY "The agency reads its payment notes" ON public.payment_milestone_private AS PERMISSIVE FOR SELECT TO authenticated
  USING (milestone_id IN (SELECT pm.id FROM public.payment_milestones pm JOIN public.projects pr ON pr.id = pm.project_id WHERE pr.org_id IN (SELECT public.current_user_org_ids())));
DROP POLICY IF EXISTS "The paid agency writes its payment notes" ON public.payment_milestone_private;
CREATE POLICY "The paid agency writes its payment notes" ON public.payment_milestone_private AS PERMISSIVE FOR ALL TO authenticated
  USING (milestone_id IN (SELECT pm.id FROM public.payment_milestones pm JOIN public.projects pr ON pr.id = pm.project_id WHERE pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())))
  WITH CHECK (milestone_id IN (SELECT pm.id FROM public.payment_milestones pm JOIN public.projects pr ON pr.id = pm.project_id WHERE pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())));
DROP POLICY IF EXISTS "The agency reads its assignment notes" ON public.project_assignment_private;
CREATE POLICY "The agency reads its assignment notes" ON public.project_assignment_private AS PERMISSIVE FOR SELECT TO authenticated
  USING (assignment_id IN (SELECT pa.id FROM public.project_assignments pa JOIN public.projects pr ON pr.id = pa.project_id WHERE pr.org_id IN (SELECT public.current_user_org_ids())));
DROP POLICY IF EXISTS "The paid agency writes its assignment notes" ON public.project_assignment_private;
CREATE POLICY "The paid agency writes its assignment notes" ON public.project_assignment_private AS PERMISSIVE FOR ALL TO authenticated
  USING (assignment_id IN (SELECT pa.id FROM public.project_assignments pa JOIN public.projects pr ON pr.id = pa.project_id WHERE pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())))
  WITH CHECK (assignment_id IN (SELECT pa.id FROM public.project_assignments pa JOIN public.projects pr ON pr.id = pa.project_id WHERE pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())));

INSERT INTO public.payment_milestone_private (milestone_id, notes)
SELECT pm.id, pm.notes FROM public.payment_milestones pm WHERE btrim(coalesce(pm.notes, '')) <> '' ON CONFLICT (milestone_id) DO NOTHING;
INSERT INTO public.project_assignment_private (assignment_id, notes)
SELECT pa.id, pa.notes FROM public.project_assignments pa WHERE btrim(coalesce(pa.notes, '')) <> '' ON CONFLICT (assignment_id) DO NOTHING;
UPDATE public.payment_milestones SET notes = NULL WHERE notes IS NOT NULL;
UPDATE public.project_assignments SET notes = NULL WHERE notes IS NOT NULL;
CREATE OR REPLACE TRIGGER payment_milestones_notes_guard BEFORE INSERT OR UPDATE ON public.payment_milestones
  FOR EACH ROW EXECUTE FUNCTION public.moved_note_guard('notes');
CREATE OR REPLACE TRIGGER project_assignments_notes_guard BEFORE INSERT OR UPDATE ON public.project_assignments
  FOR EACH ROW EXECUTE FUNCTION public.moved_note_guard('notes');

-- ---------------------------------------------------------------------
-- 6. D. A CONFIRMATION SAYS WHAT WAS CONFIRMED, AND HOLDS IT
-- ---------------------------------------------------------------------
ALTER TABLE public.payment_milestone_receipts ADD COLUMN IF NOT EXISTS confirmed_amount numeric;
ALTER TABLE public.payment_milestone_receipts ADD COLUMN IF NOT EXISTS confirmed_currency text;
COMMENT ON COLUMN public.payment_milestone_receipts.confirmed_amount IS 'What the vendor confirmed. NULL: confirmed before migration 131 and the payment was changed afterwards, so it is not known.';
UPDATE public.payment_milestone_receipts r SET confirmed_amount = pm.amount, confirmed_currency = pm.currency
  FROM public.payment_milestones pm
 WHERE pm.id = r.milestone_id AND r.confirmed_amount IS NULL AND pm.updated_at <= r.confirmed_at AND current_setting('ligament.m131_state', true) = 'APPLIED';

CREATE OR REPLACE FUNCTION public.set_payment_received(p_milestone_id uuid, p_received boolean)
  RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_uid         uuid := auth.uid();
  v_partnership uuid;
  v_amount      numeric;
  v_currency    text;
  v_receipt     public.payment_milestone_receipts%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to confirm a payment.' USING ERRCODE = '42501';
  END IF;
  IF p_milestone_id IS NULL OR p_received IS NULL THEN
    RAISE EXCEPTION 'A payment and a yes or no are both required.' USING ERRCODE = '22004';
  END IF;

  -- One refusal for "no such payment" and "not yours", so the answer never confirms that it exists.
  -- FOR SHARE: the amount cannot change between being read here and being confirmed.
  SELECT pm.partnership_id, pm.amount, pm.currency INTO v_partnership, v_amount, v_currency
    FROM public.payment_milestones pm
    JOIN public.partnerships ps ON ps.id = pm.partnership_id
    JOIN public.projects pr ON pr.id = pm.project_id
   WHERE pm.id = p_milestone_id
     AND ps.vendor_org_id IN (SELECT public.current_user_org_ids())
     AND ps.lead_org_id = pr.org_id
     -- The award rule of vendor_awarded_projects() (126), for this milestone's own partnership.
     AND EXISTS (SELECT 1 FROM public.project_assignments pa
                  WHERE pa.project_id = pm.project_id AND pa.partnership_id = pm.partnership_id
                    AND (pa.status = 'awarded' OR (pa.status = 'completed' AND pa.awarded_at IS NOT NULL)))
     FOR SHARE OF pm;
  IF v_partnership IS NULL THEN
    RAISE EXCEPTION 'That is not a payment you can confirm.'
      USING ERRCODE = '42501',
            DETAIL  = 'The payment must be on your own partnership, for a project awarded to you (migration 128).';
  END IF;

  IF p_received THEN
    -- The first confirmation stands. A receipt left by another partnership is replaced.
    INSERT INTO public.payment_milestone_receipts AS r (milestone_id, partnership_id, confirmed_by, confirmed_at, confirmed_amount, confirmed_currency)
    VALUES (p_milestone_id, v_partnership, v_uid, now(), v_amount, v_currency)
    ON CONFLICT (milestone_id) DO UPDATE
       SET partnership_id = EXCLUDED.partnership_id, confirmed_by = EXCLUDED.confirmed_by, confirmed_at = EXCLUDED.confirmed_at,
           confirmed_amount = EXCLUDED.confirmed_amount, confirmed_currency = EXCLUDED.confirmed_currency
     WHERE r.partnership_id IS DISTINCT FROM EXCLUDED.partnership_id;
  ELSE
    DELETE FROM public.payment_milestone_receipts r WHERE r.milestone_id = p_milestone_id;
  END IF;

  SELECT * INTO v_receipt FROM public.payment_milestone_receipts r WHERE r.milestone_id = p_milestone_id;
  RETURN jsonb_build_object('milestone_id', p_milestone_id, 'confirmed_at', v_receipt.confirmed_at,
                            'confirmed_amount', v_receipt.confirmed_amount, 'confirmed_currency', v_receipt.confirmed_currency);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.confirmed_payment_guard()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.amount IS NOT DISTINCT FROM OLD.amount AND NEW.currency IS NOT DISTINCT FROM OLD.currency
     AND NEW.partnership_id IS NOT DISTINCT FROM OLD.partnership_id AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN
    RETURN NEW;
  END IF;
  -- Removing a whole company is done with the server's key and no person behind it.
  IF TG_OP = 'DELETE' AND auth.uid() IS NULL THEN RETURN OLD; END IF;
  IF EXISTS (SELECT 1 FROM public.payment_milestone_receipts r WHERE r.milestone_id = OLD.id) THEN
    RAISE EXCEPTION 'The vendor confirmed that it received this payment, so it cannot be %. Ask the vendor to undo the confirmation first.',
      CASE TG_OP WHEN 'DELETE' THEN 'deleted' ELSE 'changed' END
      USING ERRCODE = 'LG13P',
            DETAIL  = 'Amount, currency, vendor and project are fixed while a payment_milestone_receipts row stands (migration 131).';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END;
$fn$;
REVOKE ALL ON FUNCTION public.confirmed_payment_guard() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER payment_milestones_confirmed_guard BEFORE UPDATE OR DELETE ON public.payment_milestones
  FOR EACH ROW EXECUTE FUNCTION public.confirmed_payment_guard();

-- ---------------------------------------------------------------------
-- 7. E and F. TWO RECORDS THAT CAN ONLY GROW
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.money_history (
  id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id       uuid        NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  -- Not a reference: the history outlives the project. Its name is kept for the same reason.
  project_id   uuid,
  project_name text,
  kind         text        NOT NULL,
  record_id    uuid        NOT NULL,
  action       text        NOT NULL,
  actor_id     uuid,
  actor_side   text        NOT NULL,
  happened_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  before       jsonb,
  after        jsonb,
  CONSTRAINT money_history_kind_check CHECK (kind IN ('ledger_entry', 'budget_line', 'payment_milestone', 'payment_confirmation', 'vendor_invoice')),
  CONSTRAINT money_history_action_check CHECK (action IN ('added', 'changed', 'deleted')),
  CONSTRAINT money_history_side_check CHECK (actor_side IN ('agency', 'vendor', 'ligament'))
);
CREATE INDEX IF NOT EXISTS money_history_project_idx ON public.money_history (org_id, project_id, id DESC);
CREATE INDEX IF NOT EXISTS money_history_record_idx ON public.money_history (record_id, id DESC);
COMMENT ON TABLE public.money_history IS 'Who changed which amount, when, before and after. Written by triggers only; nobody changes or deletes it (migration 131).';

CREATE TABLE IF NOT EXISTS public.file_opens (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- The company the file belongs to, which is also who reads this row.
  org_id        uuid        NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  project_id    uuid,
  kind          text        NOT NULL,
  file_id       uuid,
  file_name     text,
  person_id     uuid,
  person_org_id uuid,
  action        text        NOT NULL DEFAULT 'opened',
  opened_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT file_opens_kind_check CHECK (kind ~ '^[a-z_]{3,40}$'),
  CONSTRAINT file_opens_action_check CHECK (action IN ('opened', 'downloaded')),
  -- A name, never an address.
  CONSTRAINT file_opens_name_check CHECK (file_name IS NULL OR (char_length(file_name) <= 255 AND file_name !~ '(://|/)'))
);
CREATE INDEX IF NOT EXISTS file_opens_org_idx ON public.file_opens (org_id, id DESC);
COMMENT ON TABLE public.file_opens IS 'Who opened which private file, when. No content and no address. Written by record_file_open() only (migration 131).';

ALTER TABLE public.money_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.file_opens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.money_history FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.file_opens FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.money_history_id_seq FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.file_opens_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.money_history TO authenticated, service_role;
GRANT SELECT ON public.file_opens TO authenticated, service_role;
DROP POLICY IF EXISTS "The paid agency reads its money history" ON public.money_history;
CREATE POLICY "The paid agency reads its money history" ON public.money_history AS PERMISSIVE FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.current_user_entitled_lead_org_ids()));
DROP POLICY IF EXISTS "A company reads who opened its files" ON public.file_opens;
CREATE POLICY "A company reads who opened its files" ON public.file_opens AS PERMISSIVE FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids()));

CREATE OR REPLACE FUNCTION public.append_only_guard()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
BEGIN
  -- The one way out: the company itself was deleted, and its rows go with it.
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = OLD.org_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% can only be added to. Nothing in it is changed or deleted.', TG_TABLE_NAME USING ERRCODE = 'LG131';
END;
$fn$;
REVOKE ALL ON FUNCTION public.append_only_guard() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER money_history_append_only BEFORE UPDATE OR DELETE ON public.money_history FOR EACH ROW EXECUTE FUNCTION public.append_only_guard();
CREATE OR REPLACE TRIGGER money_history_no_truncate BEFORE TRUNCATE ON public.money_history FOR EACH STATEMENT EXECUTE FUNCTION public.append_only_guard();
CREATE OR REPLACE TRIGGER file_opens_append_only BEFORE UPDATE OR DELETE ON public.file_opens FOR EACH ROW EXECUTE FUNCTION public.append_only_guard();
CREATE OR REPLACE TRIGGER file_opens_no_truncate BEFORE TRUNCATE ON public.file_opens FOR EACH STATEMENT EXECUTE FUNCTION public.append_only_guard();

CREATE OR REPLACE FUNCTION public.money_history_write()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  -- What changes by itself, or describes the file and not the money.
  c_skip  CONSTANT text[] := ARRAY['created_at', 'updated_at', 'content_sha256', 'content_type', 'byte_size'];
  v_old   jsonb := CASE WHEN TG_OP <> 'INSERT' THEN jsonb_strip_nulls(to_jsonb(OLD) - c_skip) END;
  v_new   jsonb := CASE WHEN TG_OP <> 'DELETE' THEN jsonb_strip_nulls(to_jsonb(NEW) - c_skip) END;
  v_any   jsonb := coalesce(v_new, v_old);
  v_id    uuid  := coalesce(v_any ->> 'id', v_any ->> 'milestone_id')::uuid;
  v_proj  uuid  := (v_any ->> 'project_id')::uuid;
  v_uid   uuid  := auth.uid();
  v_org   uuid;
  v_name  text;
BEGIN
  IF v_proj IS NULL THEN  -- a confirmation names its payment only
    SELECT pm.project_id INTO v_proj FROM public.payment_milestones pm WHERE pm.id = v_id;
  END IF;
  SELECT pr.org_id, pr.name INTO v_org, v_name FROM public.projects pr WHERE pr.id = v_proj;
  IF v_org IS NULL THEN
    -- The project is being deleted together with this row: whose it was is in the partnership, or in the history itself.
    SELECT ps.lead_org_id INTO v_org FROM public.partnerships ps WHERE ps.id = (v_any ->> 'partnership_id')::uuid;
    SELECT coalesce(v_org, h.org_id), h.project_id, h.project_name INTO v_org, v_proj, v_name
      FROM (SELECT 1) one LEFT JOIN LATERAL (SELECT * FROM public.money_history x WHERE x.record_id = v_id ORDER BY x.id DESC LIMIT 1) h ON true;
    v_proj := coalesce(v_proj, (v_any ->> 'project_id')::uuid);
  END IF;
  -- The whole company is being deleted, and its history with it.
  IF v_org IS NULL OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = v_org) THEN RETURN NULL; END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Only what changed, on both sides.
    SELECT jsonb_object_agg(k, v_old -> k) FILTER (WHERE v_old ? k), jsonb_object_agg(k, v_new -> k) FILTER (WHERE v_new ? k)
      INTO v_old, v_new
      FROM (SELECT jsonb_object_keys(v_old || v_new) AS k) keys WHERE (v_old -> k) IS DISTINCT FROM (v_new -> k);
    IF v_old IS NULL AND v_new IS NULL THEN RETURN NULL; END IF;
    v_old := coalesce(v_old, '{}'::jsonb);
    v_new := coalesce(v_new, '{}'::jsonb);
  END IF;

  INSERT INTO public.money_history (org_id, project_id, project_name, kind, record_id, action, actor_id, actor_side, before, after)
  VALUES (v_org, v_proj, v_name, TG_ARGV[0], v_id, CASE TG_OP WHEN 'INSERT' THEN 'added' WHEN 'UPDATE' THEN 'changed' ELSE 'deleted' END, v_uid,
          CASE WHEN v_uid IS NULL THEN 'ligament'
               WHEN EXISTS (SELECT 1 FROM public.org_members m WHERE m.user_id = v_uid AND m.org_id = v_org) THEN 'agency' ELSE 'vendor' END,
          v_old, v_new);
  RETURN NULL;
END;
$fn$;
REVOKE ALL ON FUNCTION public.money_history_write() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER zz_money_history AFTER INSERT OR UPDATE OR DELETE ON public.ledger_entries FOR EACH ROW EXECUTE FUNCTION public.money_history_write('ledger_entry');
CREATE OR REPLACE TRIGGER zz_money_history AFTER INSERT OR UPDATE OR DELETE ON public.budget_lines FOR EACH ROW EXECUTE FUNCTION public.money_history_write('budget_line');
CREATE OR REPLACE TRIGGER zz_money_history AFTER INSERT OR UPDATE OR DELETE ON public.payment_milestones FOR EACH ROW EXECUTE FUNCTION public.money_history_write('payment_milestone');
CREATE OR REPLACE TRIGGER zz_money_history AFTER INSERT OR UPDATE OR DELETE ON public.payment_milestone_receipts FOR EACH ROW EXECUTE FUNCTION public.money_history_write('payment_confirmation');
CREATE OR REPLACE TRIGGER zz_money_history AFTER INSERT OR UPDATE OR DELETE ON public.vendor_invoices FOR EACH ROW EXECUTE FUNCTION public.money_history_write('vendor_invoice');

CREATE OR REPLACE FUNCTION public.record_file_open(p_org_id uuid, p_project_id uuid, p_kind text, p_file_id uuid, p_file_name text, p_person_id uuid, p_person_org_id uuid, p_action text)
  RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  INSERT INTO public.file_opens (org_id, project_id, kind, file_id, file_name, person_id, person_org_id, action)
  -- If it is given an address after all, only the file's own name is kept.
  VALUES (p_org_id, p_project_id, p_kind, p_file_id, nullif(left(regexp_replace(regexp_replace(p_file_name, '[?#].*$', ''), '^.*/', ''), 255), ''), p_person_id, p_person_org_id, p_action);
$fn$;
REVOKE ALL ON FUNCTION public.record_file_open(uuid, uuid, text, uuid, text, uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_file_open(uuid, uuid, text, uuid, text, uuid, uuid, text) TO service_role;

-- ---------------------------------------------------------------------
-- 8. G. THE AI ALLOWANCE IS COUNTED BY THE DATABASE, FOR THE SERVER ONLY
-- ---------------------------------------------------------------------
ALTER TABLE public.usage_tracking ADD COLUMN IF NOT EXISTS other_ai_calls integer NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.usage_tracking.other_ai_calls IS 'AI calls of the features nobody counted before migration 131. Counted, and limits nothing, until the owner decides.';
DROP POLICY IF EXISTS "Agencies manage own usage tracking" ON public.usage_tracking;
DROP POLICY IF EXISTS "Members read their company's usage" ON public.usage_tracking;
CREATE POLICY "Members read their company's usage" ON public.usage_tracking AS PERMISSIVE FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids()));
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.usage_tracking FROM PUBLIC, anon, authenticated;

-- Takes one call from the allowance BEFORE the model is asked, in one statement, so two requests at once cannot
-- share the last one. The three numbers are those of lib/plan-limits.ts; a test compares them.
CREATE OR REPLACE FUNCTION public.reserve_ai_analysis(p_org_id uuid, p_counts boolean)
  RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_month date := date_trunc('month', now() AT TIME ZONE 'UTC')::date;
  v_tier  text;
  v_row   public.usage_tracking%ROWTYPE;
  v_yes   boolean;
BEGIN
  IF p_org_id IS NULL OR p_counts IS NULL THEN
    RAISE EXCEPTION 'A company and a yes or no are both required.' USING ERRCODE = '22004';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.usage_tracking u WHERE u.org_id = p_org_id AND u.month_start = v_month) THEN
    -- A new month keeps the plan of the last one.
    SELECT u.plan_tier INTO v_tier FROM public.usage_tracking u WHERE u.org_id = p_org_id AND u.month_start < v_month ORDER BY u.month_start DESC LIMIT 1;
    v_tier := coalesce(v_tier, 'starter');
    INSERT INTO public.usage_tracking (org_id, month_start, plan_tier, analyses_limit)
    VALUES (p_org_id, v_month, v_tier, CASE v_tier WHEN 'enterprise' THEN 2147483647 WHEN 'professional' THEN 250 ELSE 50 END)
    ON CONFLICT (org_id, month_start) DO NOTHING;
  END IF;

  UPDATE public.usage_tracking u
     SET ai_analyses_count = u.ai_analyses_count + (p_counts)::int, other_ai_calls = u.other_ai_calls + (NOT p_counts)::int, updated_at = now()
   WHERE u.org_id = p_org_id AND u.month_start = v_month
     AND (NOT p_counts OR u.plan_tier = 'enterprise' OR u.ai_analyses_count < u.analyses_limit)
  RETURNING * INTO v_row;
  v_yes := FOUND;
  IF NOT v_yes THEN
    SELECT * INTO v_row FROM public.usage_tracking u WHERE u.org_id = p_org_id AND u.month_start = v_month;
  END IF;
  RETURN jsonb_build_object('allowed', v_yes, 'month', v_month, 'count', v_row.ai_analyses_count, 'other', v_row.other_ai_calls,
                            'limit', v_row.analyses_limit, 'tier', v_row.plan_tier);
END;
$fn$;

-- Gives it back when the model did not answer.
CREATE OR REPLACE FUNCTION public.release_ai_analysis(p_org_id uuid, p_month date, p_counts boolean)
  RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  UPDATE public.usage_tracking u
     SET ai_analyses_count = greatest(0, u.ai_analyses_count - (p_counts)::int), other_ai_calls = greatest(0, u.other_ai_calls - (NOT p_counts)::int), updated_at = now()
   WHERE u.org_id = p_org_id AND u.month_start = p_month;
$fn$;
REVOKE ALL ON FUNCTION public.reserve_ai_analysis(uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.release_ai_analysis(uuid, date, boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reserve_ai_analysis(uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_ai_analysis(uuid, date, boolean) TO service_role;

-- ---------------------------------------------------------------------
-- 9. H. INVITATIONS PER DAY
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invitation_counts (
  org_id uuid    NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  day    date    NOT NULL,
  sent   integer NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, day),
  CONSTRAINT invitation_counts_sent_check CHECK (sent >= 0)
);
COMMENT ON TABLE public.invitation_counts IS 'Outgoing invitations of a company on one day (UTC). At most 100, see reserve_invitations() (migration 131).';
ALTER TABLE public.invitation_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invitation_counts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.invitation_counts TO authenticated, service_role;
DROP POLICY IF EXISTS "Members read their company's invitation count" ON public.invitation_counts;
CREATE POLICY "Members read their company's invitation count" ON public.invitation_counts AS PERMISSIVE FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids()));

-- All of them or none: a request to 30 vendors is never sent to 12.
CREATE OR REPLACE FUNCTION public.reserve_invitations(p_org_id uuid, p_count integer)
  RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  c_max   CONSTANT integer := 100;
  v_day   date := (now() AT TIME ZONE 'UTC')::date;
  v_sent  integer;
  v_yes   boolean;
BEGIN
  IF p_org_id IS NULL OR p_count IS NULL OR p_count < 1 THEN
    RAISE EXCEPTION 'A company and a number of invitations are both required.' USING ERRCODE = '22004';
  END IF;
  INSERT INTO public.invitation_counts (org_id, day) VALUES (p_org_id, v_day) ON CONFLICT (org_id, day) DO NOTHING;
  UPDATE public.invitation_counts c SET sent = c.sent + p_count
   WHERE c.org_id = p_org_id AND c.day = v_day AND c.sent + p_count <= c_max RETURNING c.sent INTO v_sent;
  v_yes := FOUND;
  IF NOT v_yes THEN
    SELECT c.sent INTO v_sent FROM public.invitation_counts c WHERE c.org_id = p_org_id AND c.day = v_day;
  END IF;
  RETURN jsonb_build_object('allowed', v_yes, 'day', v_day, 'sent', v_sent, 'left', greatest(0, c_max - v_sent), 'max', c_max);
END;
$fn$;

-- Gives back the ones that were not sent.
CREATE OR REPLACE FUNCTION public.release_invitations(p_org_id uuid, p_day date, p_count integer)
  RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  UPDATE public.invitation_counts c SET sent = greatest(0, c.sent - greatest(0, p_count)) WHERE c.org_id = p_org_id AND c.day = p_day;
$fn$;
REVOKE ALL ON FUNCTION public.reserve_invitations(uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.release_invitations(uuid, date, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reserve_invitations(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_invitations(uuid, date, integer) TO service_role;

-- ---------------------------------------------------------------------
-- 10. I. WRITING NEEDS THE PAID LEAD AGENCY, READING NEEDS MEMBERSHIP
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS projects_agency_insert ON public.projects;
CREATE POLICY projects_agency_insert ON public.projects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT public.current_user_entitled_lead_org_ids()));
DROP POLICY IF EXISTS projects_agency_update ON public.projects;
CREATE POLICY projects_agency_update ON public.projects AS PERMISSIVE FOR UPDATE TO authenticated
  USING (org_id IN (SELECT public.current_user_entitled_lead_org_ids())) WITH CHECK (org_id IN (SELECT public.current_user_entitled_lead_org_ids()));
DROP POLICY IF EXISTS projects_agency_delete ON public.projects;
CREATE POLICY projects_agency_delete ON public.projects AS PERMISSIVE FOR DELETE TO authenticated
  USING (org_id IN (SELECT public.current_user_entitled_lead_org_ids()));

DROP POLICY IF EXISTS "Agencies manage own clients" ON public.clients;
CREATE POLICY "Agencies manage own clients" ON public.clients AS PERMISSIVE FOR ALL TO authenticated
  USING (org_id IN (SELECT public.current_user_entitled_lead_org_ids())) WITH CHECK (org_id IN (SELECT public.current_user_entitled_lead_org_ids()));
DROP POLICY IF EXISTS "Members read their company's clients" ON public.clients;
CREATE POLICY "Members read their company's clients" ON public.clients AS PERMISSIVE FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids()));

DROP POLICY IF EXISTS "Agency manages own library documents" ON public.agency_library_documents;
CREATE POLICY "Agency manages own library documents" ON public.agency_library_documents AS PERMISSIVE FOR ALL TO authenticated
  USING (org_id IN (SELECT public.current_user_entitled_lead_org_ids())) WITH CHECK (org_id IN (SELECT public.current_user_entitled_lead_org_ids()));
DROP POLICY IF EXISTS "Members read their company's library documents" ON public.agency_library_documents;
CREATE POLICY "Members read their company's library documents" ON public.agency_library_documents AS PERMISSIVE FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids()));

DROP POLICY IF EXISTS "Agency can manage their own tokens" ON public.rfp_magic_tokens;
CREATE POLICY "Agency can manage their own tokens" ON public.rfp_magic_tokens AS PERMISSIVE FOR ALL TO authenticated
  USING (org_id IN (SELECT public.current_user_entitled_lead_org_ids()))
  WITH CHECK (org_id IN (SELECT public.current_user_entitled_lead_org_ids())
              AND (project_id IS NULL OR EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = rfp_magic_tokens.project_id AND pr.org_id = rfp_magic_tokens.org_id)));
DROP POLICY IF EXISTS "Members read their company's tokens" ON public.rfp_magic_tokens;
CREATE POLICY "Members read their company's tokens" ON public.rfp_magic_tokens AS PERMISSIVE FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids()));

-- ---------------------------------------------------------------------
-- 11. J. A CUSTOMER'S ROW DOES NOT POINT AT ANOTHER COMPANY'S ROW
-- ---------------------------------------------------------------------
-- Checked only when a person writes, and only when the reference or its owner changes. With the owner's rights, so
-- that "somebody else's" and "does not exist" get the same answer.
CREATE OR REPLACE FUNCTION public.crossed_reference_guard()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  n     jsonb := to_jsonb(NEW);
  o     jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_col text;
  v_own uuid;     -- whose row this is
  v_ref uuid;
  v_ok  boolean;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;   -- the server's own key, migrations, the SQL Editor

  FOREACH v_col IN ARRAY TG_ARGV LOOP
    v_ref := (n ->> v_col)::uuid;
    CONTINUE WHEN v_ref IS NULL;
    CONTINUE WHEN TG_OP = 'UPDATE' AND (n -> v_col) = (o -> v_col) AND (n -> 'org_id') IS NOT DISTINCT FROM (o -> 'org_id') AND (n -> 'lead_org_id') IS NOT DISTINCT FROM (o -> 'lead_org_id')
      AND (n -> 'project_id') IS NOT DISTINCT FROM (o -> 'project_id') AND (n -> 'recipient_email') IS NOT DISTINCT FROM (o -> 'recipient_email');

    v_own := CASE TG_TABLE_NAME
      WHEN 'partner_rfp_inbox' THEN (n ->> 'lead_org_id')::uuid
      WHEN 'partner_rfp_responses' THEN (n ->> 'lead_org_id')::uuid
      WHEN 'payment_milestones' THEN (SELECT pr.org_id FROM public.projects pr WHERE pr.id = (n ->> 'project_id')::uuid)
      WHEN 'bid_evaluation_scores' THEN (SELECT e.org_id FROM public.bid_evaluations e WHERE e.id = (n ->> 'evaluation_id')::uuid)
      WHEN 'delivery_review_scores' THEN (SELECT r.org_id FROM public.delivery_reviews r WHERE r.id = (n ->> 'review_id')::uuid)
      WHEN 'onboarding_package_documents' THEN (SELECT p.org_id FROM public.onboarding_packages p WHERE p.id = (n ->> 'package_id')::uuid)
      ELSE (n ->> 'org_id')::uuid END;

    v_ok := CASE
      -- These two belong to a person, not to a company: any company the person is in.
      WHEN TG_TABLE_NAME = 'brief_interpretations' THEN EXISTS (SELECT 1 FROM public.projects pr JOIN public.org_members m ON m.org_id = pr.org_id WHERE pr.id = v_ref AND m.user_id = (n ->> 'user_id')::uuid)
      WHEN TG_TABLE_NAME = 'partnership_profile_context' THEN EXISTS (SELECT 1 FROM public.partnerships ps JOIN public.org_members m ON m.org_id = ps.vendor_org_id WHERE ps.id = v_ref AND m.user_id = (n ->> 'user_id')::uuid)
      WHEN TG_TABLE_NAME = 'onboarding_deployments' THEN EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = (n ->> 'project_id')::uuid AND pr.org_id = v_own)
      WHEN v_col = 'client_id' THEN EXISTS (SELECT 1 FROM public.clients c WHERE c.id = v_ref AND c.org_id = v_own)
      WHEN v_col = 'project_id' THEN EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = v_ref AND pr.org_id = v_own)
      WHEN v_col = 'partnership_id' THEN EXISTS (SELECT 1 FROM public.partnerships ps WHERE ps.id = v_ref AND ps.lead_org_id = v_own)
      WHEN v_col = 'response_id' THEN EXISTS (SELECT 1 FROM public.partner_rfp_responses r WHERE r.id = v_ref AND r.lead_org_id = v_own)
      WHEN v_col = 'inbox_item_id' THEN EXISTS (SELECT 1 FROM public.partner_rfp_inbox i WHERE i.id = v_ref AND i.lead_org_id = v_own)
      WHEN v_col = 'template_id' THEN EXISTS (SELECT 1 FROM public.bid_scoring_templates t WHERE t.id = v_ref AND t.org_id = v_own)
      WHEN v_col = 'criterion_id' THEN EXISTS (SELECT 1 FROM public.bid_scoring_criteria c WHERE c.id = v_ref AND c.org_id = v_own)
      WHEN v_col = 'library_document_id' THEN EXISTS (SELECT 1 FROM public.agency_library_documents d WHERE d.id = v_ref AND d.org_id = v_own)
      -- A request names a vendor the agency has a partnership with, or the company of the address it was sent to.
      WHEN v_col = 'vendor_org_id' THEN EXISTS (SELECT 1 FROM public.partnerships ps WHERE ps.lead_org_id = v_own AND ps.vendor_org_id = v_ref)
                                     OR public.org_has_member_with_email(v_ref, n ->> 'recipient_email')
      ELSE false END;

    IF v_ok IS NOT TRUE THEN
      RAISE EXCEPTION 'That does not belong to your company.' USING ERRCODE = '23514',
        DETAIL = format('%s.%s must name a row of the same company (migration 131).', TG_TABLE_NAME, v_col);
    END IF;
  END LOOP;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.crossed_reference_guard() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.agency_library_documents FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('client_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('client_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.client_cash_flow FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('project_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.brief_interpretations FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('project_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.bid_decompositions FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('response_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.bid_evaluations FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('response_id', 'template_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.bid_evaluation_scores FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('criterion_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.delivery_review_scores FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('criterion_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.onboarding_deployments FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('org_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.onboarding_package_documents FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('library_document_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.onboarding_packages FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('partnership_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.partner_rfp_inbox FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('project_id', 'partnership_id', 'vendor_org_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.partner_rfp_responses FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('inbox_item_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.payment_milestones FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('response_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.rfp_magic_tokens FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('response_id');
CREATE OR REPLACE TRIGGER crossed_reference_guard BEFORE INSERT OR UPDATE ON public.partnership_profile_context FOR EACH ROW EXECUTE FUNCTION public.crossed_reference_guard('partnership_id');

-- ---------------------------------------------------------------------
-- 12. K. PHOTO STORAGE. Files already stored stay and still open.
-- ---------------------------------------------------------------------
DO $storage$
BEGIN
  IF current_setting('ligament.m131_store', true) = 'APPLIED' THEN
    UPDATE storage.buckets SET file_size_limit = 5242880, allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'] WHERE id = 'avatars';
  END IF;
END
$storage$;

-- ---------------------------------------------------------------------
-- 13. M. CONTACT MESSAGES
-- ---------------------------------------------------------------------
ALTER TABLE public.contact_submissions ADD COLUMN IF NOT EXISTS handled_at timestamptz;
ALTER TABLE public.contact_submissions ADD COLUMN IF NOT EXISTS handled_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL;
DROP POLICY IF EXISTS "Admins can read contact submissions" ON public.contact_submissions;
CREATE POLICY "Admins can read contact submissions" ON public.contact_submissions AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT public.current_user_is_admin()));

CREATE OR REPLACE FUNCTION public.set_contact_handled(p_id uuid, p_handled boolean)
  RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_row public.contact_submissions%ROWTYPE;
BEGIN
  IF NOT public.current_user_is_admin() THEN
    RAISE EXCEPTION 'Only an administrator can do that.' USING ERRCODE = '42501';
  END IF;
  -- The first person who handled it stays; taking the mark away clears it.
  UPDATE public.contact_submissions c
     SET handled_at = CASE WHEN p_handled THEN coalesce(c.handled_at, now()) END,
         handled_by = CASE WHEN p_handled THEN CASE WHEN c.handled_at IS NULL THEN auth.uid() ELSE c.handled_by END END
   WHERE c.id = p_id RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That message is not here any more.' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('id', v_row.id, 'handled_at', v_row.handled_at, 'handled_by', v_row.handled_by);
END;
$fn$;
REVOKE ALL ON FUNCTION public.set_contact_handled(uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_contact_handled(uuid, boolean) TO authenticated;

-- ---------------------------------------------------------------------
-- 14. L. THE SECOND STEP, ON EVERY TABLE. Last, so that the new tables have it too. The brackets around the
--     question make the database ask it once for a whole read, not once for every row.
-- ---------------------------------------------------------------------
DO $second$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT c.oid::regclass AS name FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') ORDER BY c.relname LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Second sign-in step when set up" ON %s', t.name);
    EXECUTE format('CREATE POLICY "Second sign-in step when set up" ON %s AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.second_step_ok())) WITH CHECK ((SELECT public.second_step_ok()))', t.name);
  END LOOP;
END
$second$;

-- ---------------------------------------------------------------------
-- 15. POST-CHECK. Nothing is committed unless all of it holds.
-- ---------------------------------------------------------------------
DO $post$
DECLARE
  v_before bigint := current_setting('ligament.m131_policies', true)::bigint;
  v_state  text   := current_setting('ligament.m131_state', true);
  v_after  bigint;
  v_n      bigint;
  v_text   text;
BEGIN
  -- 12 more: 2 legal details, 4 notes, 1 money history, 1 file opens, 1 invitation count, and reading apart from writing on 3 tables.
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public' AND policyname <> 'Second sign-in step when set up';
  IF v_after - v_before <> (CASE v_state WHEN 'APPLIED' THEN 12 ELSE 0 END) THEN
    RAISE EXCEPTION '131 stopped: % rules before, % after. Nothing was committed.', v_before, v_after USING ERRCODE = 'LG131';
  END IF;

  SELECT string_agg(c.relname::text, ', ') INTO v_text FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
     AND (NOT c.relrowsecurity OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'Second sign-in step when set up' AND NOT p.polpermissive));
  IF v_text IS NOT NULL THEN
    RAISE EXCEPTION '131 stopped: the second step is not asked for on: %. Nothing was committed.', v_text USING ERRCODE = 'LG131';
  END IF;

  SELECT string_agg(a.attname::text, ', ' ORDER BY a.attname) INTO v_text FROM pg_attribute a
   WHERE a.attrelid = 'public.profiles'::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND NOT has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT');
  IF v_text IS DISTINCT FROM 'credentials, default_terms, demo_access, is_admin, legal_address, legal_ein, legal_entity_name, legal_entity_type, legal_state_of_incorporation, notification_preferences, payment_terms, payment_terms_custom, rate_info' THEN
    RAISE EXCEPTION '131 stopped: the closed profile columns are not the thirteen it closes: %. Nothing was committed.', v_text USING ERRCODE = 'LG131';
  END IF;

  SELECT (SELECT count(*) FROM public.profiles WHERE coalesce(legal_entity_name, legal_entity_type, legal_ein, legal_address, legal_state_of_incorporation) IS NOT NULL OR strpos(bio, '__LIGAMENT_PARTNER_RATE_V1__') > 0)
       + (SELECT count(*) FROM public.payment_milestones WHERE notes IS NOT NULL) + (SELECT count(*) FROM public.project_assignments WHERE notes IS NOT NULL) INTO v_n;
  IF v_n > 0 THEN
    RAISE EXCEPTION '131 stopped: % rows still hold something in a column that was moved. Nothing was committed.', v_n USING ERRCODE = 'LG131';
  END IF;

  SELECT string_agg(r || ' ' || p || ' ' || t, '; ') INTO v_text
    FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p, unnest(ARRAY['money_history', 'file_opens', 'invitation_counts']) t
   WHERE has_table_privilege(r, 'public.' || t, p);
  IF v_text IS NOT NULL OR has_table_privilege('authenticated', 'public.usage_tracking', 'INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION '131 stopped: somebody can write a record that only the database writes: %. Nothing was committed.', coalesce(v_text, 'usage_tracking') USING ERRCODE = 'LG131';
  END IF;

  RAISE NOTICE '131. Confidentiality: %. Photo storage limits: %. Companies with legal details: %.', v_state, current_setting('ligament.m131_store', true),
    (SELECT count(*) FROM public.organization_legal_details);
END
$post$;
-- <<< 131 BODY END
$m131$;
  u    CONSTANT text := '13100000-0000-4000-8000-0000000000';
  v_me CONSTANT text := current_user;

  q_p    CONSTANT text := $q$SELECT coalesce((SELECT %s::text FROM public.profiles WHERE id = '{%s}'), 'nothing')$q$;
  q_leg  CONSTANT text := $q$SELECT coalesce((SELECT legal_ein FROM public.organization_legal_details WHERE org_id = '{%s}'), 'nothing')$q$;
  q_term CONSTANT text := $q$SELECT coalesce((SELECT (SELECT string_agg(right(k, 2), ',' ORDER BY k) FROM jsonb_object_keys(rate_info -> 'by_partnership_id') k) || ' ' || payment_terms FROM public.profile_commercial_terms('{%s}')), 'nothing')$q$;
  q_pay  CONSTANT text := $q$SELECT coalesce((SELECT amount::int || ' ' || currency || ' ' || right(partnership_id::text, 2) || ' ' || title FROM public.payment_milestones WHERE id = '{%s}'), 'gone')$q$;
  -- Asked of a table that is not there before 131, as text, so that "not there" is an answer and not a fault.
  q_hist CONSTANT text := $q$SELECT pg_temp.lg131_ask($i$SELECT coalesce(string_agg(action || ' ' || actor_side || ' ' || coalesce(before ->> '%2$s', '-') || ' ' || coalesce(after ->> '%2$s', '-') || ' ' || project_name, '; ' ORDER BY id), 'no history') FROM public.money_history WHERE record_id = '{%1$s}' AND actor_side <> 'ligament'$i$)$q$;
  q_cnf  CONSTANT text := $q$SELECT coalesce((SELECT coalesce(to_jsonb(r) ->> 'confirmed_amount', 'no amount') || ' ' || coalesce(to_jsonb(r) ->> 'confirmed_currency', 'no currency') FROM public.payment_milestone_receipts r WHERE milestone_id = '{%s}'), 'not confirmed')$q$;
  q_use  CONSTANT text := $q$SELECT ai_analyses_count || ' of ' || analyses_limit FROM public.usage_tracking WHERE org_id = '{%s}' AND month_start = date_trunc('month', now() AT TIME ZONE 'UTC')::date$q$;
  q_new  CONSTANT text := $q$SELECT count(*)::text FROM public.%s WHERE id = '{99}'$q$;
  q_res  CONSTANT text := $q$SELECT (x ->> 'allowed') || ' ' || (x ->> 'count') || ' ' || (x ->> 'other') FROM public.reserve_ai_analysis('{%s}', %s) x$q$;
  q_inv  CONSTANT text := $q$SELECT (x ->> 'allowed') || ' ' || (x ->> 'sent') || ' ' || (x ->> 'left') FROM public.reserve_invitations('{11}', %s) x$q$;
  q_lib  CONSTANT text := $q$INSERT INTO public.agency_library_documents (id, org_id, section, kind, label, client_id) VALUES ('{99}', '{%s}', 'agency', 'nda', 'LG131', %s)$q$;
  q_tok  CONSTANT text := $q$INSERT INTO public.rfp_magic_tokens (id, org_id, token, vendor_email, expires_at, response_id) VALUES ('{99}', '{%s}', 'lg131-token', 'x@lg131.invalid', now() + interval '1 day', %s)$q$;
  q_prj  CONSTANT text := $q$INSERT INTO public.projects (id, org_id, name, client_id) VALUES ('{99}', '{%s}', 'LG131', %s)$q$;
  s_yes  CONSTANT text := $q$INSERT INTO public.payment_milestone_receipts (milestone_id, partnership_id, confirmed_by) VALUES ('{62}', '{21}', '{03}')$q$;

  -- code, what, who, setup (owner), action (the person), read back, before, after.
  -- who: 01 to 08 a person; 02x the same person with the code entered; svc the server's key; own the owner role.
  sc     text[][];
  r_cls  text[];
  v_n int; v_i int; v_k int; v_phase int; v_sql text; v_res text; v_stage text; v_cls text;
  v_actor text; v_role text; v_store boolean; v_signer text;

  c_new CONSTANT text := '(second_step|current_user_is_admin|active_counterparty_org_ids|moved_columns_guard|my_profile|commercial_terms|moved_note_guard|confirmed_payment_guard|append_only_guard|money_history_write|record_file_open|_ai_analysis|e_invitations|crossed_reference_guard|set_contact_handled|current_user_org_ids|current_user_email|current_user_entitled_lead_org_ids|set_payment_received)';
  -- Everything 131 must not change.
  c_pol CONSTANT text := $q$SELECT md5(string_agg(schemaname || '|' || tablename || '|' || policyname || '|' || permissive || '|' || cmd || '|' || array_to_string(roles, ',') || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''), E'\n' ORDER BY schemaname, tablename, policyname))
     FROM pg_policies WHERE policyname <> 'Second sign-in step when set up' AND tablename NOT IN ('clients', 'agency_library_documents', 'rfp_magic_tokens', 'usage_tracking', 'contact_submissions',
       'organization_legal_details', 'payment_milestone_private', 'project_assignment_private', 'money_history', 'file_opens', 'invitation_counts') AND NOT (tablename = 'projects' AND cmd <> 'SELECT')$q$;
  c_fun CONSTANT text := $q$SELECT md5(string_agg(p.oid::regprocedure::text || ':' || p.prosecdef || ':' || md5(p.prosrc) || ':' || coalesce(array_to_string(p.proconfig, ','), '') || ':' || coalesce(p.proacl::text, ''), E'\n' ORDER BY p.oid::regprocedure::text))
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname !~ '%s'$q$;
  c_tab CONSTANT text := $q$SELECT md5(string_agg(c.oid::regclass::text || ':' || coalesce(c.relacl::text, '') || ':' || c.relrowsecurity, E'\n' ORDER BY c.oid::regclass::text))
     FROM pg_class c WHERE c.relkind IN ('r', 'v', 'm', 'p') AND c.relnamespace::regnamespace::text IN ('public', 'storage')
      AND c.relname NOT IN ('profiles', 'usage_tracking', 'organization_legal_details', 'payment_milestone_private', 'project_assignment_private', 'money_history', 'file_opens', 'invitation_counts')$q$;
  -- Everything there is, for "a second run leaves the same".
  c_all CONSTANT text := $q$SELECT md5((SELECT string_agg(schemaname || tablename || policyname || coalesce(qual, '') || coalesce(with_check, ''), E'\n' ORDER BY schemaname, tablename, policyname) FROM pg_policies)
     || (SELECT string_agg(p.oid::regprocedure::text || md5(p.prosrc) || coalesce(p.proacl::text, ''), E'\n' ORDER BY p.oid::regprocedure::text) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace)
     || (SELECT string_agg(pg_get_triggerdef(t.oid) || t.tgenabled::text, E'\n' ORDER BY pg_get_triggerdef(t.oid)) FROM pg_trigger t WHERE NOT t.tgisinternal)
     || (SELECT string_agg(c.oid::regclass::text || coalesce(c.relacl::text, ''), E'\n' ORDER BY c.oid::regclass::text) FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace)
     || (SELECT count(*) FROM public.organization_legal_details) || '/' || (SELECT count(*) FROM public.payment_milestone_private) || '/' || (SELECT count(*) FROM public.project_assignment_private))$q$;
  c_trg CONSTANT text := $q$SELECT md5(string_agg(pg_get_triggerdef(t.oid) || t.tgenabled::text, E'\n' ORDER BY pg_get_triggerdef(t.oid))) FROM pg_trigger t JOIN pg_proc f ON f.oid = t.tgfoid
     WHERE NOT t.tgisinternal AND f.proname !~ '%s'$q$;
  v_pol text[] := '{}'; v_fun text[] := '{}'; v_tab text[] := '{}'; v_trg text[] := '{}'; v_all text[] := '{}'; v_one text;

  v_state text; v_msg text; v_detail text; v_hint text; v_ctx text;
  v_pass integer := 0; v_fail integer := 0; v_skip integer := 0; v_ran integer := 0;
  v_lines text := ''; v_ba text := ''; v_st text; v_note text; v_head text;
  s_id text[]; s_ok boolean[];
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  IF to_regclass('public.money_history') IS NOT NULL THEN
    RAISE EXCEPTION E'131 IS ALREADY APPLIED. This test is for a database without it. Nothing was tested.' USING ERRCODE = 'LG131';
  END IF;

  EXECUTE $f$CREATE FUNCTION pg_temp.lg131_ask(p text) RETURNS text LANGUAGE plpgsql AS $a$
    DECLARE r text; BEGIN EXECUTE p INTO r; RETURN r; EXCEPTION WHEN undefined_table THEN RETURN 'no such table'; END $a$ $f$;

  ---------------------------------------------------------------------
  -- THE TEST'S OWN ROWS. The sign-up trigger makes a company for each person; those are replaced with companies
  -- the scenarios can name.
  --   11 A, 12 B: paid lead agencies. 13 V, 15 W, 16 X: vendors. 14 F: a lead agency whose access ended. 18: no matter.
  --   01, 02: A. 02 set up two-step sign-in. 03: V. 04: F. 05: W. 06: X. 07: B, with a factor that was never
  --   verified. 08: an administrator of Ligament.
  --   21 A-V active. 22 A-W waiting. 23 A-X ended. 24 B-X active.
  ---------------------------------------------------------------------
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  SELECT (u || w.n)::uuid, 'person' || w.n || '@lg131.invalid', jsonb_build_object('role', w.r, 'company_name', 'LG131 ' || w.n)
    FROM (VALUES ('01', 'agency'), ('02', 'agency'), ('03', 'partner'), ('04', 'agency'), ('05', 'partner'), ('06', 'partner'), ('07', 'agency'), ('08', 'agency')) AS w(n, r);
  INSERT INTO public.organizations (id, name, is_lead_agency, is_vendor, is_paid)
  SELECT (u || w.n)::uuid, 'LG131', w.lead, NOT w.lead, w.paid
    FROM (VALUES ('11', true, true), ('12', true, true), ('13', false, false), ('14', true, false), ('15', false, false), ('16', false, false), ('18', false, false)) AS w(n, lead, paid);
  DELETE FROM public.org_members WHERE user_id::text LIKE u || '%';
  INSERT INTO public.org_members (org_id, user_id, role)
  SELECT (u || w.o)::uuid, (u || w.p)::uuid, 'owner'
    FROM (VALUES ('11', '01'), ('11', '02'), ('12', '07'), ('13', '03'), ('14', '04'), ('15', '05'), ('16', '06'), ('18', '08')) AS w(o, p);
  UPDATE public.profiles SET active_org_id = (u || w.o)::uuid, is_admin = (w.p = '08'), is_discoverable = false, payment_terms = 'net_45',
         rate_info = jsonb_build_object('by_partnership_id', jsonb_build_object(u || '21', '{"hourly_rate": "1"}'::jsonb, u || '24', '{"hourly_rate": "2"}'::jsonb))
    FROM (VALUES ('01', '11'), ('02', '11'), ('03', '13'), ('04', '14'), ('05', '15'), ('06', '16'), ('07', '12'), ('08', '18')) AS w(p, o) WHERE id = (u || w.p)::uuid;
  UPDATE public.profiles SET legal_ein = 'LG131-TAX', legal_entity_name = 'LG131' WHERE id = (u || '01')::uuid;
  -- An old version kept the rate card at the end of the bio.
  UPDATE public.profiles SET rate_info = NULL, bio = E'About us.\n\n__LIGAMENT_PARTNER_RATE_V1__\n{"by_partnership_id": {"' || u || E'23": {"hourly_rate": "3"}}}' WHERE id = (u || '06')::uuid;
  INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  VALUES ((u || '91')::uuid, (u || '02')::uuid, 'LG131', 'totp', 'verified', now(), now()), ((u || '92')::uuid, (u || '07')::uuid, 'LG131', 'totp', 'unverified', now(), now());

  INSERT INTO public.partnerships (id, lead_org_id, vendor_org_id, partner_email, status)
  SELECT (u || w.n)::uuid, (u || w.l)::uuid, (u || w.v)::uuid, 'person' || w.p || '@lg131.invalid', w.s
    FROM (VALUES ('21', '11', '13', '03', 'active'), ('22', '11', '15', '05', 'pending'), ('23', '11', '16', '06', 'terminated'), ('24', '12', '16', '06', 'active')) AS w(n, l, v, p, s);
  INSERT INTO public.clients (id, org_id, name) VALUES ((u || '41')::uuid, (u || '11')::uuid, 'LG131'), ((u || '42')::uuid, (u || '12')::uuid, 'LG131'), ((u || '43')::uuid, (u || '14')::uuid, 'LG131');
  INSERT INTO public.projects (id, org_id, name, status)
  SELECT (u || w.n)::uuid, (u || w.o)::uuid, 'LG131-' || w.n, 'active' FROM (VALUES ('31', '11'), ('32', '12'), ('33', '14'), ('34', '11')) AS w(n, o);
  INSERT INTO public.project_assignments (id, project_id, partnership_id, status, awarded_at, notes)
  VALUES ((u || '51')::uuid, (u || '31')::uuid, (u || '21')::uuid, 'awarded', now(), 'LG131 note');
  -- 61: confirmed, untouched since. 62: not confirmed. 63: confirmed, then changed. 64: on the project that is deleted.
  INSERT INTO public.payment_milestones (id, project_id, partnership_id, title, amount, currency, notes, created_at, updated_at)
  SELECT (u || w.n)::uuid, (u || w.p)::uuid, (u || '21')::uuid, 'LG131', w.a, 'USD', CASE w.n WHEN '61' THEN 'LG131 note' END, now() - interval '9 days', now() - w.d * interval '1 day'
    FROM (VALUES ('61', '31', 100, 9), ('62', '31', 200, 9), ('63', '31', 300, 1), ('64', '34', 400, 9)) AS w(n, p, a, d);
  INSERT INTO public.payment_milestone_receipts (milestone_id, partnership_id, confirmed_by, confirmed_at)
  SELECT (u || w.n)::uuid, (u || '21')::uuid, (u || '03')::uuid, now() - interval '3 days' FROM (VALUES ('61'), ('63')) AS w(n);
  INSERT INTO public.budget_project_categories (id, project_id, name, fee_or_cost) VALUES ((u || '71')::uuid, (u || '31')::uuid, 'LG131', 'cost');
  INSERT INTO public.source_documents (id, project_id, uploader_side, kind, file_name, blob_path) VALUES ((u || '72')::uuid, (u || '31')::uuid, 'agency', 'manual', 'LG131', NULL);
  INSERT INTO public.budget_lines (id, project_id, category_id, name, estimate) VALUES ((u || '73')::uuid, (u || '31')::uuid, (u || '71')::uuid, 'LG131', 500);
  INSERT INTO public.ledger_entries (id, project_id, source_document_id, category_id, original_category_id, amount, review_state)
  VALUES ((u || '74')::uuid, (u || '31')::uuid, (u || '72')::uuid, (u || '71')::uuid, (u || '71')::uuid, 100, 'accepted');
  INSERT INTO public.partner_rfp_responses (id, lead_org_id, vendor_org_id, status)
  VALUES ((u || '81')::uuid, (u || '11')::uuid, (u || '13')::uuid, 'submitted'), ((u || '82')::uuid, (u || '12')::uuid, (u || '16')::uuid, 'submitted');
  -- A has used its 50. B has one left.
  INSERT INTO public.usage_tracking (org_id, month_start, plan_tier, ai_analyses_count, analyses_limit)
  SELECT (u || w.o)::uuid, date_trunc('month', now() AT TIME ZONE 'UTC')::date, 'starter', w.c, 50 FROM (VALUES ('11', 50), ('12', 49)) AS w(o, c);
  INSERT INTO public.contact_submissions (id, name, title, email, company_type, company_size, interested_product)
  VALUES ((u || '85')::uuid, 'LG131', 'LG131', 'x@lg131.invalid', 'LG131', 'LG131', 'LG131');

  v_store := false;
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'avatars')$q$ INTO v_store;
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
    -- A. Private company details.
    ARRAY['A1',  'an active vendor reads the tax number on the profile', '03', '', '', format(q_p, 'legal_ein', '01'), 'OK:LG131-TAX', 'E:42501'],
    ARRAY['A2',  'an invited vendor reads it', '05', '', '', format(q_p, 'legal_ein', '01'), 'OK:LG131-TAX', 'E:42501'],
    ARRAY['A3',  'an invited vendor reads the terms', '05', '', '', format(q_p, 'payment_terms', '01'), 'OK:net_45', 'E:42501'],
    ARRAY['A4',  'an invited vendor reads the administrator flag', '05', '', '', format(q_p, 'is_admin', '01'), 'OK:false', 'E:42501'],
    ARRAY['A5',  'the company name is readable as before', '05', '', '', format(q_p, 'company_name', '01'), 'OK:LG131 01', 'OK:LG131 01'],
    ARRAY['A6',  'legal details, for the company''s own member', '01', '', '', format(q_leg, '11'), 'E:42P01', 'OK:LG131-TAX'],
    ARRAY['A7',  'the same, for an active vendor', '03', '', '', format(q_leg, '11'), 'E:42P01', 'OK:LG131-TAX'],
    ARRAY['A8',  'the same, for an invited vendor', '05', '', '', format(q_leg, '11'), 'E:42P01', 'OK:nothing'],
    ARRAY['A9',  'the same, after the relationship ended', '06', '', '', format(q_leg, '11'), 'E:42P01', 'OK:nothing'],
    ARRAY['A10', 'the same, for another agency', '07', '', '', format(q_leg, '11'), 'E:42P01', 'OK:nothing'],
    ARRAY['A11', 'the same, not signed in', 'anon', '', '', format(q_leg, '11'), 'E:42P01', 'E:42501'],
    ARRAY['A12', 'a vendor changes the agency''s legal details', '03', '', $q$UPDATE public.organization_legal_details SET legal_ein = 'X' WHERE org_id = '{11}'$q$, format(q_leg, '11'), 'E:42P01', 'OK:LG131-TAX'],
    ARRAY['A13', 'a vendor writes its own', '03', '', $q$INSERT INTO public.organization_legal_details (org_id, legal_ein) VALUES ('{13}', 'LG131-V') ON CONFLICT (org_id) DO UPDATE SET legal_ein = EXCLUDED.legal_ein$q$, format(q_leg, '13'), 'E:42P01', 'OK:LG131-V'],
    ARRAY['A14', 'a tax number is written on a profile again', '01', '', $q$UPDATE public.profiles SET legal_ein = 'X' WHERE id = '{01}'$q$, format(q_p, 'legal_ein', '01'), 'OK:X', 'E:LG131'],
    ARRAY['A15', 'an agency reads its vendor''s rates: its own card only', '01', '', '', format(q_term, '03'), 'E:42883', 'OK:21 net_45'],
    ARRAY['A16', 'an invited vendor asks for the agency''s', '05', '', '', format(q_term, '01'), 'E:42883', 'OK:nothing'],
    ARRAY['A17', 'an agency without a relationship asks', '07', '', '', format(q_term, '03'), 'E:42883', 'OK:nothing'],
    ARRAY['A18', 'a person reads all of their own', '03', '', '', $q$SELECT (SELECT count(*) FROM jsonb_object_keys(rate_info -> 'by_partnership_id')) || ' ' || payment_terms FROM public.my_profile()$q$, 'E:42883', 'OK:2 net_45'],
    ARRAY['A19', 'a person saves their own terms', '03', '', $q$UPDATE public.profiles SET payment_terms = 'net_15' WHERE id = '{03}'$q$, format(q_p, 'payment_terms', '03'), 'OK:net_15', 'OK:net_15'],
    ARRAY['A20', 'the rate card inside a bio', 'svc', '', '', $q$SELECT (strpos(bio, 'LIGAMENT') > 0) || ' ' || coalesce(rate_info #>> '{by_partnership_id,13100000-0000-4000-8000-000000000023,hourly_rate}', '-') || ' ' || left(bio, 9) FROM public.profiles WHERE id = '{06}'$q$, 'OK:true - About us.', 'OK:false 3 About us.'],
    -- B. Old private columns.
    ARRAY['B1',  'the server writes a note where the vendor reads', 'svc', '', $q$UPDATE public.partnerships SET partnership_notes = '"X"' WHERE id = '{21}'$q$, $q$SELECT partnership_notes #>> '{}' FROM public.partnerships WHERE id = '{21}'$q$, 'OK:X', 'E:LG131'],
    ARRAY['B2',  'the server writes a summary there', 'svc', '', $q$UPDATE public.partnerships SET reliability_summary = 'X' WHERE id = '{21}'$q$, '', 'E:LG114', 'E:LG114'],
    ARRAY['B3',  'the server writes a score on the vendor''s bid', 'svc', '', $q$UPDATE public.partner_rfp_responses SET composite_score = 1 WHERE id = '{81}'$q$, '', 'E:LG110', 'E:LG110'],
    -- C. Notes.
    ARRAY['C1',  'the vendor reads the note on its payment', '03', '', '', $q$SELECT coalesce(notes, 'nothing') FROM public.payment_milestones WHERE id = '{61}'$q$, 'OK:LG131 note', 'OK:nothing'],
    ARRAY['C2',  'the vendor reads the note on its assignment', '03', '', '', $q$SELECT coalesce(notes, 'nothing') FROM public.project_assignments WHERE id = '{51}'$q$, 'OK:LG131 note', 'OK:nothing'],
    ARRAY['C3',  'the vendor looks in the private tables', '03', '', '', $q$SELECT ((SELECT count(*) FROM public.payment_milestone_private) + (SELECT count(*) FROM public.project_assignment_private))::text$q$, 'E:42P01', 'OK:0'],
    ARRAY['C4',  'the agency reads both notes', '01', '', '', $q$SELECT (SELECT notes FROM public.payment_milestone_private WHERE milestone_id = '{61}') || ', ' || (SELECT notes FROM public.project_assignment_private WHERE assignment_id = '{51}')$q$, 'E:42P01', 'OK:LG131 note, LG131 note'],
    ARRAY['C5',  'the agency writes a note', '01', '', $q$INSERT INTO public.payment_milestone_private (milestone_id, notes) VALUES ('{62}', 'new')$q$, $q$SELECT notes FROM public.payment_milestone_private WHERE milestone_id = '{62}'$q$, 'E:42P01', 'OK:new'],
    ARRAY['C6',  'another agency writes one there', '07', '', $q$INSERT INTO public.payment_milestone_private (milestone_id, notes) VALUES ('{62}', 'new')$q$, '', 'E:42P01', 'E:42501'],
    ARRAY['C7',  'a note where the vendor reads it', '01', '', $q$UPDATE public.payment_milestones SET notes = 'X' WHERE id = '{62}'$q$, $q$SELECT notes FROM public.payment_milestones WHERE id = '{62}'$q$, 'OK:X', 'E:LG131'],
    -- D. Confirmed payments.
    ARRAY['D1',  'the vendor confirms', '03', '', $q$SELECT public.set_payment_received('{62}', true)$q$, format(q_cnf, '62'), 'OK:no amount no currency', 'OK:200 USD'],
    ARRAY['D2',  'the agency changes a confirmed amount', '01', '', $q$UPDATE public.payment_milestones SET amount = 999 WHERE id = '{61}'$q$, format(q_pay, '61'), 'OK:999 USD 21 LG131', 'E:LG13P'],
    ARRAY['D3',  'the currency', '01', '', $q$UPDATE public.payment_milestones SET currency = 'EUR' WHERE id = '{61}'$q$, format(q_pay, '61'), 'OK:100 EUR 21 LG131', 'E:LG13P'],
    ARRAY['D4',  'the vendor', '01', '', $q$UPDATE public.payment_milestones SET partnership_id = '{22}' WHERE id = '{61}'$q$, format(q_pay, '61'), 'OK:100 USD 22 LG131', 'E:LG13P'],
    ARRAY['D5',  'deletes it', '01', '', $q$DELETE FROM public.payment_milestones WHERE id = '{61}'$q$, format(q_pay, '61'), 'OK:gone', 'E:LG13P'],
    ARRAY['D6',  'changes its title, which is allowed', '01', '', $q$UPDATE public.payment_milestones SET title = 'New' WHERE id = '{61}'$q$, format(q_pay, '61'), 'OK:100 USD 21 New', 'OK:100 USD 21 New'],
    ARRAY['D7',  'the server changes the amount', 'svc', '', $q$UPDATE public.payment_milestones SET amount = 999 WHERE id = '{61}'$q$, format(q_pay, '61'), 'OK:999 USD 21 LG131', 'E:LG13P'],
    ARRAY['D8',  'the vendor undoes its confirmation', '03', '', $q$SELECT public.set_payment_received('{61}', false)$q$, format(q_cnf, '61'), 'OK:not confirmed', 'OK:not confirmed'],
    ARRAY['D9',  'and then the amount can change', '01', $q$DELETE FROM public.payment_milestone_receipts WHERE milestone_id = '{61}'$q$, $q$UPDATE public.payment_milestones SET amount = 999 WHERE id = '{61}'$q$, format(q_pay, '61'), 'OK:999 USD 21 LG131', 'OK:999 USD 21 LG131'],
    ARRAY['D10', 'an old confirmation, nothing changed since', 'svc', '', '', format(q_cnf, '61'), 'OK:no amount no currency', 'OK:100 USD'],
    ARRAY['D11', 'an old confirmation, the payment changed since', 'svc', '', '', format(q_cnf, '63'), 'OK:no amount no currency', 'OK:no amount no currency'],
    -- E. Money history.
    ARRAY['E1',  'an accepted cost is changed', '01', '', $q$UPDATE public.ledger_entries SET amount = 77 WHERE id = '{74}'$q$, format(q_hist, '74', 'amount'), 'OK:no such table', 'OK:changed agency 100.00 77.00 LG131-31'],
    ARRAY['E2',  'a budget line is changed', '01', '', $q$UPDATE public.budget_lines SET estimate = 600 WHERE id = '{73}'$q$, format(q_hist, '73', 'estimate'), 'OK:no such table', 'OK:changed agency 500.00 600.00 LG131-31'],
    ARRAY['E3',  'a payment is changed', '01', '', $q$UPDATE public.payment_milestones SET amount = 201 WHERE id = '{62}'$q$, format(q_hist, '62', 'amount'), 'OK:no such table', 'OK:changed agency 200 201 LG131-31'],
    ARRAY['E4',  'the vendor confirms', '03', '', $q$SELECT public.set_payment_received('{62}', true)$q$, format(q_hist, '62', 'confirmed_amount'), 'OK:no such table', 'OK:added vendor - 200 LG131-31'],
    ARRAY['E5',  'a project with a payment is deleted', '01', '', $q$DELETE FROM public.projects WHERE id = '{34}'$q$, replace(format(q_hist, '64', 'amount'), ' || project_name', ' || coalesce(project_name, ''no name'')'), 'OK:no such table', 'OK:deleted agency 400 - no name'],
    ARRAY['E6',  'saving without a change leaves no row', '01', '', $q$UPDATE public.ledger_entries SET amount = amount WHERE id = '{74}'$q$, format(q_hist, '74', 'amount'), 'OK:no such table', 'OK:no history'],
    ARRAY['E7',  'the agency reads its history', '01', $q$UPDATE public.budget_lines SET estimate = 600 WHERE id = '{73}'$q$, '', $q$SELECT (count(*) > 0)::text FROM public.money_history$q$, 'E:42P01', 'OK:true'],
    ARRAY['E8',  'the vendor reads it', '03', $q$UPDATE public.budget_lines SET estimate = 600 WHERE id = '{73}'$q$, '', $q$SELECT count(*)::text FROM public.money_history$q$, 'E:42P01', 'OK:0'],
    ARRAY['E9',  'another agency reads it', '07', $q$UPDATE public.budget_lines SET estimate = 600 WHERE id = '{73}'$q$, '', $q$SELECT count(*)::text FROM public.money_history$q$, 'E:42P01', 'OK:0'],
    ARRAY['E10', 'the agency, after its access ended', '01', $q$UPDATE public.budget_lines SET estimate = 600 WHERE id = '{73}'; UPDATE public.organizations SET is_paid = false WHERE id = '{11}'$q$, '', $q$SELECT count(*)::text FROM public.money_history$q$, 'E:42P01', 'OK:0'],
    ARRAY['E11', 'the agency deletes its history', '01', '', 'DELETE FROM public.money_history', '', 'E:42P01', 'E:42501'],
    ARRAY['E12', 'the server deletes it', 'svc', '', 'DELETE FROM public.money_history', '', 'E:42P01', 'E:42501'],
    ARRAY['E13', 'the owner role deletes it', 'own', $q$UPDATE public.budget_lines SET estimate = 600 WHERE id = '{73}'$q$, 'DELETE FROM public.money_history', '', 'E:42P01', 'E:LG131'],
    ARRAY['E14', 'the owner role changes it', 'own', $q$UPDATE public.budget_lines SET estimate = 600 WHERE id = '{73}'$q$, $q$UPDATE public.money_history SET after = '{}'$q$, '', 'E:42P01', 'E:LG131'],
    ARRAY['E15', 'a whole company is deleted by the server', 'svc', $q$DELETE FROM public.ledger_entries WHERE id = '{74}'; DELETE FROM public.budget_lines WHERE id = '{73}'; DELETE FROM public.budget_project_categories WHERE id = '{71}'; DELETE FROM public.source_documents WHERE id = '{72}'; DELETE FROM public.projects WHERE org_id = '{11}'; DELETE FROM public.partnerships WHERE lead_org_id = '{11}'$q$,
          $q$DELETE FROM public.organizations WHERE id = '{11}'$q$, $q$SELECT pg_temp.lg131_ask($i$SELECT count(*)::text FROM public.money_history WHERE org_id = '{11}'$i$)$q$, 'OK:no such table', 'OK:0'],
    -- F. Opened files.
    ARRAY['F1',  'the server records an opened file, given an address', 'svc', '', $q$SELECT public.record_file_open('{11}', '{31}', 'library_document', '{99}', 'https://a.example/c/b.pdf?key=1', '{03}', '{13}', 'opened')$q$, $q$SELECT kind || ' ' || file_name FROM public.file_opens WHERE file_id = '{99}'$q$, 'E:42883', 'OK:library_document b.pdf'],
    ARRAY['F2',  'a person records one themselves', '03', '', $q$SELECT public.record_file_open('{11}', '{31}', 'library_document', '{99}', 'b.pdf', '{03}', '{13}', 'opened')$q$, '', 'E:42883', 'E:42501'],
    ARRAY['F3',  'with a plain name it is kept', 'svc', '', $q$SELECT public.record_file_open('{11}', '{31}', 'library_document', '{99}', 'b.pdf', '{03}', '{13}', 'opened')$q$, $q$SELECT kind || ' ' || file_name FROM public.file_opens WHERE file_id = '{99}'$q$, 'E:42883', 'OK:library_document b.pdf'],
    -- G. The AI allowance.
    ARRAY['G1',  'a customer sets its own count to nothing', '01', '', $q$UPDATE public.usage_tracking SET ai_analyses_count = 0 WHERE org_id = '{11}'$q$, format(q_use, '11'), 'OK:0 of 50', 'E:42501'],
    ARRAY['G2',  'a customer reads its count', '01', '', '', format(q_use, '11'), 'OK:50 of 50', 'OK:50 of 50'],
    ARRAY['G3',  'a customer calls the counter', '01', '', '', format(q_res, '11', 'true'), 'E:42883', 'E:42501'],
    ARRAY['G4',  'the last one of the month', 'svc', '', '', format(q_res, '12', 'true'), 'E:42883', 'OK:true 50 0'],
    ARRAY['G5',  'one too many', 'svc', '', '', format(q_res, '11', 'true'), 'E:42883', 'OK:false 50 0'],
    ARRAY['G6',  'a feature nobody counted is counted, not stopped', 'svc', '', '', format(q_res, '11', 'false'), 'E:42883', 'OK:true 50 1'],
    ARRAY['G7',  'the model failed, the call is given back', 'svc', '', $q$SELECT public.release_ai_analysis('{12}', date_trunc('month', now() AT TIME ZONE 'UTC')::date, true)$q$, format(q_use, '12'), 'E:42883', 'OK:48 of 50'],
    -- H. Invitations.
    ARRAY['H1',  'one hundred in a day', 'svc', '', '', format(q_inv, '100'), 'E:42883', 'OK:true 100 0'],
    ARRAY['H2',  'one hundred and one', 'svc', '', '', format(q_inv, '101'), 'E:42883', 'OK:false 0 100'],
    ARRAY['H3',  'three more after ninety-eight: none of them', 'svc', '', $q$SELECT public.reserve_invitations('{11}', 98)$q$, $q$SELECT (x ->> 'allowed') || ' ' || (x ->> 'sent') || ' ' || (x ->> 'left') FROM public.reserve_invitations('{11}', 3) x$q$, 'E:42883', 'OK:false 98 2'],
    ARRAY['H4',  'an agency calls the counter itself', '01', '', '', format(q_inv, '1'), 'E:42883', 'E:42501'],
    -- I. Accounts that have not paid.
    ARRAY['I1',  'an unpaid company creates a project', '04', '', format(q_prj, '14', 'NULL'), format(q_new, 'projects'), 'OK:1', 'E:42501'],
    ARRAY['I2',  'a client', '04', '', $q$INSERT INTO public.clients (id, org_id, name) VALUES ('{99}', '{14}', 'LG131')$q$, format(q_new, 'clients'), 'OK:1', 'E:42501'],
    ARRAY['I3',  'a library document', '04', '', format(q_lib, '14', 'NULL'), format(q_new, 'agency_library_documents'), 'OK:1', 'E:42501'],
    ARRAY['I4',  'a guest link', '04', '', format(q_tok, '14', 'NULL'), format(q_new, 'rfp_magic_tokens'), 'OK:1', 'E:42501'],
    ARRAY['I5',  'it still reads its own project and client', '04', '', '', $q$SELECT (SELECT count(*) FROM public.projects) || ' ' || (SELECT count(*) FROM public.clients)$q$, 'OK:1 1', 'OK:1 1'],
    ARRAY['I6',  'it changes its own project', '04', '', $q$UPDATE public.projects SET name = 'X' WHERE id = '{33}'$q$, $q$SELECT name FROM public.projects WHERE id = '{33}'$q$, 'OK:X', 'OK:LG131-33'],
    ARRAY['I7',  'a paid agency creates a project', '01', '', format(q_prj, '11', '''{41}'''), format(q_new, 'projects'), 'OK:1', 'OK:1'],
    ARRAY['I8',  'a paid agency adds a library document', '01', '', format(q_lib, '11', '''{41}'''), format(q_new, 'agency_library_documents'), 'OK:1', 'OK:1'],
    -- J. Crossed references.
    ARRAY['J1',  'a guest link to another agency''s bid', '01', '', format(q_tok, '11', '''{82}'''), format(q_new, 'rfp_magic_tokens'), 'OK:1', 'E:23514'],
    ARRAY['J2',  'a guest link to its own bid', '01', '', format(q_tok, '11', '''{81}'''), format(q_new, 'rfp_magic_tokens'), 'OK:1', 'OK:1'],
    ARRAY['J3',  'a project for another agency''s client', '01', '', format(q_prj, '11', '''{42}'''), format(q_new, 'projects'), 'OK:1', 'E:23514'],
    ARRAY['J4',  'a client that does not exist answers the same', '01', '', $q$UPDATE public.projects SET client_id = '{98}' WHERE id = '{31}'$q$, '', 'E:23503', 'E:23514'],
    ARRAY['J5',  'the server is not asked', 'svc', '', format(q_tok, '11', '''{81}'''), format(q_new, 'rfp_magic_tokens'), 'OK:1', 'OK:1'],
    ARRAY['J6',  'a bid that names another agency''s request', '01', $q$INSERT INTO public.partner_rfp_inbox (id, lead_org_id, vendor_org_id, scope_item_id, scope_item_name) VALUES ('{99}', '{12}', '{16}', 'LG131', 'LG131')$q$, $q$UPDATE public.partner_rfp_responses SET inbox_item_id = '{99}' WHERE id = '{81}'$q$, $q$SELECT right(inbox_item_id::text, 2) FROM public.partner_rfp_responses WHERE id = '{81}'$q$, 'OK:99', 'E:23514'],
    -- K. Photos.
    ARRAY['K1',  'the limits of the photo bucket', 'own', '', '', $q$SELECT coalesce(file_size_limit::text, 'none') || ' ' || coalesce(array_to_string(allowed_mime_types, ' '), 'any') FROM storage.buckets WHERE id = 'avatars'$q$, 'OK:none any', 'OK:5242880 image/jpeg image/png image/webp image/gif'],
    -- L. Two-step sign-in.
    ARRAY['L1',  'two-step set up, only the password: projects', '02', '', '', 'SELECT count(*)::text FROM public.projects', 'OK:2', 'OK:0'],
    ARRAY['L2',  'the same person with the code', '02x', '', '', 'SELECT count(*)::text FROM public.projects', 'OK:2', 'OK:2'],
    ARRAY['L3',  'only the password: its own profile', '02', '', '', $q$SELECT count(*)::text FROM public.profiles WHERE id = '{02}'$q$, 'OK:1', 'OK:0'],
    ARRAY['L4',  'only the password: changes a project', '02', '', $q$UPDATE public.projects SET name = 'X' WHERE id = '{31}'$q$, $q$SELECT name FROM public.projects WHERE id = '{31}'$q$, 'OK:X', 'OK:LG131-31'],
    ARRAY['L5',  'only the password: works as a company', '02', '', $q$SELECT public.set_active_org('{11}')$q$, $q$SELECT right(active_org_id::text, 2) FROM public.profiles WHERE id = '{02}'$q$, 'OK:11', 'E:42501'],
    ARRAY['L6',  'a person without a factor', '01', '', '', 'SELECT count(*)::text FROM public.projects', 'OK:2', 'OK:2'],
    ARRAY['L7',  'a person whose factor was never verified', '07', '', '', 'SELECT count(*)::text FROM public.projects', 'OK:1', 'OK:1'],
    ARRAY['L8',  'the server''s key', 'svc', '', '', $q$SELECT count(*)::text FROM public.projects WHERE id IN ('{31}', '{32}')$q$, 'OK:2', 'OK:2'],
    -- M. Contact messages.
    ARRAY['M1',  'an administrator marks a message as handled', '08', '', $q$SELECT public.set_contact_handled('{85}', true)$q$, $q$SELECT right(to_jsonb(c) ->> 'handled_by', 2) FROM public.contact_submissions c WHERE id = '{85}'$q$, 'E:42883', 'OK:08'],
    ARRAY['M2',  'an agency marks one', '01', '', $q$SELECT public.set_contact_handled('{85}', true)$q$, '', 'E:42883', 'E:42501'],
    ARRAY['M3',  'an administrator reads the messages', '08', '', '', $q$SELECT count(*)::text FROM public.contact_submissions WHERE id = '{85}'$q$, 'OK:1', 'OK:1'],
    ARRAY['M4',  'an agency reads them', '01', '', '', $q$SELECT count(*)::text FROM public.contact_submissions WHERE id = '{85}'$q$, 'OK:0', 'OK:0'],
    -- Z. Signing up still works.
    ARRAY['Z1',  'a new person signs up', 'sign', '', $q$INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('{09}', 'nine@lg131.invalid', '{"role": "partner", "company_name": "LG131 Nine"}')$q$,
          $q$SELECT (SELECT count(*) FROM public.profiles WHERE id = '{09}') || ' ' || (SELECT count(*) FROM public.org_members WHERE user_id = '{09}' AND role = 'owner')$q$, 'OK:1 1', 'OK:1 1']
  ];
  v_n := array_length(sc, 1);
  r_cls := array_fill('NOT RUN'::text, ARRAY[v_n * 2]);

  FOR v_phase IN 1 .. 2 LOOP
    IF v_phase = 2 THEN
      -----------------------------------------------------------------
      -- APPLY 131, THEN APPLY IT AGAIN. If it raises, stop here with its full error.
      -----------------------------------------------------------------
      BEGIN
        FOR v_k IN 0 .. 2 LOOP
          IF v_k > 0 THEN
            EXECUTE v_body;
            EXECUTE c_all INTO v_one; v_all := v_all || v_one;
          END IF;
          EXECUTE c_pol INTO v_one; v_pol := v_pol || v_one;
          EXECUTE format(c_fun, c_new) INTO v_one; v_fun := v_fun || v_one;
          EXECUTE c_tab INTO v_one; v_tab := v_tab || v_one;
          EXECUTE format(c_trg, c_new) INTO v_one; v_trg := v_trg || v_one;
        END LOOP;
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL,
                                v_hint = PG_EXCEPTION_HINT, v_ctx = PG_EXCEPTION_CONTEXT;
        RAISE EXCEPTION E'131 ITSELF RAISED. DO NOT APPLY.  Nothing else was judged, and everything was rolled back.\nSQLSTATE : %\nMESSAGE  : %\nDETAIL   : %\nHINT     : %\nCONTEXT  : %',
          v_state, v_msg, coalesce(nullif(v_detail, ''), '-'), coalesce(nullif(v_hint, ''), '-'), left(v_ctx, 400)
          USING ERRCODE = 'LG131';
      END;
    END IF;

    FOR v_i IN 1 .. v_n LOOP
      CONTINUE WHEN sc[v_i][1] LIKE 'K%' AND NOT v_store;
      v_actor := CASE WHEN sc[v_i][3] ~ '^[0-9]' THEN u || left(sc[v_i][3], 2) END;
      v_role  := CASE sc[v_i][3] WHEN 'anon' THEN 'anon' WHEN 'svc' THEN 'service_role' WHEN 'sign' THEN v_signer WHEN 'own' THEN v_me ELSE 'authenticated' END;
      v_stage := 'setup';
      v_res := NULL;
      BEGIN
        FOR v_k IN 4 .. 6 LOOP
          v_sql := regexp_replace(sc[v_i][v_k], '\{([0-9][0-9])\}', u || '\1', 'g');
          IF v_k = 5 THEN
            v_stage := 'actor';
            PERFORM set_config('request.jwt.claims', CASE WHEN v_actor IS NULL THEN '' ELSE jsonb_build_object('sub', v_actor, 'role', v_role, 'aal', CASE WHEN sc[v_i][3] LIKE '%x' THEN 'aal2' ELSE 'aal1' END)::text END, true);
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
  -- JUDGEMENT. PASS or FAIL; the photo limits are NOT NEEDED where there is no photo bucket.
  ---------------------------------------------------------------------
  FOR v_i IN 1 .. v_n LOOP
    v_ran := v_ran + 1;
    IF sc[v_i][1] LIKE 'K%' AND NOT v_store THEN
      v_skip := v_skip + 1;
      v_lines := v_lines || E'\n  ' || rpad(sc[v_i][1], 5) || rpad(sc[v_i][2], 58) || 'NOT NEEDED (there is no photo bucket on this database)';
      CONTINUE;
    END IF;
    v_st := 'PASS'; v_note := '';
    v_ba := v_ba || format(E'  %s  before %s ; after %s\n', rpad(sc[v_i][1], 4), r_cls[(v_i - 1) * 2 + 1], r_cls[(v_i - 1) * 2 + 2]);
    FOR v_phase IN 1 .. 2 LOOP
      v_cls := r_cls[(v_i - 1) * 2 + v_phase];
      IF v_cls IS DISTINCT FROM sc[v_i][6 + v_phase] THEN
        v_st := 'FAIL';
        v_note := v_note || format(' [%s 131: got %s, expected %s]', CASE v_phase WHEN 1 THEN 'before' ELSE 'after' END, v_cls, sc[v_i][6 + v_phase]);
      END IF;
    END LOOP;
    IF v_st = 'PASS' THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; END IF;
    v_lines := v_lines || E'\n  ' || rpad(sc[v_i][1], 5) || rpad(sc[v_i][2], 58) || v_st || v_note;
  END LOOP;

  s_id := ARRAY['S1  the first and second runs leave the same', 'S2  no other rule changed, in any schema', 'S3  no other function or right to call one changed',
                'S4  no other table right or row security changed', 'S5  no other trigger changed', 'S6  the second step is asked for on every table',
                'S7  exactly thirteen profile columns are closed', 'S8  nobody can write the three records', 'S9  the server''s functions are for the server only',
                'S10 the sign-up trigger is there and enabled'];
  s_ok := ARRAY[
    v_all[1] = v_all[2],
    v_pol[1] = v_pol[2] AND v_pol[2] = v_pol[3],
    v_fun[1] = v_fun[2] AND v_fun[2] = v_fun[3],
    v_tab[1] = v_tab[2] AND v_tab[2] = v_tab[3],
    v_trg[1] = v_trg[2] AND v_trg[2] = v_trg[3],
    NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND NOT p.polpermissive AND p.polname = 'Second sign-in step when set up')),
    (SELECT count(*) = 13 FROM pg_attribute a WHERE a.attrelid = 'public.profiles'::regclass AND a.attnum > 0 AND NOT a.attisdropped AND NOT has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT')),
    NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p, unnest(ARRAY['money_history', 'file_opens', 'invitation_counts']) t WHERE has_table_privilege(r, 'public.' || t, p)),
    (SELECT count(*) = 5 AND bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE'))
       FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('record_file_open', 'reserve_ai_analysis', 'release_ai_analysis', 'reserve_invitations', 'release_invitations')),
    EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'auth.users'::regclass AND t.tgenabled::text = 'O' AND t.tgfoid = 'public.handle_new_user()'::regprocedure)];
  FOR v_i IN 1 .. array_length(s_id, 1) LOOP
    v_ran := v_ran + 1;
    IF coalesce(s_ok[v_i], false) THEN v_pass := v_pass + 1; v_st := 'PASS'; ELSE v_fail := v_fail + 1; v_st := 'FAIL'; END IF;
    v_lines := v_lines || E'\n  ' || rpad(s_id[v_i], 63) || v_st;
  END LOOP;

  v_head := CASE
    WHEN v_ran <> c_expected OR v_pass + v_fail + v_skip <> v_ran THEN format('DO NOT APPLY 131.  THE TEST ITSELF IS BROKEN: ran %s of %s.', v_ran, c_expected)
    WHEN v_fail > 0 THEN format('DO NOT APPLY 131.  %s assertion(s) FAILED.', v_fail)
    WHEN v_skip > 0 THEN format('SAFE TO APPLY 131.  All %s assertions passed. %s about photos was not needed: there is no photo bucket on this database.', v_pass, v_skip)
    ELSE format('SAFE TO APPLY 131.  All %s assertions passed.', v_pass) END;

  RAISE EXCEPTION E'%\n\nran % (expected %) ; PASS % ; FAIL % ; NOT NEEDED %\nThe new person signed up as the role %.\nEverything above this line was rolled back, 131 included.\n%\n\nEVERY SCENARIO, BEFORE AND AFTER 131\n%',
    v_head, v_ran, c_expected, v_pass, v_fail, v_skip, v_signer, v_lines, v_ba
    USING ERRCODE = 'LG131';
END
$test$;
