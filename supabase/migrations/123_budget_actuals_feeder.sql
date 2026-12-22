-- =====================================================================
-- 123. THE BUDGET ACTUALS FEEDER, PHASE 1 (AGENCY ONLY).
--
-- AUTHORED 2026-11-06 on feat/actuals-feeder-p1 (unattended run). NOT APPLIED. NOT RUN: there is no
-- Postgres and no credentials in the authoring session. The pre-apply test (123_preapply_test.sql)
-- is also the parse check. OWNER-RUN, in the Supabase SQL Editor.
-- Plan: docs/budget-actuals-feeder-plan.md and its owner rulings of 2026-10-14.
-- Report: docs/actuals-feeder-p1-report.md. 122 is reserved for the vendor write pass 2; this file
-- does not depend on it and does not pin the public policy count, so 122 and 123 apply in either order.
--
-- SCOPE RULE (2026-11-06): PHASE 1 IS AGENCY-ONLY. An agency member uploads an invoice or receipt (or
-- enters one by hand); it is extracted, matched to a project category or line, and lands as ledger
-- entries with the right ingest and review state. Vendor invoice submission (ruling 5) is phase 2:
-- nothing here is written by, or readable by, a vendor.
--
-- THE RULINGS THIS FILE CARRIES (2026-10-14)
--   1  'partial' is its own ingest state. budget_document_ingests.state; a document with any failed
--      page is partial, never extracted (CHECK).
--   2  The needs_review threshold is 0.7. ledger_entries_feeder_guard files any entry inserted with
--      category_confidence < 0.7 as needs_review, whatever was sent. Only a PERSON (auth.uid() set) of
--      a paid lead agency (current_user_entitled_lead_org_ids(), 118) moves an entry out of review.
--   2b Entries pending review COUNT toward Actual. Nothing here filters Actual by review_state; Actual
--      stays the signed sum of non-voided entries (104 R2, R5).
--   3  An accepted entry may be re-categorised; original_category_id stays frozen (104's guard,
--      unchanged). A rejected entry is closed.
--   4  Receipt images are kept: no purge, no DELETE policy, no DELETE grant on the new table.
--   6  A partial refund is a separate NEGATIVE entry linked to the original: ledger_entries.refund_of
--      (same project, composite FK). Never an edit of the original. Refunds of one entry never total
--      more than it; a refund is never of a refund or of a voided entry.
--   7  A 'manual' source_documents kind: source_documents.kind, blob_path NULL only for manual. The
--      placeholder rows the UI run wrote under budget/<projectId>/manual/ become kind 'manual'
--      (their blob_path is kept).
--   8  New files use budget/<orgId>/<projectId>/<documentId>/<sha256>.<ext>; existing
--      budget/<projectId>/ rows are grandfathered. source_documents_feeder_guard refuses a new 'file'
--      row under any other path and makes kind and blob_path immutable after insert (so no update can
--      point a row at another tenant's file).
--   5 (vendor submissions) and 9 (RFP record first, met by 118-120) need nothing here.
--
-- WHAT IT DOES
--   1. source_documents: kind text NOT NULL DEFAULT 'file' ('file', 'manual'); blob_path nullable for
--      manual only; manual is agency-side only. The placeholder rows become 'manual'.
--   2. ledger_entries: review_state ('needs_review', 'accepted' default, 'rejected'; rejected requires
--      voided_at), reviewed_at, reviewed_by, suspected_duplicate_of (a FLAG for a person, never a
--      void; same project), refund_of (ruling 6; negative amount; same project). Existing entries are
--      'accepted' (they were already counted and entered by a person).
--   3. public.budget_document_ingests: one row per uploaded FILE document: state, a fixed error code
--      (never free text), page and entry counts, the SHA-256 (UNIQUE per project: a second upload of
--      the same bytes converges on the first), content type, size, uploader, attempts. AGENCY ONLY:
--      three policies (SELECT, INSERT, UPDATE) through current_user_entitled_lead_org_ids(), the paid
--      lead agency helper. No vendor policy, no DELETE policy, nothing for anon. Kept off
--      source_documents on purpose: a vendor reads whole source_documents rows it may see (104 R4),
--      and ingest metadata is the agency's working data.
--   4. Three guards, BEFORE INSERT OR UPDATE FOR EACH ROW, SECURITY INVOKER, search_path pinned,
--      EXECUTE revoked from PUBLIC, anon and authenticated: source_documents_feeder_guard,
--      ledger_entries_feeder_guard, budget_document_ingests_guard. They run for every role; the
--      trusted path (service role, SQL Editor) is held to the same rules, except that a review
--      decision needs a person.
--   5. public.budget_feeder_register_document(...): records a file document and its ingest row in one
--      transaction, or returns the document already holding those bytes. SECURITY INVOKER, pinned,
--      42501 unless the project belongs to the caller's paid lead agency. EXECUTE revoked from PUBLIC
--      and anon, granted to authenticated.
--   No existing policy or grant changes. 104's guards, R3 functions and seven policies are untouched.
--   Public policies: N before, N + 3 after (161 -> 164 if 122 has not added any).
--
-- THE PRE-FLIGHT (LG123, fail-closed, inside the transaction; nothing is written when it refuses):
--   * the trusted path (no end-user session);
--   * 121 is applied (partner_rfp_responses_vendor_write_guard enabled);
--   * current_user_org_ids() and current_user_entitled_lead_org_ids() exist;
--   * source_documents has exactly 104's nine columns and ledger_entries exactly 104's fifteen;
--     blob_path is NOT NULL and source_documents_blob_path_present exists;
--   * the two tables carry exactly 104's seven policies and 104's two guard triggers, enabled;
--   * none of this file's objects exists (a second run is refused, not repeated).
--
-- DOWN: 123_budget_actuals_feeder_down.sql. Refuses while any feeder data exists unless
-- ligament.allow_drop_feeder = 'on'.
--
-- =====================================================================
-- STOP-GATE. EVERY ONE OF THESE MUST BE TRUE BEFORE YOU PASTE THIS FILE.
-- =====================================================================
--   [ ] The feat/actuals-feeder-p1 code may be deployed before or after this file: before it, the
--       feeder answers "not enabled yet" and manual entries keep the placeholder path. Deploying first
--       is the order of record (as for the budget spine).
--   [ ] P1 to P3 below answer as EXPECTED.
--   [ ] The pre-apply test's first line reads "SAFE TO APPLY 123." (expected count in its header).
--   [ ] The DRY RUN has been done and PROVED to have rolled back (P1 unchanged).
--
-- =====================================================================
-- APPLY SEQUENCE
-- =====================================================================
--   1. Run P1 to P3; record the answers.
--   2. Paste supabase/migrations/123_preapply_test.sql and run it ONCE. The result is a red error
--      box; its first line must read "SAFE TO APPLY 123.".
--   3. DRY RUN: replace the final COMMIT statement (line number at the foot of this header) with
--      ROLLBACK and run the file. Prove it rolled back: P1 must answer exactly as in step 1.
--   4. Restore the COMMIT statement and run the file for real.
--   5. Run V1 to V6. Each must return EXACTLY the EXPECTED values.
--   6. Update the migrations table in LIGAMENT_CONTEXT.md and the state of record.
--   Rollback: supabase/migrations/123_budget_actuals_feeder_down.sql.
--
-- =====================================================================
-- PRE-FLIGHT CAPTURE. READ-ONLY.
-- =====================================================================
--
-- P1. 121 IS PRESENT AND 123 IS NOT. EXPECTED: true, null, null, the public policy count (161 unless
--     122 is applied), and the column counts 9 and 15.
--   SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'partner_rfp_responses_vendor_write_guard'),
--          to_regclass('public.budget_document_ingests'),
--          to_regprocedure('public.budget_feeder_register_document(uuid, uuid, text, text, text, text, integer)'),
--          (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'),
--          (SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.source_documents'::regclass AND attnum > 0 AND NOT attisdropped),
--          (SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.ledger_entries'::regclass AND attnum > 0 AND NOT attisdropped);
--
-- P2. THE PLACEHOLDER ROWS RULING 7 RE-KINDS. Write the number down; V3 must match it.
--   SELECT count(*) FROM public.source_documents
--   WHERE blob_path LIKE ('budget/' || project_id::text || '/manual/%') AND uploader_side = 'agency';
--
-- P3. THE POLICIES ON THE TWO 104 TABLES. EXPECTED: seven rows, exactly 104's.
--   SELECT tablename, policyname, cmd FROM pg_policies
--   WHERE schemaname = 'public' AND tablename IN ('source_documents', 'ledger_entries') ORDER BY 1, 2;
--
-- =====================================================================
-- VERIFICATION. RUN AFTER THE REAL COMMIT.
-- =====================================================================
--
-- V1. THE NEW TABLE AND ITS POLICIES. EXPECTED: relrowsecurity true; three policies, SELECT, INSERT,
--     UPDATE, roles {authenticated}, each naming current_user_entitled_lead_org_ids.
--   SELECT relrowsecurity FROM pg_class WHERE oid = 'public.budget_document_ingests'::regclass;
--   SELECT policyname, cmd, roles, coalesce(qual, '') || coalesce(with_check, '') AS expr FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'budget_document_ingests' ORDER BY 1;
--
-- V2. POLICY COUNT. EXPECTED: the P1 figure + 3.
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'public';
--
-- V3. RULING 7 DATA. EXPECTED: the P2 figure; then 0.
--   SELECT count(*) FROM public.source_documents WHERE kind = 'manual';
--   SELECT count(*) FROM public.ledger_entries WHERE review_state <> 'accepted' OR refund_of IS NOT NULL OR suspected_duplicate_of IS NOT NULL;
--
-- V4. TRIGGERS. EXPECTED: four rows on the two 104 tables (104's two guards and 123's two) and one on
--     budget_document_ingests; every tgenabled O, every tgtype 23.
--   SELECT c.relname, t.tgname, t.tgenabled::text, t.tgtype FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
--   WHERE c.relname IN ('source_documents', 'ledger_entries', 'budget_document_ingests') AND NOT t.tgisinternal ORDER BY 1, 2;
--
-- V5. FUNCTIONS. EXPECTED: four rows, prosecdef false, proconfig {"search_path=public, pg_temp"}, anon_x
--     false; auth_x false for the three guards and true for budget_feeder_register_document.
--   SELECT p.proname, p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
--   FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
--     AND p.proname IN ('source_documents_feeder_guard', 'ledger_entries_feeder_guard',
--                       'budget_document_ingests_guard', 'budget_feeder_register_document') ORDER BY 1;
--
-- V6. GRANTS ON THE NEW TABLE. EXPECTED: anon false on all seven; authenticated true for SELECT,
--     INSERT, UPDATE only.
--   SELECT p.priv, has_table_privilege('anon', 'public.budget_document_ingests', p.priv) AS anon,
--          has_table_privilege('authenticated', 'public.budget_document_ingests', p.priv) AS auth
--   FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p(priv);
--
-- BEGIN, COMMIT and body-marker line numbers of the transaction below (BODY START 161, BODY END 857):
-- BEGIN is at line 160 and COMMIT is at line 858. Requires PostgreSQL 14+.

BEGIN;
-- >>> 123 BODY START
-- ---------------------------------------------------------------------
-- 0. FAIL-CLOSED PRE-FLIGHT, INSIDE THE TRANSACTION. Nothing is written before it.
-- ---------------------------------------------------------------------
DO $preflight$
DECLARE
  c_doc_columns CONSTANT text[] := ARRAY['archived_at', 'blob_path', 'created_at', 'file_name', 'id', 'partnership_id',
                                         'project_id', 'uploader_side', 'visible_to_vendor'];
  c_led_columns CONSTANT text[] := ARRAY['amount', 'budget_line_id', 'category_confidence', 'category_id', 'category_reasoning',
                                         'created_at', 'duplicate_of', 'entry_date', 'id', 'original_category_id', 'payee_name',
                                         'project_id', 'source_document_id', 'void_reason', 'voided_at'];
  v_list text;
  v_n    bigint;
BEGIN
  -- 118's trusted path. Never weaken a guard to make this pass.
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '123 refuses to run: it must run with no end-user session (the SQL Editor role). auth.uid() is %, current_user is %.', auth.uid(), current_user
      USING ERRCODE = 'LG123';
  END IF;

  -- 121 is applied.
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = 'public.partner_rfp_responses'::regclass
                    AND t.tgname = 'partner_rfp_responses_vendor_write_guard' AND t.tgenabled::text = 'O') THEN
    RAISE EXCEPTION '123 refuses to run: 121 is not applied (partner_rfp_responses_vendor_write_guard is missing or disabled). Apply 121 first.'
      USING ERRCODE = 'LG123';
  END IF;

  -- The helpers the policies and guards call.
  IF to_regprocedure('public.current_user_org_ids()') IS NULL
     OR to_regprocedure('public.current_user_entitled_lead_org_ids()') IS NULL THEN
    RAISE EXCEPTION '123 refuses to run: current_user_org_ids() (079) or current_user_entitled_lead_org_ids() (118) is missing.'
      USING ERRCODE = 'LG123';
  END IF;

  -- None of this file's objects exists. A second run is refused, not repeated.
  IF to_regclass('public.budget_document_ingests') IS NOT NULL
     OR to_regprocedure('public.source_documents_feeder_guard()') IS NOT NULL
     OR to_regprocedure('public.ledger_entries_feeder_guard()') IS NOT NULL
     OR to_regprocedure('public.budget_document_ingests_guard()') IS NOT NULL
     OR to_regprocedure('public.budget_feeder_register_document(uuid, uuid, text, text, text, text, integer)') IS NOT NULL THEN
    RAISE EXCEPTION '123 refuses to run: a 123 object already exists (123 is applied, or half-applied). Read P1.'
      USING ERRCODE = 'LG123';
  END IF;

  -- The 104 tables, exactly as 104 created them.
  IF to_regclass('public.source_documents') IS NULL OR to_regclass('public.ledger_entries') IS NULL THEN
    RAISE EXCEPTION '123 refuses to run: source_documents or ledger_entries is missing (104).' USING ERRCODE = 'LG123';
  END IF;
  SELECT string_agg(a.attname::text, ', ' ORDER BY a.attname::text COLLATE "C") INTO v_list
    FROM pg_attribute a WHERE a.attrelid = 'public.source_documents'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
  IF v_list IS DISTINCT FROM array_to_string(c_doc_columns, ', ') THEN
    RAISE EXCEPTION '123 refuses to run: source_documents is not 104''s nine columns (it has: %).', v_list USING ERRCODE = 'LG123';
  END IF;
  SELECT string_agg(a.attname::text, ', ' ORDER BY a.attname::text COLLATE "C") INTO v_list
    FROM pg_attribute a WHERE a.attrelid = 'public.ledger_entries'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
  IF v_list IS DISTINCT FROM array_to_string(c_led_columns, ', ') THEN
    RAISE EXCEPTION '123 refuses to run: ledger_entries is not 104''s fifteen columns (it has: %).', v_list USING ERRCODE = 'LG123';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'public.source_documents'::regclass
                  AND a.attname = 'blob_path' AND a.attnotnull)
     OR NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = 'public.source_documents'::regclass
                     AND k.conname = 'source_documents_blob_path_present') THEN
    RAISE EXCEPTION '123 refuses to run: source_documents.blob_path is not NOT NULL with 104''s source_documents_blob_path_present.'
      USING ERRCODE = 'LG123';
  END IF;

  -- Exactly 104's seven policies on the two tables.
  SELECT string_agg(tablename || '.' || policyname || ' (' || cmd || ')', ', ' ORDER BY tablename, policyname) INTO v_list
    FROM pg_policies
   WHERE schemaname = 'public' AND tablename IN ('source_documents', 'ledger_entries')
     AND (tablename::text, policyname::text, cmd::text) NOT IN (
           ('source_documents', 'source_documents_org_select', 'SELECT'),
           ('source_documents', 'source_documents_org_insert', 'INSERT'),
           ('source_documents', 'source_documents_org_update', 'UPDATE'),
           ('source_documents', 'source_documents_vendor_select', 'SELECT'),
           ('ledger_entries', 'ledger_entries_org_select', 'SELECT'),
           ('ledger_entries', 'ledger_entries_org_insert', 'INSERT'),
           ('ledger_entries', 'ledger_entries_org_update', 'UPDATE'));
  IF v_list IS NOT NULL
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('source_documents', 'ledger_entries')) <> 7 THEN
    RAISE EXCEPTION '123 refuses to run: source_documents and ledger_entries do not carry exactly 104''s seven policies (unexpected: %). Read P3.', coalesce(v_list, 'none; one is missing')
      USING ERRCODE = 'LG123';
  END IF;

  -- Exactly 104's two guard triggers, enabled.
  SELECT string_agg(c.relname::text || '.' || t.tgname::text || ':' || t.tgenabled::text, ', '
                    ORDER BY c.relname::text COLLATE "C", t.tgname::text COLLATE "C") INTO v_list
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
   WHERE t.tgrelid IN ('public.source_documents'::regclass, 'public.ledger_entries'::regclass) AND NOT t.tgisinternal;
  IF v_list IS DISTINCT FROM 'ledger_entries.ledger_entries_guard:O, source_documents.source_documents_guard:O' THEN
    RAISE EXCEPTION '123 refuses to run: the triggers on source_documents and ledger_entries are not 104''s two guards, enabled (found: %).', coalesce(v_list, 'none')
      USING ERRCODE = 'LG123';
  END IF;

  SELECT count(*) INTO v_n FROM pg_policies WHERE schemaname = 'public';
  PERFORM set_config('ligament.m123_policies', v_n::text, true);
  PERFORM set_config('ligament.m123_placeholders',
                     (SELECT count(*) FROM public.source_documents
                       WHERE blob_path LIKE ('budget/' || project_id::text || '/manual/%') AND uploader_side = 'agency')::text, true);
END
$preflight$;


-- ---------------------------------------------------------------------
-- 1. SOURCE DOCUMENTS: THE 'manual' KIND (RULING 7).
-- ---------------------------------------------------------------------
ALTER TABLE public.source_documents
  ADD COLUMN kind text NOT NULL DEFAULT 'file';

ALTER TABLE public.source_documents
  ADD CONSTRAINT source_documents_kind_check CHECK (kind IN ('file', 'manual')),
  -- A manual entry is the agency's own record; a vendor never provides one.
  ADD CONSTRAINT source_documents_manual_is_agency CHECK (kind = 'file' OR uploader_side = 'agency'),
  ADD CONSTRAINT source_documents_file_has_blob CHECK (kind = 'manual' OR blob_path IS NOT NULL);

ALTER TABLE public.source_documents ALTER COLUMN blob_path DROP NOT NULL;
ALTER TABLE public.source_documents DROP CONSTRAINT source_documents_blob_path_present;
ALTER TABLE public.source_documents
  ADD CONSTRAINT source_documents_blob_path_present CHECK (blob_path IS NULL OR btrim(blob_path) <> '');

-- The UI run's placeholder rows (no bytes behind them) are manual documents. Their blob_path is kept.
-- Runs before the feeder guard exists, so it is not refused as a kind change.
UPDATE public.source_documents
   SET kind = 'manual'
 WHERE blob_path LIKE ('budget/' || project_id::text || '/manual/%')
   AND uploader_side = 'agency';

COMMENT ON COLUMN public.source_documents.kind IS
  'Migration 123, ruling 7. ''file'': a stored file (new files under budget/<orgId>/<projectId>/<documentId>/, '
  'ruling 8). ''manual'': an entry typed by an agency member with no file; blob_path is NULL (or, for rows '
  'from before 123, the old budget/<projectId>/manual/ placeholder, kept). Immutable after insert.';


-- ---------------------------------------------------------------------
-- 2. LEDGER ENTRIES: REVIEW STATE, DUPLICATE FLAG, REFUND LINK.
-- ---------------------------------------------------------------------
ALTER TABLE public.ledger_entries
  ADD COLUMN review_state           text        NOT NULL DEFAULT 'accepted',
  ADD COLUMN reviewed_at            timestamptz NULL,
  ADD COLUMN reviewed_by            uuid        NULL,
  ADD COLUMN suspected_duplicate_of uuid        NULL,
  ADD COLUMN refund_of              uuid        NULL;

ALTER TABLE public.ledger_entries
  ADD CONSTRAINT ledger_entries_review_state_check
    CHECK (review_state IN ('needs_review', 'accepted', 'rejected')),
  -- A rejected entry is an R2 void: kept, readable, excluded from Actual.
  ADD CONSTRAINT ledger_entries_rejected_is_voided
    CHECK (review_state <> 'rejected' OR voided_at IS NOT NULL),
  ADD CONSTRAINT ledger_entries_reviewed_together
    CHECK ((reviewed_at IS NULL) = (reviewed_by IS NULL)),
  -- MATCH SIMPLE: a NULL flag is not checked. Same project only, like every reference here.
  ADD CONSTRAINT ledger_entries_suspected_duplicate_fkey
    FOREIGN KEY (project_id, suspected_duplicate_of) REFERENCES public.ledger_entries (project_id, id),
  ADD CONSTRAINT ledger_entries_suspected_duplicate_not_self
    CHECK (suspected_duplicate_of IS NULL OR suspected_duplicate_of <> id),
  -- Ruling 6.
  ADD CONSTRAINT ledger_entries_refund_of_fkey
    FOREIGN KEY (project_id, refund_of) REFERENCES public.ledger_entries (project_id, id),
  ADD CONSTRAINT ledger_entries_refund_not_self
    CHECK (refund_of IS NULL OR refund_of <> id),
  ADD CONSTRAINT ledger_entries_refund_is_negative
    CHECK (refund_of IS NULL OR amount < 0);

CREATE INDEX ledger_entries_review_queue_idx
  ON public.ledger_entries (project_id, category_confidence)
  WHERE review_state = 'needs_review';

CREATE INDEX ledger_entries_suspected_duplicate_idx
  ON public.ledger_entries (suspected_duplicate_of)
  WHERE suspected_duplicate_of IS NOT NULL;

CREATE INDEX ledger_entries_refund_of_idx
  ON public.ledger_entries (refund_of)
  WHERE refund_of IS NOT NULL;

COMMENT ON COLUMN public.ledger_entries.review_state IS
  'Migration 123. needs_review: waiting for a person (ruling 2: any entry inserted with category_confidence '
  'below 0.7 is filed here, whatever was sent). accepted: filed or reviewed. rejected: a person rejected it; '
  'always voided (R2). Pending entries COUNT toward Actual (ruling 2b). Only a person of a paid lead agency '
  'moves an entry out of needs_review; nothing moves back.';

COMMENT ON COLUMN public.ledger_entries.suspected_duplicate_of IS
  'Migration 123. A FLAG set by the feeder''s duplicate pass (same payee, date and amount across the project). '
  'Never a void: a person keeps both (clears it) or voids this one as an R2 duplicate.';

COMMENT ON COLUMN public.ledger_entries.refund_of IS
  'Migration 123, ruling 6. A refund or credit is a separate NEGATIVE entry linked here to the original, in '
  'the same project. Set once (on insert or later), never changed. Refunds of one entry never total more '
  'than it; never a refund of a refund or of a voided entry.';


-- ---------------------------------------------------------------------
-- 3. INGEST STATE, ONE ROW PER UPLOADED FILE DOCUMENT. AGENCY ONLY.
-- ---------------------------------------------------------------------
CREATE TABLE public.budget_document_ingests (
  document_id    uuid        PRIMARY KEY,
  project_id     uuid        NOT NULL,
  state          text        NOT NULL DEFAULT 'queued',
  error_code     text        NULL,
  pages_total    integer     NULL,
  pages_failed   integer     NULL,
  entries_found  integer     NULL,
  content_sha256 text        NOT NULL,
  content_type   text        NOT NULL,
  byte_size      integer     NOT NULL,
  uploaded_by    uuid        NULL,
  attempts       integer     NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT budget_document_ingests_document_fkey
    FOREIGN KEY (project_id, document_id) REFERENCES public.source_documents (project_id, id),
  -- Plan section 3 item 2: the same bytes in the same project converge on one document.
  CONSTRAINT budget_document_ingests_project_sha_key
    UNIQUE (project_id, content_sha256),
  CONSTRAINT budget_document_ingests_state_check
    CHECK (state IN ('queued', 'extracting', 'extracted', 'failed', 'partial')),
  -- Fixed codes only: no text from a document or a model is ever stored here.
  CONSTRAINT budget_document_ingests_error_code_check
    CHECK (error_code IS NULL OR error_code ~ '^[a-z_]{1,40}$'),
  CONSTRAINT budget_document_ingests_failed_has_code
    CHECK (state <> 'failed' OR error_code IS NOT NULL),
  CONSTRAINT budget_document_ingests_counts_check
    CHECK (coalesce(pages_total, 0) >= 0 AND coalesce(pages_failed, 0) >= 0 AND coalesce(entries_found, 0) >= 0
           AND (pages_failed IS NULL OR pages_total IS NULL OR pages_failed <= pages_total)),
  -- Ruling 1: a document with any failed page is partial, never extracted.
  CONSTRAINT budget_document_ingests_extracted_clean
    CHECK (state <> 'extracted' OR (pages_total IS NOT NULL AND coalesce(pages_failed, 0) = 0 AND entries_found IS NOT NULL)),
  CONSTRAINT budget_document_ingests_partial_has_failed_page
    CHECK (state <> 'partial' OR (pages_total IS NOT NULL AND pages_failed > 0 AND entries_found IS NOT NULL)),
  CONSTRAINT budget_document_ingests_sha_check
    CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT budget_document_ingests_content_type_check
    CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  CONSTRAINT budget_document_ingests_size_check
    CHECK (byte_size > 0 AND byte_size <= 4194304),
  CONSTRAINT budget_document_ingests_attempts_check
    CHECK (attempts >= 0 AND attempts <= 5)
);

CREATE INDEX budget_document_ingests_project_idx
  ON public.budget_document_ingests (project_id);

COMMENT ON TABLE public.budget_document_ingests IS
  'Migration 123. The feeder''s ingest state for one uploaded FILE document (plan section 3 items 1, 2, 6): '
  'queued, extracting, extracted, failed (with a fixed error code) or partial (ruling 1); page and entry '
  'counts; the SHA-256 (unique per project, so a re-upload converges); type, size, uploader, attempts. '
  'AGENCY ONLY through current_user_entitled_lead_org_ids() (the paid lead agency). No vendor policy, no '
  'DELETE, nothing for anon. Kept off source_documents because a vendor reads whole source_documents rows '
  'it may see (104 R4).';


-- ---------------------------------------------------------------------
-- 4a. THE SOURCE DOCUMENT FEEDER GUARD (RULINGS 7, 8).
--
-- SECURITY INVOKER: it reads the project's organization as the caller. Every role is held to it.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.source_documents_feeder_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_org    uuid;
  v_prefix text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- The file a row names never changes: no update can point a row at another file, or another tenant's.
    IF NEW.kind IS DISTINCT FROM OLD.kind OR NEW.blob_path IS DISTINCT FROM OLD.blob_path THEN
      RAISE EXCEPTION 'source_documents.kind and blob_path are immutable once recorded'
        USING ERRCODE = '23514', DETAIL = 'Migration 123, rulings 7 and 8.';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.kind = 'manual' THEN
    IF NEW.blob_path IS NOT NULL THEN
      RAISE EXCEPTION 'a manual source document has no file, so no blob_path'
        USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 7.';
    END IF;
    RETURN NEW;
  END IF;

  -- Ruling 8: a new file lives under budget/<the project's org>/<project>/<this document>/<sha256>.<ext>.
  SELECT pr.org_id INTO v_org FROM public.projects pr WHERE pr.id = NEW.project_id;
  v_prefix := 'budget/' || coalesce(v_org::text, '?') || '/' || NEW.project_id::text || '/' || NEW.id::text || '/';
  IF v_org IS NULL OR NEW.blob_path IS NULL
     OR left(NEW.blob_path, length(v_prefix)) <> v_prefix
     OR substr(NEW.blob_path, length(v_prefix) + 1) !~ '^[0-9a-f]{64}\.(pdf|jpg|png|webp|gif)$' THEN
    RAISE EXCEPTION 'a new budget file must be stored under budget/<organization>/<project>/<document>/<sha256>.<ext> for its own project'
      USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 8. Rows from before 123 keep their path.';
  END IF;
  RETURN NEW;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.source_documents_feeder_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.source_documents_feeder_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.source_documents_feeder_guard() FROM authenticated;

CREATE TRIGGER source_documents_feeder_guard
  BEFORE INSERT OR UPDATE ON public.source_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.source_documents_feeder_guard();


-- ---------------------------------------------------------------------
-- 4b. THE LEDGER FEEDER GUARD (RULINGS 2, 3, 6).
--
-- SECURITY INVOKER: it reads the refunded entry and the project as the caller. It runs before 104's
-- ledger_entries_guard (trigger names fire in order), which still sets and freezes
-- original_category_id (ruling 3).
-- ---------------------------------------------------------------------
CREATE FUNCTION public.ledger_entries_feeder_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_amount    numeric;
  v_is_refund uuid;
  v_voided    timestamptz;
  v_found     boolean;
  v_sum       numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.review_state NOT IN ('needs_review', 'accepted') THEN
      RAISE EXCEPTION 'a ledger entry is filed as needs_review or accepted, not %', NEW.review_state
        USING ERRCODE = '23514', DETAIL = 'Migration 123: rejection is a review decision.';
    END IF;
    IF NEW.reviewed_at IS NOT NULL OR NEW.reviewed_by IS NOT NULL THEN
      RAISE EXCEPTION 'reviewed_at and reviewed_by are set by a review, not on insert'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    -- Ruling 2: below 0.7 always waits for a person.
    IF NEW.category_confidence IS NOT NULL AND NEW.category_confidence < 0.7 THEN
      NEW.review_state := 'needs_review';
    END IF;
  ELSE
    -- The model's confidence and reasoning are a record of what it said.
    IF NEW.category_confidence IS DISTINCT FROM OLD.category_confidence
       OR NEW.category_reasoning IS DISTINCT FROM OLD.category_reasoning THEN
      RAISE EXCEPTION 'ledger_entries.category_confidence and category_reasoning are immutable'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    IF OLD.refund_of IS NOT NULL AND NEW.refund_of IS DISTINCT FROM OLD.refund_of THEN
      RAISE EXCEPTION 'a refund''s link to its original entry cannot change once set'
        USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 6.';
    END IF;
    -- A rejected entry is closed.
    IF OLD.review_state = 'rejected'
       AND (NEW.category_id IS DISTINCT FROM OLD.category_id OR NEW.budget_line_id IS DISTINCT FROM OLD.budget_line_id
            OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.voided_at IS DISTINCT FROM OLD.voided_at
            OR NEW.refund_of IS DISTINCT FROM OLD.refund_of) THEN
      RAISE EXCEPTION 'a rejected ledger entry cannot be changed'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;

    IF NEW.review_state IS DISTINCT FROM OLD.review_state THEN
      IF NOT (OLD.review_state = 'needs_review' AND NEW.review_state IN ('accepted', 'rejected')) THEN
        RAISE EXCEPTION 'a ledger entry cannot move from % to %', OLD.review_state, NEW.review_state
          USING ERRCODE = '23514', DETAIL = 'Migration 123: needs_review moves to accepted or rejected, and nothing moves back.';
      END IF;
      -- Ruling 2: a person decides. The trusted path has no person.
      IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'a review decision is made by a person'
          USING ERRCODE = '42501', DETAIL = 'Migration 123, ruling 2.';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.projects pr
                      WHERE pr.id = NEW.project_id
                        AND pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())) THEN
        RAISE EXCEPTION 'only a member of the project''s paid lead agency reviews its ledger'
          USING ERRCODE = '42501', DETAIL = 'Migration 123.';
      END IF;
      NEW.reviewed_at := now();
      NEW.reviewed_by := auth.uid();
    ELSIF NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by THEN
      RAISE EXCEPTION 'reviewed_at and reviewed_by are set by a review only'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;

    -- An original's amount never drops below what has been refunded against it.
    IF NEW.amount IS DISTINCT FROM OLD.amount THEN
      SELECT coalesce(sum(-le.amount), 0) INTO v_sum
        FROM public.ledger_entries le
       WHERE le.project_id = NEW.project_id AND le.refund_of = NEW.id AND le.voided_at IS NULL;
      IF v_sum > 0 AND NEW.amount < v_sum THEN
        RAISE EXCEPTION 'this entry has % refunded against it; its amount cannot drop below that', v_sum
          USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 6.';
      END IF;
    END IF;
  END IF;

  -- Ruling 6: check the refund whenever it is linked, re-priced or un-voided.
  IF NEW.refund_of IS NOT NULL AND NEW.voided_at IS NULL
     AND (TG_OP = 'INSERT' OR OLD.refund_of IS NULL OR NEW.amount IS DISTINCT FROM OLD.amount OR OLD.voided_at IS NOT NULL) THEN
    IF NEW.amount >= 0 THEN
      RAISE EXCEPTION 'a refund is a negative amount'
        USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 6.';
    END IF;
    SELECT le.amount, le.refund_of, le.voided_at, true INTO v_amount, v_is_refund, v_voided, v_found
      FROM public.ledger_entries le
     WHERE le.project_id = NEW.project_id AND le.id = NEW.refund_of
       FOR UPDATE;
    -- Not visible or not in this project: the composite foreign key answers (23503).
    IF coalesce(v_found, false) THEN
      IF v_amount <= 0 OR v_is_refund IS NOT NULL OR v_voided IS NOT NULL THEN
        RAISE EXCEPTION 'a refund links to a non-voided original entry with a positive amount, never to another refund'
          USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 6.';
      END IF;
      SELECT coalesce(sum(-le.amount), 0) INTO v_sum
        FROM public.ledger_entries le
       WHERE le.project_id = NEW.project_id AND le.refund_of = NEW.refund_of AND le.voided_at IS NULL AND le.id <> NEW.id;
      IF v_sum + (-NEW.amount) > v_amount THEN
        RAISE EXCEPTION 'refunds against this entry would total % of its %', v_sum + (-NEW.amount), v_amount
          USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 6: a partial refund is at most the whole.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.ledger_entries_feeder_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.ledger_entries_feeder_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.ledger_entries_feeder_guard() FROM authenticated;

CREATE TRIGGER ledger_entries_feeder_guard
  BEFORE INSERT OR UPDATE ON public.ledger_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.ledger_entries_feeder_guard();


-- ---------------------------------------------------------------------
-- 4c. THE INGEST GUARD (RULING 1; PLAN SECTION 6).
-- ---------------------------------------------------------------------
CREATE FUNCTION public.budget_document_ingests_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_kind text;
  v_side text;
  v_path text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' OR NEW.attempts <> 0 OR NEW.error_code IS NOT NULL
       OR NEW.pages_total IS NOT NULL OR NEW.pages_failed IS NOT NULL OR NEW.entries_found IS NOT NULL THEN
      RAISE EXCEPTION 'a new ingest is queued, with no attempts, counts or error'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    IF NEW.uploaded_by IS NOT NULL AND NEW.uploaded_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'uploaded_by is the caller'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    NEW.uploaded_by := auth.uid();

    SELECT sd.kind, sd.uploader_side, sd.blob_path INTO v_kind, v_side, v_path
      FROM public.source_documents sd
     WHERE sd.project_id = NEW.project_id AND sd.id = NEW.document_id;
    IF v_kind IS NULL THEN
      RAISE EXCEPTION 'the ingest names no document of this project that the caller can see'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    -- Phase 1 reads agency files only. The stored path carries the same hash (ruling 8 shape).
    IF v_kind <> 'file' OR v_side <> 'agency'
       OR v_path IS NULL OR v_path NOT LIKE ('%/' || NEW.content_sha256 || '.%') THEN
      RAISE EXCEPTION 'an ingest is for an agency file document whose stored path carries this hash'
        USING ERRCODE = '23514', DETAIL = 'Migration 123, phase 1 is agency-only.';
    END IF;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF NEW.document_id IS DISTINCT FROM OLD.document_id OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256 OR NEW.content_type IS DISTINCT FROM OLD.content_type
     OR NEW.byte_size IS DISTINCT FROM OLD.byte_size OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'an ingest''s document, project, hash, type, size, uploader and created_at are immutable'
      USING ERRCODE = '23514', DETAIL = 'Migration 123.';
  END IF;

  IF NEW.state = 'extracting' AND (OLD.state <> 'extracting' OR NEW.attempts IS DISTINCT FROM OLD.attempts) THEN
    -- A claim: from queued or failed, or a reclaim of an extraction stale for ten minutes.
    IF NOT (OLD.state IN ('queued', 'failed')
            OR (OLD.state = 'extracting' AND OLD.updated_at < now() - interval '10 minutes')) THEN
      RAISE EXCEPTION 'an extraction can start only from queued or failed (or a stale extraction), not %', OLD.state
        USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 1.';
    END IF;
    IF OLD.attempts >= 5 THEN
      RAISE EXCEPTION 'this document has been tried % times; enter its receipts by hand', OLD.attempts
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    -- Never extract twice into the ledger.
    IF EXISTS (SELECT 1 FROM public.ledger_entries le
                WHERE le.project_id = NEW.project_id AND le.source_document_id = NEW.document_id) THEN
      RAISE EXCEPTION 'this document already has ledger entries; it is not extracted again'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
    NEW.attempts      := OLD.attempts + 1;
    NEW.error_code    := NULL;
    NEW.pages_total   := NULL;
    NEW.pages_failed  := NULL;
    NEW.entries_found := NULL;
  ELSIF NEW.state IS DISTINCT FROM OLD.state THEN
    IF NOT (OLD.state = 'extracting' AND NEW.state IN ('extracted', 'partial', 'failed')) THEN
      RAISE EXCEPTION 'an ingest cannot move from % to %', OLD.state, NEW.state
        USING ERRCODE = '23514', DETAIL = 'Migration 123, ruling 1.';
    END IF;
    IF NEW.attempts IS DISTINCT FROM OLD.attempts THEN
      RAISE EXCEPTION 'attempts is counted by the guard'
        USING ERRCODE = '23514', DETAIL = 'Migration 123.';
    END IF;
  ELSIF NEW.error_code IS DISTINCT FROM OLD.error_code OR NEW.pages_total IS DISTINCT FROM OLD.pages_total
        OR NEW.pages_failed IS DISTINCT FROM OLD.pages_failed OR NEW.entries_found IS DISTINCT FROM OLD.entries_found
        OR NEW.attempts IS DISTINCT FROM OLD.attempts THEN
    RAISE EXCEPTION 'an ingest''s result is written only when its state changes'
      USING ERRCODE = '23514', DETAIL = 'Migration 123.';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.budget_document_ingests_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.budget_document_ingests_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.budget_document_ingests_guard() FROM authenticated;

CREATE TRIGGER budget_document_ingests_guard
  BEFORE INSERT OR UPDATE ON public.budget_document_ingests
  FOR EACH ROW
  EXECUTE FUNCTION public.budget_document_ingests_guard();


-- ---------------------------------------------------------------------
-- 5. REGISTER AN UPLOADED FILE, CONVERGENTLY (PLAN SECTION 6 STEP 1).
--
-- One transaction: the source document and its ingest row, or the document already holding these
-- bytes in this project. SECURITY INVOKER: both inserts run under the caller's policies and the
-- guards above. The explicit gate comes first so a caller who is not the project's paid lead agency
-- gets 42501 and nothing is written.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.budget_feeder_register_document(
  p_project_id   uuid,
  p_document_id  uuid,
  p_file_name    text,
  p_blob_path    text,
  p_sha256       text,
  p_content_type text,
  p_byte_size    integer
)
RETURNS TABLE (r_document_id uuid, r_created boolean)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_existing uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.projects pr
                  WHERE pr.id = p_project_id
                    AND pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())) THEN
    RAISE EXCEPTION 'budget_feeder_register_document: project % is not the caller''s paid lead agency''s', p_project_id
      USING ERRCODE = '42501';
  END IF;

  SELECT i.document_id INTO v_existing
    FROM public.budget_document_ingests i
   WHERE i.project_id = p_project_id AND i.content_sha256 = p_sha256;
  IF v_existing IS NOT NULL THEN
    RETURN QUERY SELECT v_existing, false;
    RETURN;
  END IF;

  BEGIN
    INSERT INTO public.source_documents (id, project_id, partnership_id, uploader_side, visible_to_vendor, kind, file_name, blob_path)
    VALUES (p_document_id, p_project_id, NULL, 'agency', false, 'file', p_file_name, p_blob_path);
    INSERT INTO public.budget_document_ingests (document_id, project_id, content_sha256, content_type, byte_size)
    VALUES (p_document_id, p_project_id, p_sha256, p_content_type, p_byte_size);
  EXCEPTION WHEN unique_violation THEN
    -- A concurrent upload of the same bytes won; converge on it.
    SELECT i.document_id INTO v_existing
      FROM public.budget_document_ingests i
     WHERE i.project_id = p_project_id AND i.content_sha256 = p_sha256;
    IF v_existing IS NULL THEN
      RAISE;
    END IF;
    RETURN QUERY SELECT v_existing, false;
    RETURN;
  END;

  RETURN QUERY SELECT p_document_id, true;
END;
$fn$;

COMMENT ON FUNCTION public.budget_feeder_register_document(uuid, uuid, text, text, text, text, integer) IS
  'Migration 123. Records an uploaded agency FILE document and its queued ingest row in one transaction, '
  'or returns the document already holding the same bytes (SHA-256) in this project (r_created false). '
  'SECURITY INVOKER; 42501 unless the project belongs to the caller''s paid lead agency. The path must '
  'follow ruling 8 (source_documents_feeder_guard).';

REVOKE EXECUTE ON FUNCTION public.budget_feeder_register_document(uuid, uuid, text, text, text, text, integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.budget_feeder_register_document(uuid, uuid, text, text, text, text, integer) FROM anon;
GRANT  EXECUTE ON FUNCTION public.budget_feeder_register_document(uuid, uuid, text, text, text, text, integer) TO authenticated;


-- ---------------------------------------------------------------------
-- 6. PRIVILEGES AND ROW LEVEL SECURITY ON THE NEW TABLE ONLY (104's R7 pattern).
-- ---------------------------------------------------------------------
REVOKE ALL ON TABLE public.budget_document_ingests FROM PUBLIC;
REVOKE ALL ON TABLE public.budget_document_ingests FROM anon;
REVOKE ALL ON TABLE public.budget_document_ingests FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.budget_document_ingests TO authenticated;
GRANT ALL ON TABLE public.budget_document_ingests TO service_role;

ALTER TABLE public.budget_document_ingests ENABLE ROW LEVEL SECURITY;

-- THE PAID LEAD AGENCY ONLY. No vendor policy, no DELETE policy (ruling 4: nothing is purged).
CREATE POLICY "budget_document_ingests_agency_select"
  ON public.budget_document_ingests AS PERMISSIVE FOR SELECT TO authenticated
  USING (project_id IN (
    SELECT pr.id FROM public.projects pr
    WHERE pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())));

CREATE POLICY "budget_document_ingests_agency_insert"
  ON public.budget_document_ingests AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (project_id IN (
    SELECT pr.id FROM public.projects pr
    WHERE pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())));

CREATE POLICY "budget_document_ingests_agency_update"
  ON public.budget_document_ingests AS PERMISSIVE FOR UPDATE TO authenticated
  USING      (project_id IN (
    SELECT pr.id FROM public.projects pr
    WHERE pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())))
  WITH CHECK (project_id IN (
    SELECT pr.id FROM public.projects pr
    WHERE pr.org_id IN (SELECT public.current_user_entitled_lead_org_ids())));

-- PostgREST must see the new table, columns and function at commit.
NOTIFY pgrst, 'reload schema';


-- ---------------------------------------------------------------------
-- 7. POST-CHECK AND RESULT. Any shortfall aborts the file: nothing is committed.
-- ---------------------------------------------------------------------
DO $post$
DECLARE
  v_before       text := current_setting('ligament.m123_policies', true);
  v_placeholders text := current_setting('ligament.m123_placeholders', true);
  v_after        bigint;
  v_manual       bigint;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  IF v_before IS NULL OR v_after <> v_before::bigint + 3 THEN
    RAISE EXCEPTION '123 stopped: the public policy count moved by other than 3 (before %, after %). Nothing was committed.', v_before, v_after
      USING ERRCODE = 'LG123';
  END IF;

  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'budget_document_ingests'
       AND roles = ARRAY['authenticated']::name[]
       AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%current_user_entitled_lead_org_ids%'
       AND (coalesce(qual, '') || coalesce(with_check, '')) !~* '(vendor_org_id|partnership)') <> 3
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'budget_document_ingests' AND cmd IN ('DELETE', 'ALL')) THEN
    RAISE EXCEPTION '123 stopped: budget_document_ingests does not carry exactly its three paid-lead-agency policies. Nothing was committed.'
      USING ERRCODE = 'LG123';
  END IF;

  IF (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal AND t.tgenabled::text = 'O' AND t.tgtype = 23
         AND (c.relname::text, t.tgname::text) IN (('source_documents', 'source_documents_feeder_guard'),
                                                   ('ledger_entries', 'ledger_entries_feeder_guard'),
                                                   ('budget_document_ingests', 'budget_document_ingests_guard'))) <> 3 THEN
    RAISE EXCEPTION '123 stopped: a feeder guard trigger is missing, disabled or not BEFORE INSERT OR UPDATE FOR EACH ROW. Nothing was committed.'
      USING ERRCODE = 'LG123';
  END IF;

  SELECT count(*) INTO v_manual FROM public.source_documents WHERE kind = 'manual';
  IF v_manual::text IS DISTINCT FROM v_placeholders THEN
    RAISE EXCEPTION '123 stopped: % documents are manual, but % placeholder rows were counted. Nothing was committed.', v_manual, v_placeholders
      USING ERRCODE = 'LG123';
  END IF;

  RAISE NOTICE E'123 APPLIED.\n  source_documents.kind (% manual, re-kinded from the placeholder path)\n  ledger_entries: review_state, reviewed_at, reviewed_by, suspected_duplicate_of, refund_of\n  budget_document_ingests with 3 paid-lead-agency policies; 3 feeder guards; budget_feeder_register_document\n  public policies: % before, % after',
    v_manual, v_before, v_after;
END
$post$;
-- <<< 123 BODY END
COMMIT;
