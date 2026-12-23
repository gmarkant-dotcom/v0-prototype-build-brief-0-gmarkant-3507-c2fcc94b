-- =====================================================================
-- 129 DOWN. Puts the database back to where 128 left it: no vendor invoices, no readings, 103's and 124's
-- guards and lists, and the thirteen notification types.
--
-- AUTHORED 2026-12-23 on feat/129-vendor-invoices. NOT RUN on the live database. OWNER-RUN, in the
-- Supabase SQL Editor.
--
-- READ THIS FIRST. It would delete every vendor invoice: what was sent, whether it was accepted, returned or
-- withdrawn, by whom, and the reason; every AI reading; and the invoice notifications. So it REFUSES while
-- any of those exist, and says how many, unless, in the same transaction and before it runs:
--   SET LOCAL ligament.allow_129_data_loss = 'on';
-- (118's down-file precedent.) Paste that line after BEGIN; below to override. Copy the rows out first.
--
-- WHAT STAYS, EVEN THEN. The ledger entries of accepted invoices, so no project's Actual moves. The vendors'
-- documents and their files, which the vendor can still see. A milestone that became invoiced. The activity
-- entries, which vendors can no longer read.
-- WARNING: if 129 is applied again afterwards, those invoices do not come back.
--
-- The code of feat/129-vendor-invoices keeps working after it: its screens say the feature is not switched on.
--
-- VERIFICATION AFTER IT RUNS:
--   SELECT to_regclass('public.vendor_invoices'), to_regclass('public.vendor_invoice_readings');  -- EXPECTED: null, null
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'public';                                 -- EXPECTED: 5 fewer (164)
--
-- BEGIN is at line 27 and COMMIT is at line 328.

BEGIN;
DO $preflight$
DECLARE
  v_waiting  bigint;
  v_accepted bigint;
  v_other    bigint;
  v_readings bigint;
  v_notes    bigint;
BEGIN
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '129 down refuses to run: it must run with no end-user session (the SQL Editor role).' USING ERRCODE = 'LG129';
  END IF;
  IF to_regclass('public.vendor_invoices') IS NULL OR to_regclass('public.vendor_invoice_readings') IS NULL
     OR to_regprocedure('public.accept_vendor_invoice(uuid, uuid, uuid, numeric)') IS NULL THEN
    RAISE EXCEPTION '129 down refuses to run: 129 is not applied here.' USING ERRCODE = 'LG129';
  END IF;

  -- Nobody may add a row between the count and the drop.
  LOCK TABLE public.vendor_invoices, public.vendor_invoice_readings, public.source_documents, public.ledger_entries, public.notifications
    IN SHARE ROW EXCLUSIVE MODE;
  SELECT count(*) FILTER (WHERE status = 'submitted'), count(*) FILTER (WHERE status = 'accepted'), count(*) FILTER (WHERE status IN ('returned', 'withdrawn'))
    INTO v_waiting, v_accepted, v_other FROM public.vendor_invoices;
  SELECT count(*) INTO v_readings FROM public.vendor_invoice_readings;
  SELECT count(*) INTO v_notes FROM public.notifications WHERE type IN ('invoice_submitted', 'invoice_accepted', 'invoice_returned');
  IF v_waiting + v_accepted + v_other + v_readings + v_notes > 0
     AND coalesce(current_setting('ligament.allow_129_data_loss', true), '') <> 'on' THEN
    RAISE EXCEPTION '129 down refuses to run: it would lose % waiting, % accepted and % returned or withdrawn invoice(s), % AI reading(s) and % notification(s).', v_waiting, v_accepted, v_other, v_readings, v_notes
      USING ERRCODE = 'LG129',
            HINT = 'Copy them out first. To go ahead anyway: SET LOCAL ligament.allow_129_data_loss = ''on''; in this transaction, before this block.';
  END IF;
  PERFORM set_config('ligament.m129_policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')::text, true);
END
$preflight$;

-- F. The notification types.
DELETE FROM public.notifications WHERE type IN ('invoice_submitted', 'invoice_accepted', 'invoice_returned');
ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type = ANY (ARRAY['partnership_invitation'::text, 'partnership_accepted'::text, 'project_assignment'::text, 'project_accepted'::text,
    'project_declined'::text, 'new_message'::text, 'document_uploaded'::text, 'project_awarded'::text, 'partnership_declined'::text,
    'onboarding_deployed'::text, 'bid_submitted'::text, 'rfp_closed'::text, 'rfp_not_selected'::text]));

-- E. The activity feed, word for word as 104, 122 and 124 left it.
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

  ELSE
    RAISE EXCEPTION 'A vendor cannot write that activity entry.'
      USING ERRCODE = '42501', DETAIL = format('Event type %s is not one a vendor may write (migration 124, ruling 29).', coalesce(NEW.event_type, 'NULL'));
  END IF;

  RETURN NEW;
END;
$function$;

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
    'status_update.post'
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

-- The four ways in, then D.
DROP FUNCTION public.submit_vendor_invoice(uuid, uuid, uuid, text, text, text, text, integer, numeric, text, date, text, uuid, uuid);
DROP FUNCTION public.withdraw_vendor_invoice(uuid);
DROP FUNCTION public.accept_vendor_invoice(uuid, uuid, uuid, numeric);
DROP FUNCTION public.return_vendor_invoice(uuid, text);
DROP TRIGGER ledger_entries_vendor_document_guard ON public.ledger_entries;
DROP FUNCTION public.ledger_entries_vendor_document_guard();

-- C. 103's guard, word for word.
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

  IF TG_OP = 'INSERT' AND NEW.uploader_side = 'vendor'
     AND v_status IS DISTINCT FROM 'active' AND v_status IS DISTINCT FROM 'suspended' THEN
    RAISE EXCEPTION 'source_documents: a vendor document can only be filed while partnership % is active or suspended (it is %)',
      NEW.partnership_id, coalesce(v_status, 'unknown')
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.uploader_side IS DISTINCT FROM OLD.uploader_side THEN
      RAISE EXCEPTION 'source_documents.project_id and uploader_side are immutable (the vendor''s right to a document it provided cannot be revoked by an update)'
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

-- B and A.
DROP TABLE public.vendor_invoice_readings;
DROP FUNCTION public.vendor_invoice_readings_guard();
DROP TABLE public.vendor_invoices;
DROP FUNCTION public.vendor_invoices_guard();

DO $post$
DECLARE
  v_before bigint := current_setting('ligament.m129_policies', true)::bigint;
  v_after  bigint;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  IF v_after IS DISTINCT FROM v_before - 5 THEN
    RAISE EXCEPTION '129 down stopped: % public policies, expected %. Nothing was committed.', v_after, v_before - 5 USING ERRCODE = 'LG129';
  END IF;
  RAISE NOTICE '129 REMOVED: public policies % before, % after.', v_before, v_after;
END
$post$;
COMMIT;
