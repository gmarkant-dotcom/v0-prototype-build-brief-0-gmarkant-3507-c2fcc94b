-- =====================================================================
-- 131 DOWN. Puts the database back as it was after 130.
--
-- AUTHORED 2026-12-24 on feat/131-confidentiality. NOT RUN on the live database. OWNER-RUN, in the Supabase SQL
-- Editor. Use it only if 131 itself breaks something.
--
-- ORDER. This file first, then the old code. The code of this branch keeps working after this file; the code
-- that was live before it does not work until this file has run. If 128, 129 or 130 have to go back too, this
-- file goes before them.
--
-- WHAT IT REOPENS. Everything 131 closed: a company with any relationship, even one not accepted, reads tax
-- numbers, rates, terms and the administrator flag; the vendor reads the agency's notes on payments and
-- assignments; a confirmed payment can be changed or deleted; an unpaid company writes projects, clients, library
-- documents and guest links; a customer edits its own AI allowance; photos have no limits; the password alone is
-- enough in the database for a person with two-step sign-in.
--
-- WHAT GOES BACK. Legal details go to ONE person of the company: who wrote them last if still a member, else the
-- main contact, else the owner. Notes go back to the columns the vendor reads. A rate card that 131 took out of a
-- bio stays in rate_info, where the old code reads it too.
--
-- WHAT IS LOST, AND WHY IT REFUSES. The money history, the record of opened files, the confirmed amounts, the
-- handled marks on contact messages, the count of the other AI calls, and legal details of a company without any
-- member have no place before 131. If there is any of it, this file refuses and says how much. Export what you
-- need. Then, to go on and lose it, run the line below directly after BEGIN, in the same paste:
--     SET LOCAL ligament.allow_131_data_loss = 'on';
-- The number of invitations sent today is forgotten too, without a refusal: it only matters until midnight.
--
-- VERIFICATION AFTER IT RUNS: P1 of 131 answers NULL.

BEGIN;
DO $preflight$
DECLARE
  v_text text;
BEGIN
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '131 down refuses to run: it must run with no end-user session (the SQL Editor role).' USING ERRCODE = 'LG131';
  END IF;
  IF to_regclass('public.money_history') IS NULL OR to_regclass('public.file_opens') IS NULL OR to_regclass('public.organization_legal_details') IS NULL
     OR to_regprocedure('public.second_step_ok()') IS NULL THEN
    RAISE EXCEPTION '131 down refuses to run: 131 is not applied here.' USING ERRCODE = 'LG131';
  END IF;

  -- Nobody writes between the count and the end.
  LOCK TABLE public.money_history, public.file_opens, public.payment_milestone_receipts, public.contact_submissions, public.usage_tracking,
             public.organization_legal_details, public.payment_milestone_private, public.project_assignment_private IN ACCESS EXCLUSIVE MODE;

  SELECT string_agg(n || ' ' || what, ', ') INTO v_text FROM (
    SELECT count(*) AS n, 'rows of money history' AS what FROM public.money_history
    UNION ALL SELECT count(*), 'rows of opened files' FROM public.file_opens
    UNION ALL SELECT count(*), 'confirmed amounts' FROM public.payment_milestone_receipts WHERE confirmed_amount IS NOT NULL
    UNION ALL SELECT count(*), 'handled contact messages' FROM public.contact_submissions WHERE handled_at IS NOT NULL
    UNION ALL SELECT coalesce(sum(other_ai_calls), 0), 'counted other AI calls' FROM public.usage_tracking
    UNION ALL SELECT count(*), 'legal details of a company without members' FROM public.organization_legal_details l
               WHERE NOT EXISTS (SELECT 1 FROM public.org_members m WHERE m.org_id = l.org_id)
  ) x WHERE n > 0;
  IF v_text IS NOT NULL AND coalesce(current_setting('ligament.allow_131_data_loss', true), '') <> 'on' THEN
    RAISE EXCEPTION '131 down refuses to run: this would be lost: %. Nothing was changed. The header says how to export it and go on.', v_text USING ERRCODE = 'LG131';
  END IF;

  PERFORM set_config('ligament.m131_down_lost', coalesce(v_text, 'nothing'), true);
  PERFORM set_config('ligament.m131_policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND policyname <> 'Second sign-in step when set up')::text, true);
END
$preflight$;

-- L. The second step, first the rules and then what they ask.
DO $second$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT p.polrelid::regclass AS name FROM pg_policy p WHERE p.polname = 'Second sign-in step when set up' LOOP
    EXECUTE format('DROP POLICY "Second sign-in step when set up" ON %s', t.name);
  END LOOP;
END
$second$;
DROP TRIGGER profiles_second_step_guard ON public.profiles;
DROP TRIGGER project_leads_second_step_guard ON public.project_leads;
DROP FUNCTION public.second_step_write_guard();

CREATE OR REPLACE FUNCTION public.current_user_org_ids()
  RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT m.org_id
  FROM public.org_members m
  WHERE m.user_id = auth.uid();
$fn$;

CREATE OR REPLACE FUNCTION public.current_user_email()
  RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT p.email
  FROM public.profiles p
  WHERE p.id = auth.uid();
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
    AND o.is_paid IS TRUE;
$fn$;

-- A. Profiles: readable whole again, and the legal details back on one person.
DROP TRIGGER profiles_moved_columns_guard ON public.profiles;
DROP FUNCTION public.profiles_moved_columns_guard();
REVOKE SELECT ON public.profiles FROM anon, authenticated;  -- the column rights go with it
GRANT SELECT ON public.profiles TO anon, authenticated;
UPDATE public.profiles p
   SET legal_entity_name = x.legal_entity_name, legal_entity_type = x.legal_entity_type, legal_ein = x.legal_ein,
       legal_address = x.legal_address, legal_state_of_incorporation = x.legal_state_of_incorporation
  FROM (SELECT DISTINCT ON (l.org_id) m.user_id, l.*
          FROM public.organization_legal_details l
          JOIN public.organizations o ON o.id = l.org_id
          JOIN public.org_members m ON m.org_id = l.org_id
         ORDER BY l.org_id, (m.user_id = l.updated_by) DESC NULLS LAST, (m.user_id = o.primary_contact_user_id) DESC NULLS LAST, (m.role = 'owner') DESC, m.created_at, m.id) x
 WHERE p.id = x.user_id;
DROP TABLE public.organization_legal_details;
DROP FUNCTION public.my_profile();
DROP FUNCTION public.profile_commercial_terms(uuid);
DROP FUNCTION public.current_user_active_counterparty_org_ids();

-- B and C. The notes, where the vendor reads them.
DROP TRIGGER partnerships_notes_column_guard ON public.partnerships;
DROP TRIGGER payment_milestones_notes_guard ON public.payment_milestones;
DROP TRIGGER project_assignments_notes_guard ON public.project_assignments;
DROP FUNCTION public.moved_note_guard();
DROP TRIGGER payment_milestones_confirmed_guard ON public.payment_milestones;
DROP FUNCTION public.confirmed_payment_guard();
DROP TRIGGER zz_money_history ON public.ledger_entries;
DROP TRIGGER zz_money_history ON public.budget_lines;
DROP TRIGGER zz_money_history ON public.payment_milestones;
DROP TRIGGER zz_money_history ON public.payment_milestone_receipts;
DROP TRIGGER zz_money_history ON public.vendor_invoices;
DROP FUNCTION public.money_history_write();
UPDATE public.payment_milestones pm SET notes = n.notes FROM public.payment_milestone_private n WHERE n.milestone_id = pm.id;
UPDATE public.project_assignments pa SET notes = n.notes FROM public.project_assignment_private n WHERE n.assignment_id = pa.id;
DROP TABLE public.payment_milestone_private;
DROP TABLE public.project_assignment_private;

-- D. The confirmation as 128 wrote it.
CREATE OR REPLACE FUNCTION public.set_payment_received(p_milestone_id uuid, p_received boolean)
  RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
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
ALTER TABLE public.payment_milestone_receipts DROP COLUMN confirmed_amount, DROP COLUMN confirmed_currency;

-- E, F, G and H.
DROP TABLE public.money_history;
DROP TABLE public.file_opens;
DROP FUNCTION public.append_only_guard();
DROP FUNCTION public.record_file_open(uuid, uuid, text, uuid, text, uuid, uuid, text);
DROP FUNCTION public.reserve_ai_analysis(uuid, boolean);
DROP FUNCTION public.release_ai_analysis(uuid, date, boolean);
DROP FUNCTION public.reserve_invitations(uuid, integer);
DROP FUNCTION public.release_invitations(uuid, date, integer);
DROP TABLE public.invitation_counts;
ALTER TABLE public.usage_tracking DROP COLUMN other_ai_calls;
DROP POLICY "Members read their company's usage" ON public.usage_tracking;
CREATE POLICY "Agencies manage own usage tracking" ON public.usage_tracking AS PERMISSIVE FOR ALL TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids())) WITH CHECK (org_id IN (SELECT public.current_user_org_ids()));
GRANT INSERT, UPDATE, DELETE ON public.usage_tracking TO anon, authenticated;

-- I. Writing by membership alone.
DROP POLICY projects_agency_insert ON public.projects;
DROP POLICY projects_agency_update ON public.projects;
DROP POLICY projects_agency_delete ON public.projects;
CREATE POLICY projects_agency_insert ON public.projects AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (org_id IN (SELECT public.current_user_org_ids()));
CREATE POLICY projects_agency_update ON public.projects AS PERMISSIVE FOR UPDATE TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids())) WITH CHECK (org_id IN (SELECT public.current_user_org_ids()));
CREATE POLICY projects_agency_delete ON public.projects AS PERMISSIVE FOR DELETE TO authenticated USING (org_id IN (SELECT public.current_user_org_ids()));
DROP POLICY "Members read their company's clients" ON public.clients;
DROP POLICY "Agencies manage own clients" ON public.clients;
CREATE POLICY "Agencies manage own clients" ON public.clients AS PERMISSIVE FOR ALL TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids())) WITH CHECK (org_id IN (SELECT public.current_user_org_ids()));
DROP POLICY "Members read their company's library documents" ON public.agency_library_documents;
DROP POLICY "Agency manages own library documents" ON public.agency_library_documents;
CREATE POLICY "Agency manages own library documents" ON public.agency_library_documents AS PERMISSIVE FOR ALL TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids())) WITH CHECK (org_id IN (SELECT public.current_user_org_ids()));
DROP POLICY "Members read their company's tokens" ON public.rfp_magic_tokens;
DROP POLICY "Agency can manage their own tokens" ON public.rfp_magic_tokens;
CREATE POLICY "Agency can manage their own tokens" ON public.rfp_magic_tokens AS PERMISSIVE FOR ALL TO authenticated
  USING (org_id IN (SELECT public.current_user_org_ids()))
  WITH CHECK (org_id IN (SELECT public.current_user_org_ids())
              AND (project_id IS NULL OR EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = rfp_magic_tokens.project_id AND pr.org_id = rfp_magic_tokens.org_id)));

-- J. The references.
DO $refs$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT g.tgrelid::regclass AS name FROM pg_trigger g WHERE g.tgname = 'crossed_reference_guard' AND NOT g.tgisinternal LOOP
    EXECUTE format('DROP TRIGGER crossed_reference_guard ON %s', t.name);
  END LOOP;
END
$refs$;
DROP FUNCTION public.crossed_reference_guard();

-- K. Only where the limits are the ones 131 set.
DO $storage$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    UPDATE storage.buckets SET file_size_limit = NULL, allowed_mime_types = NULL
     WHERE id = 'avatars' AND file_size_limit = 5242880 AND allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  END IF;
END
$storage$;

-- M. Contact messages.
DROP FUNCTION public.set_contact_handled(uuid, boolean);
DROP POLICY "Admins can read contact submissions" ON public.contact_submissions;
CREATE POLICY "Admins can read contact submissions" ON public.contact_submissions AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.is_admin = true));
ALTER TABLE public.contact_submissions DROP COLUMN handled_at, DROP COLUMN handled_by;
DROP FUNCTION public.current_user_is_admin();
DROP FUNCTION public.second_step_ok();

DO $post$
DECLARE
  v_after bigint;
  v_left  text;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  IF v_after IS DISTINCT FROM current_setting('ligament.m131_policies', true)::bigint - 12 THEN
    RAISE EXCEPTION '131 down stopped: the rules are not the ones before 131 (% now). Nothing was committed.', v_after USING ERRCODE = 'LG131';
  END IF;
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_left FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prosrc ~ '(second_step_ok|money_history|current_user_is_admin)';
  IF v_left IS NOT NULL THEN
    RAISE EXCEPTION '131 down stopped: these functions still name something of 131: %. Nothing was committed.', v_left USING ERRCODE = 'LG131';
  END IF;
  RAISE NOTICE '131 REMOVED. Lost: %.', current_setting('ligament.m131_down_lost', true);
END
$post$;
COMMIT;
