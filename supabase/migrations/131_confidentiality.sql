-- =====================================================================
-- 131. AN AGENCY AND A VENDOR CAN TRUST LIGAMENT WITH TAX DETAILS, RATES, BIDS, INVOICES AND BUDGETS.
--
-- AUTHORED 2026-12-24 on feat/131-confidentiality (unattended run). NOT APPLIED. Run only against a local copy
-- of the live structure, never against the live database. OWNER-RUN, in the Supabase SQL Editor.
--
-- >>> THE CODE GOES FIRST. <<< The code of this branch works before and after this file. The code that was live
-- before it does NOT work after it: it reads profile columns that this file closes.
--
-- WHAT IT DOES (the letters are used below and in the pre-apply test)
--   A. PRIVATE COMPANY DETAILS. The five legal fields move from the person's profile to
--      organization_legal_details, one row per company. Its members read and write it; the other company reads
--      it only while the partnership is ACTIVE. Eight more profile columns can no longer be read from the
--      table: rate_info, payment_terms, payment_terms_custom, credentials, default_terms,
--      notification_preferences, is_admin, demo_access. A person reads their own through my_profile().
--      Colleagues and ACTIVE counterparts read rates, terms and credentials through profile_commercial_terms(),
--      and a counterpart gets only the rate card written for their own partnership.
--   B. OLD PRIVATE COLUMNS. partnerships.partnership_notes gets the guard its neighbours already have (110, 114).
--   C. NOTES. payment_milestones.notes and project_assignments.notes were readable by the vendor. They move to
--      payment_milestone_private and project_assignment_private, for the agency only.
--   D. CONFIRMED PAYMENTS. A confirmation records the amount and currency. While it stands, amount, currency,
--      vendor and project cannot change and the payment cannot be deleted.
--   E. money_history: who changed which amount, when, before and after. Written by the database only.
--   F. file_opens: who opened which private file, when. Written by the server through record_file_open().
--   G. AI ALLOWANCE. Customers only read usage_tracking. The server counts through reserve_ai_analysis() and
--      release_ai_analysis(). Features nobody counted before are counted apart (other_ai_calls) and limit nothing.
--   H. INVITATIONS. At most 100 a day for each company: reserve_invitations(), release_invitations().
--   I. UNPAID ACCOUNTS. Writing projects, clients, library documents and guest links needs the paid lead agency
--      the person works as (118's rule). Reading stays by membership.
--   J. CROSSED REFERENCES. A customer cannot point a row of its own at another company's row: 19 columns
--      on 16 tables, listed in section 11.
--   K. PHOTO STORAGE. The avatars bucket takes JPEG, PNG, WebP and GIF, at most 5 MB.
--   L. TWO-STEP SIGN-IN. A person with a verified second factor who has not entered the code reads and changes
--      nothing. Nobody else is affected: the rule asks for a VERIFIED factor first.
--   M. CONTACT MESSAGES can be marked as handled, by administrators.
--
-- ROWS THAT CHANGE: legal fields, milestone and assignment notes and rate cards kept inside a bio MOVE to their
-- new place; the old place is emptied. Existing confirmations get their amount only when the payment was not
-- touched after it was confirmed; the others stay empty, which the screen shows as "not recorded".
--
-- THE PRE-FLIGHT (LG131, fail-closed, inside the transaction; nothing is written when it refuses):
--   * the trusted path; 118, 128, 129 and 130 are in place; row level security is on for every table;
--   * either nothing of 131 is there, or all of it;
--   * two people of one company with DIFFERENT legal details, a person with legal details and no company, or a
--     rate card inside a bio that cannot be read: each is refused with the number. P3 lists them;
--   * nothing is left in the old private columns of partnerships and bids;
--   * the avatars bucket has no other limits. A database without file storage (staging) is not a failure: the
--     NOTICE says that part was not needed.
--
-- IDEMPOTENCY. A second run changes nothing and says "already applied".
--
-- LOCKS. It rewrites no large table. ALTER and CREATE TRIGGER take short locks on profiles, projects and the
-- money tables. Run it in a quiet minute.
--
-- DOWN: 131_confidentiality_down.sql. It refuses while history would be lost, and says how much. If 128, 129 or
-- 130 ever have to go back, 131 goes back first.
--
-- =====================================================================
-- STOP-GATE. EVERY ONE OF THESE MUST BE TRUE BEFORE YOU PASTE THIS FILE.
-- =====================================================================
--   [ ] THE CODE OF THIS BRANCH IS LIVE, and an old page open in a browser is no problem (see WHO NOTICES).
--   [ ] Migrations 129 and 130 are applied. The pre-flight enforces it.
--   [ ] P1 to P4 below answer as EXPECTED.
--   [ ] The pre-apply test's first line starts with "SAFE TO APPLY 131".
--
-- WHO NOTICES. A page that was opened before the release may show an error once and needs a reload. A person who
-- works for several agencies changes projects, clients and library documents of the one they are working as.
--
-- =====================================================================
-- APPLY SEQUENCE
-- =====================================================================
--   1. Release the code. Sign in as an agency and as a vendor.
--   2. Run P1 to P4; record the answers.
--   3. Paste supabase/migrations/131_preapply_test.sql and run it ONCE. The result is a red error box; its first
--      line must start with "SAFE TO APPLY 131".
--   4. DRY RUN: replace the final COMMIT statement with ROLLBACK and run the file. P1 must answer as in 2.
--   5. Restore the COMMIT statement and run the file for real.
--   6. Run V1 to V5. Each must return EXACTLY the EXPECTED values.
--   7. Update the migrations table in LIGAMENT_CONTEXT.md.
--
-- =====================================================================
-- PRE-FLIGHT CAPTURE. READ-ONLY.
-- =====================================================================
--
-- P1. IS IT THERE ALREADY? EXPECTED: NULL.
--   SELECT to_regclass('public.money_history');
--
-- P2. WHAT WILL MOVE. No expected value: write the numbers down, V3 compares them.
--   SELECT (SELECT count(*) FROM public.profiles WHERE coalesce(btrim(legal_entity_name), btrim(legal_entity_type), btrim(legal_ein), btrim(legal_address), btrim(legal_state_of_incorporation), '') <> '') AS legal,
--          (SELECT count(*) FROM public.payment_milestones WHERE btrim(coalesce(notes, '')) <> '') AS milestone_notes,
--          (SELECT count(*) FROM public.project_assignments WHERE btrim(coalesce(notes, '')) <> '') AS assignment_notes,
--          (SELECT count(*) FROM public.payment_milestone_receipts) AS confirmations;
--
-- P3. WHAT WOULD STOP IT: companies whose people wrote different legal details. EXPECTED: no rows.
--   SELECT o.name, count(DISTINCT (p.legal_entity_name, p.legal_entity_type, p.legal_ein, p.legal_address, p.legal_state_of_incorporation))
--     FROM public.profiles p JOIN public.org_members m ON m.user_id = p.id JOIN public.organizations o ON o.id = m.org_id
--    WHERE coalesce(p.legal_entity_name, p.legal_entity_type, p.legal_ein, p.legal_address, p.legal_state_of_incorporation) IS NOT NULL
--    GROUP BY o.id, o.name HAVING count(DISTINCT (p.legal_entity_name, p.legal_entity_type, p.legal_ein, p.legal_address, p.legal_state_of_incorporation)) > 1;
--   To resolve one: empty the five columns on the profile that is wrong, then run P3 again.
--
-- P4. TODAY'S PHOTO LIMITS. EXPECTED on production: NULL, NULL. On a database without the bucket: no row.
--   SELECT file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'avatars';
--
-- P5. THE AI ALLOWANCE TODAY, FOR EVERY COMPANY THIS MONTH. No expected value. After 131, other_ai_calls fills
--     beside it: that is what the features nobody counted would add.
--   SELECT o.name, u.month_start, u.plan_tier, u.ai_analyses_count, u.analyses_limit
--     FROM public.usage_tracking u JOIN public.organizations o ON o.id = u.org_id ORDER BY u.month_start DESC, u.ai_analyses_count DESC;
--
-- =====================================================================
-- VERIFICATION. RUN AFTER THE REAL COMMIT.
-- =====================================================================
--
-- V1. NOBODY READS THE PRIVATE COLUMNS. EXPECTED: f, f, f, t.
--   SELECT has_column_privilege('authenticated', 'public.profiles', 'rate_info', 'SELECT'),
--          has_column_privilege('authenticated', 'public.profiles', 'is_admin', 'SELECT'),
--          has_column_privilege('authenticated', 'public.profiles', 'legal_ein', 'SELECT'),
--          has_column_privilege('authenticated', 'public.profiles', 'company_name', 'SELECT');
--
-- V2. THE SECOND STEP IS ASKED FOR ON EVERY TABLE. EXPECTED: 0.
--   SELECT count(*) FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
--      AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'Second sign-in step when set up' AND NOT p.polpermissive);
--
-- V3. WHAT MOVED. EXPECTED: legal: the number of COMPANIES behind P2's number (at most P2's); then P2's two numbers.
--   SELECT (SELECT count(*) FROM public.organization_legal_details), (SELECT count(*) FROM public.payment_milestone_private),
--          (SELECT count(*) FROM public.project_assignment_private);
--
-- V4. THE HISTORY CANNOT BE CHANGED. EXPECTED: an error, LG131, for each statement run alone, when the table has a row.
--   DELETE FROM public.money_history;      UPDATE public.file_opens SET action = 'opened';
--
-- V5. THE PHOTO LIMITS. EXPECTED on production: 5242880, {image/jpeg,image/png,image/webp,image/gif}.
--   (P4's query again.)
--
-- Requires PostgreSQL 14+.

BEGIN;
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
COMMIT;
