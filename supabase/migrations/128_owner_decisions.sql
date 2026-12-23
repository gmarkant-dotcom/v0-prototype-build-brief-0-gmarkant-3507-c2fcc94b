-- =====================================================================
-- 128. OWNER DECISIONS OF 2026-12-22: payment received, agency status override, contact form,
-- cancelled projects.
--
-- AUTHORED 2026-12-22 on feat/128-owner-decisions (unattended run). NOT APPLIED. Run only against a local
-- copy of the live structure, never against the live database. OWNER-RUN, in the Supabase SQL Editor.
-- Report: docs/128-owner-decisions-report.md.
--
-- ORDER. After 126 (the pre-flight enforces it). Production has 122 to 127. The policy total is captured
-- and the CHANGE is checked, never the total: 163 before, 164 after.
--
-- WHAT IT DOES
--   A. PAYMENT RECEIVED. New table payment_milestone_receipts, one row per milestone the vendor says it
--      was paid for: who and when. Nothing is ever written to payment_milestones. No user can write the
--      table directly: the only way in is set_payment_received(milestone, true or false), SECURITY DEFINER,
--      for a member of the vendor organization of the milestone's own partnership, on a project led by that
--      partnership's agency and awarded to it (awarded, or completed after an award: the rule of
--      vendor_awarded_projects(), asked of this one partnership). Confirming twice keeps the first date.
--      Taking it back deletes the row. partnerships.status is not read: a vendor owed money keeps this
--      after the relationship ends, as it keeps its view of the work. Whoever can read the milestone can
--      read its receipt (one SELECT policy). The receipt names its partnership, so if the agency moves the
--      milestone to another vendor the old receipt is no longer shown.
--   B. STATUS OVERRIDE. New column partner_status_updates.agency_set_by (who set it; NULL on a vendor's
--      row). New INSERT policy for the paid lead agency (current_user_entitled_lead_org_ids()) on its own
--      project. partner_status_updates_write_guard() (122, 126) gains the agency's half:
--        * an agency insert starts with "[Agency override]", names one assignment of that project and
--          partnership that is awarded (or completed after an award), is unresolved, has the default
--          created_at, and is stamped with the signed-in person;
--        * an agency update changes is_resolved and updated_at and nothing else, so the mark cannot be
--          taken off a row and a vendor's words cannot be rewritten;
--        * an insert WITHOUT the mark is a vendor's, whoever sends it, and meets every vendor rule.
--      Every vendor rule of 122 and 126 is kept word for word. A vendor cannot set agency_set_by.
--   D. CONTACT FORM. New columns contact_submissions.message (up to 5000 characters) and .company_name (up
--      to 200). DROP "Anyone can insert contact submissions" and take the write grants away from anon and
--      authenticated: only the server route writes here, with the service role. Administrators still read.
--   E. CANCELLED PROJECTS. projects_status_check also accepts cancelled.
--   (C, adding back a former vendor, needs no database change.)
--   No existing row is changed.
--
-- THE PRE-FLIGHT (LG128, fail-closed, inside the transaction; nothing is written when it refuses):
--   * the trusted path; the helpers of 079 and 118 and the function of 126 are in place;
--   * partner_status_updates_write_guard() is 126's (or, on a re-run, 128's) and its trigger is enabled;
--   * the exact policies on contact_submissions, partner_status_updates and payment_milestones, and row
--     level security on all three; no trigger on payment_milestones or contact_submissions;
--   * the exact columns of partner_status_updates and contact_submissions;
--   * projects_status_check allows exactly the five statuses known today (or 128's six);
--   * 128 is wholly absent or wholly present, never half.
--
-- IDEMPOTENCY. A second run changes nothing and its NOTICE says "128 already applied".
--
-- DOWN: 128_owner_decisions_down.sql. It refuses while confirmations, contact messages, agency-set
-- statuses or cancelled projects exist, unless told to discard them.
--
-- =====================================================================
-- STOP-GATE. EVERY ONE OF THESE MUST BE TRUE BEFORE YOU PASTE THIS FILE.
-- =====================================================================
--   [ ] The code of this branch is DEPLOYED. It works before and after 128. If 128 goes first instead,
--       today's screens keep working too; the new buttons are simply not there yet.
--   [ ] Migration 126 is applied. The pre-flight enforces it.
--   [ ] P1 and P2 below answer as EXPECTED. Write the total of P2 down.
--   [ ] The pre-apply test's first line reads "SAFE TO APPLY 128.".
--   [ ] The DRY RUN has been done and PROVED to have rolled back (P1 unchanged).
--
-- =====================================================================
-- APPLY SEQUENCE
-- =====================================================================
--   1. Deploy the code. Run P1 and P2; record the answers.
--   2. Paste supabase/migrations/128_preapply_test.sql and run it ONCE. The result is a red error box;
--      its first line must read "SAFE TO APPLY 128.".
--   3. DRY RUN: replace the final COMMIT statement (line number at the foot of this header) with
--      ROLLBACK and run the file. Prove it rolled back: P1 must answer exactly as in step 1.
--   4. Restore the COMMIT statement and run the file for real.
--   5. Run V1 to V4. Each must return EXACTLY the EXPECTED values.
--   6. Update the migrations table in LIGAMENT_CONTEXT.md and the state of record.
--   Rollback: supabase/migrations/128_owner_decisions_down.sql.
--
-- =====================================================================
-- PRE-FLIGHT CAPTURE. READ-ONLY.
-- =====================================================================
--
-- P1. 126 IS THERE, 128 IS NOT. EXPECTED: non-null, null, null.
--   SELECT to_regprocedure('public.vendor_awarded_projects(uuid[])'),
--          to_regprocedure('public.set_payment_received(uuid, boolean)'),
--          to_regclass('public.payment_milestone_receipts');
--
-- P2. THE POLICY TOTAL. EXPECTED: 163.
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'public';
--
-- =====================================================================
-- VERIFICATION. RUN AFTER THE REAL COMMIT.
-- =====================================================================
--
-- V1. THE POLICY TOTAL. EXPECTED: P2's total plus 1 (164).
--   (P2's query again.)
--
-- V2. THE FUNCTIONS. EXPECTED: two rows. partner_status_updates_write_guard: prosecdef f, anon_x f, auth_x f.
--     set_payment_received: prosecdef t, anon_x f, auth_x t. Both proconfig {"search_path=public, pg_temp"}.
--   SELECT p.proname, p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
--   FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
--     AND p.proname IN ('set_payment_received', 'partner_status_updates_write_guard') ORDER BY 1;
--
-- V3. NO DIRECT WRITES. EXPECTED: f, f, f, f, t.
--   SELECT has_table_privilege('anon', 'public.contact_submissions', 'INSERT'),
--          has_table_privilege('authenticated', 'public.contact_submissions', 'INSERT'),
--          has_table_privilege('authenticated', 'public.payment_milestone_receipts', 'INSERT'),
--          has_table_privilege('anon', 'public.payment_milestone_receipts', 'SELECT'),
--          has_table_privilege('authenticated', 'public.payment_milestone_receipts', 'SELECT');
--
-- V4. THE STATUSES. EXPECTED: a list with cancelled in it.
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conrelid = 'public.projects'::regclass AND conname = 'projects_status_check';
--
-- BEGIN, COMMIT and body-marker line numbers of the transaction below (BODY START 118, BODY END 587):
-- BEGIN is at line 117 and COMMIT is at line 588. Requires PostgreSQL 14+.

BEGIN;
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
COMMIT;
