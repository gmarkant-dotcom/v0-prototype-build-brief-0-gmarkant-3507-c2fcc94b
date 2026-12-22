-- =====================================================================
-- 123 DOWN. Removes the actuals feeder's schema: the ingest table, the three guards, the register
-- function, the five ledger_entries columns and source_documents.kind; restores blob_path NOT NULL
-- and 104's source_documents_blob_path_present exactly as 104:444-445 wrote it.
--
-- AUTHORED 2026-11-06 on feat/actuals-feeder-p1. NOT RUN. OWNER-RUN, in the Supabase SQL Editor.
--
-- READ THIS FIRST. It DESTROYS feeder data: every ingest row (state, counts, hashes, uploader), every
-- review decision (review_state, reviewed_at, reviewed_by), every duplicate flag and every refund
-- link. Ledger entries, their amounts and their voids are KEPT (an entry rejected in review stays
-- voided). Files in the Blob store are not touched. Manual documents recorded after 123 with no
-- blob_path are given the old placeholder path budget/<projectId>/manual/<documentId> so NOT NULL can
-- be restored.
--
-- It refuses while any feeder data exists unless the session says so first:
--   SET LOCAL ligament.allow_drop_feeder = 'on';   -- in the same transaction, after BEGIN
-- Run it once without the setting to see what it would destroy.
--
-- No other policy, grant or trigger changes. Public policies: N before, N - 3 after.
--
-- VERIFICATION AFTER IT RUNS:
--   SELECT to_regclass('public.budget_document_ingests');                                -- EXPECTED: null
--   SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.source_documents'::regclass AND attnum > 0 AND NOT attisdropped;  -- 9
--   SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.ledger_entries'::regclass AND attnum > 0 AND NOT attisdropped;    -- 15
--   SELECT tgname FROM pg_trigger WHERE tgrelid IN ('public.source_documents'::regclass, 'public.ledger_entries'::regclass) AND NOT tgisinternal;
--     EXPECTED: source_documents_guard, ledger_entries_guard.
--
-- BEGIN is at line 32 and COMMIT is at line 122. To allow the drop, add the SET LOCAL line directly
-- after line 32.
-- =====================================================================

BEGIN;

DO $preflight$
DECLARE
  v_allow   boolean := coalesce(current_setting('ligament.allow_drop_feeder', true), '') = 'on';
  v_ingests bigint := 0;
  v_reviews bigint := 0;
  v_manual  bigint := 0;
BEGIN
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '123 down refuses to run: it must run with no end-user session (the SQL Editor role).'
      USING ERRCODE = 'LG123';
  END IF;
  IF to_regclass('public.budget_document_ingests') IS NULL THEN
    RAISE EXCEPTION '123 down refuses to run: budget_document_ingests does not exist (123 is not applied).'
      USING ERRCODE = 'LG123';
  END IF;
  EXECUTE 'SELECT count(*) FROM public.budget_document_ingests' INTO v_ingests;
  EXECUTE $q$SELECT count(*) FROM public.ledger_entries
             WHERE review_state <> 'accepted' OR reviewed_at IS NOT NULL OR suspected_duplicate_of IS NOT NULL OR refund_of IS NOT NULL$q$ INTO v_reviews;
  EXECUTE $q$SELECT count(*) FROM public.source_documents WHERE kind = 'manual' AND blob_path IS NULL$q$ INTO v_manual;
  IF (v_ingests > 0 OR v_reviews > 0 OR v_manual > 0) AND NOT v_allow THEN
    RAISE EXCEPTION '123 down refuses to run: % ingest rows, % ledger entries with a review decision, flag or refund link, and % manual documents without a path would be affected. SET LOCAL ligament.allow_drop_feeder = ''on'' after BEGIN to proceed.',
      v_ingests, v_reviews, v_manual
      USING ERRCODE = 'LG123';
  END IF;
  PERFORM set_config('ligament.m123_down_policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')::text, true);
END
$preflight$;

-- Guards first, so the data steps below are not refused by them.
DROP TRIGGER IF EXISTS source_documents_feeder_guard ON public.source_documents;
DROP TRIGGER IF EXISTS ledger_entries_feeder_guard ON public.ledger_entries;
DROP FUNCTION IF EXISTS public.source_documents_feeder_guard();
DROP FUNCTION IF EXISTS public.ledger_entries_feeder_guard();
DROP FUNCTION IF EXISTS public.budget_feeder_register_document(uuid, uuid, text, text, text, text, integer);

-- The table, its three policies, its guard and its grants.
DROP TABLE IF EXISTS public.budget_document_ingests;
DROP FUNCTION IF EXISTS public.budget_document_ingests_guard();

-- Ledger: the five columns and their constraints and indexes.
ALTER TABLE public.ledger_entries
  DROP CONSTRAINT IF EXISTS ledger_entries_refund_is_negative,
  DROP CONSTRAINT IF EXISTS ledger_entries_refund_not_self,
  DROP CONSTRAINT IF EXISTS ledger_entries_refund_of_fkey,
  DROP CONSTRAINT IF EXISTS ledger_entries_suspected_duplicate_not_self,
  DROP CONSTRAINT IF EXISTS ledger_entries_suspected_duplicate_fkey,
  DROP CONSTRAINT IF EXISTS ledger_entries_reviewed_together,
  DROP CONSTRAINT IF EXISTS ledger_entries_rejected_is_voided,
  DROP CONSTRAINT IF EXISTS ledger_entries_review_state_check;
DROP INDEX IF EXISTS public.ledger_entries_review_queue_idx;
DROP INDEX IF EXISTS public.ledger_entries_suspected_duplicate_idx;
DROP INDEX IF EXISTS public.ledger_entries_refund_of_idx;
ALTER TABLE public.ledger_entries
  DROP COLUMN IF EXISTS refund_of,
  DROP COLUMN IF EXISTS suspected_duplicate_of,
  DROP COLUMN IF EXISTS reviewed_by,
  DROP COLUMN IF EXISTS reviewed_at,
  DROP COLUMN IF EXISTS review_state;

-- Source documents: a placeholder path for manual rows with none, then 104's shape.
UPDATE public.source_documents
   SET blob_path = 'budget/' || project_id::text || '/manual/' || id::text
 WHERE blob_path IS NULL;
ALTER TABLE public.source_documents
  DROP CONSTRAINT IF EXISTS source_documents_file_has_blob,
  DROP CONSTRAINT IF EXISTS source_documents_manual_is_agency,
  DROP CONSTRAINT IF EXISTS source_documents_kind_check,
  DROP CONSTRAINT IF EXISTS source_documents_blob_path_present;
ALTER TABLE public.source_documents DROP COLUMN IF EXISTS kind;
ALTER TABLE public.source_documents ALTER COLUMN blob_path SET NOT NULL;
ALTER TABLE public.source_documents
  ADD CONSTRAINT source_documents_blob_path_present CHECK (btrim(blob_path) <> '');

NOTIFY pgrst, 'reload schema';

DO $post$
DECLARE
  v_before bigint := current_setting('ligament.m123_down_policies', true)::bigint;
  v_after  bigint := (SELECT count(*) FROM pg_policies WHERE schemaname = 'public');
BEGIN
  IF to_regclass('public.budget_document_ingests') IS NOT NULL OR v_after <> v_before - 3 THEN
    RAISE EXCEPTION '123 down stopped: the table is still there or the policy count did not drop by 3 (before %, after %). Nothing was committed.', v_before, v_after
      USING ERRCODE = 'LG123';
  END IF;
  RAISE NOTICE '123 DOWN DONE: feeder schema removed; public policies % before, % after.', v_before, v_after;
END
$post$;

COMMIT;
