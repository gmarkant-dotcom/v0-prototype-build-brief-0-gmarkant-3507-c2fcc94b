-- =====================================================================
-- 128 PRE-APPLY TEST. ONE PASTE. APPLIES 128, READS AND WRITES, THEN ROLLS BACK.
--
-- AUTHORED 2026-12-22 on feat/128-owner-decisions (unattended run). Run against a local copy of the live
-- structure with fictional rows, never against the live database. OWNER-RUN, in the Supabase SQL Editor,
-- after 122 to 127 are applied.
--
-- The migration code inside the $m128$ string is 128_owner_decisions.sql from the line
-- "-- >>> 128 BODY START" to the line "-- <<< 128 BODY END" inclusive, byte for byte. If you edit the
-- migration, re-copy the marked block here.
--
-- HOW TO READ THE RESULT. It ALWAYS ends in a red error box: that is the rollback. Read the first line.
--   SAFE TO APPLY 128.      every assertion passed.
--   DO NOT APPLY 128 ...    read the FAIL or INCONCLUSIVE rows.
--   128 ITSELF RAISED ...   the migration refused or failed. Nothing else was judged; the box holds the
--                           database's own error with its detail, hint and context.
--
-- WHAT IT NEEDS FROM THE LIVE DATABASE: five user profiles with an email. Nothing else. It makes its own
-- organizations, memberships, partnerships, projects, assignments, milestones and status updates, all named
-- LG128, so it gives a full answer on a database with no project at all, and the same answer on staging and
-- on production. The five people are only borrowed as signed-in users of those throwaway organizations; for
-- the length of the test two of them work as the throwaway agency and one is an administrator. No live
-- name or email is printed, and all of it is rolled back.
--
-- It runs every scenario BEFORE 128 and AFTER 128, each in its own savepoint. A write scenario is judged by
-- what the database holds afterwards, read with the owner's rights.
--
-- WHAT 128 MUST SHOW
--   A  payment received: the vendor's own word, apart from the agency's record; nobody else's milestone.
--   B  status override: the paid lead agency on its own awarded work, always marked and named; every vendor
--      rule of 122 and 126 still holds.
--   D  contact form: only the server writes; only an administrator reads; both length limits.
--   E  cancelled is a project status; paused is not.
--   S  the policies, grants, functions, triggers and rows.
-- =====================================================================

DO $test$
DECLARE
  c_expected CONSTANT integer := 97;
  v_body     CONSTANT text := $m128$
-- >>> 128 BODY START
-- ---------------------------------------------------------------------
-- 0. FAIL-CLOSED PRE-FLIGHT, INSIDE THE TRANSACTION. Nothing is written before it.
-- ---------------------------------------------------------------------
DO $preflight$
DECLARE
  -- The policies on the three tables today, as table|name|command, and the two 128 moves.
  c_pol  CONSTANT text[] := ARRAY[
    'contact_submissions|Admins can read contact submissions|SELECT',
    'partner_status_updates|Agencies can resolve status updates|UPDATE',
    'partner_status_updates|Agencies can view status updates for their projects|SELECT',
    'partner_status_updates|Partners can insert their own status updates|INSERT',
    'partner_status_updates|Partners can update their own status updates|UPDATE',
    'partner_status_updates|Partners can view their own status updates|SELECT',
    'payment_milestones|Agency can manage payment milestones|ALL',
    'payment_milestones|Partners can view their payment milestones|SELECT',
    'payment_milestones|Partners read payment milestones for their partnerships|SELECT',
    'payment_milestones|Partners read their payment milestones|SELECT'];
  c_gone CONSTANT text := 'contact_submissions|Anyone can insert contact submissions|INSERT';
  c_new  CONSTANT text := 'partner_status_updates|Agencies can set status updates for their projects|INSERT';
  c_psu  CONSTANT text := 'budget_status,completion_pct,created_at,id,is_resolved,notes,partnership_id,project_assignment_id,project_id,status,updated_at';
  c_con  CONSTANT text := 'company_size,company_type,created_at,email,id,interested_product,name,phone,title';
  v_present boolean := to_regprocedure('public.set_payment_received(uuid, boolean)') IS NOT NULL;
  v_got  text[];
  v_want text[];
  v_list text;
  v_text text;
BEGIN
  -- 118's trusted path. Never weaken a guard to make this pass.
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '128 refuses to run: it must run with no end-user session (the SQL Editor role). auth.uid() is %, current_user is %.', auth.uid(), current_user
      USING ERRCODE = 'LG128';
  END IF;

  IF to_regprocedure('public.current_user_org_ids()') IS NULL
     OR to_regprocedure('public.current_user_entitled_lead_org_ids()') IS NULL
     OR to_regprocedure('public.vendor_awarded_projects(uuid[])') IS NULL THEN
    RAISE EXCEPTION '128 refuses to run: current_user_org_ids() (079), current_user_entitled_lead_org_ids() (118) or vendor_awarded_projects() (126) is missing.'
      USING ERRCODE = 'LG128';
  END IF;

  -- 128 is all there or not there at all.
  IF v_present IS DISTINCT FROM (to_regclass('public.payment_milestone_receipts') IS NOT NULL)
     OR v_present IS DISTINCT FROM EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'partner_status_updates' AND column_name = 'agency_set_by')
     OR v_present IS DISTINCT FROM (SELECT count(*) = 2 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'contact_submissions' AND column_name IN ('message', 'company_name')) THEN
    RAISE EXCEPTION '128 refuses to run: part of 128 is here and part is not. Read the schema first.' USING ERRCODE = 'LG128';
  END IF;

  -- The status update guard is re-created below, so it must be the one 126 wrote (or 128, on a re-run).
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                  WHERE t.tgrelid = to_regclass('public.partner_status_updates') AND t.tgname = 'partner_status_updates_write_guard'
                    AND t.tgenabled::text = 'O' AND t.tgtype = 23 AND p.pronamespace = 'public'::regnamespace
                    AND p.proname = 'partner_status_updates_write_guard'
                    AND p.prosrc LIKE '%vendor_awarded_projects(ARRAY[NEW.project_id])%'
                    AND p.prosrc LIKE '%That prefix marks an agency-set status%'
                    AND (p.prosrc LIKE '%agency_set_by%') = v_present) THEN
    RAISE EXCEPTION '128 refuses to run: partner_status_updates_write_guard() is missing, disabled, or not as migration 126 wrote it.'
      USING ERRCODE = 'LG128';
  END IF;

  IF (SELECT count(*) FROM pg_class c WHERE c.relrowsecurity
       AND c.oid IN ('public.contact_submissions'::regclass, 'public.partner_status_updates'::regclass, 'public.payment_milestones'::regclass)) <> 3 THEN
    RAISE EXCEPTION '128 refuses to run: row level security is off on contact_submissions, partner_status_updates or payment_milestones.'
      USING ERRCODE = 'LG128';
  END IF;

  -- A policy this file does not know could already admit a write it means to refuse.
  SELECT array_agg(k ORDER BY k COLLATE "C") INTO v_got
    FROM (SELECT tablename || '|' || policyname || '|' || cmd AS k FROM pg_policies
           WHERE schemaname = 'public' AND tablename IN ('contact_submissions', 'partner_status_updates', 'payment_milestones')) x;
  SELECT array_agg(k ORDER BY k COLLATE "C") INTO v_want
    FROM unnest(c_pol || CASE WHEN v_present THEN c_new ELSE c_gone END) AS k;
  IF v_got IS DISTINCT FROM v_want THEN
    SELECT string_agg(k, '; ') INTO v_list FROM (
      SELECT 'unexpected ' || g AS k FROM unnest(v_got) g WHERE NOT (g = ANY (v_want))
      UNION ALL SELECT 'missing ' || w FROM unnest(v_want) w WHERE NOT (w = ANY (coalesce(v_got, '{}')))) d;
    RAISE EXCEPTION '128 refuses to run: the policies are not the ones it was written for: %.', v_list USING ERRCODE = 'LG128';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE NOT t.tgisinternal
              AND t.tgrelid IN ('public.payment_milestones'::regclass, 'public.contact_submissions'::regclass)) THEN
    RAISE EXCEPTION '128 refuses to run: a trigger exists on payment_milestones or contact_submissions. There was none on 2026-12-22. Read it first.'
      USING ERRCODE = 'LG128';
  END IF;

  SELECT string_agg(column_name::text, ',' ORDER BY column_name::text COLLATE "C") INTO v_text FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'partner_status_updates' AND column_name <> 'agency_set_by';
  IF v_text IS DISTINCT FROM c_psu THEN
    RAISE EXCEPTION '128 refuses to run: partner_status_updates has other columns than expected: %.', v_text USING ERRCODE = 'LG128';
  END IF;
  SELECT string_agg(column_name::text, ',' ORDER BY column_name::text COLLATE "C") INTO v_text FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'contact_submissions' AND column_name NOT IN ('message', 'company_name');
  IF v_text IS DISTINCT FROM c_con THEN
    RAISE EXCEPTION '128 refuses to run: contact_submissions has other columns than expected: %.', v_text USING ERRCODE = 'LG128';
  END IF;

  -- The project statuses the live rule names, whatever its spelling.
  SELECT string_agg(m[1], ',' ORDER BY m[1] COLLATE "C") INTO v_text
    FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']*)''', 'g') AS m
   WHERE c.conrelid = 'public.projects'::regclass AND c.contype = 'c' AND c.conname = 'projects_status_check';
  IF v_text IS DISTINCT FROM (CASE WHEN v_present THEN 'active,cancelled,completed,draft,on_hold,onboarding'
                                  ELSE 'active,completed,draft,on_hold,onboarding' END) THEN
    RAISE EXCEPTION '128 refuses to run: projects_status_check names other statuses than expected: %.', coalesce(v_text, 'no such rule')
      USING ERRCODE = 'LG128';
  END IF;

  PERFORM set_config('ligament.m128_present', CASE WHEN v_present THEN '1' ELSE '0' END, true);
  PERFORM set_config('ligament.m128_policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')::text, true);
END
$preflight$;


-- ---------------------------------------------------------------------
-- 1. A. THE VENDOR'S OWN RECORD THAT IT WAS PAID.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payment_milestone_receipts (
  milestone_id   uuid        PRIMARY KEY REFERENCES public.payment_milestones (id) ON DELETE CASCADE,
  partnership_id uuid        NOT NULL REFERENCES public.partnerships (id) ON DELETE CASCADE,
  confirmed_by   uuid        REFERENCES public.profiles (id) ON DELETE SET NULL,
  confirmed_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_milestone_receipts_partnership_idx ON public.payment_milestone_receipts (partnership_id);

COMMENT ON TABLE public.payment_milestone_receipts IS
  'Migration 128. A vendor''s statement that it received a payment milestone: who and when. Kept apart from '
  'payment_milestones, which is the agency''s record. Written only by set_payment_received().';

REVOKE ALL ON TABLE public.payment_milestone_receipts FROM PUBLIC;
REVOKE ALL ON TABLE public.payment_milestone_receipts FROM anon;
REVOKE ALL ON TABLE public.payment_milestone_receipts FROM authenticated;
GRANT SELECT ON TABLE public.payment_milestone_receipts TO authenticated;
GRANT ALL    ON TABLE public.payment_milestone_receipts TO service_role;

ALTER TABLE public.payment_milestone_receipts ENABLE ROW LEVEL SECURITY;

-- The milestone is read under the caller's own policies: its agency, and the vendor it is for.
DROP POLICY IF EXISTS "Milestone readers can see the vendor receipt" ON public.payment_milestone_receipts;
CREATE POLICY "Milestone readers can see the vendor receipt"
  ON public.payment_milestone_receipts AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.payment_milestones pm
     WHERE pm.id = payment_milestone_receipts.milestone_id
       AND pm.partnership_id = payment_milestone_receipts.partnership_id));

CREATE OR REPLACE FUNCTION public.set_payment_received(p_milestone_id uuid, p_received boolean)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_uid         uuid := auth.uid();
  v_partnership uuid;
  v_at          timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to confirm a payment.' USING ERRCODE = '42501';
  END IF;
  IF p_milestone_id IS NULL OR p_received IS NULL THEN
    RAISE EXCEPTION 'A payment and a yes or no are both required.' USING ERRCODE = '22004';
  END IF;

  -- One refusal for "no such payment" and "not yours", so the answer never confirms that it exists.
  SELECT pm.partnership_id INTO v_partnership
    FROM public.payment_milestones pm
    JOIN public.partnerships ps ON ps.id = pm.partnership_id
    JOIN public.projects pr ON pr.id = pm.project_id
   WHERE pm.id = p_milestone_id
     AND ps.vendor_org_id IN (SELECT public.current_user_org_ids())
     AND ps.lead_org_id = pr.org_id
     -- The award rule of vendor_awarded_projects() (126), for this milestone's own partnership.
     AND EXISTS (SELECT 1 FROM public.project_assignments pa
                  WHERE pa.project_id = pm.project_id AND pa.partnership_id = pm.partnership_id
                    AND (pa.status = 'awarded' OR (pa.status = 'completed' AND pa.awarded_at IS NOT NULL)));
  IF v_partnership IS NULL THEN
    RAISE EXCEPTION 'That is not a payment you can confirm.'
      USING ERRCODE = '42501',
            DETAIL  = 'The payment must be on your own partnership, for a project awarded to you (migration 128).';
  END IF;

  IF p_received THEN
    -- The first confirmation stands. A receipt left by another partnership is replaced.
    INSERT INTO public.payment_milestone_receipts AS r (milestone_id, partnership_id, confirmed_by, confirmed_at)
    VALUES (p_milestone_id, v_partnership, v_uid, now())
    ON CONFLICT (milestone_id) DO UPDATE
       SET partnership_id = EXCLUDED.partnership_id, confirmed_by = EXCLUDED.confirmed_by, confirmed_at = EXCLUDED.confirmed_at
     WHERE r.partnership_id IS DISTINCT FROM EXCLUDED.partnership_id;
  ELSE
    DELETE FROM public.payment_milestone_receipts r WHERE r.milestone_id = p_milestone_id;
  END IF;

  SELECT r.confirmed_at INTO v_at FROM public.payment_milestone_receipts r WHERE r.milestone_id = p_milestone_id;
  RETURN jsonb_build_object('milestone_id', p_milestone_id, 'confirmed_at', v_at);
END;
$fn$;

COMMENT ON FUNCTION public.set_payment_received(uuid, boolean) IS
  'Migration 128. A vendor records that a payment milestone was received (true) or takes that back (false). '
  'Only for its own partnership, on a project awarded to it. Writes payment_milestone_receipts and nothing '
  'else. Returns the stored state: confirmed_at is NULL when there is no confirmation.';

REVOKE ALL     ON FUNCTION public.set_payment_received(uuid, boolean) FROM PUBLIC;
REVOKE ALL     ON FUNCTION public.set_payment_received(uuid, boolean) FROM anon;
REVOKE ALL     ON FUNCTION public.set_payment_received(uuid, boolean) FROM service_role;
GRANT  EXECUTE ON FUNCTION public.set_payment_received(uuid, boolean) TO authenticated;


-- ---------------------------------------------------------------------
-- 2. B. THE AGENCY'S STATUS OVERRIDE.
-- ---------------------------------------------------------------------
ALTER TABLE public.partner_status_updates
  ADD COLUMN IF NOT EXISTS agency_set_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL;

COMMENT ON COLUMN public.partner_status_updates.agency_set_by IS
  'Migration 128. The agency person who set this status. NULL on a vendor''s own update. Stamped by '
  'partner_status_updates_write_guard(), never by the sender.';

-- agency_set_by is stamped before this check runs, so a row the guard did not mark as the agency''s cannot
-- come in through this policy.
DROP POLICY IF EXISTS "Agencies can set status updates for their projects" ON public.partner_status_updates;
CREATE POLICY "Agencies can set status updates for their projects"
  ON public.partner_status_updates AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    agency_set_by = auth.uid()
    AND project_id IN (
      SELECT pr.id FROM public.projects pr
      WHERE pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())));

-- 126's guard with the agency's half added. CREATE OR REPLACE keeps its trigger and its revoked EXECUTE.
CREATE OR REPLACE FUNCTION public.partner_status_updates_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  -- The content allow-list, and the links the chain below ties together.
  v_allow     CONSTANT text[] := ARRAY['status', 'budget_status', 'completion_pct', 'notes', 'updated_at'];
  v_links     CONSTANT text[] := ARRAY['id', 'project_assignment_id', 'project_id', 'partnership_id'];
  v_resolve   CONSTANT text[] := ARRAY['is_resolved', 'updated_at'];
  v_lead_new  uuid;
  v_lead_old  uuid;
  v_pa_status text;
  v_ps_status text;
  v_ps_lead   uuid;
  v_off       text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  SELECT pr.org_id INTO v_lead_new FROM public.projects pr WHERE pr.id = NEW.project_id;
  IF TG_OP = 'UPDATE' THEN
    SELECT pr.org_id INTO v_lead_old FROM public.projects pr WHERE pr.id = OLD.project_id;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Migration 128: the agency resolves, and changes nothing else.
    IF coalesce(v_lead_new IN (SELECT public.current_user_org_ids()), false)
       AND coalesce(v_lead_old IN (SELECT public.current_user_org_ids()), false) THEN
      IF to_jsonb(NEW) - v_resolve IS DISTINCT FROM to_jsonb(OLD) - v_resolve THEN
        RAISE EXCEPTION 'A posted status update can only be marked as resolved.'
          USING ERRCODE = '42501',
                DETAIL  = 'Add a new status instead (migration 128).';
      END IF;
      RETURN NEW;
    END IF;
    -- Ruling 22 (a): a vendor's status update is never edited. The policy stays, so this is loud.
    RAISE EXCEPTION 'A posted status update cannot be changed.'
      USING ERRCODE = '42501',
            DETAIL  = 'Post a new status update instead (migration 122, ruling 22).';
  END IF;

  -- Migration 128: the agency sets a status. The mark is what makes it the agency's row; without it the
  -- row is a vendor's and meets every rule below, whoever sends it.
  IF coalesce(v_lead_new IN (SELECT public.current_user_org_ids()), false)
     AND left(coalesce(NEW.notes, ''), 17) = '[Agency override]' THEN
    IF NOT coalesce(v_lead_new IN (SELECT public.current_user_entitled_lead_org_ids()), false) THEN
      RAISE EXCEPTION 'Setting a status needs a paid lead agency plan.'
        USING ERRCODE = '42501',
              DETAIL  = 'The project''s organization must be the caller''s acting, paid lead agency (migration 128).';
    END IF;
    SELECT n.key INTO v_off
      FROM jsonb_each(to_jsonb(NEW) - v_allow - v_links - 'is_resolved'::text - 'created_at'::text - 'agency_set_by'::text) n
     WHERE n.value <> 'null'::jsonb
     ORDER BY n.key
     LIMIT 1;
    IF v_off IS NULL AND NEW.is_resolved IS DISTINCT FROM false THEN
      v_off := 'is_resolved';
    END IF;
    IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
      v_off := 'created_at';
    END IF;
    IF v_off IS NULL AND NEW.agency_set_by IS NOT NULL AND NEW.agency_set_by IS DISTINCT FROM auth.uid() THEN
      v_off := 'agency_set_by';
    END IF;
    IF v_off IS NOT NULL THEN
      RAISE EXCEPTION 'An agency cannot set partner_status_updates.%.', v_off
        USING ERRCODE = '42501',
              DETAIL  = 'An agency sets status, budget status, completion and notes, in its own name and at the current time (migration 128).';
    END IF;
    SELECT pa.status INTO v_pa_status
      FROM public.project_assignments pa
      JOIN public.partnerships p ON p.id = pa.partnership_id
     WHERE pa.id = NEW.project_assignment_id
       AND pa.project_id = NEW.project_id
       AND pa.partnership_id = NEW.partnership_id
       AND p.lead_org_id = v_lead_new
       AND (pa.status = 'awarded' OR (pa.status = 'completed' AND pa.awarded_at IS NOT NULL));
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A status must be on work awarded to that vendor on that project.'
        USING ERRCODE = '42501',
              DETAIL  = 'project_assignment_id, project_id and partnership_id must name one awarded assignment of the project''s own agency (migration 128).';
    END IF;
    NEW.agency_set_by := auth.uid();
    RETURN NEW;
  END IF;

  SELECT n.key INTO v_off
    FROM jsonb_each(to_jsonb(NEW) - v_allow - v_links - 'is_resolved'::text - 'created_at'::text) n
   WHERE n.value <> 'null'::jsonb
   ORDER BY n.key
   LIMIT 1;
  IF v_off IS NULL AND NEW.is_resolved IS DISTINCT FROM false THEN
    v_off := 'is_resolved';
  END IF;
  IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
    v_off := 'created_at';
  END IF;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot set partner_status_updates.%.', v_off
      USING ERRCODE = '42501',
            DETAIL  = 'A vendor posts status, budget status, completion and notes; is_resolved is false and created_at is the default (migration 122).';
  END IF;

  -- One chain: the assignment is on this project and partnership, the partnership is the caller's,
  -- and it is led by the project's organization.
  SELECT pa.status, p.status, p.lead_org_id INTO v_pa_status, v_ps_status, v_ps_lead
    FROM public.project_assignments pa
    JOIN public.partnerships p ON p.id = pa.partnership_id
   WHERE pa.id = NEW.project_assignment_id
     AND pa.project_id = NEW.project_id
     AND pa.partnership_id = NEW.partnership_id
     AND p.vendor_org_id IN (SELECT public.current_user_org_ids());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A status update must be on your own assignment on that project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_assignment_id, project_id and partnership_id must name one assignment of the caller''s partnership, led by the project''s organization (migration 122).';
  END IF;
  IF v_pa_status IS DISTINCT FROM 'awarded' THEN
    RAISE EXCEPTION 'Status updates are posted on awarded work only.'
      USING ERRCODE = '42501',
            DETAIL  = format('The assignment is %s; it must be awarded (migration 122, ruling 20).', coalesce(v_pa_status, 'NULL'));
  END IF;
  -- Migration 126: a vendor no longer reads public.projects, so the project's organization comes from the
  -- one function that shows a vendor its awarded projects. The rule is 122's, unchanged: the project
  -- belongs to the partnership's lead. No row means it does not, and the write is refused.
  SELECT (v ->> 'org_id')::uuid INTO v_lead_new FROM public.vendor_awarded_projects(ARRAY[NEW.project_id]) v;
  IF v_lead_new IS NULL OR v_ps_lead IS DISTINCT FROM v_lead_new THEN
    RAISE EXCEPTION 'A status update must be on your own assignment on that project.'
      USING ERRCODE = '42501',
            DETAIL  = 'project_assignment_id, project_id and partnership_id must name one assignment of the caller''s partnership, led by the project''s organization (migration 122).';
  END IF;
  IF v_ps_status = 'removed' THEN
    RAISE EXCEPTION 'This partnership was removed, so it cannot post status updates.'
      USING ERRCODE = '42501',
            DETAIL  = 'partnerships.status is removed (migration 122, ruling 21).';
  END IF;
  -- Ruling 23 (a): the agency UI marks notes with this prefix as "Agency set".
  IF left(ltrim(coalesce(NEW.notes, '')), 17) = '[Agency override]' THEN
    RAISE EXCEPTION 'Notes cannot start with [Agency override].'
      USING ERRCODE = '42501',
            DETAIL  = 'That prefix marks an agency-set status (migration 122, ruling 23).';
  END IF;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.partner_status_updates_write_guard() IS
  'Migrations 122, 126 and 128. BEFORE INSERT OR UPDATE on partner_status_updates, every session but the '
  'trusted path. Agency (128): an insert marked [Agency override] by the paid lead agency of the project, on '
  'an awarded assignment, is stamped with agency_set_by; an update changes is_resolved only. Vendor (122, '
  '126): content columns only, is_resolved false, created_at the default; one chain led by the project''s '
  'organization; awarded (ruling 20); partnership not removed (ruling 21); no [Agency override] (ruling 23); '
  'no update (ruling 22).';


-- ---------------------------------------------------------------------
-- 3. D. THE CONTACT FORM.
-- ---------------------------------------------------------------------
ALTER TABLE public.contact_submissions
  ADD COLUMN IF NOT EXISTS message text,
  ADD COLUMN IF NOT EXISTS company_name text;
ALTER TABLE public.contact_submissions
  DROP CONSTRAINT IF EXISTS contact_submissions_message_length,
  DROP CONSTRAINT IF EXISTS contact_submissions_company_name_length;
ALTER TABLE public.contact_submissions
  ADD CONSTRAINT contact_submissions_message_length CHECK (char_length(message) <= 5000),
  ADD CONSTRAINT contact_submissions_company_name_length CHECK (char_length(company_name) <= 200);

DROP POLICY IF EXISTS "Anyone can insert contact submissions" ON public.contact_submissions;
REVOKE ALL ON TABLE public.contact_submissions FROM PUBLIC;
REVOKE ALL ON TABLE public.contact_submissions FROM anon;
REVOKE ALL ON TABLE public.contact_submissions FROM authenticated;
-- "Admins can read contact submissions" decides who reads.
GRANT SELECT ON TABLE public.contact_submissions TO authenticated;


-- ---------------------------------------------------------------------
-- 4. E. CANCELLED PROJECTS.
-- ---------------------------------------------------------------------
ALTER TABLE public.projects DROP CONSTRAINT projects_status_check;
ALTER TABLE public.projects ADD CONSTRAINT projects_status_check
  CHECK (status = ANY (ARRAY['draft'::text, 'onboarding'::text, 'active'::text, 'on_hold'::text, 'completed'::text, 'cancelled'::text]));


-- ---------------------------------------------------------------------
-- 5. POST-CHECK AND RESULT. Any shortfall aborts the file: nothing is committed.
-- ---------------------------------------------------------------------
DO $post$
DECLARE
  v_before  bigint := current_setting('ligament.m128_policies', true)::bigint;
  v_present boolean := current_setting('ligament.m128_present', true) = '1';
  v_after   bigint;
  v_want    bigint;
BEGIN
  v_want := v_before + CASE WHEN v_present THEN 0 ELSE 1 END;
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  IF v_after IS DISTINCT FROM v_want THEN
    RAISE EXCEPTION '128 stopped: % public policies, expected %. Nothing was committed.', v_after, v_want USING ERRCODE = 'LG128';
  END IF;

  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
       AND (tablename::text, policyname::text) IN (('payment_milestone_receipts', 'Milestone readers can see the vendor receipt'),
                                                   ('partner_status_updates', 'Agencies can set status updates for their projects'))
       AND roles = ARRAY['authenticated']::name[]) <> 2
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'payment_milestone_receipts') <> 1
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'contact_submissions') <> 1
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.payment_milestone_receipts'::regclass) THEN
    RAISE EXCEPTION '128 stopped: a policy is missing or extra, or row level security is off on the receipts. Nothing was committed.' USING ERRCODE = 'LG128';
  END IF;

  IF has_function_privilege('anon', 'public.set_payment_received(uuid, boolean)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.set_payment_received(uuid, boolean)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.partner_status_updates_write_guard()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.partner_status_updates_write_guard()', 'EXECUTE')
     OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('set_payment_received', 'partner_status_updates_write_guard')
          AND array_to_string(p.proconfig, ',') = 'search_path=public, pg_temp') <> 2 THEN
    RAISE EXCEPTION '128 stopped: a function is open to the wrong role or its search_path is not pinned. Nothing was committed.' USING ERRCODE = 'LG128';
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) p,
                          unnest(ARRAY['public.contact_submissions', 'public.payment_milestone_receipts']) t
              WHERE has_table_privilege(r, t, p))
     OR has_table_privilege('anon', 'public.contact_submissions', 'SELECT')
     OR has_table_privilege('anon', 'public.payment_milestone_receipts', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.contact_submissions', 'INSERT') THEN
    RAISE EXCEPTION '128 stopped: a table grant is not as this file wrote it. Nothing was committed.' USING ERRCODE = 'LG128';
  END IF;

  RAISE NOTICE '128 %: payment receipts, agency status, contact message and company, cancelled projects; public policies % before, % after.',
    CASE WHEN v_present THEN 'already applied' ELSE 'APPLIED' END, v_before, v_after;
END
$post$;
-- <<< 128 BODY END
$m128$;

  -- Borrowed people. ua: agency A (paid). ub: agencies A and B, working as B (paid). uv: vendor V.
  -- uw: vendor W. un: agency C (not paid).
  v_u uuid[]; v_ua uuid; v_ub uuid; v_uv uuid; v_uw uuid; v_un uuid;
  v_me name := current_user;

  -- Scenario SQL shapes. {A} {B} {C} {V} {W} are the organizations, {UA} {UB} {UV} {UW} {UN} the people,
  -- {nn} a throwaway id ending in nn.
  -- Say received or not, then read the receipt with the owner's rights: by whom, which partnership, how many.
  q_yes CONSTANT text := $q$SELECT public.set_payment_received('{%s}', true)$q$;
  q_no  CONSTANT text := $q$SELECT public.set_payment_received('{%s}', false)$q$;
  q_rc  CONSTANT text := $q$SELECT coalesce((SELECT CASE confirmed_by WHEN '{UV}' THEN 'uv' WHEN '{UW}' THEN 'uw' ELSE 'other' END || ' ' || right(partnership_id::text, 2) || ' ' || (confirmed_at = now())::text FROM public.payment_milestone_receipts WHERE milestone_id = '{%s}'), 'NONE')$q$;
  -- The agency's record, whole, compared with its copy taken at setup.
  q_ms  CONSTANT text := $q$SELECT CASE WHEN md5(string_agg(to_jsonb(m)::text, '|' ORDER BY m.id)) = current_setting('ligament.t128_ms') THEN 'UNCHANGED' ELSE 'CHANGED' END FROM public.payment_milestones m WHERE m.title = 'LG128'$q$;
  -- A receipt already there, given 3 days ago.
  s_rc  CONSTANT text := $q$INSERT INTO public.payment_milestone_receipts (milestone_id, partnership_id, confirmed_by, confirmed_at) VALUES ('{61}', '{21}', '{UV}', now() - interval '3 days')$q$;
  q_n   CONSTANT text := $q$SELECT count(*)::text FROM public.payment_milestone_receipts WHERE milestone_id = '{61}'$q$;

  -- A status update: assignment, project, partnership, budget status, notes.
  q_su  CONSTANT text := $q$INSERT INTO public.partner_status_updates (id, project_assignment_id, project_id, partnership_id, status, budget_status, completion_pct, notes)
    VALUES ('{99}', nullif('%s', '')::uuid, '%s', '%s', 'at_risk', '%s', 40, '%s')$q$;
  q_sr  CONSTANT text := $q$SELECT coalesce((SELECT status || ' ' || coalesce(notes, 'no notes') FROM public.partner_status_updates WHERE id = '{99}'), 'NO ROW')$q$;
  -- The same with the person who set it. The column is read through to_jsonb, so this runs before 128 too.
  q_sb  CONSTANT text := $q$SELECT coalesce((SELECT status || ' ' || CASE to_jsonb(u) ->> 'agency_set_by' WHEN '{UA}' THEN 'ua' WHEN '{UB}' THEN 'ub' ELSE coalesce(to_jsonb(u) ->> 'agency_set_by', 'nobody') END FROM public.partner_status_updates u WHERE id = '{99}'), 'NO ROW')$q$;
  q_s1  CONSTANT text := $q$SELECT status || ' ' || is_resolved || ' ' || coalesce(notes, 'no notes') FROM public.partner_status_updates WHERE id = '{71}'$q$;
  n_ag  CONSTANT text := '[Agency override] LG128';

  q_co  CONSTANT text := $q$INSERT INTO public.contact_submissions (id, name, title, email, company_type, company_size, interested_product%s) VALUES ('{98}', 'LG128', 'LG128', 'lg128@example.invalid', 'LG128', 'LG128', 'LG128'%s)$q$;
  q_cr  CONSTANT text := $q$SELECT count(*)::text FROM public.contact_submissions WHERE id = '{98}'$q$;
  q_ps  CONSTANT text := $q$SELECT status FROM public.projects WHERE id = '{31}'$q$;

  -- id, label, actor, setup (trusted), act (as the actor), sql, BEFORE, AFTER. With an act, sql is read by
  -- the owner afterwards; without one, sql runs as the actor. ' OR ' separates accepted values. A setup or a
  -- read that needs 128's table is written so that BEFORE is the missing table (42P01) or function (42883).
  sc text[];
  v_n integer; v_i integer; v_phase integer; v_stage text; v_res text; v_cls text; v_exp text; v_sql text; v_k integer;
  r_cls text[];
  v_actor uuid; v_role text;

  -- Self-checks.
  c_moved CONSTANT text[] := ARRAY['Anyone can insert contact submissions', 'Agencies can set status updates for their projects',
                                   'Milestone readers can see the vendor receipt'];
  c_new   CONSTANT text[] := ARRAY['set_payment_received', 'partner_status_updates_write_guard'];
  c_tabs  CONSTANT text[] := ARRAY['payment_milestone_receipts', 'contact_submissions'];
  v_already boolean := to_regprocedure('public.set_payment_received(uuid, boolean)') IS NOT NULL;
  v_pol_before text; v_pol_after text; v_cnt_before bigint; v_cnt_after bigint; v_cnt_again bigint;
  v_acl_before text; v_acl_after text; v_code_before text; v_code_after text; v_rows_before text; v_rows_after text;
  v_con_before text; v_con_after text;
  c_pol CONSTANT text := $q$SELECT md5(coalesce(string_agg(tablename || '|' || policyname || '|' || cmd || '|' || array_to_string(roles, ',') || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''), E'\n' ORDER BY tablename, policyname), ''))
       FROM pg_policies WHERE schemaname = 'public' AND NOT (policyname = ANY ($1))$q$;
  c_acl CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(c.relname || ':' || coalesce(c.relacl::text, ''), E'\n' ORDER BY c.relname) FROM pg_class c
         WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p', 'f') AND NOT (c.relname::text = ANY ($2))), ''))
       || md5(coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, ''), E'\n' ORDER BY p.oid::regprocedure::text) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace AND p.proname::text <> 'set_payment_received'), ''))$q$;
  c_code CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || p.prosecdef::text || ':' || p.prosrc, E'\n' ORDER BY p.oid::regprocedure::text) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace AND NOT (p.proname::text = ANY ($1))), ''))
       || md5(coalesce((SELECT string_agg(pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text, E'\n' ORDER BY t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal), ''))$q$;
  -- Every rule on every table, without the ones 128 writes.
  c_con CONSTANT text := $q$SELECT md5(string_agg(c.conrelid::regclass::text || '|' || c.conname || '|' || pg_get_constraintdef(c.oid), E'\n' ORDER BY c.conrelid::regclass::text, c.conname))
       FROM pg_constraint c WHERE c.connamespace = 'public'::regnamespace
        AND NOT (c.conname::text IN ('projects_status_check', 'contact_submissions_message_length', 'contact_submissions_company_name_length', 'partner_status_updates_agency_set_by_fkey'))
        AND c.conrelid::regclass::text NOT LIKE '%payment_milestone_receipts'$q$;
  c_rows CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg((to_jsonb(x) - 'agency_set_by'::text)::text, E'\n' ORDER BY x.id) FROM public.partner_status_updates x), ''))
       || md5(coalesce((SELECT string_agg((to_jsonb(x) - 'message'::text - 'company_name'::text)::text, E'\n' ORDER BY x.id) FROM public.contact_submissions x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.payment_milestones x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.projects x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.project_assignments x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.partnerships x), ''))$q$;

  -- Report.
  v_state text; v_msg text; v_detail text; v_hint text; v_ctx text;
  v_pass integer := 0; v_fail integer := 0; v_inc integer := 0; v_ran integer := 0;
  v_lines text := ''; v_ba text := ''; v_st text; v_note text; v_head text;
  s_id text[]; s_ok boolean[]; s_note text[];
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  IF v_already THEN
    RAISE EXCEPTION E'128 IS ALREADY APPLIED. This test is for a database without it. Nothing was tested.' USING ERRCODE = 'LG128';
  END IF;

  ---------------------------------------------------------------------
  -- PEOPLE. Five profiles with different emails.
  ---------------------------------------------------------------------
  SELECT array_agg(x.id ORDER BY x.id) INTO v_u
    FROM (SELECT min(p.id::text)::uuid AS id FROM public.profiles p WHERE length(btrim(coalesce(p.email, ''))) > 0
           GROUP BY lower(btrim(p.email)) ORDER BY 1 LIMIT 5) AS x;
  IF coalesce(array_length(v_u, 1), 0) < 5 THEN
    RAISE EXCEPTION E'DO NOT APPLY 128 YET.  NO SUBJECT: the test borrows five user profiles with an email and found %. Nothing was tested.', coalesce(array_length(v_u, 1), 0)
      USING ERRCODE = 'LG128';
  END IF;
  v_ua := v_u[1]; v_ub := v_u[2]; v_uv := v_u[3]; v_uw := v_u[4]; v_un := v_u[5];

  ---------------------------------------------------------------------
  -- THROWAWAY ROWS. Ids are 12800000-0000-4000-8000-0000000000nn.
  -- 11 A, 12 B: paid agencies. 15 C: an unpaid agency. 13 V, 14 W: vendors.
  -- 21 A-V, 22 A-W, 23 B-V, 25 C-V: active. 24 B-W: removed.
  ---------------------------------------------------------------------
  INSERT INTO public.organizations (id, name, is_lead_agency, is_vendor, is_paid)
  SELECT ('12800000-0000-4000-8000-0000000000' || w.n)::uuid, 'LG128', w.n IN ('11', '12', '15'), w.n IN ('13', '14'), w.n IN ('11', '12')
    FROM unnest(ARRAY['11', '12', '13', '14', '15']) AS w(n);
  INSERT INTO public.org_members (org_id, user_id, role)
  SELECT ('12800000-0000-4000-8000-0000000000' || w.n)::uuid, w.u, 'owner'
    FROM (VALUES ('11', v_ua), ('11', v_ub), ('12', v_ub), ('13', v_uv), ('14', v_uw), ('15', v_un)) AS w(n, u);
  -- Real people may belong to real organizations too. The one they work as decides what a paid agency may do.
  UPDATE public.profiles SET is_admin = false,
         active_org_id = ('12800000-0000-4000-8000-0000000000' || CASE id WHEN v_ua THEN '11' WHEN v_ub THEN '12' WHEN v_uv THEN '13' WHEN v_uw THEN '14' ELSE '15' END)::uuid
   WHERE id = ANY (v_u);
  INSERT INTO public.partnerships (id, lead_org_id, vendor_org_id, status, partner_email, accepted_at)
  SELECT ('12800000-0000-4000-8000-0000000000' || w.n)::uuid, ('12800000-0000-4000-8000-0000000000' || w.l)::uuid,
         ('12800000-0000-4000-8000-0000000000' || w.v)::uuid, w.s, 'lg128-' || w.n || '@example.invalid', now()
    FROM (VALUES ('21', '11', '13', 'active'), ('22', '11', '14', 'active'), ('23', '12', '13', 'active'), ('24', '12', '14', 'removed'), ('25', '15', '13', 'active')) AS w(n, l, v, s);
  -- 31: A's, V awarded and W only invited. 32: A's, W awarded. 33: B's, V awarded, W awarded then removed.
  -- 34: A's, V completed after an award. 35: A's, V completed with no award. 36: C's, V awarded.
  INSERT INTO public.projects (id, org_id, name, status)
  SELECT ('12800000-0000-4000-8000-0000000000' || w.n)::uuid, ('12800000-0000-4000-8000-0000000000' || w.o)::uuid, 'LG128', 'active'
    FROM (VALUES ('31', '11'), ('32', '11'), ('33', '12'), ('34', '11'), ('35', '11'), ('36', '15')) AS w(n, o);
  INSERT INTO public.project_assignments (id, project_id, partnership_id, status, awarded_at)
  SELECT ('12800000-0000-4000-8000-0000000000' || w.n)::uuid, ('12800000-0000-4000-8000-0000000000' || w.p)::uuid,
         ('12800000-0000-4000-8000-0000000000' || w.s)::uuid, w.st, CASE WHEN w.aw THEN now() END
    FROM (VALUES ('41', '31', '21', 'awarded', true), ('42', '31', '22', 'invited', false), ('43', '32', '22', 'awarded', true),
                 ('44', '33', '23', 'awarded', true), ('45', '34', '21', 'completed', true), ('46', '35', '21', 'completed', false),
                 ('47', '33', '24', 'awarded', true), ('48', '36', '25', 'awarded', true)) AS w(n, p, s, st, aw);
  -- 61: V's, not paid yet. 62: V's, the agency says paid. 63: W's, on a project it is only invited to.
  -- 64: W's, awarded. 65: V's from B. 66: V's, completed after an award. 67: V's, completed, never awarded.
  -- 68: W's from B, relationship removed. 69: names V's partnership with B on A's project: a broken row.
  INSERT INTO public.payment_milestones (id, project_id, partnership_id, title, amount, status, paid_at)
  SELECT ('12800000-0000-4000-8000-0000000000' || w.n)::uuid, ('12800000-0000-4000-8000-0000000000' || w.p)::uuid,
         ('12800000-0000-4000-8000-0000000000' || w.s)::uuid, 'LG128', 100, w.st, CASE w.st WHEN 'paid' THEN now() END
    FROM (VALUES ('61', '31', '21', 'pending'), ('62', '31', '21', 'paid'), ('63', '31', '22', 'pending'), ('64', '32', '22', 'pending'),
                 ('65', '33', '23', 'pending'), ('66', '34', '21', 'invoiced'), ('67', '35', '21', 'pending'), ('68', '33', '24', 'invoiced'),
                 ('69', '31', '23', 'pending')) AS w(n, p, s, st);
  PERFORM set_config('ligament.t128_ms', (SELECT md5(string_agg(to_jsonb(m)::text, '|' ORDER BY m.id)) FROM public.payment_milestones m WHERE m.title = 'LG128'), true);
  -- 71: V's own update on 31.
  INSERT INTO public.partner_status_updates (id, project_assignment_id, project_id, partnership_id, status, budget_status, completion_pct, notes, created_at)
  VALUES ('12800000-0000-4000-8000-000000000071', '12800000-0000-4000-8000-000000000041', '12800000-0000-4000-8000-000000000031',
          '12800000-0000-4000-8000-000000000021', 'on_track', 'on_budget', 20, 'LG128 own', now() - interval '1 day');

  ---------------------------------------------------------------------
  -- THE SCENARIOS.
  ---------------------------------------------------------------------
  sc := ARRAY[
    -- A. Payment received.
    ARRAY['A1',  'vendor confirms a payment on awarded work', 'uv', '', format(q_yes, '61'), format(q_rc, '61'), 'E:42883', 'OK:uv 21 true'],
    ARRAY['A2',  'the agency''s record does not change', 'uv', '', format(q_yes, '61') || ';' || format(q_yes, '62'), q_ms, 'E:42883', 'OK:UNCHANGED'],
    ARRAY['A3',  'confirms, then takes it back', 'uv', '', format(q_yes, '61') || ';' || format(q_no, '61'), format(q_rc, '61'), 'E:42883', 'OK:NONE'],
    ARRAY['A4',  'taking it back leaves the agency''s record too', 'uv', '', format(q_yes, '62') || ';' || format(q_no, '62'), q_ms, 'E:42883', 'OK:UNCHANGED'],
    ARRAY['A5',  'confirming twice keeps the first date', 'uv', s_rc, format(q_yes, '61'), format(q_rc, '61'), 'F:42P01', 'OK:uv 21 false'],
    ARRAY['A6',  'confirms one the agency already marked paid', 'uv', '', format(q_yes, '62'), format(q_rc, '62'), 'E:42883', 'OK:uv 21 true'],
    ARRAY['A7',  'the answer is the stored date', 'uv', s_rc, '', $q$SELECT ((public.set_payment_received('{61}', true) ->> 'confirmed_at')::timestamptz = now() - interval '3 days')::text$q$, 'F:42P01', 'OK:true'],
    ARRAY['A8',  'another vendor''s payment on the same project', 'uv', '', format(q_yes, '63'), format(q_rc, '63'), 'E:42883', 'E:42501'],
    ARRAY['A9',  'another vendor''s payment, other project', 'uv', '', format(q_yes, '64'), format(q_rc, '64'), 'E:42883', 'E:42501'],
    ARRAY['A10', 'takes back another vendor''s confirmation', 'uw', s_rc, format(q_no, '61'), q_n, 'F:42P01', 'E:42501'],
    ARRAY['A11', 'a project it is only invited to', 'uw', '', format(q_yes, '63'), format(q_rc, '63'), 'E:42883', 'E:42501'],
    ARRAY['A12', 'completed after an award', 'uv', '', format(q_yes, '66'), format(q_rc, '66'), 'E:42883', 'OK:uv 21 true'],
    ARRAY['A13', 'completed, never awarded', 'uv', '', format(q_yes, '67'), format(q_rc, '67'), 'E:42883', 'E:42501'],
    ARRAY['A14', 'after the relationship was removed', 'uw', '', format(q_yes, '68'), format(q_rc, '68'), 'E:42883', 'OK:uw 24 true'],
    ARRAY['A15', 'a payment whose partnership is another agency''s', 'uv', '', format(q_yes, '69'), format(q_rc, '69'), 'E:42883', 'E:42501'],
    ARRAY['A16', 'the project is on hold', 'uv', $q$UPDATE public.projects SET status = 'on_hold' WHERE id = '{31}'$q$, format(q_yes, '61'), format(q_rc, '61'), 'E:42883', 'OK:uv 21 true'],
    ARRAY['A17', 'the agency confirms for the vendor', 'ua', '', format(q_yes, '61'), format(q_rc, '61'), 'E:42883', 'E:42501'],
    ARRAY['A18', 'not signed in', 'anon', '', format(q_yes, '61'), format(q_rc, '61'), 'E:42883', 'E:42501'],
    ARRAY['A19', 'a payment that does not exist', 'uv', '', format(q_yes, '60'), format(q_rc, '60'), 'E:42883', 'E:42501'],
    ARRAY['A20', 'no yes or no given', 'uv', '', $q$SELECT public.set_payment_received('{61}', NULL)$q$, q_n, 'E:42883', 'E:22004'],
    ARRAY['A21', 'vendor writes the receipt table directly', 'uv', '', s_rc, q_n, 'E:42P01', 'E:42501'],
    ARRAY['A22', 'vendor backdates its receipt directly', 'uv', s_rc, $q$UPDATE public.payment_milestone_receipts SET confirmed_at = now() - interval '9 days'$q$, q_n, 'F:42P01', 'E:42501'],
    ARRAY['A23', 'agency deletes the receipt directly', 'ua', s_rc, $q$DELETE FROM public.payment_milestone_receipts$q$, q_n, 'F:42P01', 'E:42501'],
    ARRAY['A24', 'vendor reads its receipt', 'uv', s_rc, '', q_n, 'F:42P01', 'OK:1'],
    ARRAY['A25', 'the agency reads it', 'ua', s_rc, '', q_n, 'F:42P01', 'OK:1'],
    ARRAY['A26', 'another vendor reads it', 'uw', s_rc, '', q_n, 'F:42P01', 'OK:0'],
    ARRAY['A27', 'another agency reads it', 'un', s_rc, '', q_n, 'F:42P01', 'OK:0'],
    ARRAY['A28', 'not signed in, reads it', 'anon', s_rc, '', q_n, 'F:42P01', 'E:42501'],
    ARRAY['A29', 'payment moved to another vendor: old receipt hidden', 'ua', s_rc || $q$; UPDATE public.payment_milestones SET partnership_id = '{22}' WHERE id = '{61}'$q$, '', q_n, 'F:42P01', 'OK:0'],
    ARRAY['A30', 'and the new vendor''s word replaces it', 'uw', s_rc || $q$; UPDATE public.payment_milestones SET partnership_id = '{22}', project_id = '{32}' WHERE id = '{61}'$q$, format(q_yes, '61'), format(q_rc, '61'), 'F:42P01', 'OK:uw 22 true'],
    ARRAY['A31', 'the agency still marks a payment paid', 'ua', '', $q$UPDATE public.payment_milestones SET status = 'paid', paid_at = now() WHERE id = '{61}'$q$, $q$SELECT status FROM public.payment_milestones WHERE id = '{61}'$q$, 'OK:paid', 'OK:paid'],
    ARRAY['A32', 'a vendor still cannot mark one paid', 'uv', '', $q$UPDATE public.payment_milestones SET status = 'paid' WHERE id = '{61}'$q$, $q$SELECT status FROM public.payment_milestones WHERE id = '{61}'$q$, 'OK:pending', 'OK:pending'],
    -- B. The agency's status.
    ARRAY['B1',  'paid agency sets a status on its awarded work', 'ua', '', format(q_su, '{41}', '{31}', '{21}', 'on_budget', n_ag), q_sb, 'E:42501', 'OK:at_risk ua'],
    ARRAY['B2',  'its notes are stored as sent, mark included', 'ua', '', format(q_su, '{41}', '{31}', '{21}', 'on_budget', n_ag), q_sr, 'E:42501', 'OK:at_risk ' || n_ag],
    ARRAY['B3',  'it is the latest, so the current status', 'ua', '', format(q_su, '{41}', '{31}', '{21}', 'on_budget', n_ag), $q$SELECT right(id::text, 2) FROM public.partner_status_updates WHERE project_id = '{31}' ORDER BY created_at DESC LIMIT 1$q$, 'E:42501', 'OK:99'],
    ARRAY['B4',  'without the mark', 'ua', '', format(q_su, '{41}', '{31}', '{21}', 'on_budget', 'LG128 plain'), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B5',  'the mark after a space', 'ua', '', format(q_su, '{41}', '{31}', '{21}', 'on_budget', ' ' || n_ag), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B6',  'a budget status the table does not know', 'ua', '', format(q_su, '{41}', '{31}', '{21}', 'on_track', n_ag), q_sr, 'E:42501', 'E:23514'],
    ARRAY['B7',  'over budget', 'ua', '', format(q_su, '{41}', '{31}', '{21}', 'over_budget', n_ag), q_sb, 'E:42501', 'OK:at_risk ua'],
    ARRAY['B8',  'incremental needed', 'ua', '', format(q_su, '{41}', '{31}', '{21}', 'incremental_needed', n_ag), q_sb, 'E:42501', 'OK:at_risk ua'],
    ARRAY['B9',  'scope creep', 'ua', '', format(q_su, '{41}', '{31}', '{21}', 'scope_creep', n_ag), q_sb, 'E:42501', 'OK:at_risk ua'],
    ARRAY['B10', 'in a colleague''s name', 'ua', '', replace(replace(format(q_su, '{41}', '{31}', '{21}', 'on_budget', n_ag), 'notes)', 'notes, agency_set_by)'), 'LG128'')', 'LG128'', ''{UB}'')'), q_sb, 'E:42703', 'E:42501'],
    ARRAY['B11', 'dated in the future', 'ua', '', replace(replace(format(q_su, '{41}', '{31}', '{21}', 'on_budget', n_ag), 'notes)', 'notes, created_at)'), 'LG128'')', 'LG128'', now() + interval ''1 year'')'), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B12', 'already resolved', 'ua', '', replace(replace(format(q_su, '{41}', '{31}', '{21}', 'on_budget', n_ag), 'notes)', 'notes, is_resolved)'), 'LG128'')', 'LG128'', true)'), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B13', 'a vendor that is only invited', 'ua', '', format(q_su, '{42}', '{31}', '{22}', 'on_budget', n_ag), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B14', 'an assignment of another project', 'ua', '', format(q_su, '{43}', '{31}', '{22}', 'on_budget', n_ag), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B15', 'an assignment of another partnership', 'ua', '', format(q_su, '{41}', '{31}', '{22}', 'on_budget', n_ag), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B16', 'no assignment', 'ua', '', format(q_su, '', '{31}', '{21}', 'on_budget', n_ag), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B17', 'work completed after an award', 'ua', '', format(q_su, '{45}', '{34}', '{21}', 'on_budget', n_ag), q_sb, 'E:42501', 'OK:at_risk ua'],
    ARRAY['B18', 'work completed, never awarded', 'ua', '', format(q_su, '{46}', '{35}', '{21}', 'on_budget', n_ag), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B19', 'another agency''s project', 'ua', '', format(q_su, '{44}', '{33}', '{23}', 'on_budget', n_ag), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B20', 'an agency that is not paid', 'un', '', format(q_su, '{48}', '{36}', '{25}', 'on_budget', n_ag), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B21', 'member of A, working as B, on A''s project', 'ub', '', format(q_su, '{41}', '{31}', '{21}', 'on_budget', n_ag), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B22', 'the same person on B''s project', 'ub', '', format(q_su, '{44}', '{33}', '{23}', 'on_budget', n_ag), q_sb, 'E:42501', 'OK:at_risk ub'],
    ARRAY['B23', 'not signed in', 'anon', '', format(q_su, '{41}', '{31}', '{21}', 'on_budget', n_ag), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B24', 'the agency resolves a vendor''s update', 'ua', '', $q$UPDATE public.partner_status_updates SET is_resolved = true, updated_at = now() WHERE id = '{71}'$q$, q_s1, 'OK:on_track true LG128 own', 'OK:on_track true LG128 own'],
    ARRAY['B25', 'the agency rewrites a vendor''s words', 'ua', '', $q$UPDATE public.partner_status_updates SET notes = 'LG128 changed' WHERE id = '{71}'$q$, q_s1, 'OK:on_track false LG128 changed', 'E:42501'],
    ARRAY['B26', 'the agency takes the mark off its own', 'ua', '', format(q_su, '{41}', '{31}', '{21}', 'on_budget', n_ag) || $q$; UPDATE public.partner_status_updates SET notes = 'LG128' WHERE id = '{99}'$q$, q_sr, 'E:42501', 'E:42501'],
    ARRAY['B27', 'the vendor reads the agency''s status and notes', 'uv', $q$INSERT INTO public.partner_status_updates (id, project_assignment_id, project_id, partnership_id, status, budget_status, notes) VALUES ('{99}', '{41}', '{31}', '{21}', 'at_risk', 'on_budget', '[Agency override] LG128')$q$, '', q_sr, 'OK:at_risk ' || n_ag, 'OK:at_risk ' || n_ag],
    ARRAY['B28', 'another vendor does not', 'uw', $q$INSERT INTO public.partner_status_updates (id, project_assignment_id, project_id, partnership_id, status, budget_status, notes) VALUES ('{99}', '{41}', '{31}', '{21}', 'at_risk', 'on_budget', '[Agency override] LG128')$q$, '', q_sr, 'OK:NO ROW', 'OK:NO ROW'],
    ARRAY['B29', 'the vendor posts its own update', 'uv', '', format(q_su, '{41}', '{31}', '{21}', 'on_budget', 'LG128'), q_sb, 'OK:at_risk nobody', 'OK:at_risk nobody'],
    ARRAY['B30', 'the vendor poses as the agency', 'uv', '', format(q_su, '{41}', '{31}', '{21}', 'on_budget', n_ag), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B31', 'the vendor names itself as the agency person', 'uv', '', replace(replace(format(q_su, '{41}', '{31}', '{21}', 'on_budget', 'LG128'), 'notes)', 'notes, agency_set_by)'), 'LG128'')', 'LG128'', ''{UV}'')'), q_sb, 'E:42703', 'E:42501'],
    ARRAY['B32', 'the vendor names the agency person', 'uv', '', replace(replace(format(q_su, '{41}', '{31}', '{21}', 'on_budget', 'LG128'), 'notes)', 'notes, agency_set_by)'), 'LG128'')', 'LG128'', ''{UA}'')'), q_sb, 'E:42703', 'E:42501'],
    ARRAY['B33', 'the vendor edits its posted update', 'uv', '', $q$UPDATE public.partner_status_updates SET status = 'complete' WHERE id = '{71}'$q$, q_s1, 'E:42501', 'E:42501'],
    ARRAY['B34', 'the vendor on work it is only invited to', 'uw', '', format(q_su, '{42}', '{31}', '{22}', 'on_budget', 'LG128'), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B35', 'the vendor after the relationship was removed', 'uw', '', format(q_su, '{47}', '{33}', '{24}', 'on_budget', 'LG128'), q_sr, 'E:42501', 'E:42501'],
    ARRAY['B36', 'a vendor on another vendor''s assignment', 'uw', '', format(q_su, '{41}', '{31}', '{21}', 'on_budget', 'LG128'), q_sr, 'E:42501', 'E:42501'],
    -- D. The contact form.
    ARRAY['D1',  'anyone on the internet inserts directly', 'anon', '', format(q_co, '', ''), q_cr, 'OK:1', 'E:42501'],
    ARRAY['D2',  'a signed-in person inserts directly', 'uv', '', format(q_co, '', ''), q_cr, 'OK:1', 'E:42501'],
    ARRAY['D3',  'the server, as today''s code writes it', 'svc', '', format(q_co, '', ''), q_cr, 'OK:1', 'OK:1'],
    ARRAY['D4',  'the server, with message and company', 'svc', '', format(q_co, ', message, company_name', $q$, 'LG128 text', 'LG128 Co'$q$), $q$SELECT (to_jsonb(c) ->> 'message') || ' / ' || (to_jsonb(c) ->> 'company_name') FROM public.contact_submissions c WHERE id = '{98}'$q$, 'E:42703', 'OK:LG128 text / LG128 Co'],
    ARRAY['D5',  'a message of 5000 characters', 'svc', '', format(q_co, ', message', $q$, repeat('x', 5000)$q$), q_cr, 'E:42703', 'OK:1'],
    ARRAY['D6',  'a message of 5001', 'svc', '', format(q_co, ', message', $q$, repeat('x', 5001)$q$), q_cr, 'E:42703', 'E:23514'],
    ARRAY['D7',  'a company name of 201', 'svc', '', format(q_co, ', company_name', $q$, repeat('x', 201)$q$), q_cr, 'E:42703', 'E:23514'],
    ARRAY['D8',  'an administrator reads', 'ua', $q$UPDATE public.profiles SET is_admin = true WHERE id = '{UA}'; $q$ || format(q_co, '', ''), '', q_cr, 'OK:1', 'OK:1'],
    ARRAY['D9',  'a signed-in person who is not one', 'uv', format(q_co, '', ''), '', q_cr, 'OK:0', 'OK:0'],
    ARRAY['D10', 'not signed in, reads', 'anon', format(q_co, '', ''), '', q_cr, 'OK:0', 'E:42501'],
    ARRAY['D11', 'an administrator deletes', 'ua', $q$UPDATE public.profiles SET is_admin = true WHERE id = '{UA}'; $q$ || format(q_co, '', ''), $q$DELETE FROM public.contact_submissions WHERE id = '{98}'$q$, q_cr, 'OK:1', 'E:42501'],
    -- E. Cancelled.
    ARRAY['E1',  'the agency cancels its project', 'ua', '', $q$UPDATE public.projects SET status = 'cancelled' WHERE id = '{31}'$q$, q_ps, 'E:23514', 'OK:cancelled'],
    ARRAY['E2',  'and takes it back', 'ua', '', $q$UPDATE public.projects SET status = 'cancelled' WHERE id = '{31}'; UPDATE public.projects SET status = 'active' WHERE id = '{31}'$q$, q_ps, 'E:23514', 'OK:active'],
    ARRAY['E3',  'paused is still not a status', 'ua', '', $q$UPDATE public.projects SET status = 'paused' WHERE id = '{31}'$q$, q_ps, 'E:23514', 'E:23514'],
    ARRAY['E4',  'on hold still is', 'ua', '', $q$UPDATE public.projects SET status = 'on_hold' WHERE id = '{31}'$q$, q_ps, 'OK:on_hold', 'OK:on_hold'],
    ARRAY['E5',  'the vendor cancels it', 'uv', '', $q$UPDATE public.projects SET status = 'cancelled' WHERE id = '{31}'$q$, q_ps, 'OK:active', 'OK:active'],
    ARRAY['E6',  'the awarded vendor sees it as cancelled', 'uv', $q$UPDATE public.projects SET status = 'cancelled' WHERE id = '{31}'$q$, '', $q$SELECT v ->> 'status' FROM public.vendor_awarded_projects(ARRAY['{31}'::uuid]) v$q$, 'F:23514', 'OK:cancelled'],
    ARRAY['E7',  'cancelling deletes nothing under it', 'ua', '', $q$UPDATE public.projects SET status = 'cancelled' WHERE id = '{31}'$q$, $q$SELECT (SELECT count(*) FROM public.project_assignments WHERE project_id = '{31}') || ' ' || (SELECT count(*) FROM public.payment_milestones WHERE project_id = '{31}') || ' ' || (SELECT count(*) FROM public.partner_status_updates WHERE project_id = '{31}')$q$, 'E:23514', 'OK:2 4 1'],
    ARRAY['E8',  'a payment on a cancelled project can be confirmed', 'uv', $q$UPDATE public.projects SET status = 'cancelled' WHERE id = '{31}'$q$, format(q_yes, '61'), format(q_rc, '61'), 'F:23514', 'OK:uv 21 true']
  ];
  v_n := array_length(sc, 1);
  r_cls := array_fill('NOT RUN'::text, ARRAY[v_n * 2]);

  EXECUTE c_pol INTO v_pol_before USING c_moved;
  EXECUTE c_acl INTO v_acl_before USING c_new, c_tabs;
  EXECUTE c_code INTO v_code_before USING c_new;
  EXECUTE c_con INTO v_con_before;
  SELECT count(*) INTO v_cnt_before FROM pg_policies WHERE schemaname = 'public';

  FOR v_phase IN 1 .. 2 LOOP
    FOR v_i IN 1 .. v_n LOOP
      v_actor := CASE sc[v_i][3] WHEN 'ua' THEN v_ua WHEN 'ub' THEN v_ub WHEN 'uv' THEN v_uv WHEN 'uw' THEN v_uw WHEN 'un' THEN v_un END;
      v_role  := CASE sc[v_i][3] WHEN 'anon' THEN 'anon' WHEN 'svc' THEN 'service_role' ELSE 'authenticated' END;
      v_stage := 'setup';
      v_res := NULL;
      BEGIN
        FOR v_k IN 4 .. 6 LOOP
          v_sql := sc[v_i][v_k];
          v_sql := replace(replace(replace(replace(replace(v_sql, '{A}', '{11}'), '{B}', '{12}'), '{V}', '{13}'), '{W}', '{14}'), '{C}', '{15}');
          v_sql := replace(replace(replace(v_sql, '{UA}', v_ua::text), '{UV}', v_uv::text), '{UW}', v_uw::text);
          v_sql := replace(replace(v_sql, '{UB}', v_ub::text), '{UN}', v_un::text);
          v_sql := regexp_replace(v_sql, '\{([0-9][0-9])\}', '12800000-0000-4000-8000-0000000000\1', 'g');
          IF v_k = 5 THEN
            v_stage := 'actor';
            PERFORM set_config('request.jwt.claims', CASE WHEN v_actor IS NULL THEN '' ELSE jsonb_build_object('sub', v_actor, 'role', v_role)::text END, true);
            PERFORM set_config('request.jwt.claim.sub', coalesce(v_actor::text, ''), true);
            EXECUTE format('SET LOCAL ROLE %I', v_role);
          END IF;
          IF v_k = 6 THEN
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
                      -- Before 128 some setups cannot be made at all: the exact error is expected, by name.
                      WHEN v_stage = 'setup' AND v_phase = 1 AND SQLSTATE IN ('42P01', '23514') THEN 'F:' || SQLSTATE
                      WHEN v_stage <> 'actor' THEN 'FAULT in ' || v_stage || ' ' || SQLSTATE || ': ' || left(SQLERRM, 160)
                      ELSE 'E:' || SQLSTATE END;
      END;
      r_cls[(v_i - 1) * 2 + v_phase] := v_cls;
    END LOOP;

    IF v_phase = 1 THEN
      -----------------------------------------------------------------
      -- APPLY 128, THEN APPLY IT AGAIN. If it raises, stop here with its full error.
      -----------------------------------------------------------------
      EXECUTE c_rows INTO v_rows_before;
      BEGIN
        EXECUTE v_body;
        SELECT count(*) INTO v_cnt_after FROM pg_policies WHERE schemaname = 'public';
        EXECUTE v_body;
        SELECT count(*) INTO v_cnt_again FROM pg_policies WHERE schemaname = 'public';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL,
                                v_hint = PG_EXCEPTION_HINT, v_ctx = PG_EXCEPTION_CONTEXT;
        RAISE EXCEPTION E'128 ITSELF RAISED. DO NOT APPLY.  Nothing else was judged, and everything was rolled back.\nSQLSTATE : %\nMESSAGE  : %\nDETAIL   : %\nHINT     : %\nCONTEXT  : %',
          v_state, v_msg, coalesce(nullif(v_detail, ''), '-'), coalesce(nullif(v_hint, ''), '-'), left(v_ctx, 400)
          USING ERRCODE = 'LG128';
      END;
      EXECUTE c_rows INTO v_rows_after;
    END IF;
  END LOOP;
  EXECUTE c_pol INTO v_pol_after USING c_moved;
  EXECUTE c_acl INTO v_acl_after USING c_new, c_tabs;
  EXECUTE c_code INTO v_code_after USING c_new;
  EXECUTE c_con INTO v_con_after;

  ---------------------------------------------------------------------
  -- JUDGEMENT. A BEFORE mismatch is INCONCLUSIVE (the live state is not what the test assumes), an
  -- AFTER mismatch is a FAIL.
  ---------------------------------------------------------------------
  FOR v_i IN 1 .. v_n LOOP
    v_ran := v_ran + 1;
    v_st := 'PASS'; v_note := '';
    v_ba := v_ba || format(E'  %s  before %s ; after %s\n', rpad(sc[v_i][1], 4), r_cls[(v_i - 1) * 2 + 1], r_cls[(v_i - 1) * 2 + 2]);
    FOR v_phase IN 1 .. 2 LOOP
      v_cls := r_cls[(v_i - 1) * 2 + v_phase];
      v_exp := sc[v_i][6 + v_phase];
      IF v_cls LIKE 'FAULT%' OR v_cls = 'NOT RUN' THEN
        IF v_st = 'PASS' THEN v_st := 'INCONCLUSIVE'; END IF;
        v_note := v_note || format(' [phase %s: %s]', v_phase, v_cls);
      ELSIF NOT (v_cls = ANY (string_to_array(v_exp, ' OR '))) THEN
        IF v_phase = 2 THEN v_st := 'FAIL'; ELSIF v_st = 'PASS' THEN v_st := 'INCONCLUSIVE'; END IF;
        v_note := v_note || format(' [phase %s: got %s, expected %s]', v_phase, v_cls, v_exp);
      END IF;
    END LOOP;
    IF v_st = 'PASS' THEN v_pass := v_pass + 1; ELSIF v_st = 'FAIL' THEN v_fail := v_fail + 1; ELSE v_inc := v_inc + 1; END IF;
    v_lines := v_lines || E'\n  ' || rpad(sc[v_i][1], 5) || rpad(sc[v_i][2], 58) || v_st || v_note;
  END LOOP;

  -- Self-checks.
  s_id := ARRAY['S1  one policy more; a second run changes none', 'S2  one policy gone, two new, both for signed-in users',
                'S3  no other policy changed', 'S4  no other table or function grant changed',
                'S5  no other function and no trigger changed', 'S6  no other rule on any table changed',
                'S7  both functions: pinned path, right callers, no anon', 'S8  no direct write to receipts or contact messages',
                'S9  row level security is on for the receipts', 'S10 no row changed by 128'];
  s_ok := ARRAY[
    v_cnt_after = v_cnt_before + 1 AND v_cnt_again = v_cnt_after,
    (SELECT string_agg(policyname || ':' || cmd || ':' || array_to_string(roles, ','), ' ; ' ORDER BY policyname COLLATE "C") FROM pg_policies WHERE schemaname = 'public' AND policyname = ANY (c_moved))
      = 'Agencies can set status updates for their projects:INSERT:authenticated ; Milestone readers can see the vendor receipt:SELECT:authenticated',
    v_pol_before = v_pol_after,
    v_acl_before = v_acl_after,
    v_code_before = v_code_after,
    v_con_before = v_con_after,
    (SELECT string_agg(p.proname::text || ':' || p.prosecdef || ':' || array_to_string(p.proconfig, ',') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') || ':' || has_function_privilege('anon', p.oid, 'EXECUTE'), ' ; ' ORDER BY p.proname::text COLLATE "C")
       FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname::text = ANY (c_new))
      = 'partner_status_updates_write_guard:false:search_path=public, pg_temp:false:false ; set_payment_received:true:search_path=public, pg_temp:true:false',
    NOT EXISTS (SELECT 1 FROM unnest(c_tabs) t, unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
                 WHERE has_table_privilege(r, 'public.' || t, p)),
    (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass('public.payment_milestone_receipts')),
    v_rows_before = v_rows_after];
  s_note := ARRAY[format('(before %s ; after %s ; after a second run %s)', v_cnt_before, v_cnt_after, v_cnt_again), '', '', '', '', '', '', '', '', ''];
  FOR v_i IN 1 .. array_length(s_id, 1) LOOP
    v_ran := v_ran + 1;
    IF coalesce(s_ok[v_i], false) THEN v_pass := v_pass + 1; v_st := 'PASS';
    ELSE v_fail := v_fail + 1; v_st := 'FAIL'; END IF;
    v_lines := v_lines || E'\n  ' || rpad(s_id[v_i], 63) || v_st || ' ' || s_note[v_i];
  END LOOP;

  v_head := CASE
    WHEN v_ran <> c_expected OR v_pass + v_fail + v_inc <> v_ran THEN
      format('DO NOT APPLY 128.  THE TEST ITSELF IS BROKEN: ran %s of %s.', v_ran, c_expected)
    WHEN v_fail > 0 THEN format('DO NOT APPLY 128.  %s assertion(s) FAILED, %s inconclusive.', v_fail, v_inc)
    WHEN v_inc > 0 THEN format('DO NOT APPLY 128 YET.  Nothing failed, but %s assertion(s) INCONCLUSIVE. Settle each one first.', v_inc)
    ELSE format('SAFE TO APPLY 128.  All %s assertions passed.', v_pass) END;

  RAISE EXCEPTION E'%\n\nran % (expected %) ; PASS % ; FAIL % ; INCONCLUSIVE %\nEverything above this line was rolled back, 128 included.\n%\n\nEVERY SCENARIO, BEFORE AND AFTER 128\n%',
    v_head, v_ran, c_expected, v_pass, v_fail, v_inc, v_lines, v_ba
    USING ERRCODE = 'LG128';
END
$test$;
