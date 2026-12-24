-- =====================================================================
-- 129. VENDOR INVOICES: a vendor sends an invoice for awarded work, a person at the agency accepts or returns
-- it, and an accepted invoice is one entry in the project's ledger.
--
-- AUTHORED 2026-12-23 on feat/129-vendor-invoices (unattended run). NOT APPLIED. Run only against a local
-- copy of the live structure, never against the live database. OWNER-RUN, in the Supabase SQL Editor.
-- Report: docs/129-vendor-invoices-report.md.
--
-- ORDER. After 128 (the pre-flight enforces it). Production and staging have 122 to 128. The policy total is
-- captured and the CHANGE is checked, never the total: 164 before, 169 after.
--
-- WHAT IT DOES
--   A. vendor_invoices. One row per invoice: the vendor's claim (file, amount, number, date, note, milestone)
--      and its state: submitted, accepted, returned or withdrawn. The vendor reads whole rows of its own, so
--      nothing private to the agency is in it: no category, no budget line, no ledger entry, no reading.
--      Nobody can write it directly. The only ways in are four SECURITY DEFINER functions:
--        * submit_vendor_invoice()    a member of the vendor organization of an awarded assignment (awarded,
--                                     or completed after an award: the rule of vendor_awarded_projects(), asked
--                                     of this one partnership). partnerships.status is not read: money owed
--                                     survives the relationship. Neither is the project's status.
--        * withdraw_vendor_invoice()  the same vendor, until it is accepted or returned.
--        * accept_vendor_invoice()    the project's paid lead agency. In one transaction: the invoice becomes
--                                     accepted, ONE ledger entry is made and accepted in that person's name
--                                     (123's own guard stamps who and when), and a milestone that is still
--                                     pending becomes invoiced. A second call changes nothing.
--        * return_vendor_invoice()    the same agency, with a reason the vendor reads.
--      The claim never changes after it is sent (vendor_invoices_guard()).
--   B. vendor_invoice_readings. What the agency's AI read in the file. Agency only: no vendor policy.
--   C. source_documents_guard() (103): a vendor document may also be filed when its partnership has an award
--      on that project, whatever became of the relationship; and a vendor document keeps its file name.
--      Vendors still have no insert policy on source_documents.
--   D. ledger_entries_vendor_document_guard(), a new trigger: an entry that names a vendor's document is made
--      only for an accepted invoice, and only once. So no other path can count a vendor's file.
--   E. Activity feed: invoice.submit and invoice.withdraw from the vendor (milestone_events_write_guard(),
--      124, gains a branch; the payload is always empty), and those two plus invoice.accept and
--      invoice.return can be read by the vendor they are about.
--   F. notifications_type_check also accepts invoice_submitted, invoice_accepted, invoice_returned.
--   No existing row is changed.
--
-- THE PRE-FLIGHT (LG129, fail-closed, inside the transaction; nothing is written when it refuses):
--   * the trusted path; the helpers of 079, 118, 126 and 128 are in place;
--   * 129 is wholly absent or wholly present, never half;
--   * the four functions it replaces are exactly the ones it was written against, and the guards' triggers on
--     source_documents, ledger_entries and milestone_events are enabled; no trigger on payment_milestones;
--   * row level security and the exact policies on source_documents, ledger_entries, payment_milestones and
--     milestone_events;
--   * the exact columns of source_documents, ledger_entries and payment_milestones;
--   * the exact notification types and milestone statuses.
--
-- IDEMPOTENCY. A second run changes nothing and its NOTICE says "129 already applied".
--
-- DOWN: 129_vendor_invoices_down.sql. It refuses while an invoice exists, unless told to discard them.
--
-- =====================================================================
-- STOP-GATE. EVERY ONE OF THESE MUST BE TRUE BEFORE YOU PASTE THIS FILE.
-- =====================================================================
--   [ ] The code of this branch is DEPLOYED. It works before and after 129: before it, the new screens say
--       the feature is not switched on yet. If 129 goes first instead, today's screens keep working too.
--   [ ] Migration 128 is applied. The pre-flight enforces it.
--   [ ] P1 and P2 below answer as EXPECTED. Write the total of P2 down.
--   [ ] The pre-apply test's first line reads "SAFE TO APPLY 129.".
--   [ ] The DRY RUN has been done and PROVED to have rolled back (P1 unchanged).
--
-- =====================================================================
-- APPLY SEQUENCE
-- =====================================================================
--   1. Deploy the code. Run P1 and P2; record the answers.
--   2. Paste supabase/migrations/129_preapply_test.sql and run it ONCE. The result is a red error box;
--      its first line must read "SAFE TO APPLY 129.".
--   3. DRY RUN: replace the final COMMIT statement (line number at the foot of this header) with
--      ROLLBACK and run the file. Prove it rolled back: P1 must answer exactly as in step 1.
--   4. Restore the COMMIT statement and run the file for real.
--   5. Run V1 to V4. Each must return EXACTLY the EXPECTED values.
--   6. Update the migrations table in LIGAMENT_CONTEXT.md and the state of record.
--   Rollback: supabase/migrations/129_vendor_invoices_down.sql.
--
-- =====================================================================
-- PRE-FLIGHT CAPTURE. READ-ONLY.
-- =====================================================================
--
-- P1. 128 IS THERE, 129 IS NOT. EXPECTED: non-null, null, null.
--   SELECT to_regprocedure('public.set_payment_received(uuid, boolean)'),
--          to_regclass('public.vendor_invoices'),
--          to_regclass('public.vendor_invoice_readings');
--
-- P2. THE POLICY TOTAL. EXPECTED: 164.
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'public';
--
-- =====================================================================
-- VERIFICATION. RUN AFTER THE REAL COMMIT.
-- =====================================================================
--
-- V1. THE POLICY TOTAL. EXPECTED: P2's total plus 5 (169).
--   (P2's query again.)
--
-- V2. THE FUNCTIONS. EXPECTED: four rows, each prosecdef t, anon_x f, auth_x t,
--     proconfig {"search_path=public, pg_temp"}.
--   SELECT p.proname, p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
--   FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE '%\_vendor\_invoice' ORDER BY 1;
--
-- V3. NO DIRECT WRITES, NOTHING FOR SIGNED-OUT PEOPLE. EXPECTED: f, f, f, t, f, f.
--   SELECT has_table_privilege('authenticated', 'public.vendor_invoices', 'INSERT'),
--          has_table_privilege('authenticated', 'public.vendor_invoices', 'UPDATE'),
--          has_table_privilege('authenticated', 'public.vendor_invoices', 'DELETE'),
--          has_table_privilege('authenticated', 'public.vendor_invoices', 'SELECT'),
--          has_table_privilege('anon', 'public.vendor_invoices', 'SELECT'),
--          has_table_privilege('anon', 'public.vendor_invoice_readings', 'SELECT');
--
-- V4. THE NEW TRIGGERS ARE ON. EXPECTED: three rows, all O.
--   SELECT tgname, tgenabled FROM pg_trigger WHERE tgname IN ('vendor_invoices_guard',
--     'vendor_invoice_readings_guard', 'ledger_entries_vendor_document_guard') ORDER BY 1;
--
-- BEGIN, COMMIT and body-marker line numbers of the transaction below (BODY START 118, BODY END 1118):
-- BEGIN is at line 117 and COMMIT is at line 1119. Requires PostgreSQL 14+.

BEGIN;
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
COMMIT;
