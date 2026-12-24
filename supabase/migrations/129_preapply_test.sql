-- =====================================================================
-- 129 PRE-APPLY TEST. ONE PASTE. APPLIES 129, READS AND WRITES, THEN ROLLS BACK.
--
-- AUTHORED 2026-12-23 on feat/129-vendor-invoices (unattended run). Run against a local copy of the live
-- structure with fictional rows, never against the live database. OWNER-RUN, in the Supabase SQL Editor,
-- after 122 to 128 are applied.
--
-- The migration code inside the $m129$ string is 129_vendor_invoices.sql from the line
-- "-- >>> 129 BODY START" to the line "-- <<< 129 BODY END" inclusive, byte for byte. If you edit the
-- migration, re-copy the marked block here.
--
-- HOW TO READ THE RESULT. It ALWAYS ends in a red error box: that is the rollback. Read the first line.
--   SAFE TO APPLY 129.      every assertion passed.
--   DO NOT APPLY 129 ...    read the FAIL rows. There is no third answer: an assertion that did not give
--                           exactly the expected result, before or after 129, is a FAIL.
--   129 ITSELF RAISED ...   the migration refused or failed. Nothing else was judged; the box holds the
--                           database's own error with its detail, hint and context.
--
-- WHAT IT NEEDS FROM THE LIVE DATABASE: five user profiles with an email. Nothing else. It makes its own
-- organizations, memberships, partnerships, projects, assignments, milestones, categories, documents and
-- invoices, all named LG129, so it gives a full answer on a database with no project at all, and the same
-- answer on staging and on production. The five people are only borrowed as signed-in users of those throwaway
-- organizations. No live name or email is printed, no file is stored, and all of it is rolled back.
--
-- It runs every scenario BEFORE 129 and AFTER 129, each in its own savepoint. A write scenario is judged by
-- what the database holds afterwards, read with the owner's rights.
--
-- WHAT 129 MUST SHOW
--   A  sending: awarded work only, whatever became of the partnership or the project; nobody else's project,
--      partnership, milestone, folder or document id; nothing counts yet.
--   B  who reads and who writes: no direct write by anyone; the vendor sees its own and nothing of the agency's.
--   C  accepting: one ledger entry, in the person's name, once; the milestone moves from pending only.
--   D  returning, with a reason.
--   E  withdrawing and correcting.
--   F  the activity feed and the notifications.
--   G  a vendor's document, and what must not have changed.
--   S  the policies, grants, functions, triggers and rows.
-- =====================================================================

DO $test$
DECLARE
  c_expected CONSTANT integer := 142;
  v_body     CONSTANT text := $m129$
-- >>> 129 BODY START
-- ---------------------------------------------------------------------
-- 0. FAIL-CLOSED PRE-FLIGHT, INSIDE THE TRANSACTION. Nothing is written before it.
-- ---------------------------------------------------------------------
DO $preflight$
DECLARE
  -- The policies on the four tables 129 leans on today, as table|name|command. 129 adds none to them.
  c_pol CONSTANT text[] := ARRAY[
    'ledger_entries|ledger_entries_org_insert|INSERT',
    'ledger_entries|ledger_entries_org_select|SELECT',
    'ledger_entries|ledger_entries_org_update|UPDATE',
    'milestone_events|Counterparty reads whitelisted milestone events|SELECT',
    'milestone_events|Members insert own company milestone events|INSERT',
    'milestone_events|Members read own company milestone events|SELECT',
    'milestone_events|Vendors insert own company milestone events|INSERT',
    'payment_milestones|Agency can manage payment milestones|ALL',
    'payment_milestones|Partners can view their payment milestones|SELECT',
    'payment_milestones|Partners read payment milestones for their partnerships|SELECT',
    'payment_milestones|Partners read their payment milestones|SELECT',
    'source_documents|source_documents_org_insert|INSERT',
    'source_documents|source_documents_org_select|SELECT',
    'source_documents|source_documents_org_update|UPDATE',
    'source_documents|source_documents_vendor_select|SELECT'];
  -- table, then its exact columns in order of name.
  c_cols CONSTANT text[] := ARRAY[
    ARRAY['ledger_entries', 'amount,budget_line_id,category_confidence,category_id,category_reasoning,created_at,duplicate_of,entry_date,id,original_category_id,payee_name,project_id,refund_of,review_state,reviewed_at,reviewed_by,source_document_id,suspected_duplicate_of,void_reason,voided_at'],
    ARRAY['payment_milestones', 'amount,created_at,currency,due_date,id,notes,paid_at,partnership_id,project_id,response_id,status,title,updated_at'],
    ARRAY['source_documents', 'archived_at,blob_path,created_at,file_name,id,kind,partnership_id,project_id,uploader_side,visible_to_vendor']];
  -- The functions replaced below, and the fingerprint of the text 129 was written against (white space folded).
  c_fn CONSTANT text[] := ARRAY[
    ARRAY['milestone_events_write_guard', '8d9e4e8aaa2659b1b070c78081878cc1'],
    ARRAY['source_documents_guard', '2113a31f9efa47b3099de5255dd79df7'],
    ARRAY['vendor_emittable_event_types', '898284af2267f609041884bff110003b'],
    ARRAY['vendor_visible_event_types', '21b09685ace7023aea41e202269bfffb']];
  c_types CONSTANT text := 'bid_submitted,document_uploaded,new_message,onboarding_deployed,partnership_accepted,partnership_declined,partnership_invitation,project_accepted,project_assignment,project_awarded,project_declined,rfp_closed,rfp_not_selected';
  c_new_types CONSTANT text := 'bid_submitted,document_uploaded,invoice_accepted,invoice_returned,invoice_submitted,new_message,onboarding_deployed,partnership_accepted,partnership_declined,partnership_invitation,project_accepted,project_assignment,project_awarded,project_declined,rfp_closed,rfp_not_selected';
  v_present boolean := to_regclass('public.vendor_invoices') IS NOT NULL;
  v_parts integer;
  v_got   text[];
  v_list  text;
  v_text  text;
  v_i     integer;
BEGIN
  -- 118's trusted path. Never weaken a guard to make this pass.
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '129 refuses to run: it must run with no end-user session (the SQL Editor role). auth.uid() is %, current_user is %.', auth.uid(), current_user
      USING ERRCODE = 'LG129';
  END IF;

  IF to_regprocedure('public.current_user_org_ids()') IS NULL
     OR to_regprocedure('public.current_user_entitled_lead_org_ids()') IS NULL
     OR to_regprocedure('public.vendor_awarded_projects(uuid[])') IS NULL
     OR to_regprocedure('public.set_payment_received(uuid, boolean)') IS NULL THEN
    RAISE EXCEPTION '129 refuses to run: current_user_org_ids() (079), current_user_entitled_lead_org_ids() (118), vendor_awarded_projects() (126) or set_payment_received() (128) is missing.'
      USING ERRCODE = 'LG129';
  END IF;

  -- 129 is all there or not there at all: 2 tables, 7 functions, 3 triggers.
  v_parts := (SELECT count(*) FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
                AND c.relname IN ('vendor_invoices', 'vendor_invoice_readings'))
           + (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                AND p.proname IN ('submit_vendor_invoice', 'withdraw_vendor_invoice', 'accept_vendor_invoice', 'return_vendor_invoice',
                                  'vendor_invoices_guard', 'vendor_invoice_readings_guard', 'ledger_entries_vendor_document_guard'))
           + (SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgenabled::text = 'O'
                AND t.tgname IN ('vendor_invoices_guard', 'vendor_invoice_readings_guard', 'ledger_entries_vendor_document_guard'));
  IF v_parts <> (CASE WHEN v_present THEN 12 ELSE 0 END) THEN
    RAISE EXCEPTION '129 refuses to run: part of 129 is here and part is not (% of 12). Read the schema first.', v_parts USING ERRCODE = 'LG129';
  END IF;

  -- The functions re-created below are the ones 129 read, or 129's own on a re-run.
  FOR v_i IN 1 .. array_length(c_fn, 1) LOOP
    SELECT md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))), p.prosrc INTO v_text, v_list
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = c_fn[v_i][1];
    IF v_text IS NULL OR (CASE WHEN v_present THEN v_list NOT LIKE '%igration 129%' ELSE v_text <> c_fn[v_i][2] END) THEN
      RAISE EXCEPTION '129 refuses to run: %() is missing, or not the text 129 was written against.', c_fn[v_i][1] USING ERRCODE = 'LG129';
    END IF;
  END LOOP;

  SELECT string_agg(w, ', ') INTO v_list
    FROM unnest(ARRAY['source_documents_guard', 'source_documents_feeder_guard', 'ledger_entries_guard', 'ledger_entries_feeder_guard', 'milestone_events_write_guard']) AS w
   WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgname = w AND NOT t.tgisinternal AND t.tgenabled::text = 'O');
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '129 refuses to run: a trigger is missing or disabled: %.', v_list USING ERRCODE = 'LG129';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid = 'public.payment_milestones'::regclass) THEN
    RAISE EXCEPTION '129 refuses to run: a trigger exists on payment_milestones. There was none on 2026-12-23. Read it first.' USING ERRCODE = 'LG129';
  END IF;

  IF (SELECT count(*) FROM pg_class c WHERE c.relrowsecurity
       AND c.oid IN ('public.source_documents'::regclass, 'public.ledger_entries'::regclass, 'public.payment_milestones'::regclass, 'public.milestone_events'::regclass)) <> 4 THEN
    RAISE EXCEPTION '129 refuses to run: row level security is off on source_documents, ledger_entries, payment_milestones or milestone_events.' USING ERRCODE = 'LG129';
  END IF;

  -- A policy this file does not know could already let a vendor write a document or an entry.
  SELECT array_agg(k ORDER BY k COLLATE "C") INTO v_got
    FROM (SELECT tablename || '|' || policyname || '|' || cmd AS k FROM pg_policies
           WHERE schemaname = 'public' AND tablename IN ('source_documents', 'ledger_entries', 'payment_milestones', 'milestone_events')) x;
  SELECT string_agg(k, '; ') INTO v_list FROM (
    SELECT 'unexpected ' || g AS k FROM unnest(v_got) g WHERE NOT (g = ANY (c_pol))
    UNION ALL SELECT 'missing ' || w FROM unnest(c_pol) w WHERE NOT (w = ANY (coalesce(v_got, '{}')))) d;
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '129 refuses to run: the policies are not the ones it was written for: %.', v_list USING ERRCODE = 'LG129';
  END IF;

  FOR v_i IN 1 .. array_length(c_cols, 1) LOOP
    SELECT string_agg(column_name::text, ',' ORDER BY column_name::text COLLATE "C") INTO v_text FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = c_cols[v_i][1];
    IF v_text IS DISTINCT FROM c_cols[v_i][2] THEN
      RAISE EXCEPTION '129 refuses to run: % has other columns than expected: %.', c_cols[v_i][1], v_text USING ERRCODE = 'LG129';
    END IF;
  END LOOP;

  -- The values the two live rules name, whatever their spelling.
  SELECT string_agg(m[1], ',' ORDER BY m[1] COLLATE "C") INTO v_text
    FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']*)''', 'g') AS m
   WHERE c.conrelid = 'public.notifications'::regclass AND c.contype = 'c' AND c.conname = 'notifications_type_check';
  IF v_text IS DISTINCT FROM (CASE WHEN v_present THEN c_new_types ELSE c_types END) THEN
    RAISE EXCEPTION '129 refuses to run: notifications_type_check names other types than expected: %.', coalesce(v_text, 'no such rule') USING ERRCODE = 'LG129';
  END IF;
  SELECT string_agg(m[1], ',' ORDER BY m[1] COLLATE "C") INTO v_text
    FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']*)''', 'g') AS m
   WHERE c.conrelid = 'public.payment_milestones'::regclass AND c.contype = 'c' AND c.conname = 'payment_milestones_status_check';
  IF v_text IS DISTINCT FROM 'invoiced,paid,pending' THEN
    RAISE EXCEPTION '129 refuses to run: payment_milestones_status_check names other statuses than expected: %.', coalesce(v_text, 'no such rule') USING ERRCODE = 'LG129';
  END IF;

  PERFORM set_config('ligament.m129_present', CASE WHEN v_present THEN '1' ELSE '0' END, true);
  PERFORM set_config('ligament.m129_policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')::text, true);
END
$preflight$;


-- ---------------------------------------------------------------------
-- 1. A. THE INVOICES.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vendor_invoices (
  id                  uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid          NOT NULL REFERENCES public.projects (id),
  partnership_id      uuid          NOT NULL REFERENCES public.partnerships (id),
  document_id         uuid          NOT NULL,
  milestone_id        uuid          REFERENCES public.payment_milestones (id) ON DELETE SET NULL,
  corrects_invoice_id uuid          REFERENCES public.vendor_invoices (id),
  amount              numeric(14,2) NOT NULL,
  invoice_number      text          NOT NULL,
  invoice_date        date          NOT NULL,
  note                text,
  content_sha256      text          NOT NULL,
  content_type        text          NOT NULL,
  byte_size           integer       NOT NULL,
  status              text          NOT NULL DEFAULT 'submitted',
  submitted_by        uuid          REFERENCES public.profiles (id) ON DELETE SET NULL,
  submitted_at        timestamptz   NOT NULL DEFAULT now(),
  decided_by          uuid          REFERENCES public.profiles (id) ON DELETE SET NULL,
  decided_at          timestamptz,
  return_reason       text,
  withdrawn_at        timestamptz,
  CONSTRAINT vendor_invoices_document_key UNIQUE (document_id),
  CONSTRAINT vendor_invoices_document_fkey FOREIGN KEY (project_id, document_id) REFERENCES public.source_documents (project_id, id),
  CONSTRAINT vendor_invoices_amount_check CHECK (amount > 0),
  CONSTRAINT vendor_invoices_number_check CHECK (btrim(invoice_number) <> '' AND char_length(invoice_number) <= 60),
  CONSTRAINT vendor_invoices_note_check CHECK (note IS NULL OR (btrim(note) <> '' AND char_length(note) <= 1000)),
  CONSTRAINT vendor_invoices_reason_check CHECK (return_reason IS NULL OR (btrim(return_reason) <> '' AND char_length(return_reason) <= 1000)),
  CONSTRAINT vendor_invoices_sha_check CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT vendor_invoices_content_type_check CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  CONSTRAINT vendor_invoices_size_check CHECK (byte_size > 0 AND byte_size <= 4194304),
  CONSTRAINT vendor_invoices_status_check CHECK (status IN ('submitted', 'accepted', 'returned', 'withdrawn')),
  CONSTRAINT vendor_invoices_state_check CHECK (
    (decided_at IS NOT NULL) = (status IN ('accepted', 'returned'))
    AND (return_reason IS NOT NULL) = (status = 'returned')
    AND (withdrawn_at IS NOT NULL) = (status = 'withdrawn')
    AND (decided_by IS NULL OR decided_at IS NOT NULL)),
  CONSTRAINT vendor_invoices_corrects_not_self CHECK (corrects_invoice_id IS NULL OR corrects_invoice_id <> id)
);
CREATE INDEX IF NOT EXISTS vendor_invoices_project_idx ON public.vendor_invoices (project_id, status);
CREATE INDEX IF NOT EXISTS vendor_invoices_partnership_idx ON public.vendor_invoices (partnership_id);
CREATE INDEX IF NOT EXISTS vendor_invoices_milestone_idx ON public.vendor_invoices (milestone_id) WHERE milestone_id IS NOT NULL;
-- A returned invoice has one correction. A correction that was withdrawn makes room for another.
CREATE UNIQUE INDEX IF NOT EXISTS vendor_invoices_one_correction_idx ON public.vendor_invoices (corrects_invoice_id)
  WHERE corrects_invoice_id IS NOT NULL AND status <> 'withdrawn';

COMMENT ON TABLE public.vendor_invoices IS
  'Migration 129. An invoice a vendor sent for awarded work, and what became of it. The vendor reads its own whole '
  'rows, so nothing private to the agency belongs here. Written only by submit_, withdraw_, accept_ and '
  'return_vendor_invoice(). It is in no total until it is accepted, which makes one ledger_entries row.';

REVOKE ALL ON TABLE public.vendor_invoices FROM PUBLIC;
REVOKE ALL ON TABLE public.vendor_invoices FROM anon;
REVOKE ALL ON TABLE public.vendor_invoices FROM authenticated;
GRANT SELECT ON TABLE public.vendor_invoices TO authenticated;
GRANT ALL    ON TABLE public.vendor_invoices TO service_role;
ALTER TABLE public.vendor_invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vendor_invoices_agency_select" ON public.vendor_invoices;
CREATE POLICY "vendor_invoices_agency_select"
  ON public.vendor_invoices AS PERMISSIVE FOR SELECT TO authenticated
  USING (project_id IN (
    SELECT pr.id FROM public.projects pr
     WHERE pr.org_id IN (SELECT public.current_user_org_ids())));

-- partnerships.status is not read: a vendor keeps its own invoices after the relationship ends.
DROP POLICY IF EXISTS "vendor_invoices_vendor_select" ON public.vendor_invoices;
CREATE POLICY "vendor_invoices_vendor_select"
  ON public.vendor_invoices AS PERMISSIVE FOR SELECT TO authenticated
  USING (partnership_id IN (
    SELECT ps.id FROM public.partnerships ps
     WHERE ps.vendor_org_id IN (SELECT public.current_user_org_ids())));

-- Holds for every session, the service role included.
CREATE OR REPLACE FUNCTION public.vendor_invoices_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  -- What a decision may change. Everything else is the vendor's claim.
  c_state CONSTANT text[] := ARRAY['status', 'decided_by', 'decided_at', 'return_reason', 'withdrawn_at', 'milestone_id', 'submitted_by'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'submitted' THEN
      RAISE EXCEPTION 'An invoice starts as submitted.' USING ERRCODE = '42501', DETAIL = 'Migration 129.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.source_documents sd
                    WHERE sd.id = NEW.document_id AND sd.project_id = NEW.project_id
                      AND sd.partnership_id = NEW.partnership_id AND sd.uploader_side = 'vendor' AND sd.kind = 'file') THEN
      RAISE EXCEPTION 'An invoice names a file its own vendor sent for that project.' USING ERRCODE = '23514', DETAIL = 'Migration 129.';
    END IF;
    IF NEW.milestone_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.payment_milestones pm
                    WHERE pm.id = NEW.milestone_id AND pm.project_id = NEW.project_id AND pm.partnership_id = NEW.partnership_id) THEN
      RAISE EXCEPTION 'An invoice names a milestone of its own vendor and project.' USING ERRCODE = '23514', DETAIL = 'Migration 129.';
    END IF;
    IF NEW.corrects_invoice_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.vendor_invoices vi
                    WHERE vi.id = NEW.corrects_invoice_id AND vi.project_id = NEW.project_id
                      AND vi.partnership_id = NEW.partnership_id AND vi.status = 'returned') THEN
      RAISE EXCEPTION 'An invoice corrects a returned invoice of its own vendor and project.' USING ERRCODE = '23514', DETAIL = 'Migration 129.';
    END IF;
    RETURN NEW;
  END IF;

  IF to_jsonb(NEW) - c_state IS DISTINCT FROM to_jsonb(OLD) - c_state THEN
    RAISE EXCEPTION 'A sent invoice cannot be changed.'
      USING ERRCODE = '42501', DETAIL = 'The file, amount, number, date and note are fixed. Return it, or withdraw it and send another (migration 129).';
  END IF;
  -- The three links let go only when what they name is deleted.
  IF (NEW.milestone_id IS DISTINCT FROM OLD.milestone_id
        AND (NEW.milestone_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.payment_milestones pm WHERE pm.id = OLD.milestone_id)))
     OR (NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
        AND (NEW.submitted_by IS NOT NULL OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.submitted_by))) THEN
    RAISE EXCEPTION 'A sent invoice cannot be changed.' USING ERRCODE = '42501', DETAIL = 'milestone_id and submitted_by are fixed (migration 129).';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'submitted' THEN
      RAISE EXCEPTION 'An invoice that is % does not change any more.', OLD.status USING ERRCODE = '42501', DETAIL = 'Migration 129.';
    END IF;
    -- A person decides. The trusted path has no person.
    IF NEW.status IN ('accepted', 'returned') AND (auth.uid() IS NULL OR NEW.decided_by IS DISTINCT FROM auth.uid()) THEN
      RAISE EXCEPTION 'A person at the agency decides on an invoice, in their own name.' USING ERRCODE = '42501', DETAIL = 'Migration 129.';
    END IF;
  ELSIF NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.return_reason IS DISTINCT FROM OLD.return_reason
     OR NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at
     OR (NEW.decided_by IS DISTINCT FROM OLD.decided_by
         AND (NEW.decided_by IS NOT NULL OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.decided_by))) THEN
    RAISE EXCEPTION 'The record of a decision cannot be changed.' USING ERRCODE = '42501', DETAIL = 'Migration 129.';
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.vendor_invoices_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vendor_invoices_guard() FROM anon;
REVOKE ALL ON FUNCTION public.vendor_invoices_guard() FROM authenticated;
DROP TRIGGER IF EXISTS vendor_invoices_guard ON public.vendor_invoices;
CREATE TRIGGER vendor_invoices_guard BEFORE INSERT OR UPDATE ON public.vendor_invoices
  FOR EACH ROW EXECUTE FUNCTION public.vendor_invoices_guard();


-- ---------------------------------------------------------------------
-- 2. B. WHAT THE AGENCY'S AI READ. Agency only.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vendor_invoice_readings (
  invoice_id     uuid          PRIMARY KEY REFERENCES public.vendor_invoices (id) ON DELETE CASCADE,
  state          text          NOT NULL DEFAULT 'reading',
  error_code     text,
  attempts       integer       NOT NULL DEFAULT 1,
  started_at     timestamptz   NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  requested_by   uuid          REFERENCES public.profiles (id) ON DELETE SET NULL,
  amount         numeric(14,2),
  currency       text,
  invoice_number text,
  invoice_date   date,
  category_id    uuid,
  budget_line_id uuid,
  confidence     numeric,
  reasoning      text,
  CONSTRAINT vendor_invoice_readings_state_check CHECK (state IN ('reading', 'read', 'failed')),
  CONSTRAINT vendor_invoice_readings_error_check CHECK (error_code IS NULL OR error_code ~ '^[a-z_]{1,40}$'),
  CONSTRAINT vendor_invoice_readings_failed_has_code CHECK ((state = 'failed') = (error_code IS NOT NULL)),
  CONSTRAINT vendor_invoice_readings_attempts_check CHECK (attempts BETWEEN 1 AND 5),
  CONSTRAINT vendor_invoice_readings_confidence_check CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  CONSTRAINT vendor_invoice_readings_currency_check CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  CONSTRAINT vendor_invoice_readings_lengths_check CHECK (coalesce(char_length(invoice_number), 0) <= 100 AND coalesce(char_length(reasoning), 0) <= 1000)
);

COMMENT ON TABLE public.vendor_invoice_readings IS
  'Migration 129. What the agency''s AI read in a vendor''s invoice, when a person asked for it. A suggestion, never a '
  'decision, and never the vendor''s claim. No vendor policy: the vendor does not learn that it exists.';

REVOKE ALL ON TABLE public.vendor_invoice_readings FROM PUBLIC;
REVOKE ALL ON TABLE public.vendor_invoice_readings FROM anon;
REVOKE ALL ON TABLE public.vendor_invoice_readings FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.vendor_invoice_readings TO authenticated;
GRANT ALL ON TABLE public.vendor_invoice_readings TO service_role;
ALTER TABLE public.vendor_invoice_readings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vendor_invoice_readings_agency_select" ON public.vendor_invoice_readings;
CREATE POLICY "vendor_invoice_readings_agency_select"
  ON public.vendor_invoice_readings AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.vendor_invoices vi JOIN public.projects pr ON pr.id = vi.project_id
                  WHERE vi.id = vendor_invoice_readings.invoice_id AND pr.org_id IN (SELECT public.current_user_org_ids())));
DROP POLICY IF EXISTS "vendor_invoice_readings_agency_insert" ON public.vendor_invoice_readings;
CREATE POLICY "vendor_invoice_readings_agency_insert"
  ON public.vendor_invoice_readings AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.vendor_invoices vi JOIN public.projects pr ON pr.id = vi.project_id
                  WHERE vi.id = vendor_invoice_readings.invoice_id AND pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())));
DROP POLICY IF EXISTS "vendor_invoice_readings_agency_update" ON public.vendor_invoice_readings;
CREATE POLICY "vendor_invoice_readings_agency_update"
  ON public.vendor_invoice_readings AS PERMISSIVE FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.vendor_invoices vi JOIN public.projects pr ON pr.id = vi.project_id
                  WHERE vi.id = vendor_invoice_readings.invoice_id AND pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.vendor_invoices vi JOIN public.projects pr ON pr.id = vi.project_id
                  WHERE vi.id = vendor_invoice_readings.invoice_id AND pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())));

CREATE OR REPLACE FUNCTION public.vendor_invoice_readings_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF NEW.invoice_id IS DISTINCT FROM OLD.invoice_id THEN
    RAISE EXCEPTION 'A reading stays with its invoice.' USING ERRCODE = '42501', DETAIL = 'Migration 129.';
  END IF;
  -- One reading per invoice. Once the file has been read, the answer stands.
  IF OLD.state = 'read' AND to_jsonb(NEW) - 'requested_by'::text IS DISTINCT FROM to_jsonb(OLD) - 'requested_by'::text THEN
    RAISE EXCEPTION 'This invoice was already read.' USING ERRCODE = '42501', DETAIL = 'Migration 129.';
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.vendor_invoice_readings_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vendor_invoice_readings_guard() FROM anon;
REVOKE ALL ON FUNCTION public.vendor_invoice_readings_guard() FROM authenticated;
DROP TRIGGER IF EXISTS vendor_invoice_readings_guard ON public.vendor_invoice_readings;
CREATE TRIGGER vendor_invoice_readings_guard BEFORE UPDATE ON public.vendor_invoice_readings
  FOR EACH ROW EXECUTE FUNCTION public.vendor_invoice_readings_guard();


-- ---------------------------------------------------------------------
-- 3. C. A VENDOR'S DOCUMENT. 103's guard with the award added and the file name fixed.
-- CREATE OR REPLACE keeps its trigger and its revoked EXECUTE.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.source_documents_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lead_org uuid;
  v_project_org uuid;
  v_status text;
BEGIN
  IF NEW.partnership_id IS NOT NULL THEN
    SELECT ps.lead_org_id, ps.status INTO v_lead_org, v_status FROM public.partnerships ps WHERE ps.id = NEW.partnership_id;
    SELECT pr.org_id INTO v_project_org FROM public.projects pr WHERE pr.id = NEW.project_id;
    IF v_lead_org IS NULL OR v_project_org IS NULL OR v_lead_org <> v_project_org THEN
      RAISE EXCEPTION 'source_documents: partnership % does not belong to the organization that owns project %',
        NEW.partnership_id, NEW.project_id
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Migration 129, rule 8: money owed survives the relationship, so an award on this project is enough.
  IF TG_OP = 'INSERT' AND NEW.uploader_side = 'vendor'
     AND v_status IS DISTINCT FROM 'active' AND v_status IS DISTINCT FROM 'suspended'
     AND NOT EXISTS (SELECT 1 FROM public.project_assignments pa
                      WHERE pa.project_id = NEW.project_id AND pa.partnership_id = NEW.partnership_id
                        AND (pa.status = 'awarded' OR (pa.status = 'completed' AND pa.awarded_at IS NOT NULL))) THEN
    RAISE EXCEPTION 'source_documents: a vendor document can only be filed for awarded work, or while partnership % is active or suspended (it is %)',
      NEW.partnership_id, coalesce(v_status, 'unknown')
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.uploader_side IS DISTINCT FROM OLD.uploader_side THEN
      RAISE EXCEPTION 'source_documents.project_id and uploader_side are immutable (the vendor''s right to a document it provided cannot be revoked by an update)'
        USING ERRCODE = '23514';
    END IF;
    -- Migration 129: what a vendor sent keeps the name it was sent under.
    IF OLD.uploader_side = 'vendor' AND NEW.file_name IS DISTINCT FROM OLD.file_name THEN
      RAISE EXCEPTION 'source_documents.file_name of a vendor document is immutable'
        USING ERRCODE = '23514';
    END IF;
    IF OLD.partnership_id IS NOT NULL AND NEW.partnership_id IS DISTINCT FROM OLD.partnership_id THEN
      RAISE EXCEPTION 'source_documents.partnership_id cannot be changed once set'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;


-- ---------------------------------------------------------------------
-- 4. D. A VENDOR'S FILE COUNTS ONCE, AND ONLY WHEN ACCEPTED.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ledger_entries_vendor_document_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.source_documents sd WHERE sd.id = NEW.source_document_id AND sd.uploader_side = 'vendor') THEN
    RETURN NEW;
  END IF;
  -- accept_vendor_invoice() marks the invoice first and makes the entry second, in one transaction.
  IF NOT EXISTS (SELECT 1 FROM public.vendor_invoices vi WHERE vi.document_id = NEW.source_document_id AND vi.status = 'accepted') THEN
    RAISE EXCEPTION 'A vendor''s invoice counts in the budget when it is accepted.'
      USING ERRCODE = '42501', DETAIL = 'A ledger entry for a vendor''s document is made by accept_vendor_invoice() (migration 129, rule 1).';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_entries le WHERE le.source_document_id = NEW.source_document_id) THEN
    RAISE EXCEPTION 'This invoice already has its ledger entry.'
      USING ERRCODE = '42501', DETAIL = 'One accepted invoice is one entry, voided or not (migration 129, rule 4).';
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.ledger_entries_vendor_document_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ledger_entries_vendor_document_guard() FROM anon;
REVOKE ALL ON FUNCTION public.ledger_entries_vendor_document_guard() FROM authenticated;
DROP TRIGGER IF EXISTS ledger_entries_vendor_document_guard ON public.ledger_entries;
CREATE TRIGGER ledger_entries_vendor_document_guard BEFORE INSERT ON public.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.ledger_entries_vendor_document_guard();


-- ---------------------------------------------------------------------
-- 5. THE FOUR WAYS IN.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_vendor_invoice(
  p_project_id uuid, p_partnership_id uuid, p_document_id uuid,
  p_file_name text, p_blob_path text, p_sha256 text, p_content_type text, p_byte_size integer,
  p_amount numeric, p_invoice_number text, p_invoice_date date,
  p_note text DEFAULT NULL, p_milestone_id uuid DEFAULT NULL, p_corrects_invoice_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_uid    uuid := auth.uid();
  v_number text := btrim(p_invoice_number);
  v_note   text := nullif(btrim(p_note), '');
  v_name   text := btrim(p_file_name);
  v_ext    text;
  v_status text;
  v_id     uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to send an invoice.' USING ERRCODE = '42501';
  END IF;
  IF p_project_id IS NULL OR p_partnership_id IS NULL OR p_document_id IS NULL OR v_name IS NULL OR p_blob_path IS NULL
     OR p_sha256 IS NULL OR p_content_type IS NULL OR p_byte_size IS NULL OR p_amount IS NULL OR v_number IS NULL OR p_invoice_date IS NULL THEN
    RAISE EXCEPTION 'An invoice needs a file, an amount, a number and a date.' USING ERRCODE = '22004';
  END IF;

  -- One refusal for "no such project" and "not yours", so the answer never confirms that it exists.
  IF NOT EXISTS (
    SELECT 1 FROM public.partnerships ps
      JOIN public.projects pr ON pr.id = p_project_id AND pr.org_id = ps.lead_org_id
      JOIN public.project_assignments pa ON pa.project_id = pr.id AND pa.partnership_id = ps.id
     WHERE ps.id = p_partnership_id
       AND ps.vendor_org_id IN (SELECT public.current_user_org_ids())
       -- The award rule of vendor_awarded_projects() (126), for this partnership.
       AND (pa.status = 'awarded' OR (pa.status = 'completed' AND pa.awarded_at IS NOT NULL))) THEN
    RAISE EXCEPTION 'That is not work you can invoice.'
      USING ERRCODE = '42501', DETAIL = 'The project must be awarded to your own organization (migration 129, rule 8).';
  END IF;
  IF p_milestone_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.payment_milestones pm
     WHERE pm.id = p_milestone_id AND pm.project_id = p_project_id AND pm.partnership_id = p_partnership_id) THEN
    RAISE EXCEPTION 'That is not work you can invoice.'
      USING ERRCODE = '42501', DETAIL = 'The milestone must be your own, on the same project (migration 129).';
  END IF;

  IF p_amount <= 0 OR p_amount >= 1000000000000 OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'The amount must be more than zero, with at most two decimals.' USING ERRCODE = '22023';
  END IF;
  IF v_number = '' OR char_length(v_number) > 60 OR v_number ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'The invoice number must be 1 to 60 characters.' USING ERRCODE = '22023';
  END IF;
  IF p_invoice_date < DATE '2000-01-01' OR p_invoice_date > current_date + 366 THEN
    RAISE EXCEPTION 'The invoice date is not a likely date.' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'The note can be up to 1000 characters.' USING ERRCODE = '22023';
  END IF;
  v_ext := CASE p_content_type WHEN 'application/pdf' THEN 'pdf' WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png'
                               WHEN 'image/webp' THEN 'webp' WHEN 'image/gif' THEN 'gif' END;
  -- source_documents_feeder_guard() (123, ruling 8) checks the folder. This ties the last part to the file.
  IF v_ext IS NULL OR v_name = '' OR char_length(v_name) > 255 OR p_byte_size <= 0 OR p_byte_size > 4194304
     OR p_sha256 !~ '^[0-9a-f]{64}$' OR right(p_blob_path, 66 + length(v_ext)) <> '/' || p_sha256 || '.' || v_ext THEN
    RAISE EXCEPTION 'That file cannot be used for an invoice.' USING ERRCODE = '22023';
  END IF;

  -- One at a time per vendor and project, so the count below holds.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_project_id::text || p_partnership_id::text, 129));
  IF p_corrects_invoice_id IS NOT NULL THEN
    SELECT vi.status INTO v_status FROM public.vendor_invoices vi
     WHERE vi.id = p_corrects_invoice_id AND vi.project_id = p_project_id AND vi.partnership_id = p_partnership_id
       FOR UPDATE;
    IF v_status IS NULL THEN
      RAISE EXCEPTION 'That is not work you can invoice.'
        USING ERRCODE = '42501', DETAIL = 'The corrected invoice must be your own, on the same project (migration 129).';
    END IF;
    IF v_status <> 'returned' THEN
      RAISE EXCEPTION 'Only a returned invoice can be corrected.' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM public.vendor_invoices vi WHERE vi.corrects_invoice_id = p_corrects_invoice_id AND vi.status <> 'withdrawn') THEN
      RAISE EXCEPTION 'A corrected invoice was already sent.' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF (SELECT count(*) FROM public.vendor_invoices vi
       WHERE vi.project_id = p_project_id AND vi.partnership_id = p_partnership_id AND vi.status = 'submitted') >= 50 THEN
    RAISE EXCEPTION 'Fifty invoices are already waiting for review on this project.' USING ERRCODE = '54000';
  END IF;

  BEGIN
    INSERT INTO public.source_documents (id, project_id, partnership_id, uploader_side, visible_to_vendor, kind, file_name, blob_path)
    VALUES (p_document_id, p_project_id, p_partnership_id, 'vendor', false, 'file', v_name, p_blob_path);
  EXCEPTION
    WHEN unique_violation THEN
      -- The same words as above: whose document has that id is not said.
      RAISE EXCEPTION 'That is not work you can invoice.' USING ERRCODE = '42501', DETAIL = 'The document id is not free (migration 129).';
    WHEN check_violation THEN
      RAISE EXCEPTION 'That file cannot be used for an invoice.' USING ERRCODE = '22023';
  END;
  INSERT INTO public.vendor_invoices (project_id, partnership_id, document_id, milestone_id, corrects_invoice_id, amount, invoice_number,
                                      invoice_date, note, content_sha256, content_type, byte_size, submitted_by)
  VALUES (p_project_id, p_partnership_id, p_document_id, p_milestone_id, p_corrects_invoice_id, p_amount, v_number,
          p_invoice_date, v_note, p_sha256, p_content_type, p_byte_size, v_uid)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('invoice_id', v_id, 'document_id', p_document_id, 'status', 'submitted');
END;
$fn$;

CREATE OR REPLACE FUNCTION public.withdraw_vendor_invoice(p_invoice_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_status text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to withdraw an invoice.' USING ERRCODE = '42501';
  END IF;
  SELECT vi.status INTO v_status
    FROM public.vendor_invoices vi JOIN public.partnerships ps ON ps.id = vi.partnership_id
   WHERE vi.id = p_invoice_id AND ps.vendor_org_id IN (SELECT public.current_user_org_ids())
     FOR UPDATE OF vi;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'That is not an invoice you can withdraw.' USING ERRCODE = '42501', DETAIL = 'It must be your own organization''s (migration 129).';
  END IF;
  IF v_status IN ('accepted', 'returned') THEN
    RAISE EXCEPTION 'This invoice was already %.', v_status USING ERRCODE = '55000', DETAIL = 'An invoice can be withdrawn while it waits for review (migration 129, rule 5).';
  END IF;
  UPDATE public.vendor_invoices SET status = 'withdrawn', withdrawn_at = now() WHERE id = p_invoice_id AND status = 'submitted';
  RETURN jsonb_build_object('invoice_id', p_invoice_id, 'status', 'withdrawn', 'already', v_status = 'withdrawn');
END;
$fn$;

CREATE OR REPLACE FUNCTION public.accept_vendor_invoice(p_invoice_id uuid, p_category_id uuid, p_budget_line_id uuid, p_amount numeric)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_uid   uuid := auth.uid();
  v_inv   public.vendor_invoices%ROWTYPE;
  v_payee text;
  v_entry uuid;
  v_moved uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to accept an invoice.' USING ERRCODE = '42501';
  END IF;
  IF p_invoice_id IS NULL OR p_category_id IS NULL OR p_amount IS NULL THEN
    RAISE EXCEPTION 'Accepting an invoice needs a category and the confirmed amount.' USING ERRCODE = '22004';
  END IF;
  -- The row lock makes two people accepting at once take turns.
  SELECT vi.* INTO v_inv
    FROM public.vendor_invoices vi JOIN public.projects pr ON pr.id = vi.project_id
   WHERE vi.id = p_invoice_id AND pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())
     FOR UPDATE OF vi;
  IF v_inv.id IS NULL THEN
    RAISE EXCEPTION 'That is not an invoice you can accept.'
      USING ERRCODE = '42501', DETAIL = 'It must be on a project of the caller''s acting, paid lead agency (migration 129).';
  END IF;
  IF v_inv.status = 'accepted' THEN
    SELECT le.id INTO v_entry FROM public.ledger_entries le WHERE le.source_document_id = v_inv.document_id;
    RETURN jsonb_build_object('invoice_id', v_inv.id, 'status', 'accepted', 'already', true, 'ledger_entry_id', v_entry, 'milestone_moved', false);
  END IF;
  IF v_inv.status <> 'submitted' THEN
    RAISE EXCEPTION 'This invoice was already %.', v_inv.status USING ERRCODE = '55000', DETAIL = 'Only an invoice that waits for review can be accepted (migration 129).';
  END IF;
  IF p_amount <> v_inv.amount THEN
    RAISE EXCEPTION 'The confirmed amount is not the amount on the invoice.'
      USING ERRCODE = '22023', DETAIL = 'The vendor''s claim is accepted as sent, or returned (migration 129, rules 3 and 4).';
  END IF;
  -- Live, in this project, and not merged into another.
  IF NOT EXISTS (SELECT 1 FROM public.budget_project_categories c
                  WHERE c.id = p_category_id AND c.project_id = v_inv.project_id AND c.archived_at IS NULL
                    AND NOT EXISTS (SELECT 1 FROM public.budget_category_merges m WHERE m.from_category_id = c.id)) THEN
    RAISE EXCEPTION 'Choose a category of this project''s budget.' USING ERRCODE = '22023';
  END IF;
  IF p_budget_line_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.budget_lines bl
                  WHERE bl.id = p_budget_line_id AND bl.project_id = v_inv.project_id AND bl.category_id = p_category_id AND bl.archived_at IS NULL) THEN
    RAISE EXCEPTION 'Choose a budget line of that category.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.vendor_invoices SET status = 'accepted', decided_by = v_uid, decided_at = now() WHERE id = v_inv.id;

  SELECT nullif(btrim(o.name), '') INTO v_payee
    FROM public.partnerships ps JOIN public.organizations o ON o.id = ps.vendor_org_id WHERE ps.id = v_inv.partnership_id;
  -- Filed, then accepted: 123's guard stamps who and when, and checks the agency once more.
  INSERT INTO public.ledger_entries (project_id, source_document_id, category_id, original_category_id, budget_line_id, amount, payee_name, entry_date, review_state)
  VALUES (v_inv.project_id, v_inv.document_id, p_category_id, p_category_id, p_budget_line_id, v_inv.amount, v_payee, v_inv.invoice_date, 'needs_review')
  RETURNING id INTO v_entry;
  UPDATE public.ledger_entries SET review_state = 'accepted' WHERE id = v_entry;

  -- Pending becomes invoiced. Never paid, never back.
  UPDATE public.payment_milestones SET status = 'invoiced', updated_at = now()
   WHERE id = v_inv.milestone_id AND project_id = v_inv.project_id AND partnership_id = v_inv.partnership_id AND status = 'pending'
  RETURNING id INTO v_moved;

  RETURN jsonb_build_object('invoice_id', v_inv.id, 'status', 'accepted', 'already', false, 'ledger_entry_id', v_entry, 'milestone_moved', v_moved IS NOT NULL);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.return_vendor_invoice(p_invoice_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_uid    uuid := auth.uid();
  v_reason text := btrim(p_reason);
  v_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to return an invoice.' USING ERRCODE = '42501';
  END IF;
  IF p_invoice_id IS NULL OR v_reason IS NULL OR v_reason = '' THEN
    RAISE EXCEPTION 'Returning an invoice needs a reason for the vendor.' USING ERRCODE = '22004';
  END IF;
  IF char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'The reason can be up to 1000 characters.' USING ERRCODE = '22023';
  END IF;
  SELECT vi.status INTO v_status
    FROM public.vendor_invoices vi JOIN public.projects pr ON pr.id = vi.project_id
   WHERE vi.id = p_invoice_id AND pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())
     FOR UPDATE OF vi;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'That is not an invoice you can return.'
      USING ERRCODE = '42501', DETAIL = 'It must be on a project of the caller''s acting, paid lead agency (migration 129).';
  END IF;
  IF v_status IN ('accepted', 'withdrawn') THEN
    RAISE EXCEPTION 'This invoice was already %.', v_status USING ERRCODE = '55000', DETAIL = 'Only an invoice that waits for review can be returned (migration 129).';
  END IF;
  -- Returned twice: the first reason stands, because the vendor may have read it.
  UPDATE public.vendor_invoices SET status = 'returned', decided_by = v_uid, decided_at = now(), return_reason = v_reason
   WHERE id = p_invoice_id AND status = 'submitted';
  RETURN jsonb_build_object('invoice_id', p_invoice_id, 'status', 'returned', 'already', v_status = 'returned');
END;
$fn$;

DO $grants$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.submit_vendor_invoice(uuid, uuid, uuid, text, text, text, text, integer, numeric, text, date, text, uuid, uuid)',
    'public.withdraw_vendor_invoice(uuid)',
    'public.accept_vendor_invoice(uuid, uuid, uuid, numeric)',
    'public.return_vendor_invoice(uuid, text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, service_role', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END
$grants$;

COMMENT ON FUNCTION public.submit_vendor_invoice(uuid, uuid, uuid, text, text, text, text, integer, numeric, text, date, text, uuid, uuid) IS
  'Migration 129. A vendor sends an invoice for work awarded to it, whatever became of the partnership or the project. Files the document and the invoice together.';
COMMENT ON FUNCTION public.withdraw_vendor_invoice(uuid) IS
  'Migration 129. The vendor takes back an invoice that still waits for review.';
COMMENT ON FUNCTION public.accept_vendor_invoice(uuid, uuid, uuid, numeric) IS
  'Migration 129. The paid lead agency accepts: one accepted ledger entry, in the caller''s name, and a pending milestone becomes invoiced. Calling it again changes nothing.';
COMMENT ON FUNCTION public.return_vendor_invoice(uuid, text) IS
  'Migration 129. The paid lead agency returns an invoice with a reason the vendor reads.';


-- ---------------------------------------------------------------------
-- 6. E. THE ACTIVITY FEED. 124's guard with one branch more, and the two lists.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vendor_emittable_event_types()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT ARRAY[
    'bid.submit',
    'bid.revise',
    'rfp.view',
    'invitation.accept',
    'invitation.decline',
    'nda.acknowledge',
    'status_update.post',
    -- Migration 129
    'invoice.submit',
    'invoice.withdraw'
  ]::text[];
$function$;

CREATE OR REPLACE FUNCTION public.vendor_visible_event_types()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT ARRAY[
    -- Vendor pool
    'vendor.invite',
    'vendor.invite_resend',
    -- RFP
    'rfp.broadcast',
    'rfp.magic_link_send',
    'rfp.deadline_set',
    'rfp.deadline_change',
    -- Bids, agency side
    'bid.shortlist',
    'bid.meeting_request',
    'bid.award',
    'bid.decline',
    'bid.feedback',
    -- Onboarding and delivery
    'onboarding.package_send',
    'onboarding.deploy',
    'msa.confirm',
    'status_update.resolve',
    -- Money
    'payment.mark_paid',
    -- Migration 129. No amount is in any of them.
    'invoice.accept',
    'invoice.return',
    'invoice.submit',
    'invoice.withdraw',
    -- Vendor side, where the lead agency is the counterparty
    'bid.submit',
    'bid.revise',
    'rfp.view',
    'invitation.accept',
    'invitation.decline',
    'nda.acknowledge',
    'status_update.post'
  ]::text[];
$function$;

CREATE OR REPLACE FUNCTION public.milestone_events_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- Every column known today. One added later is refused for a vendor until it is classified here.
  v_known CONSTANT text[] := ARRAY['id', 'org_id', 'vendor_org_id', 'partnership_id', 'actor_id', 'actor_email', 'actor_side',
                                   'event_type', 'subject_type', 'subject_id', 'payload', 'created_at'];
  v_off    text;
  v_scope  text;
  v_status text;
  v_keep   jsonb := '{}'::jsonb;
  v_part   jsonb;
BEGIN
  -- 118's trusted path: the service role, migrations, the SQL Editor. Untouched.
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- An agency's own row, written by a member of that agency. Untouched here; its policy checks it.
  IF NEW.actor_side = 'agency' AND coalesce(NEW.org_id IN (SELECT public.current_user_org_ids()), false) THEN
    RETURN NEW;
  END IF;

  -- Everything else is a vendor's.
  SELECT n.key INTO v_off
    FROM jsonb_each(to_jsonb(NEW) - v_known) n
   WHERE n.value <> 'null'::jsonb
   ORDER BY n.key
   LIMIT 1;
  IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
    v_off := 'created_at';
  END IF;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'A vendor cannot set milestone_events.%.', v_off
      USING ERRCODE = '42501', DETAIL = 'created_at is the default, and only the known columns may be set (migration 124, ruling 29).';
  END IF;

  IF NEW.actor_side IS DISTINCT FROM 'vendor'
     OR auth.uid() IS NULL OR NEW.actor_id IS DISTINCT FROM auth.uid() OR NEW.actor_email IS NOT NULL
     OR NOT coalesce(NEW.vendor_org_id IN (SELECT public.current_user_org_ids()), false) THEN
    RAISE EXCEPTION 'An activity entry must be in your own name.'
      USING ERRCODE = '42501', DETAIL = 'actor_side is vendor, actor_id is the signed-in user, actor_email is NULL and vendor_org_id is one of their organizations (migration 124).';
  END IF;

  IF NEW.event_type IN ('invitation.accept', 'invitation.decline') THEN
    -- Ruling 31. The partnership is the subject, and it must already say what the entry says.
    SELECT p.status INTO v_status
      FROM public.partnerships p
     WHERE p.id = NEW.partnership_id
       AND p.lead_org_id = NEW.org_id
       AND p.vendor_org_id = NEW.vendor_org_id;
    IF NOT FOUND OR NEW.subject_type IS DISTINCT FROM 'partnership' OR NEW.subject_id IS DISTINCT FROM NEW.partnership_id
       OR v_status IS DISTINCT FROM (CASE NEW.event_type WHEN 'invitation.accept' THEN 'active' ELSE 'terminated' END) THEN
      RAISE EXCEPTION 'That invitation entry does not match your partnership.'
        USING ERRCODE = '42501', DETAIL = 'The subject is the vendor''s own partnership with org_id, active after an accept and terminated after a decline (migration 124, ruling 31).';
    END IF;
    NEW.payload := '{}'::jsonb;

  ELSIF NEW.event_type IN ('rfp.view', 'nda.acknowledge') THEN
    -- The inbox row is the caller's by organization, or by email (the 079 test).
    SELECT i.scope_item_name INTO v_scope
      FROM public.partner_rfp_inbox i
     WHERE NEW.subject_type = 'rfp_inbox'
       AND i.id = NEW.subject_id
       AND i.lead_org_id = NEW.org_id
       AND (i.vendor_org_id IN (SELECT public.current_user_org_ids())
            OR EXISTS (SELECT 1 FROM public.profiles pr
                        WHERE pr.id = auth.uid() AND lower(btrim(pr.email)) = lower(btrim(i.recipient_email))));
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That entry must be about an RFP sent to you.'
        USING ERRCODE = '42501', DETAIL = 'The subject is a partner_rfp_inbox row of org_id that is the caller''s (migration 124, ruling 29).';
    END IF;
    NEW.payload := jsonb_build_object('scope_item_name', nullif(btrim(v_scope), ''));

  ELSIF NEW.event_type IN ('bid.submit', 'bid.revise') THEN
    SELECT i.scope_item_name INTO v_scope
      FROM public.partner_rfp_responses b
      LEFT JOIN public.partner_rfp_inbox i ON i.id = b.inbox_item_id
     WHERE NEW.subject_type = 'bid'
       AND b.id = NEW.subject_id
       AND b.lead_org_id = NEW.org_id
       AND b.vendor_org_id = NEW.vendor_org_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That entry must be about your own bid.'
        USING ERRCODE = '42501', DETAIL = 'The subject is a partner_rfp_responses row of org_id and vendor_org_id (migration 124, ruling 29).';
    END IF;
    NEW.payload := jsonb_build_object('scope_item_name', nullif(btrim(v_scope), ''));

  ELSIF NEW.event_type = 'status_update.post' THEN
    -- A vendor cannot read public.projects (126), so the owner comes from vendor_awarded_projects().
    IF NEW.subject_type IS DISTINCT FROM 'project'
       OR NOT EXISTS (SELECT 1 FROM public.project_assignments pa
                        JOIN public.partnerships p ON p.id = pa.partnership_id
                       WHERE pa.project_id = NEW.subject_id AND pa.partnership_id = NEW.partnership_id
                         AND pa.status IN ('awarded', 'completed')
                         AND p.lead_org_id = NEW.org_id AND p.vendor_org_id = NEW.vendor_org_id)
       OR NOT EXISTS (SELECT 1 FROM public.vendor_awarded_projects(ARRAY[NEW.subject_id]) v
                       WHERE (v ->> 'org_id')::uuid = NEW.org_id) THEN
      RAISE EXCEPTION 'That entry must be about a project awarded to you.'
        USING ERRCODE = '42501', DETAIL = 'The subject is a project of org_id, awarded to partnership_id (migration 124, ruling 29).';
    END IF;
    v_part := NEW.payload -> 'completion_pct';
    IF v_part IS NOT NULL AND v_part <> 'null'::jsonb THEN
      -- CASE, because the cast must not be tried on a value that is not a number.
      IF NOT (CASE WHEN jsonb_typeof(v_part) = 'number' THEN (v_part #>> '{}')::numeric BETWEEN 0 AND 100 ELSE false END) THEN
        RAISE EXCEPTION 'Completion must be a number from 0 to 100.'
          USING ERRCODE = '42501', DETAIL = 'milestone_events.payload.completion_pct (migration 124, ruling 30).';
      END IF;
      v_keep := v_keep || jsonb_build_object('completion_pct', v_part);
    END IF;
    v_part := NEW.payload -> 'status';
    IF v_part IS NOT NULL AND v_part <> 'null'::jsonb THEN
      -- A code such as on_track. No sentence reaches the agency's feed this way.
      IF jsonb_typeof(v_part) <> 'string' OR (v_part #>> '{}') !~ '^[a-z_]{1,40}$' THEN
        RAISE EXCEPTION 'That is not a status.'
          USING ERRCODE = '42501', DETAIL = 'milestone_events.payload.status is a lower case code (migration 124, ruling 30).';
      END IF;
      v_keep := v_keep || jsonb_build_object('status', v_part);
    END IF;
    NEW.payload := v_keep;

  ELSIF NEW.event_type IN ('invoice.submit', 'invoice.withdraw') THEN
    -- Migration 129. The project is the subject, and an invoice of the caller's must already say it. The
    -- invoice itself was checked by submit_vendor_invoice(). No amount, number or note is carried.
    IF NEW.subject_type IS DISTINCT FROM 'project'
       OR NOT EXISTS (SELECT 1 FROM public.vendor_invoices vi
                        JOIN public.partnerships p ON p.id = vi.partnership_id
                       WHERE vi.project_id = NEW.subject_id AND vi.partnership_id = NEW.partnership_id
                         AND p.lead_org_id = NEW.org_id AND p.vendor_org_id = NEW.vendor_org_id
                         AND (CASE NEW.event_type WHEN 'invoice.submit' THEN vi.submitted_by = auth.uid()
                                                  ELSE vi.status = 'withdrawn' END)) THEN
      RAISE EXCEPTION 'That entry must be about an invoice of yours.'
        USING ERRCODE = '42501', DETAIL = 'The subject is a project of org_id with an invoice of partnership_id (migration 129).';
    END IF;
    NEW.payload := '{}'::jsonb;

  ELSE
    RAISE EXCEPTION 'A vendor cannot write that activity entry.'
      USING ERRCODE = '42501', DETAIL = format('Event type %s is not one a vendor may write (migration 124, ruling 29).', coalesce(NEW.event_type, 'NULL'));
  END IF;

  RETURN NEW;
END;
$function$;


-- ---------------------------------------------------------------------
-- 7. F. THE NOTIFICATION TYPES.
-- ---------------------------------------------------------------------
ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type = ANY (ARRAY['partnership_invitation'::text, 'partnership_accepted'::text, 'project_assignment'::text, 'project_accepted'::text,
    'project_declined'::text, 'new_message'::text, 'document_uploaded'::text, 'project_awarded'::text, 'partnership_declined'::text,
    'onboarding_deployed'::text, 'bid_submitted'::text, 'rfp_closed'::text, 'rfp_not_selected'::text,
    'invoice_submitted'::text, 'invoice_accepted'::text, 'invoice_returned'::text]));


-- ---------------------------------------------------------------------
-- 8. POST-CHECK AND RESULT. Any shortfall aborts the file: nothing is committed.
-- ---------------------------------------------------------------------
DO $post$
DECLARE
  v_before  bigint := current_setting('ligament.m129_policies', true)::bigint;
  v_present boolean := current_setting('ligament.m129_present', true) = '1';
  v_after   bigint;
  v_want    bigint;
BEGIN
  v_want := v_before + CASE WHEN v_present THEN 0 ELSE 5 END;
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  IF v_after IS DISTINCT FROM v_want THEN
    RAISE EXCEPTION '129 stopped: % public policies, expected %. Nothing was committed.', v_after, v_want USING ERRCODE = 'LG129';
  END IF;

  IF (SELECT string_agg(policyname || ':' || cmd, ',' ORDER BY policyname COLLATE "C") FROM pg_policies
       WHERE schemaname = 'public' AND tablename IN ('vendor_invoices', 'vendor_invoice_readings') AND roles = ARRAY['authenticated']::name[])
       IS DISTINCT FROM 'vendor_invoice_readings_agency_insert:INSERT,vendor_invoice_readings_agency_select:SELECT,vendor_invoice_readings_agency_update:UPDATE,vendor_invoices_agency_select:SELECT,vendor_invoices_vendor_select:SELECT'
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('vendor_invoices', 'vendor_invoice_readings')) <> 5
     OR (SELECT count(*) FROM pg_class WHERE relrowsecurity AND oid IN ('public.vendor_invoices'::regclass, 'public.vendor_invoice_readings'::regclass)) <> 2 THEN
    RAISE EXCEPTION '129 stopped: a policy is missing or extra, or row level security is off. Nothing was committed.' USING ERRCODE = 'LG129';
  END IF;

  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
        AND p.proname IN ('submit_vendor_invoice', 'withdraw_vendor_invoice', 'accept_vendor_invoice', 'return_vendor_invoice')
        AND array_to_string(p.proconfig, ',') = 'search_path=public, pg_temp'
        AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')) <> 4
     OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND NOT p.prosecdef
        AND p.proname IN ('vendor_invoices_guard', 'vendor_invoice_readings_guard', 'ledger_entries_vendor_document_guard', 'source_documents_guard', 'milestone_events_write_guard')
        AND array_to_string(p.proconfig, ',') = 'search_path=public, pg_temp'
        AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')) <> 5 THEN
    RAISE EXCEPTION '129 stopped: a function is open to the wrong role or its search_path is not pinned. Nothing was committed.' USING ERRCODE = 'LG129';
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p WHERE has_table_privilege('authenticated', 'public.vendor_invoices', p))
     OR has_table_privilege('authenticated', 'public.vendor_invoice_readings', 'DELETE')
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p, unnest(ARRAY['public.vendor_invoices', 'public.vendor_invoice_readings']) t
                 WHERE has_table_privilege('anon', t, p))
     OR NOT has_table_privilege('authenticated', 'public.vendor_invoices', 'SELECT') THEN
    RAISE EXCEPTION '129 stopped: a table grant is not as this file wrote it. Nothing was committed.' USING ERRCODE = 'LG129';
  END IF;

  IF (SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgenabled::text = 'O'
       AND t.tgname IN ('vendor_invoices_guard', 'vendor_invoice_readings_guard', 'ledger_entries_vendor_document_guard')) <> 3
     OR NOT ('invoice.submit' = ANY (public.vendor_emittable_event_types())) OR NOT ('invoice.accept' = ANY (public.vendor_visible_event_types())) THEN
    RAISE EXCEPTION '129 stopped: a trigger is off or an event list is not as written. Nothing was committed.' USING ERRCODE = 'LG129';
  END IF;

  RAISE NOTICE '129 %: vendor invoices and their readings; public policies % before, % after.',
    CASE WHEN v_present THEN 'already applied' ELSE 'APPLIED' END, v_before, v_after;
END
$post$;
-- <<< 129 BODY END
$m129$;

  v_me name := current_user;
  v_u uuid[]; v_ua uuid; v_ub uuid; v_uv uuid; v_uw uuid; v_un uuid;

  -- THE CALLS. project, partnership, document, organization in the path, amount, milestone, corrected invoice.
  q_sub CONSTANT text := $q$SELECT public.submit_vendor_invoice('%1$s', '%2$s', '%3$s', 'invoice.pdf', 'budget/%4$s/%1$s/%3$s/' || repeat('a', 64) || '.pdf', repeat('a', 64), 'application/pdf', 1000, %5$s, 'LG129-1', DATE '2026-12-01', 'LG129 note', %6$s, %7$s)$q$;
  q_ok   CONSTANT text := format(q_sub, '{31}', '{21}', '{52}', '{A}', '100', 'NULL', 'NULL');
  q_acc  CONSTANT text := $q$SELECT public.accept_vendor_invoice('{91}', '%s', %s, %s)$q$;
  q_yes  CONSTANT text := format(q_acc, '{71}', 'NULL', '100');
  q_ret  CONSTANT text := $q$SELECT public.return_vendor_invoice('{91}', 'LG129 wrong number')$q$;
  q_wd   CONSTANT text := $q$SELECT public.withdraw_vendor_invoice('{91}')$q$;
  q_ev   CONSTANT text := $q$INSERT INTO public.milestone_events (id, org_id, vendor_org_id, partnership_id, actor_id, actor_side, event_type, subject_type, subject_id, payload) VALUES ('{99}', '{A}', '{V}', '{21}', '%s', '%s', '%s', 'project', '{31}', '%s')$q$;
  q_doc  CONSTANT text := $q$INSERT INTO public.source_documents (id, project_id, partnership_id, uploader_side, file_name, blob_path) VALUES ('{%1$s}', '{31}', %2$s, '%3$s', 'LG129.pdf', 'budget/{A}/{31}/{%1$s}/' || repeat('b', 64) || '.pdf')$q$;
  q_led  CONSTANT text := $q$INSERT INTO public.ledger_entries (id, project_id, source_document_id, category_id, original_category_id, amount) VALUES ('{98}', '{31}', '{%s}', '{71}', '{71}', 100)$q$;
  q_rd   CONSTANT text := $q$INSERT INTO public.vendor_invoice_readings (invoice_id) VALUES ('{91}')$q$;

  -- THE SETUPS, with the owner's rights. 91 is V's invoice for 100 on 31, for milestone 61, document 51.
  s_inv  CONSTANT text := format(q_doc, '51', '''{21}''', 'vendor') || $q$; INSERT INTO public.vendor_invoices (id, project_id, partnership_id, document_id, milestone_id, amount, invoice_number, invoice_date, content_sha256, content_type, byte_size, submitted_by)
     VALUES ('{91}', '{31}', '{21}', '{51}', '{61}', 100, 'LG129-0', DATE '2026-12-01', repeat('b', 64), 'application/pdf', 1000, '{UV}'); $q$;
  s_ua   CONSTANT text := $q$SELECT set_config('request.jwt.claims', '{"sub":"{UA}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '{UA}', true); $q$;
  s_uv   CONSTANT text := $q$SELECT set_config('request.jwt.claims', '{"sub":"{UV}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '{UV}', true); $q$;
  s_acc  CONSTANT text := s_inv || s_ua || q_yes || ';';
  s_ret  CONSTANT text := s_inv || s_ua || q_ret || ';';
  s_wd   CONSTANT text := s_inv || s_uv || q_wd || ';';
  s_read CONSTANT text := s_inv || $q$INSERT INTO public.vendor_invoice_readings (invoice_id, state, amount) VALUES ('{91}', 'read', 100)$q$;
  s_gone CONSTANT text := $q$UPDATE public.partnerships SET status = '%s' WHERE id = '{21}'; $q$;
  s_proj CONSTANT text := $q$UPDATE public.projects SET status = '%s' WHERE id = '{31}'; $q$;
  -- C is not paid; V is awarded on its project 36.
  s_c    CONSTANT text := $q$INSERT INTO public.source_documents (id, project_id, partnership_id, uploader_side, file_name, blob_path) VALUES ('{51}', '{36}', '{25}', 'vendor', 'LG129.pdf', 'budget/{C}/{36}/{51}/' || repeat('b', 64) || '.pdf');
     INSERT INTO public.vendor_invoices (id, project_id, partnership_id, document_id, amount, invoice_number, invoice_date, content_sha256, content_type, byte_size, submitted_by)
     VALUES ('{91}', '{36}', '{25}', '{51}', 100, 'LG129-0', DATE '2026-12-01', repeat('b', 64), 'application/pdf', 1000, '{UV}'); $q$;

  -- THE READS.
  q_new  CONSTANT text := $q$SELECT coalesce((SELECT vi.status || ' ' || vi.amount || ' ' || right(vi.partnership_id::text, 2) || ' ' || coalesce(right(vi.milestone_id::text, 2), '-') || ' ' || coalesce(right(vi.corrects_invoice_id::text, 2), '-') || ' ' || (vi.submitted_by IN ('{UV}', '{UW}')) || ' ' || sd.uploader_side FROM public.vendor_invoices vi JOIN public.source_documents sd ON sd.id = vi.document_id WHERE vi.document_id = '{52}'), 'NONE')$q$;
  q_st   CONSTANT text := $q$SELECT status || ' ' || coalesce(CASE decided_by WHEN '{UA}' THEN 'ua' WHEN '{UB}' THEN 'ub' ELSE decided_by::text END, 'nobody') || ' ' || coalesce(return_reason, '-') FROM public.vendor_invoices WHERE id = '{91}'$q$;
  q_le   CONSTANT text := $q$SELECT coalesce((SELECT le.review_state || ' ' || le.amount || ' ' || right(le.category_id::text, 2) || ' ' || coalesce(right(le.budget_line_id::text, 2), '-') || ' ' || (le.reviewed_by = '{UA}') || ' ' || (le.reviewed_at = now()) || ' ' || le.payee_name || ' ' || le.entry_date FROM public.ledger_entries le WHERE le.source_document_id = '{51}'), 'NONE')$q$;
  q_ln   CONSTANT text := $q$SELECT count(*)::text FROM public.ledger_entries WHERE project_id::text LIKE '12900000-%'$q$;
  q_ms   CONSTANT text := $q$SELECT string_agg(right(id::text, 2) || ' ' || status, ', ' ORDER BY id) FROM public.payment_milestones WHERE project_id = '{31}' AND partnership_id = '{21}'$q$;
  q_n    CONSTANT text := $q$SELECT count(*)::text FROM public.vendor_invoices WHERE id = '{91}'$q$;
  q_rn   CONSTANT text := $q$SELECT count(*)::text FROM public.vendor_invoice_readings WHERE invoice_id = '{91}'$q$;
  q_evr  CONSTANT text := $q$SELECT coalesce((SELECT event_type || ' ' || payload FROM public.milestone_events WHERE id = '{99}'), 'NO ROW')$q$;

  -- id, label, actor, setup (trusted), act (as the actor), sql, BEFORE, AFTER. With an act, sql is read by
  -- the owner afterwards; without one, sql runs as the actor. ' OR ' separates accepted values. Before 129 a
  -- setup that needs its table or function stops at the missing one: F:42P01 or F:42883.
  sc text[];
  v_n integer; v_i integer; v_phase integer; v_stage text; v_res text; v_cls text; v_exp text; v_sql text; v_k integer;
  r_cls text[];
  v_actor uuid; v_role text;

  -- Self-checks.
  c_tabs CONSTANT text[] := ARRAY['vendor_invoices', 'vendor_invoice_readings'];
  c_ways CONSTANT text[] := ARRAY['submit_vendor_invoice', 'withdraw_vendor_invoice', 'accept_vendor_invoice', 'return_vendor_invoice'];
  c_newf CONSTANT text[] := c_ways || ARRAY['vendor_invoices_guard', 'vendor_invoice_readings_guard', 'ledger_entries_vendor_document_guard'];
  c_repl CONSTANT text[] := ARRAY['source_documents_guard', 'milestone_events_write_guard', 'vendor_emittable_event_types', 'vendor_visible_event_types'];
  v_cnt_before bigint; v_cnt_after bigint; v_cnt_again bigint;
  v_pol_before text; v_pol_after text; v_acl_before text; v_acl_after text; v_code_before text; v_code_after text;
  v_rows_before text; v_rows_after text; v_con_before text; v_con_after text;
  c_pol CONSTANT text := $q$SELECT md5(coalesce(string_agg(tablename || '|' || policyname || '|' || cmd || '|' || array_to_string(roles, ',') || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''), E'\n' ORDER BY tablename, policyname), ''))
       FROM pg_policies WHERE schemaname = 'public' AND NOT (tablename = ANY ($1))$q$;
  c_acl CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(c.relname || ':' || coalesce(c.relacl::text, ''), E'\n' ORDER BY c.relname) FROM pg_class c
         WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p', 'f') AND NOT (c.relname::text = ANY ($1))), ''))
       || md5(coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, ''), E'\n' ORDER BY p.oid::regprocedure::text) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace AND NOT (p.proname::text = ANY ($2))), ''))$q$;
  c_code CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || p.prosecdef::text || ':' || p.prosrc, E'\n' ORDER BY p.oid::regprocedure::text) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace AND NOT (p.proname::text = ANY ($1))), ''))
       || md5(coalesce((SELECT string_agg(pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text, E'\n' ORDER BY t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal AND NOT (t.tgname::text = ANY ($1))), ''))$q$;
  c_con CONSTANT text := $q$SELECT md5(string_agg(c.conrelid::regclass::text || '|' || c.conname || '|' || pg_get_constraintdef(c.oid), E'\n' ORDER BY c.conrelid::regclass::text, c.conname))
       FROM pg_constraint c WHERE c.connamespace = 'public'::regnamespace AND c.conname <> 'notifications_type_check'
        AND NOT EXISTS (SELECT 1 FROM pg_class k WHERE k.oid = c.conrelid AND k.relname::text = ANY ($1))$q$;
  c_rows CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.source_documents x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.ledger_entries x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.payment_milestones x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.project_assignments x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.notifications x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.milestone_events x), ''))$q$;

  -- Report.
  v_state text; v_msg text; v_detail text; v_hint text; v_ctx text;
  v_pass integer := 0; v_fail integer := 0; v_ran integer := 0;
  v_lines text := ''; v_ba text := ''; v_st text; v_note text; v_head text;
  s_id text[]; s_ok boolean[]; s_note text[];
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  IF to_regclass('public.vendor_invoices') IS NOT NULL THEN
    RAISE EXCEPTION E'129 IS ALREADY APPLIED. This test is for a database without it. Nothing was tested.' USING ERRCODE = 'LG129';
  END IF;

  ---------------------------------------------------------------------
  -- PEOPLE. Five profiles with different emails.
  ---------------------------------------------------------------------
  SELECT array_agg(x.id ORDER BY x.id) INTO v_u
    FROM (SELECT min(p.id::text)::uuid AS id FROM public.profiles p WHERE length(btrim(coalesce(p.email, ''))) > 0
           GROUP BY lower(btrim(p.email)) ORDER BY 1 LIMIT 5) AS x;
  IF coalesce(array_length(v_u, 1), 0) < 5 THEN
    RAISE EXCEPTION E'DO NOT APPLY 129.  NO SUBJECT: the test borrows five user profiles with an email and found %. Nothing was tested.', coalesce(array_length(v_u, 1), 0)
      USING ERRCODE = 'LG129';
  END IF;
  v_ua := v_u[1]; v_ub := v_u[2]; v_uv := v_u[3]; v_uw := v_u[4]; v_un := v_u[5];

  ---------------------------------------------------------------------
  -- THROWAWAY ROWS. Ids are 12900000-0000-4000-8000-0000000000nn.
  -- 11 A, 12 B: paid agencies. 15 C: an unpaid agency. 13 V, 14 W: vendors.
  -- 21 A-V, 22 A-W, 23 B-V, 25 C-V: active. 24 B-W: removed.
  ---------------------------------------------------------------------
  INSERT INTO public.organizations (id, name, is_lead_agency, is_vendor, is_paid)
  SELECT ('12900000-0000-4000-8000-0000000000' || w.n)::uuid, 'LG129', w.n IN ('11', '12', '15'), w.n IN ('13', '14'), w.n IN ('11', '12')
    FROM unnest(ARRAY['11', '12', '13', '14', '15']) AS w(n);
  INSERT INTO public.org_members (org_id, user_id, role)
  SELECT ('12900000-0000-4000-8000-0000000000' || w.n)::uuid, w.u, 'owner'
    FROM (VALUES ('11', v_ua), ('11', v_ub), ('12', v_ub), ('13', v_uv), ('14', v_uw), ('15', v_un)) AS w(n, u);
  -- Real people may belong to real organizations too. The one they work as decides what a paid agency may do.
  UPDATE public.profiles SET is_admin = false,
         active_org_id = ('12900000-0000-4000-8000-0000000000' || CASE id WHEN v_ua THEN '11' WHEN v_ub THEN '12' WHEN v_uv THEN '13' WHEN v_uw THEN '14' ELSE '15' END)::uuid
   WHERE id = ANY (v_u);
  INSERT INTO public.partnerships (id, lead_org_id, vendor_org_id, status, partner_email, accepted_at)
  SELECT ('12900000-0000-4000-8000-0000000000' || w.n)::uuid, ('12900000-0000-4000-8000-0000000000' || w.l)::uuid,
         ('12900000-0000-4000-8000-0000000000' || w.v)::uuid, w.s, 'lg129-' || w.n || '@example.invalid', now()
    FROM (VALUES ('21', '11', '13', 'active'), ('22', '11', '14', 'active'), ('23', '12', '13', 'active'), ('24', '12', '14', 'removed'), ('25', '15', '13', 'active')) AS w(n, l, v, s);
  -- 31: A's, V awarded and W only invited. 32: A's, W awarded. 33: B's, V awarded, W awarded then removed.
  -- 34: A's, V completed after an award. 35: A's, V completed with no award. 36: C's, V awarded.
  INSERT INTO public.projects (id, org_id, name, status)
  SELECT ('12900000-0000-4000-8000-0000000000' || w.n)::uuid, ('12900000-0000-4000-8000-0000000000' || w.o)::uuid, 'LG129', 'active'
    FROM (VALUES ('31', '11'), ('32', '11'), ('33', '12'), ('34', '11'), ('35', '11'), ('36', '15')) AS w(n, o);
  INSERT INTO public.project_assignments (id, project_id, partnership_id, status, awarded_at)
  SELECT ('12900000-0000-4000-8000-0000000000' || w.n)::uuid, ('12900000-0000-4000-8000-0000000000' || w.p)::uuid,
         ('12900000-0000-4000-8000-0000000000' || w.s)::uuid, w.st, CASE WHEN w.aw THEN now() END
    FROM (VALUES ('41', '31', '21', 'awarded', true), ('42', '31', '22', 'invited', false), ('43', '32', '22', 'awarded', true),
                 ('44', '33', '23', 'awarded', true), ('45', '34', '21', 'completed', true), ('46', '35', '21', 'completed', false),
                 ('47', '33', '24', 'awarded', true), ('48', '36', '25', 'awarded', true)) AS w(n, p, s, st, aw);
  -- 61: V's, pending. 62: V's, paid. 63: W's on the same project. 65: V's, on B's project.
  INSERT INTO public.payment_milestones (id, project_id, partnership_id, title, amount, status, paid_at)
  SELECT ('12900000-0000-4000-8000-0000000000' || w.n)::uuid, ('12900000-0000-4000-8000-0000000000' || w.p)::uuid,
         ('12900000-0000-4000-8000-0000000000' || w.s)::uuid, 'LG129', 100, w.st, CASE w.st WHEN 'paid' THEN now() END
    FROM (VALUES ('61', '31', '21', 'pending'), ('62', '31', '21', 'paid'), ('63', '31', '22', 'pending'), ('65', '33', '23', 'pending')) AS w(n, p, s, st);
  -- 71, 72: live. 73: archived. 74: another project's. 75: merged into 71.
  INSERT INTO public.budget_project_categories (id, project_id, name, fee_or_cost, archived_at)
  SELECT ('12900000-0000-4000-8000-0000000000' || w.n)::uuid, ('12900000-0000-4000-8000-0000000000' || w.p)::uuid, 'LG129 ' || w.n, 'cost', CASE w.n WHEN '73' THEN now() END
    FROM (VALUES ('71', '31'), ('72', '31'), ('73', '31'), ('74', '32'), ('75', '31'), ('76', '36')) AS w(n, p);
  INSERT INTO public.budget_category_merges (project_id, from_category_id, into_category_id)
  VALUES ('12900000-0000-4000-8000-000000000031', '12900000-0000-4000-8000-000000000075', '12900000-0000-4000-8000-000000000071');
  -- 81: of 71. 82: of 72. 83: of 71, archived.
  INSERT INTO public.budget_lines (id, project_id, category_id, name, estimate, archived_at)
  SELECT ('12900000-0000-4000-8000-0000000000' || w.n)::uuid, '12900000-0000-4000-8000-000000000031', ('12900000-0000-4000-8000-0000000000' || w.c)::uuid, 'LG129', 500, CASE w.n WHEN '83' THEN now() END
    FROM (VALUES ('81', '71'), ('82', '72'), ('83', '71')) AS w(n, c);

  ---------------------------------------------------------------------
  -- THE SCENARIOS.
  ---------------------------------------------------------------------
  sc := ARRAY[
    -- A. Sending.
    ARRAY['A1',  'vendor sends an invoice for awarded work', 'uv', '', q_ok, q_new, 'E:42883', 'OK:submitted 100.00 21 - - true vendor'],
    ARRAY['A2',  'nothing is in the ledger', 'uv', '', q_ok, q_ln, 'E:42883', 'OK:0'],
    ARRAY['A3',  'for a milestone', 'uv', '', format(q_sub, '{31}', '{21}', '{52}', '{A}', '100', '''{61}''', 'NULL'), q_new, 'E:42883', 'OK:submitted 100.00 21 61 - true vendor'],
    ARRAY['A4',  'the milestone does not move yet', 'uv', '', format(q_sub, '{31}', '{21}', '{52}', '{A}', '100', '''{61}''', 'NULL'), q_ms, 'E:42883', 'OK:61 pending, 62 paid'],
    ARRAY['A5',  'while the partnership is suspended', 'uv', format(s_gone, 'suspended'), q_ok, q_new, 'E:42883', 'OK:submitted 100.00 21 - - true vendor'],
    ARRAY['A6',  'after the relationship ended', 'uv', format(s_gone, 'terminated'), q_ok, q_new, 'E:42883', 'OK:submitted 100.00 21 - - true vendor'],
    ARRAY['A7',  'after the relationship was removed', 'uw', '', format(q_sub, '{33}', '{24}', '{52}', '{B}', '100', 'NULL', 'NULL'), q_new, 'E:42883', 'OK:submitted 100.00 24 - - true vendor'],
    ARRAY['A8',  'work completed after an award', 'uv', '', format(q_sub, '{34}', '{21}', '{52}', '{A}', '100', 'NULL', 'NULL'), q_new, 'E:42883', 'OK:submitted 100.00 21 - - true vendor'],
    ARRAY['A9',  'a cancelled project', 'uv', format(s_proj, 'cancelled'), q_ok, q_new, 'E:42883', 'OK:submitted 100.00 21 - - true vendor'],
    ARRAY['A10', 'a completed project', 'uv', format(s_proj, 'completed'), q_ok, q_new, 'E:42883', 'OK:submitted 100.00 21 - - true vendor'],
    ARRAY['A11', 'an agency that is not paid still gets it', 'uv', '', format(q_sub, '{36}', '{25}', '{52}', '{C}', '100', 'NULL', 'NULL'), q_new, 'E:42883', 'OK:submitted 100.00 25 - - true vendor'],
    ARRAY['A12', 'work completed, never awarded', 'uv', '', format(q_sub, '{35}', '{21}', '{52}', '{A}', '100', 'NULL', 'NULL'), q_new, 'E:42883', 'E:42501'],
    ARRAY['A13', 'work it is only invited to', 'uw', '', format(q_sub, '{31}', '{22}', '{52}', '{A}', '100', 'NULL', 'NULL'), q_new, 'E:42883', 'E:42501'],
    ARRAY['A14', 'another vendor''s partnership', 'uw', '', q_ok, q_new, 'E:42883', 'E:42501'],
    ARRAY['A15', 'its partnership with another agency', 'uv', '', format(q_sub, '{31}', '{23}', '{52}', '{A}', '100', 'NULL', 'NULL'), q_new, 'E:42883', 'E:42501'],
    ARRAY['A16', 'a project awarded to another vendor', 'uv', '', format(q_sub, '{32}', '{21}', '{52}', '{A}', '100', 'NULL', 'NULL'), q_new, 'E:42883', 'E:42501'],
    ARRAY['A17', 'a project that does not exist: the same answer', 'uv', '', format(q_sub, '{30}', '{21}', '{52}', '{A}', '100', 'NULL', 'NULL'), q_new, 'E:42883', 'E:42501'],
    ARRAY['A18', 'another vendor''s milestone', 'uv', '', format(q_sub, '{31}', '{21}', '{52}', '{A}', '100', '''{63}''', 'NULL'), q_new, 'E:42883', 'E:42501'],
    ARRAY['A19', 'its own milestone on another project', 'uv', '', format(q_sub, '{31}', '{21}', '{52}', '{A}', '100', '''{65}''', 'NULL'), q_new, 'E:42883', 'E:42501'],
    ARRAY['A20', 'the agency sends one for the vendor', 'ua', '', q_ok, q_new, 'E:42883', 'E:42501'],
    ARRAY['A21', 'not signed in', 'anon', '', q_ok, q_new, 'E:42883', 'E:42501'],
    ARRAY['A22', 'the server without a person', 'svc', '', q_ok, q_new, 'E:42883', 'E:42501'],
    ARRAY['A23', 'an amount of zero', 'uv', '', format(q_sub, '{31}', '{21}', '{52}', '{A}', '0', 'NULL', 'NULL'), q_new, 'E:42883', 'E:22023'],
    ARRAY['A24', 'a negative amount', 'uv', '', format(q_sub, '{31}', '{21}', '{52}', '{A}', '-5', 'NULL', 'NULL'), q_new, 'E:42883', 'E:22023'],
    ARRAY['A25', 'three decimals', 'uv', '', format(q_sub, '{31}', '{21}', '{52}', '{A}', '1.005', 'NULL', 'NULL'), q_new, 'E:42883', 'E:22023'],
    ARRAY['A26', 'an amount that is not a number', 'uv', '', format(q_sub, '{31}', '{21}', '{52}', '{A}', '''NaN''', 'NULL', 'NULL'), q_new, 'E:42883', 'E:22023'],
    ARRAY['A27', 'no amount', 'uv', '', format(q_sub, '{31}', '{21}', '{52}', '{A}', 'NULL', 'NULL', 'NULL'), q_new, 'E:42883', 'E:22004'],
    ARRAY['A28', 'an empty invoice number', 'uv', '', replace(q_ok, 'LG129-1', ' '), q_new, 'E:42883', 'E:22023'],
    ARRAY['A29', 'a date in 1999', 'uv', '', replace(q_ok, '2026-12-01', '1999-12-31'), q_new, 'E:42883', 'E:22023'],
    ARRAY['A30', 'a file in another agency''s folder', 'uv', '', format(q_sub, '{31}', '{21}', '{52}', '{B}', '100', 'NULL', 'NULL'), q_new, 'E:42883', 'E:22023'],
    ARRAY['A31', 'a file in another project''s folder', 'uv', '', replace(q_ok, '{A}/{31}/', '{A}/{32}/'), q_new, 'E:42883', 'E:22023'],
    ARRAY['A32', 'a file in another document''s folder', 'uv', '', replace(q_ok, '/{52}/', '/{53}/'), q_new, 'E:42883', 'E:22023'],
    ARRAY['A33', 'a path that is not the file''s own', 'uv', '', replace(q_ok, $q$repeat('a', 64), 'app$q$, $q$repeat('c', 64), 'app$q$), q_new, 'E:42883', 'E:22023'],
    ARRAY['A34', 'a file type that is not allowed', 'uv', '', replace(q_ok, 'application/pdf', 'text/html'), q_new, 'E:42883', 'E:22023'],
    ARRAY['A35', 'a file that is too large', 'uv', '', replace(q_ok, ' 1000,', ' 4194305,'), q_new, 'E:42883', 'E:22023'],
    ARRAY['A36', 'a document id that is taken: the same answer', 'uv', format(q_doc, '52', 'NULL', 'agency'), q_ok, $q$SELECT uploader_side FROM public.source_documents WHERE id = '{52}'$q$, 'E:42883', 'E:42501'],
    ARRAY['A37', 'the fifty-first waiting invoice', 'uv', $q$INSERT INTO public.source_documents (id, project_id, partnership_id, uploader_side, file_name, blob_path) SELECT u, '{31}', '{21}', 'vendor', 'LG129.pdf', 'budget/{A}/{31}/' || u || '/' || repeat('b', 64) || '.pdf' FROM (SELECT ('12900000-0000-4000-8000-0000000001' || lpad(g::text, 2, '0'))::uuid u FROM generate_series(1, 50) g) x;
       INSERT INTO public.vendor_invoices (project_id, partnership_id, document_id, amount, invoice_number, invoice_date, content_sha256, content_type, byte_size) SELECT '{31}', '{21}', id, 1, 'LG129', DATE '2026-12-01', repeat('b', 64), 'application/pdf', 1 FROM public.source_documents WHERE id::text LIKE '12900000-0000-4000-8000-0000000001%'$q$, q_ok, q_new, 'F:42P01', 'E:54000'],
    -- B. Who reads, who writes.
    ARRAY['B1',  'vendor writes an invoice row directly', 'uv', '', $q$INSERT INTO public.vendor_invoices (project_id) VALUES ('{31}')$q$, q_n, 'E:42P01', 'E:42501'],
    ARRAY['B2',  'vendor accepts its own row directly', 'uv', s_inv, $q$UPDATE public.vendor_invoices SET status = 'accepted'$q$, q_n, 'F:42P01', 'E:42501'],
    ARRAY['B3',  'vendor deletes it directly', 'uv', s_inv, $q$DELETE FROM public.vendor_invoices$q$, q_n, 'F:42P01', 'E:42501'],
    ARRAY['B4',  'the agency changes the amount directly', 'ua', s_inv, $q$UPDATE public.vendor_invoices SET amount = 1$q$, q_n, 'F:42P01', 'E:42501'],
    ARRAY['B5',  'the server changes the amount', 'svc', s_inv, $q$UPDATE public.vendor_invoices SET amount = 1 WHERE id = '{91}'$q$, q_n, 'F:42P01', 'E:42501'],
    ARRAY['B6',  'the server accepts, with no person', 'svc', s_inv, $q$UPDATE public.vendor_invoices SET status = 'accepted', decided_at = now() WHERE id = '{91}'$q$, q_n, 'F:42P01', 'E:42501'],
    ARRAY['B7',  'the vendor reads its invoice', 'uv', s_inv, '', q_n, 'F:42P01', 'OK:1'],
    ARRAY['B8',  'and after the relationship was removed', 'uv', s_inv || format(s_gone, 'removed'), '', q_n, 'F:42P01', 'OK:1'],
    ARRAY['B9',  'and its file''s row then too', 'uv', s_inv || format(s_gone, 'removed'), '', $q$SELECT count(*)::text FROM public.source_documents WHERE id = '{51}'$q$, 'F:42P01', 'OK:1'],
    ARRAY['B10', 'another vendor on the same project reads neither', 'uw', s_inv, '', $q$SELECT (SELECT count(*) FROM public.vendor_invoices WHERE id = '{91}') || ' ' || (SELECT count(*) FROM public.source_documents WHERE id = '{51}')$q$, 'F:42P01', 'OK:0 0'],
    ARRAY['B11', 'the agency reads it', 'ua', s_inv, '', q_n, 'F:42P01', 'OK:1'],
    ARRAY['B12', 'a member of the agency working as another', 'ub', s_inv, '', q_n, 'F:42P01', 'OK:1'],
    ARRAY['B13', 'another agency', 'un', s_inv, '', q_n, 'F:42P01', 'OK:0'],
    ARRAY['B14', 'a member of an agency that is not paid reads its own', 'un', s_c, '', q_n, 'F:42P01', 'OK:1'],
    ARRAY['B15', 'not signed in', 'anon', s_inv, '', q_n, 'F:42P01', 'E:42501'],
    ARRAY['B16', 'the vendor reads no ledger, category, line or ingest', 'uv', s_acc, '', $q$SELECT (SELECT count(*) FROM public.ledger_entries WHERE project_id = '{31}') || ' ' || (SELECT count(*) FROM public.budget_project_categories WHERE project_id = '{31}') || ' ' || (SELECT count(*) FROM public.budget_lines WHERE project_id = '{31}') || ' ' || (SELECT count(*) FROM public.budget_document_ingests WHERE project_id = '{31}')$q$, 'F:42P01', 'OK:0 0 0 0'],
    ARRAY['B17', 'the vendor files a document row directly', 'uv', '', format(q_doc, '53', '''{21}''', 'vendor'), q_ln, 'E:23514', 'E:23514'],
    ARRAY['B18', 'the agency asks for a reading', 'ua', s_inv, q_rd, q_rn, 'F:42P01', 'OK:1'],
    ARRAY['B19', 'the agency reads it', 'ua', s_read, '', q_rn, 'F:42P01', 'OK:1'],
    ARRAY['B20', 'the vendor does not', 'uv', s_read, '', q_rn, 'F:42P01', 'OK:0'],
    ARRAY['B21', 'the vendor writes one', 'uv', s_inv, q_rd, q_rn, 'F:42P01', 'E:42501'],
    ARRAY['B22', 'a member of A working as B writes one', 'ub', s_inv, q_rd, q_rn, 'F:42P01', 'E:42501'],
    ARRAY['B23', 'an agency that is not paid writes one', 'un', s_c, q_rd, q_rn, 'F:42P01', 'E:42501'],
    ARRAY['B24', 'a finished reading is not rewritten', 'ua', s_read, $q$UPDATE public.vendor_invoice_readings SET amount = 5 WHERE invoice_id = '{91}'$q$, q_rn, 'F:42P01', 'E:42501'],
    ARRAY['B25', 'nor deleted', 'ua', s_read, $q$DELETE FROM public.vendor_invoice_readings WHERE invoice_id = '{91}'$q$, q_rn, 'F:42P01', 'E:42501'],
    ARRAY['B26', 'a reading changes nothing in the claim or the ledger', 'ua', s_inv, q_rd || $q$; UPDATE public.vendor_invoice_readings SET state = 'read', amount = 999, category_id = '{71}' WHERE invoice_id = '{91}'$q$, $q$SELECT status || ' ' || amount || ' ' || (SELECT count(*) FROM public.ledger_entries WHERE project_id = '{31}') FROM public.vendor_invoices WHERE id = '{91}'$q$, 'F:42P01', 'OK:submitted 100.00 0'],
    -- C. Accepting.
    ARRAY['C1',  'the agency accepts: the invoice', 'ua', s_inv, q_yes, q_st, 'F:42P01', 'OK:accepted ua -'],
    ARRAY['C2',  'and its ledger entry, in that person''s name', 'ua', s_inv, q_yes, q_le, 'F:42P01', 'OK:accepted 100.00 71 - true true LG129 2026-12-01'],
    ARRAY['C3',  'accepting twice makes one entry', 'ua', s_inv, q_yes || ';' || q_yes, q_ln, 'F:42P01', 'OK:1'],
    ARRAY['C4',  'and the second call says so', 'ua', s_acc, '', $q$SELECT public.accept_vendor_invoice('{91}', '{71}', NULL, 100) ->> 'already'$q$, 'F:42P01', 'OK:true'],
    ARRAY['C5',  'a second call cannot change the category', 'ua', s_acc, format(q_acc, '{72}', 'NULL', '100'), q_le, 'F:42P01', 'OK:accepted 100.00 71 - true true LG129 2026-12-01'],
    ARRAY['C6',  'a pending milestone becomes invoiced', 'ua', s_inv, q_yes, q_ms, 'F:42P01', 'OK:61 invoiced, 62 paid'],
    ARRAY['C7',  'a milestone the agency marked paid stays paid', 'ua', s_inv || $q$UPDATE public.payment_milestones SET status = 'paid' WHERE id = '{61}'$q$, q_yes, q_ms, 'F:42P01', 'OK:61 paid, 62 paid'],
    ARRAY['C8',  'with a budget line', 'ua', s_inv, format(q_acc, '{71}', '''{81}''', '100'), q_le, 'F:42P01', 'OK:accepted 100.00 71 81 true true LG129 2026-12-01'],
    ARRAY['C9',  'another amount than the vendor''s', 'ua', s_inv, format(q_acc, '{71}', 'NULL', '99'), q_ln, 'F:42P01', 'E:22023'],
    ARRAY['C10', 'another project''s category', 'ua', s_inv, format(q_acc, '{74}', 'NULL', '100'), q_ln, 'F:42P01', 'E:22023'],
    ARRAY['C11', 'an archived category', 'ua', s_inv, format(q_acc, '{73}', 'NULL', '100'), q_ln, 'F:42P01', 'E:22023'],
    ARRAY['C12', 'a category merged into another', 'ua', s_inv, format(q_acc, '{75}', 'NULL', '100'), q_ln, 'F:42P01', 'E:22023'],
    ARRAY['C13', 'a line of another category', 'ua', s_inv, format(q_acc, '{71}', '''{82}''', '100'), q_ln, 'F:42P01', 'E:22023'],
    ARRAY['C14', 'an archived line', 'ua', s_inv, format(q_acc, '{71}', '''{83}''', '100'), q_ln, 'F:42P01', 'E:22023'],
    ARRAY['C15', 'the vendor accepts its own', 'uv', s_inv, q_yes, q_ln, 'F:42P01', 'E:42501'],
    ARRAY['C16', 'a member of A working as B', 'ub', s_inv, q_yes, q_ln, 'F:42P01', 'E:42501'],
    ARRAY['C17', 'an agency that is not paid', 'un', s_c, format(q_acc, '{76}', 'NULL', '100'), q_ln, 'F:42P01', 'E:42501'],
    ARRAY['C18', 'not signed in', 'anon', s_inv, q_yes, q_ln, 'F:42P01', 'E:42501'],
    ARRAY['C19', 'an invoice that does not exist: the same answer', 'ua', '', q_yes, q_ln, 'E:42883', 'E:42501'],
    ARRAY['C20', 'one that was withdrawn', 'ua', s_wd, q_yes, q_ln, 'F:42P01', 'E:55000'],
    ARRAY['C21', 'one that was returned', 'ua', s_ret, q_yes, q_ln, 'F:42P01', 'E:55000'],
    ARRAY['C22', 'on a cancelled project', 'ua', s_inv || format(s_proj, 'cancelled'), q_yes, q_ln, 'F:42P01', 'OK:1'],
    ARRAY['C23', 'after the relationship was removed', 'ua', s_inv || format(s_gone, 'removed'), q_yes, q_ln, 'F:42P01', 'OK:1'],
    ARRAY['C24', 'the agency enters a waiting invoice by hand', 'ua', s_inv, format(q_led, '51'), q_ln, 'F:42P01', 'E:42501'],
    ARRAY['C25', 'a returned one', 'ua', s_ret, format(q_led, '51'), q_ln, 'F:42P01', 'E:42501'],
    ARRAY['C26', 'an accepted one, a second time', 'ua', s_acc, format(q_led, '51'), q_ln, 'F:42P01', 'E:42501'],
    ARRAY['C27', 'voiding the entry: the invoice stays accepted', 'ua', s_acc, $q$UPDATE public.ledger_entries SET voided_at = now(), void_reason = 'LG129' WHERE source_document_id = '{51}'$q$, q_st, 'F:42P01', 'OK:accepted ua -'],
    ARRAY['C28', 'voided, then accepted again: still one entry', 'ua', s_acc || $q$UPDATE public.ledger_entries SET voided_at = now(), void_reason = 'LG129' WHERE source_document_id = '{51}'$q$, q_yes, q_ln, 'F:42P01', 'OK:1'],
    ARRAY['C29', 'the agency''s own document still takes an entry', 'ua', format(q_doc, '53', 'NULL', 'agency'), format(q_led, '53'), q_ln, 'OK:1', 'OK:1'],
    -- D. Returning.
    ARRAY['D1',  'the agency returns it with a reason', 'ua', s_inv, q_ret, q_st, 'F:42P01', 'OK:returned ua LG129 wrong number'],
    ARRAY['D2',  'the vendor reads the reason', 'uv', s_ret, '', $q$SELECT return_reason FROM public.vendor_invoices WHERE id = '{91}'$q$, 'F:42P01', 'OK:LG129 wrong number'],
    ARRAY['D3',  'nothing is in the ledger, no milestone moves', 'ua', s_inv, q_ret, $q$SELECT (SELECT count(*) FROM public.ledger_entries WHERE project_id = '{31}') || ' ' || (SELECT status FROM public.payment_milestones WHERE id = '{61}')$q$, 'F:42P01', 'OK:0 pending'],
    ARRAY['D4',  'without a reason', 'ua', s_inv, $q$SELECT public.return_vendor_invoice('{91}', '  ')$q$, q_st, 'F:42P01', 'E:22004'],
    ARRAY['D5',  'a reason of 1001 characters', 'ua', s_inv, $q$SELECT public.return_vendor_invoice('{91}', repeat('x', 1001))$q$, q_st, 'F:42P01', 'E:22023'],
    ARRAY['D6',  'returned twice: the first reason stands', 'ua', s_ret, $q$SELECT public.return_vendor_invoice('{91}', 'LG129 other')$q$, q_st, 'F:42P01', 'OK:returned ua LG129 wrong number'],
    ARRAY['D7',  'one that was accepted', 'ua', s_acc, q_ret, q_st, 'F:42P01', 'E:55000'],
    ARRAY['D8',  'the vendor returns it', 'uv', s_inv, q_ret, q_st, 'F:42P01', 'E:42501'],
    ARRAY['D9',  'a member of A working as B', 'ub', s_inv, q_ret, q_st, 'F:42P01', 'E:42501'],
    ARRAY['D10', 'an agency that is not paid', 'un', s_c, q_ret, q_st, 'F:42P01', 'E:42501'],
    -- E. Withdrawing and correcting.
    ARRAY['E1',  'the vendor withdraws it', 'uv', s_inv, q_wd, q_st, 'F:42P01', 'OK:withdrawn nobody -'],
    ARRAY['E2',  'withdrawing twice is one withdrawal', 'uv', s_inv, q_wd || ';' || q_wd, q_st, 'F:42P01', 'OK:withdrawn nobody -'],
    ARRAY['E3',  'after it was accepted', 'uv', s_acc, q_wd, q_st, 'F:42P01', 'E:55000'],
    ARRAY['E4',  'after it was returned', 'uv', s_ret, q_wd, q_st, 'F:42P01', 'E:55000'],
    ARRAY['E5',  'after the relationship was removed', 'uv', s_inv || format(s_gone, 'removed'), q_wd, q_st, 'F:42P01', 'OK:withdrawn nobody -'],
    ARRAY['E6',  'another vendor withdraws it', 'uw', s_inv, q_wd, q_st, 'F:42P01', 'E:42501'],
    ARRAY['E7',  'the agency withdraws it', 'ua', s_inv, q_wd, q_st, 'F:42P01', 'E:42501'],
    ARRAY['E8',  'not signed in', 'anon', s_inv, q_wd, q_st, 'F:42P01', 'E:42501'],
    ARRAY['E9',  'a corrected invoice is linked to the returned one', 'uv', s_ret, format(q_sub, '{31}', '{21}', '{52}', '{A}', '90', '''{61}''', '''{91}'''), q_new, 'F:42P01', 'OK:submitted 90.00 21 61 91 true vendor'],
    ARRAY['E10', 'and the first one does not change', 'uv', s_ret, format(q_sub, '{31}', '{21}', '{52}', '{A}', '90', '''{61}''', '''{91}'''), q_st, 'F:42P01', 'OK:returned ua LG129 wrong number'],
    ARRAY['E11', 'correcting one that still waits', 'uv', s_inv, format(q_sub, '{31}', '{21}', '{52}', '{A}', '90', 'NULL', '''{91}'''), q_new, 'F:42P01', 'E:55000'],
    ARRAY['E12', 'correcting it a second time', 'uv', s_ret || s_uv || format(q_sub, '{31}', '{21}', '{53}', '{A}', '90', 'NULL', '''{91}'''), format(q_sub, '{31}', '{21}', '{52}', '{A}', '90', 'NULL', '''{91}'''), q_new, 'F:42P01', 'E:55000'],
    ARRAY['E13', 'again, once the correction was withdrawn', 'uv', s_ret || s_uv || format(q_sub, '{31}', '{21}', '{53}', '{A}', '90', 'NULL', '''{91}''') || $q$; SELECT public.withdraw_vendor_invoice(id) FROM public.vendor_invoices WHERE document_id = '{53}'$q$, format(q_sub, '{31}', '{21}', '{52}', '{A}', '90', 'NULL', '''{91}'''), q_new, 'F:42P01', 'OK:submitted 90.00 21 - 91 true vendor'],
    ARRAY['E14', 'another vendor names it as its own correction', 'uw', s_ret, format(q_sub, '{32}', '{22}', '{52}', '{A}', '90', 'NULL', '''{91}'''), q_new, 'F:42P01', 'E:42501'],
    -- F. The activity feed and the notifications.
    ARRAY['F1',  'the vendor''s feed entry about its invoice', 'uv', s_inv, format(q_ev, '{UV}', 'vendor', 'invoice.submit', '{}'), q_evr, 'F:42P01', 'OK:invoice.submit {}'],
    ARRAY['F2',  'an amount put in it is dropped', 'uv', s_inv, format(q_ev, '{UV}', 'vendor', 'invoice.submit', '{"amount": 100}'), q_evr, 'F:42P01', 'OK:invoice.submit {}'],
    ARRAY['F3',  'with no invoice behind it', 'uv', '', format(q_ev, '{UV}', 'vendor', 'invoice.submit', '{}'), q_evr, 'E:42501', 'E:42501'],
    ARRAY['F4',  'a withdrawal that did not happen', 'uv', s_inv, format(q_ev, '{UV}', 'vendor', 'invoice.withdraw', '{}'), q_evr, 'F:42P01', 'E:42501'],
    ARRAY['F5',  'a withdrawal that did', 'uv', s_wd, format(q_ev, '{UV}', 'vendor', 'invoice.withdraw', '{}'), q_evr, 'F:42P01', 'OK:invoice.withdraw {}'],
    ARRAY['F6',  'the vendor writes that it was accepted', 'uv', s_inv, format(q_ev, '{UV}', 'vendor', 'invoice.accept', '{}'), q_evr, 'F:42P01', 'E:42501'],
    ARRAY['F7',  'the agency writes that, the vendor reads it', 'uv', format(q_ev, '{UA}', 'agency', 'invoice.accept', '{}'), '', q_evr, 'OK:NO ROW', 'OK:invoice.accept {}'],
    ARRAY['F8',  'the vendor''s other entries still work', 'uv', '', format(q_ev, '{UV}', 'vendor', 'status_update.post', '{"completion_pct": 20}'), q_evr, 'OK:status_update.post {"completion_pct": 20}', 'OK:status_update.post {"completion_pct": 20}'],
    ARRAY['F9',  'an invoice notification', 'svc', '', $q$INSERT INTO public.notifications (id, user_id, type, title) VALUES ('{97}', '{UA}', 'invoice_submitted', 'LG129')$q$, $q$SELECT type FROM public.notifications WHERE id = '{97}'$q$, 'E:23514', 'OK:invoice_submitted'],
    ARRAY['F10', 'an unknown type is still refused', 'svc', '', $q$INSERT INTO public.notifications (id, user_id, type, title) VALUES ('{97}', '{UA}', 'invoice_paid', 'LG129')$q$, $q$SELECT type FROM public.notifications WHERE id = '{97}'$q$, 'E:23514', 'E:23514'],
    -- G. A vendor's document, and what must not have changed.
    ARRAY['G1',  'the agency renames a vendor''s document', 'ua', format(q_doc, '51', '''{21}''', 'vendor'), $q$UPDATE public.source_documents SET file_name = 'LG129 new' WHERE id = '{51}'$q$, $q$SELECT file_name FROM public.source_documents WHERE id = '{51}'$q$, 'OK:LG129 new', 'E:23514'],
    ARRAY['G2',  'and still renames its own', 'ua', format(q_doc, '53', 'NULL', 'agency'), $q$UPDATE public.source_documents SET file_name = 'LG129 new' WHERE id = '{53}'$q$, $q$SELECT file_name FROM public.source_documents WHERE id = '{53}'$q$, 'OK:LG129 new', 'OK:LG129 new'],
    ARRAY['G3',  'a vendor document with no award, relationship over', 'svc', format(s_gone, 'removed') || $q$UPDATE public.project_assignments SET status = 'invited', awarded_at = NULL WHERE id = '{41}'$q$, format(q_doc, '51', '''{21}''', 'vendor'), q_ln, 'E:42501', 'E:42501'],
    ARRAY['G4',  'a vendor still cannot mark a milestone', 'uv', '', $q$UPDATE public.payment_milestones SET status = 'paid' WHERE id = '{61}'$q$, q_ms, 'OK:61 pending, 62 paid', 'OK:61 pending, 62 paid'],
    ARRAY['G5',  'a deleted milestone leaves the invoice as it was', 'ua', s_inv, $q$DELETE FROM public.payment_milestones WHERE id = '{61}'$q$, $q$SELECT status || ' ' || (milestone_id IS NULL) FROM public.vendor_invoices WHERE id = '{91}'$q$, 'F:42P01', 'OK:submitted true']
  ];
  v_n := array_length(sc, 1);
  r_cls := array_fill('NOT RUN'::text, ARRAY[v_n * 2]);

  EXECUTE c_pol INTO v_pol_before USING c_tabs;
  EXECUTE c_acl INTO v_acl_before USING c_tabs, c_newf;
  EXECUTE c_code INTO v_code_before USING c_newf || c_repl;
  EXECUTE c_con INTO v_con_before USING c_tabs;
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
          v_sql := regexp_replace(v_sql, '\{([0-9][0-9])\}', '12900000-0000-4000-8000-0000000000\1', 'g');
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
                      -- Before 129 some setups cannot be made at all: the exact error is expected, by name.
                      WHEN v_stage = 'setup' AND v_phase = 1 AND SQLSTATE IN ('42P01', '42883') THEN 'F:' || SQLSTATE
                      WHEN v_stage <> 'actor' THEN 'FAULT in ' || v_stage || ' ' || SQLSTATE || ': ' || left(SQLERRM, 160)
                      ELSE 'E:' || SQLSTATE END;
      END;
      r_cls[(v_i - 1) * 2 + v_phase] := v_cls;
    END LOOP;

    IF v_phase = 1 THEN
      -----------------------------------------------------------------
      -- APPLY 129, THEN APPLY IT AGAIN. If it raises, stop here with its full error.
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
        RAISE EXCEPTION E'129 ITSELF RAISED. DO NOT APPLY.  Nothing else was judged, and everything was rolled back.\nSQLSTATE : %\nMESSAGE  : %\nDETAIL   : %\nHINT     : %\nCONTEXT  : %',
          v_state, v_msg, coalesce(nullif(v_detail, ''), '-'), coalesce(nullif(v_hint, ''), '-'), left(v_ctx, 400)
          USING ERRCODE = 'LG129';
      END;
      EXECUTE c_rows INTO v_rows_after;
    END IF;
  END LOOP;
  EXECUTE c_pol INTO v_pol_after USING c_tabs;
  EXECUTE c_acl INTO v_acl_after USING c_tabs, c_newf;
  EXECUTE c_code INTO v_code_after USING c_newf || c_repl;
  EXECUTE c_con INTO v_con_after USING c_tabs;

  ---------------------------------------------------------------------
  -- JUDGEMENT. Anything but the expected answer, before or after, is a FAIL.
  ---------------------------------------------------------------------
  FOR v_i IN 1 .. v_n LOOP
    v_ran := v_ran + 1;
    v_st := 'PASS'; v_note := '';
    v_ba := v_ba || format(E'  %s  before %s ; after %s\n', rpad(sc[v_i][1], 4), r_cls[(v_i - 1) * 2 + 1], r_cls[(v_i - 1) * 2 + 2]);
    FOR v_phase IN 1 .. 2 LOOP
      v_cls := r_cls[(v_i - 1) * 2 + v_phase];
      v_exp := sc[v_i][6 + v_phase];
      IF NOT (v_cls = ANY (string_to_array(v_exp, ' OR '))) THEN
        v_st := 'FAIL';
        v_note := v_note || format(' [%s 129: got %s, expected %s]', CASE v_phase WHEN 1 THEN 'before' ELSE 'after' END, v_cls, v_exp);
      END IF;
    END LOOP;
    IF v_st = 'PASS' THEN v_pass := v_pass + 1; ELSE v_fail := v_fail + 1; END IF;
    v_lines := v_lines || E'\n  ' || rpad(sc[v_i][1], 5) || rpad(sc[v_i][2], 58) || v_st || v_note;
  END LOOP;

  -- Self-checks.
  s_id := ARRAY['S1  five policies more; a second run changes none', 'S2  no policy on any other table changed',
                'S3  no other table or function grant changed', 'S4  no other function and no other trigger changed',
                'S5  no other rule on any table changed', 'S6  the four ways in: definer, pinned path, no anon, no server',
                'S7  the guards: pinned path, nobody calls them', 'S8  no direct write to invoices, no delete of readings',
                'S9  row level security is on for both tables', 'S10 no row changed by 129',
                'S11 the vendor''s table has no private column'];
  s_ok := ARRAY[
    v_cnt_after = v_cnt_before + 5 AND v_cnt_again = v_cnt_after,
    v_pol_before = v_pol_after,
    v_acl_before = v_acl_after,
    v_code_before = v_code_after,
    v_con_before = v_con_after,
    (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname::text = ANY (c_ways) AND p.prosecdef
        AND array_to_string(p.proconfig, ',') = 'search_path=public, pg_temp' AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
        AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')) = 4,
    (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname::text = ANY (c_newf || c_repl) AND NOT p.prosecdef
        AND array_to_string(p.proconfig, ',') = 'search_path=public, pg_temp' AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
        AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')) = 5,
    NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
                 WHERE has_table_privilege(r, 'public.vendor_invoices', p))
      AND NOT has_table_privilege('authenticated', 'public.vendor_invoice_readings', 'DELETE'),
    (SELECT count(*) = 2 FROM pg_class c WHERE c.relrowsecurity AND c.oid IN (to_regclass('public.vendor_invoices'), to_regclass('public.vendor_invoice_readings'))),
    v_rows_before = v_rows_after,
    NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'vendor_invoices'
                 AND (column_name LIKE '%category%' OR column_name LIKE '%line%' OR column_name LIKE '%ledger%' OR column_name LIKE '%budget%' OR column_name LIKE '%confidence%'))];
  s_note := ARRAY[format('(before %s ; after %s ; after a second run %s)', v_cnt_before, v_cnt_after, v_cnt_again), '', '', '', '', '', '', '', '', '', ''];
  FOR v_i IN 1 .. array_length(s_id, 1) LOOP
    v_ran := v_ran + 1;
    IF coalesce(s_ok[v_i], false) THEN v_pass := v_pass + 1; v_st := 'PASS';
    ELSE v_fail := v_fail + 1; v_st := 'FAIL'; END IF;
    v_lines := v_lines || E'\n  ' || rpad(s_id[v_i], 63) || v_st || ' ' || s_note[v_i];
  END LOOP;

  v_head := CASE
    WHEN v_ran <> c_expected OR v_pass + v_fail <> v_ran THEN
      format('DO NOT APPLY 129.  THE TEST ITSELF IS BROKEN: ran %s of %s.', v_ran, c_expected)
    WHEN v_fail > 0 THEN format('DO NOT APPLY 129.  %s assertion(s) FAILED.', v_fail)
    ELSE format('SAFE TO APPLY 129.  All %s assertions passed.', v_pass) END;

  RAISE EXCEPTION E'%\n\nran % (expected %) ; PASS % ; FAIL %\nEverything above this line was rolled back, 129 included.\n%\n\nEVERY SCENARIO, BEFORE AND AFTER 129\n%',
    v_head, v_ran, c_expected, v_pass, v_fail, v_lines, v_ba
    USING ERRCODE = 'LG129';
END
$test$;
