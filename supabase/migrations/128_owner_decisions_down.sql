-- =====================================================================
-- 128 DOWN. Puts the database back to where 126 and 127 left it: no payment receipts, no agency status
-- inserts, no contact message or company name, no cancelled status, and the public contact insert again.
--
-- AUTHORED 2026-12-22 on feat/128-owner-decisions. NOT RUN on the live database. OWNER-RUN, in the
-- Supabase SQL Editor.
--
-- READ THIS FIRST. It would delete every vendor's payment confirmation, every contact message and company
-- name, and who set each agency status; and a cancelled project has to become something else. So it
-- REFUSES while any of those exist, and says how many, unless, in the same transaction and before it runs:
--   SET LOCAL ligament.allow_128_data_loss = 'on';
-- (118's down-file precedent.) Paste that line after BEGIN; below to override. Copy the rows out first.
-- With it, cancelled projects become On Hold, never active. Status updates an agency added stay, with
-- their "[Agency override]" notes.
--
-- IT REOPENS A DOOR. Anyone on the internet can again insert into contact_submissions directly, as before
-- 128. The code of feat/128-owner-decisions keeps working after it.
--
-- VERIFICATION AFTER IT RUNS:
--   SELECT to_regclass('public.payment_milestone_receipts'),
--          to_regprocedure('public.set_payment_received(uuid, boolean)');            -- EXPECTED: null, null
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'public';                     -- EXPECTED: 1 fewer (163)
--
-- BEGIN is at line 26 and COMMIT is at line 214.

BEGIN;
DO $preflight$
DECLARE
  v_receipts  bigint;
  v_messages  bigint;
  v_cancelled bigint;
  v_set       bigint;
BEGIN
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '128 down refuses to run: it must run with no end-user session (the SQL Editor role).' USING ERRCODE = 'LG128';
  END IF;
  IF to_regclass('public.payment_milestone_receipts') IS NULL
     OR to_regprocedure('public.set_payment_received(uuid, boolean)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                     AND table_name = 'partner_status_updates' AND column_name = 'agency_set_by') THEN
    RAISE EXCEPTION '128 down refuses to run: 128 is not applied here.' USING ERRCODE = 'LG128';
  END IF;

  -- Nobody may add a row between the count and the drop.
  LOCK TABLE public.payment_milestone_receipts, public.contact_submissions, public.projects, public.partner_status_updates
    IN SHARE ROW EXCLUSIVE MODE;
  SELECT count(*) INTO v_receipts FROM public.payment_milestone_receipts;
  SELECT count(*) INTO v_messages FROM public.contact_submissions WHERE message IS NOT NULL OR company_name IS NOT NULL;
  SELECT count(*) INTO v_cancelled FROM public.projects WHERE status = 'cancelled';
  SELECT count(*) INTO v_set FROM public.partner_status_updates WHERE agency_set_by IS NOT NULL;
  IF v_receipts + v_messages + v_cancelled + v_set > 0
     AND coalesce(current_setting('ligament.allow_128_data_loss', true), '') <> 'on' THEN
    RAISE EXCEPTION '128 down refuses to run: it would lose % payment confirmation(s), % contact message(s) or company name(s), % cancelled project status(es) and the name on % agency status(es).', v_receipts, v_messages, v_cancelled, v_set
      USING ERRCODE = 'LG128',
            HINT = 'Copy them out first. To go ahead anyway: SET LOCAL ligament.allow_128_data_loss = ''on''; in this transaction, before this block.';
  END IF;
  PERFORM set_config('ligament.m128_policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')::text, true);
END
$preflight$;

-- E. Cancelled becomes On Hold, then the five statuses of before.
ALTER TABLE public.projects DROP CONSTRAINT projects_status_check;
UPDATE public.projects SET status = 'on_hold' WHERE status = 'cancelled';
ALTER TABLE public.projects ADD CONSTRAINT projects_status_check
  CHECK (status = ANY (ARRAY['draft'::text, 'onboarding'::text, 'active'::text, 'on_hold'::text, 'completed'::text]));

-- D. The contact form as 026 left it.
ALTER TABLE public.contact_submissions
  DROP CONSTRAINT IF EXISTS contact_submissions_message_length,
  DROP CONSTRAINT IF EXISTS contact_submissions_company_name_length,
  DROP COLUMN message,
  DROP COLUMN company_name;
DROP POLICY IF EXISTS "Anyone can insert contact submissions" ON public.contact_submissions;
CREATE POLICY "Anyone can insert contact submissions"
  ON public.contact_submissions AS PERMISSIVE FOR INSERT TO anon, authenticated
  WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.contact_submissions TO anon, authenticated;
-- MAINTAIN exists from PostgreSQL 17 and came with the platform's defaults.
DO $maintain$
BEGIN
  IF current_setting('server_version_num')::integer >= 170000 THEN
    EXECUTE 'GRANT MAINTAIN ON TABLE public.contact_submissions TO anon, authenticated';
  END IF;
END
$maintain$;

-- A. The receipts.
DROP FUNCTION public.set_payment_received(uuid, boolean);
DROP TABLE public.payment_milestone_receipts;

-- B. 126's guard, word for word, then the policy and the column.
DROP POLICY IF EXISTS "Agencies can set status updates for their projects" ON public.partner_status_updates;
CREATE OR REPLACE FUNCTION public.partner_status_updates_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  -- The vendor content allow-list, and the links the chain below ties together.
  v_allow     CONSTANT text[] := ARRAY['status', 'budget_status', 'completion_pct', 'notes', 'updated_at'];
  v_links     CONSTANT text[] := ARRAY['id', 'project_assignment_id', 'project_id', 'partnership_id'];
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

  -- The agency (it resolves). Untouched.
  IF coalesce(v_lead_new IN (SELECT public.current_user_org_ids()), false)
     AND (TG_OP = 'INSERT' OR coalesce(v_lead_old IN (SELECT public.current_user_org_ids()), false)) THEN
    RETURN NEW;
  END IF;

  -- Ruling 22 (a): a vendor's status update is never edited. The policy stays, so this is loud.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A posted status update cannot be changed.'
      USING ERRCODE = '42501',
            DETAIL  = 'Post a new status update instead (migration 122, ruling 22).';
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
  'Migrations 122 and 126 (126: a vendor''s project owner is read through vendor_awarded_projects). BEFORE INSERT OR UPDATE on partner_status_updates, vendor sessions only (not a member of '
  'the project''s organization before and after). Insert: content columns only, is_resolved false, created_at '
  'the default; the assignment, project and partnership form one chain led by the project''s organization; '
  'the assignment is awarded (ruling 20); the partnership is not removed (ruling 21); notes do not start with '
  '[Agency override] (ruling 23). Update: refused (ruling 22).';

ALTER TABLE public.partner_status_updates DROP COLUMN agency_set_by;

DO $post$
DECLARE
  v_before bigint := current_setting('ligament.m128_policies', true)::bigint;
  v_after  bigint;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  IF v_after IS DISTINCT FROM v_before - 1 THEN
    RAISE EXCEPTION '128 down stopped: % public policies, expected %. Nothing was committed.', v_after, v_before - 1 USING ERRCODE = 'LG128';
  END IF;
  RAISE NOTICE '128 REMOVED: public policies % before, % after.', v_before, v_after;
END
$post$;
COMMIT;
