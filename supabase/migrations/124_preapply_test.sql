-- =====================================================================
-- 124 PRE-APPLY TEST. ONE PASTE. APPLIES 124, READS AND WRITES, THEN ROLLS BACK.
--
-- AUTHORED 2026-12-22 on feat/124-write-rules (unattended run). Run against a local copy of the live
-- structure with fictional rows, never against the live database. OWNER-RUN, in the Supabase SQL Editor,
-- after 122 and 126 are applied (123, 125 and 127 may be in or not).
--
-- The migration code inside the $m124$ string is 124_vendor_write_rules.sql from the line
-- "-- >>> 124 BODY START" to the line "-- <<< 124 BODY END" inclusive, byte for byte: the whole body
-- between BEGIN; and COMMIT;. If you edit the migration, re-copy the marked block here.
--
-- HOW TO READ THE RESULT. It ALWAYS ends in a red error box: that is the rollback. Read the first line.
--   SAFE TO APPLY 124.      every assertion passed.
--   DO NOT APPLY 124 ...    read the FAIL or INCONCLUSIVE rows.
--   124 ITSELF RAISED ...   the migration refused or failed. Nothing else was judged; the box holds the
--                           database's own error with its detail, hint and context.
--
-- WHAT IT NEEDS FROM THE LIVE DATABASE: five user profiles with an email. Nothing else. It makes its own
-- organizations, memberships, partnerships, projects, assignments, RFPs, bids, milestones and requests,
-- all named LG124, so it gives a full answer on a database with no project at all. The five people are
-- only borrowed as signed-in users of those throwaway organizations. No live row is changed, no live name
-- or email is printed, and all of it is rolled back.
--
-- It runs every scenario BEFORE 124 and AFTER 124, each in its own savepoint. A write scenario is judged
-- by what the database holds afterwards, read with the owner's rights.
--
-- WHAT 124 MUST SHOW
--   M  the feed: each entry the product writes still lands, before and after; one about another company's
--      RFP or bid, another project, another date or a made-up text does not.
--   I  ruling 31: accepting or declining an invitation still reaches the feed; a false one does not.
--   G  the agency's own entries, and one naming another agency's partnership.
--   R  invitation requests.  A  partner invitations.  V  vouches.  P  payment milestones.
--   D  onboarding deployments.  S  the policies, grants, functions, triggers and rows.
-- =====================================================================

DO $test$
DECLARE
  c_expected CONSTANT integer := 93;
  v_body     CONSTANT text := $m124$
-- >>> 124 BODY START
-- ---------------------------------------------------------------------
-- 0. FAIL-CLOSED PRE-FLIGHT, INSIDE THE TRANSACTION. Nothing is written before it.
-- ---------------------------------------------------------------------
DO $preflight$
DECLARE
  c_tables CONSTANT text[] := ARRAY['agency_partner_invitations', 'invitation_requests', 'milestone_events',
                                    'onboarding_deployments', 'partner_vouches', 'payment_milestones'];
  -- The policies 124 keeps, as table|name|command.
  c_kept CONSTANT text[] := ARRAY[
    'agency_partner_invitations|Agencies can create invitations|INSERT',
    'agency_partner_invitations|Agencies can update their invitations|UPDATE',
    'agency_partner_invitations|Agencies can view their sent invitations|SELECT',
    'invitation_requests|Partners can create requests|INSERT',
    'invitation_requests|Partners can view own requests|SELECT',
    'milestone_events|Counterparty reads whitelisted milestone events|SELECT',
    'milestone_events|Members insert own company milestone events|INSERT',
    'milestone_events|Members read own company milestone events|SELECT',
    'milestone_events|Vendors insert own company milestone events|INSERT',
    'onboarding_deployments|Agencies manage onboarding deployments for own projects|ALL',
    'onboarding_deployments|Partners read onboarding deployments for their assignments|SELECT',
    'partner_vouches|Agencies can remove their vouch|DELETE',
    'partner_vouches|Agencies can vouch|INSERT',
    'partner_vouches|Vouchers read their own company vouches|SELECT',
    'payment_milestones|Agency can manage payment milestones|ALL',
    'payment_milestones|Partners can view their payment milestones|SELECT',
    'payment_milestones|Partners read payment milestones for their partnerships|SELECT',
    'payment_milestones|Partners read their payment milestones|SELECT'];
  c_dropped CONSTANT text[] := ARRAY[
    'agency_partner_invitations|Partners can update received invitations|UPDATE',
    'agency_partner_invitations|Partners can view their received invitations|SELECT',
    'invitation_requests|Agencies can update requests to their email|UPDATE',
    'invitation_requests|Agencies can view requests to their email|SELECT'];
  v_present boolean := to_regprocedure('public.milestone_events_write_guard()') IS NOT NULL;
  v_list    text;
  v_n       bigint;
  r         record;
BEGIN
  -- 118's trusted path. Never weaken a guard to make this pass.
  IF auth.uid() IS NOT NULL OR current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '124 refuses to run: it must run with no end-user session (the SQL Editor role). auth.uid() is %, current_user is %.', auth.uid(), current_user
      USING ERRCODE = 'LG124';
  END IF;
  IF to_regprocedure('public.current_user_org_ids()') IS NULL THEN
    RAISE EXCEPTION '124 refuses to run: public.current_user_org_ids() does not exist (079).' USING ERRCODE = 'LG124';
  END IF;

  -- 122: its assignment guard ties an assignment's project to the partnership's lead, and keeps a vendor
  -- from writing the award the feed guard trusts.
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                  WHERE t.tgrelid = to_regclass('public.project_assignments')
                    AND t.tgname::text = 'project_assignments_write_guard' AND t.tgenabled::text = 'O' AND t.tgtype = 23
                    AND p.pronamespace = 'public'::regnamespace AND p.proname::text = 'project_assignments_write_guard'
                    AND p.prosrc LIKE '%NEW.status NOT IN (''accepted'', ''declined'')%') THEN
    RAISE EXCEPTION '124 refuses to run: migration 122 is not applied as written (project_assignments_write_guard is missing, disabled or different). Apply 122 first.'
      USING ERRCODE = 'LG124';
  END IF;

  -- 126: the only way a vendor session learns which organization owns a project.
  IF to_regprocedure('public.vendor_awarded_projects(uuid[])') IS NULL THEN
    RAISE EXCEPTION '124 refuses to run: 126 is not applied (vendor_awarded_projects(uuid[]) is missing). Apply 122, then 126, then 124.'
      USING ERRCODE = 'LG124';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = to_regprocedure('public.vendor_awarded_projects(uuid[])'))
     OR NOT has_function_privilege('authenticated', 'public.vendor_awarded_projects(uuid[])', 'EXECUTE')
     OR has_function_privilege('anon', 'public.vendor_awarded_projects(uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION '124 refuses to run: vendor_awarded_projects(uuid[]) is not as 126 left it (SECURITY DEFINER, EXECUTE to authenticated and not to anon).'
      USING ERRCODE = 'LG124';
  END IF;

  -- The seven types the guard knows. An eighth would be refused by it, so it must be classified first.
  IF to_regprocedure('public.vendor_emittable_event_types()') IS NULL
     OR (SELECT array_agg(x ORDER BY x COLLATE "C") FROM unnest(public.vendor_emittable_event_types()) x)
        IS DISTINCT FROM ARRAY['bid.revise', 'bid.submit', 'invitation.accept', 'invitation.decline', 'nda.acknowledge', 'rfp.view', 'status_update.post'] THEN
    RAISE EXCEPTION '124 refuses to run: vendor_emittable_event_types() is not the seven types of migration 088. The feed guard must be taught the new one first.'
      USING ERRCODE = 'LG124';
  END IF;

  SELECT string_agg(w.t, ', ' ORDER BY w.t) INTO v_list FROM unnest(c_tables) AS w(t)
   WHERE NOT coalesce((SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass('public.' || w.t)), false);
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '124 refuses to run: missing, or row level security is not enabled: %.', v_list USING ERRCODE = 'LG124';
  END IF;

  -- Exactly the policies expected. Dropping one closes nothing if another one still admits the write.
  SELECT string_agg(tablename || '."' || policyname || '" (' || cmd || ')', ', ' ORDER BY tablename, policyname) INTO v_list
    FROM pg_policies
   WHERE schemaname = 'public' AND tablename = ANY (c_tables)
     AND NOT ((tablename || '|' || policyname || '|' || cmd) = ANY (c_kept || c_dropped));
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '124 refuses to run: unexpected policy: %. Read P2.', v_list USING ERRCODE = 'LG124';
  END IF;
  SELECT count(*) INTO v_n FROM pg_policies
   WHERE schemaname = 'public' AND (tablename || '|' || policyname || '|' || cmd) = ANY (c_dropped);
  IF v_n <> (CASE WHEN v_present THEN 0 ELSE array_length(c_dropped, 1) END)
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
          AND (tablename || '|' || policyname || '|' || cmd) = ANY (c_kept)) <> array_length(c_kept, 1)
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = ANY (c_tables)
                 AND (roles <> ARRAY['authenticated']::name[] OR permissive <> 'PERMISSIVE')) THEN
    RAISE EXCEPTION '124 refuses to run: the six tables do not carry the % policies expected (one is missing, renamed, not PERMISSIVE TO authenticated, or a policy 124 drops is in the wrong state). Read P2.',
      array_length(c_kept, 1) + CASE WHEN v_present THEN 0 ELSE array_length(c_dropped, 1) END
      USING ERRCODE = 'LG124';
  END IF;

  -- The four altered policies read as 079 and 080 wrote them, or as 124 did on a re-run. Each is found by
  -- what it must hold (has) and by the condition 124 adds (adds).
  SELECT string_agg('"' || w.n || '"', ', ' ORDER BY w.n) INTO v_list
    FROM (VALUES
      ('milestone_events', 'Members insert own company milestone events', '%actor_side = ''agency''%actor_id = auth.uid()%', '%p.lead_org_id = milestone_events.org_id%'),
      ('partner_vouches', 'Agencies can vouch', '%lead_org_id IN%', '%vendor_org_id <> lead_org_id%'),
      ('payment_milestones', 'Agency can manage payment milestones', '%project_id IN%pr.org_id IN%', '%p.lead_org_id = pr.org_id%'),
      ('onboarding_deployments', 'Agencies manage onboarding deployments for own projects', '%project_id IN%pr.org_id IN%', '%pa.project_id = onboarding_deployments.project_id%')) AS w(t, n, has, adds)
   WHERE NOT EXISTS (SELECT 1 FROM pg_policies k WHERE k.schemaname = 'public' AND k.tablename = w.t AND k.policyname = w.n
                      AND k.with_check LIKE w.has AND k.with_check LIKE '%current_user_org_ids%'
                      AND (k.with_check LIKE w.adds) = v_present);
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '124 refuses to run: not as 079, 080 or 124 wrote it: %. Read P2.', v_list USING ERRCODE = 'LG124';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'milestone_events'
                  AND policyname = 'Vendors insert own company milestone events'
                  AND with_check LIKE '%actor_id = auth.uid()%' AND with_check LIKE '%actor_email IS NULL%'
                  AND with_check LIKE '%vendor_emittable_event_types%' AND with_check LIKE '%p.vendor_org_id = milestone_events.vendor_org_id%'
                  AND with_check LIKE '%p.lead_org_id = milestone_events.org_id%') THEN
    RAISE EXCEPTION '124 refuses to run: "Vendors insert own company milestone events" is not as 100 wrote it. Read P2.' USING ERRCODE = 'LG124';
  END IF;

  SELECT string_agg(c.relname::text || '.' || t.tgname::text, ', ' ORDER BY c.relname, t.tgname) INTO v_list
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
   WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal AND c.relname::text = ANY (c_tables)
     AND t.tgname::text NOT IN ('milestone_events_write_guard', 'invitation_requests_write_guard');
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '124 refuses to run: unexpected trigger: %. Its writes must be classified first.', v_list USING ERRCODE = 'LG124';
  END IF;

  -- The exact columns of the two guarded tables (live structure, 2026-12-22), and the defaults the guards
  -- compare with.
  FOR r IN
    SELECT * FROM (VALUES
      ('milestone_events', ARRAY['actor_email', 'actor_id', 'actor_side', 'created_at', 'event_type', 'id', 'org_id',
                                 'partnership_id', 'payload', 'subject_id', 'subject_type', 'vendor_org_id']),
      ('invitation_requests', ARRAY['agency_email', 'agency_name', 'created_at', 'id', 'message', 'reviewed_at', 'status', 'vendor_org_id'])
    ) AS w(t, cols)
  LOOP
    SELECT string_agg(k.column_name, ', ' ORDER BY k.column_name COLLATE "C") INTO v_list
      FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = r.t;
    IF v_list IS DISTINCT FROM array_to_string(r.cols, ', ') THEN
      RAISE EXCEPTION '124 refuses to run: %''s columns are (%), not (%).', r.t, v_list, array_to_string(r.cols, ', ') USING ERRCODE = 'LG124';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = r.t
                    AND k.column_name = 'created_at' AND k.column_default = 'now()') THEN
      RAISE EXCEPTION '124 refuses to run: %.created_at does not default to now().', r.t USING ERRCODE = 'LG124';
    END IF;
  END LOOP;

  -- DRIFT. The same counts as supabase/sql-checks/124-drift.sql. The owner decides these rows; 124 does not.
  SELECT string_agg(d.item || ' ' || d.what || ': ' || d.n, '; ' ORDER BY d.item) INTO v_list
    FROM (
      SELECT 'B1' AS item, 'feed rows dated in the future' AS what, count(*) AS n
        FROM public.milestone_events e WHERE e.created_at > now()
      UNION ALL
      -- A row whose subject was deleted since is not counted: deleting a project leaves its feed rows.
      SELECT 'B2', 'vendor feed rows whose subject is another company''s', count(*)
        FROM public.milestone_events e
       WHERE e.actor_side = 'vendor' AND e.actor_id IS NOT NULL
         AND (NOT (e.event_type = ANY (public.vendor_emittable_event_types()))
              OR EXISTS (SELECT 1 FROM public.partner_rfp_inbox i WHERE e.subject_type = 'rfp_inbox' AND i.id = e.subject_id
                          AND i.lead_org_id <> e.org_id)
              OR EXISTS (SELECT 1 FROM public.partner_rfp_responses b WHERE e.subject_type = 'bid' AND b.id = e.subject_id
                          AND (b.lead_org_id <> e.org_id OR b.vendor_org_id IS DISTINCT FROM e.vendor_org_id))
              OR EXISTS (SELECT 1 FROM public.projects pr WHERE e.subject_type = 'project' AND pr.id = e.subject_id
                          AND pr.org_id <> e.org_id)
              OR (e.subject_type = 'partnership' AND e.partnership_id IS NOT NULL AND e.subject_id IS DISTINCT FROM e.partnership_id))
      UNION ALL
      SELECT 'B3', 'agency feed rows naming another agency''s partnership', count(*)
        FROM public.milestone_events e JOIN public.partnerships p ON p.id = e.partnership_id
       WHERE e.actor_side = 'agency' AND p.lead_org_id <> e.org_id
      UNION ALL
      SELECT 'B4', 'invitation requests that are not pending', count(*)
        FROM public.invitation_requests q WHERE q.status IS DISTINCT FROM 'pending'
      UNION ALL
      SELECT 'B5', 'invitation requests with a review date, or no or a future created date', count(*)
        FROM public.invitation_requests q WHERE q.reviewed_at IS NOT NULL OR q.created_at IS NULL OR q.created_at > now()
      UNION ALL
      SELECT 'B6', 'agency_partner_invitations rows (the table is unused)', count(*) FROM public.agency_partner_invitations
      UNION ALL
      SELECT 'B7', 'organizations that vouched for themselves', count(*)
        FROM public.partner_vouches v WHERE v.vendor_org_id = v.lead_org_id
      UNION ALL
      SELECT 'B8', 'payment milestones whose partnership is not led by the project''s organization', count(*)
        FROM public.payment_milestones m JOIN public.projects pr ON pr.id = m.project_id JOIN public.partnerships p ON p.id = m.partnership_id
       WHERE p.lead_org_id <> pr.org_id
      UNION ALL
      SELECT 'B9', 'onboarding deployments whose assignment is on another project', count(*)
        FROM public.onboarding_deployments o JOIN public.project_assignments a ON a.id = o.assignment_id
       WHERE a.project_id <> o.project_id) AS d
   WHERE d.n > 0;
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION '124 refuses to run: existing rows break a rule 124 adds. %. Run supabase/sql-checks/124-drift.sql and decide them first.', v_list
      USING ERRCODE = 'LG124';
  END IF;

  PERFORM set_config('ligament.m124_present', CASE WHEN v_present THEN '1' ELSE '0' END, true);
  PERFORM set_config('ligament.m124_drops', v_n::text, true);
  PERFORM set_config('ligament.m124_policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')::text, true);
END
$preflight$;


-- ---------------------------------------------------------------------
-- 1. THE ACTIVITY FEED (rulings 29, 30, 31). The row policies still apply after this guard.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.milestone_events_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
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
$fn$;

COMMENT ON FUNCTION public.milestone_events_write_guard() IS
  'Migration 124. BEFORE INSERT on milestone_events, for every session but the trusted path and an agency row written by a '
  'member of org_id. created_at is the default; the actor is the signed-in person for their own organization; the subject is '
  'pinned per event type and the payload is rebuilt from it. invitation.accept and invitation.decline are allowed for the '
  'vendor''s own partnership only, once it is active or terminated (ruling 31).';

REVOKE ALL ON FUNCTION public.milestone_events_write_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.milestone_events_write_guard() FROM anon;
REVOKE ALL ON FUNCTION public.milestone_events_write_guard() FROM authenticated;

CREATE OR REPLACE TRIGGER milestone_events_write_guard
  BEFORE INSERT ON public.milestone_events
  FOR EACH ROW EXECUTE FUNCTION public.milestone_events_write_guard();


-- ---------------------------------------------------------------------
-- 2. INVITATION REQUESTS (ruling 34 (a)). The table names no lead organization, so no session is the
--    agency here: everyone but the trusted path is a vendor asking.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.invitation_requests_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_allow CONSTANT text[] := ARRAY['id', 'vendor_org_id', 'agency_email', 'agency_name', 'message', 'status', 'created_at'];
  v_off   text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'An invitation request cannot be changed.'
      USING ERRCODE = '42501', DETAIL = 'invitation_requests is written once by the vendor (migration 124, ruling 34).';
  END IF;

  SELECT n.key INTO v_off
    FROM jsonb_each(to_jsonb(NEW) - v_allow) n
   WHERE n.value <> 'null'::jsonb
   ORDER BY n.key
   LIMIT 1;
  IF v_off IS NULL AND NEW.status IS DISTINCT FROM 'pending' THEN
    v_off := 'status';
  END IF;
  IF v_off IS NULL AND NEW.created_at IS DISTINCT FROM now() THEN
    v_off := 'created_at';
  END IF;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'You cannot set invitation_requests.%.', v_off
      USING ERRCODE = '42501', DETAIL = 'A request names the agency and carries a message; it is pending and created_at is the default (migration 124, ruling 34).';
  END IF;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.invitation_requests_write_guard() IS
  'Migration 124. BEFORE INSERT OR UPDATE on invitation_requests, every session but the trusted path. Update: refused. Insert: '
  'vendor_org_id, agency_email, agency_name and message; pending; no review date; created_at the default (ruling 34).';

REVOKE ALL ON FUNCTION public.invitation_requests_write_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.invitation_requests_write_guard() FROM anon;
REVOKE ALL ON FUNCTION public.invitation_requests_write_guard() FROM authenticated;

CREATE OR REPLACE TRIGGER invitation_requests_write_guard
  BEFORE INSERT OR UPDATE ON public.invitation_requests
  FOR EACH ROW EXECUTE FUNCTION public.invitation_requests_write_guard();


-- ---------------------------------------------------------------------
-- 3. THE POLICIES. Four dropped, four given one more condition. USING is untouched.
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "Agencies can view requests to their email" ON public.invitation_requests;
DROP POLICY IF EXISTS "Agencies can update requests to their email" ON public.invitation_requests;
DROP POLICY IF EXISTS "Partners can view their received invitations" ON public.agency_partner_invitations;
DROP POLICY IF EXISTS "Partners can update received invitations" ON public.agency_partner_invitations;

-- 080:377-381, plus ruling 32.
ALTER POLICY "Members insert own company milestone events" ON public.milestone_events
  WITH CHECK (
    actor_side = 'agency'
    AND org_id IN (SELECT public.current_user_org_ids())
    AND (actor_id IS NULL OR actor_id = auth.uid())
    AND (partnership_id IS NULL OR EXISTS (
      SELECT 1 FROM public.partnerships p
      WHERE p.id = milestone_events.partnership_id
        AND p.lead_org_id = milestone_events.org_id))
  );

-- 079:1457, plus ruling 38.
ALTER POLICY "Agencies can vouch" ON public.partner_vouches
  WITH CHECK (
    lead_org_id IN (SELECT public.current_user_org_ids())
    AND vendor_org_id <> lead_org_id
  );

-- 079:1510-1512, plus ruling 39. partnership_id is NOT NULL.
ALTER POLICY "Agency can manage payment milestones" ON public.payment_milestones
  WITH CHECK (
    project_id IN (
      SELECT pr.id FROM public.projects pr
      WHERE pr.org_id IN (SELECT public.current_user_org_ids()))
    AND EXISTS (
      SELECT 1 FROM public.partnerships p
      JOIN public.projects pr ON p.lead_org_id = pr.org_id
      WHERE p.id = payment_milestones.partnership_id
        AND pr.id = payment_milestones.project_id)
  );

-- 079:1267-1269, plus ruling 39. The table has no partnership_id: the assignment is the vendor's link.
ALTER POLICY "Agencies manage onboarding deployments for own projects" ON public.onboarding_deployments
  WITH CHECK (
    project_id IN (
      SELECT pr.id FROM public.projects pr
      WHERE pr.org_id IN (SELECT public.current_user_org_ids()))
    AND EXISTS (
      SELECT 1 FROM public.project_assignments pa
      WHERE pa.id = onboarding_deployments.assignment_id
        AND pa.project_id = onboarding_deployments.project_id)
  );


-- ---------------------------------------------------------------------
-- 4. POST-CHECK AND RESULT. Any shortfall aborts the file: nothing is committed.
-- ---------------------------------------------------------------------
DO $post$
DECLARE
  v_before bigint := current_setting('ligament.m124_policies', true)::bigint;
  v_drops  bigint := current_setting('ligament.m124_drops', true)::bigint;
  v_after  bigint;
BEGIN
  SELECT count(*) INTO v_after FROM pg_policies WHERE schemaname = 'public';
  IF v_before - v_drops IS DISTINCT FROM v_after THEN
    RAISE EXCEPTION '124 stopped: the public policy count is %, expected % (before %, minus %). Nothing was committed.', v_after, v_before - v_drops, v_before, v_drops
      USING ERRCODE = 'LG124';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
              AND ((tablename = 'invitation_requests' AND policyname LIKE 'Agencies%')
                OR (tablename = 'agency_partner_invitations' AND policyname LIKE 'Partners%'))) THEN
    RAISE EXCEPTION '124 stopped: a policy it drops is still there. Nothing was committed.' USING ERRCODE = 'LG124';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
       AND ((policyname = 'Members insert own company milestone events' AND with_check LIKE '%p.lead_org_id = milestone_events.org_id%')
         OR (policyname = 'Agencies can vouch' AND with_check LIKE '%vendor_org_id <> lead_org_id%')
         OR (policyname = 'Agency can manage payment milestones' AND with_check LIKE '%p.lead_org_id = pr.org_id%')
         OR (policyname = 'Agencies manage onboarding deployments for own projects' AND with_check LIKE '%pa.project_id = onboarding_deployments.project_id%'))) <> 4 THEN
    RAISE EXCEPTION '124 stopped: one of the four conditions did not take. Nothing was committed.' USING ERRCODE = 'LG124';
  END IF;
  IF (SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
       WHERE t.tgenabled::text = 'O' AND NOT p.prosecdef AND p.proconfig = ARRAY['search_path=public, pg_temp']
         AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
         AND ((t.tgrelid = 'public.milestone_events'::regclass AND t.tgname = 'milestone_events_write_guard' AND t.tgtype = 7)
           OR (t.tgrelid = 'public.invitation_requests'::regclass AND t.tgname = 'invitation_requests_write_guard' AND t.tgtype = 23))) <> 2 THEN
    RAISE EXCEPTION '124 stopped: a guard is missing, disabled, executable by users, or has the wrong timing. Nothing was committed.'
      USING ERRCODE = 'LG124';
  END IF;
  RAISE NOTICE '124 %: vendor writes to the feed and to invitation requests are guarded; public policies % before, % after.',
    CASE WHEN current_setting('ligament.m124_present', true) = '1' THEN 'already applied' ELSE 'APPLIED' END, v_before, v_after;
END
$post$;
-- <<< 124 BODY END
$m124$;

  -- Borrowed people. ua: agency A. ub: agencies A and B. uv: vendors V and Q. uw: vendor W. un: neither.
  v_u uuid[]; v_ua uuid; v_ub uuid; v_uv uuid; v_uw uuid; v_un uuid; v_mail_a text; v_mail_v text;
  v_me name := current_user;

  -- Scenario SQL shapes. {A} {B} {V} {W} {Q} are the organizations, {UA} {UV} {UW} the people, {nn} a
  -- throwaway id ending in nn.
  -- A feed entry: org, vendor org, partnership, type, subject type, subject, payload.
  q_me CONSTANT text := $q$INSERT INTO public.milestone_events (id, org_id, vendor_org_id, partnership_id, actor_id, actor_side, event_type, subject_type, subject_id, payload)
    VALUES ('{99}', '%s', '%s', nullif('%s', '')::uuid, auth.uid(), 'vendor', '%s', '%s', '%s', '%s'::jsonb)$q$;
  q_ag CONSTANT text := $q$INSERT INTO public.milestone_events (id, org_id, vendor_org_id, partnership_id, actor_id, actor_side, event_type, subject_type, subject_id)
    VALUES ('{99}', '%s', NULL, nullif('%s', '')::uuid, auth.uid(), 'agency', 'vendor.invite', 'partnership', nullif('%s', '')::uuid)$q$;
  q_rd CONSTANT text := $q$SELECT coalesce((SELECT payload::text FROM public.milestone_events WHERE id = '{99}'), 'NO ROW')$q$;
  q_ir CONSTANT text := $q$INSERT INTO public.invitation_requests (id, vendor_org_id, agency_email, agency_name, message, %s) VALUES ('{98}', '{V}', 'lg124-agency@example.invalid', 'LG124', 'LG124', %s)$q$;
  q_i1 CONSTANT text := $q$SELECT coalesce((SELECT status FROM public.invitation_requests WHERE id = '{98}'), 'NO ROW')$q$;
  q_i2 CONSTANT text := $q$SELECT status || ' ' || CASE vendor_org_id WHEN '{V}' THEN 'V' ELSE 'other' END FROM public.invitation_requests WHERE id = '{70}'$q$;
  s_ap CONSTANT text := $q$INSERT INTO public.agency_partner_invitations (id, lead_org_id, vendor_org_id, partner_email, status) VALUES ('{97}', '{A}', '{V}', 'lg124@example.invalid', 'pending'), ('{96}', '{A}', NULL, (SELECT email FROM public.profiles WHERE id = '{UW}'), 'pending')$q$;
  q_ap CONSTANT text := $q$SELECT string_agg(status, ',' ORDER BY id) FROM public.agency_partner_invitations WHERE id IN ('{97}', '{96}')$q$;
  q_ac CONSTANT text := $q$SELECT count(*)::text FROM public.agency_partner_invitations WHERE id IN ('{97}', '{96}')$q$;
  q_vo CONSTANT text := $q$INSERT INTO public.partner_vouches (id, lead_org_id, vendor_org_id) VALUES ('{95}', '%s', '%s')$q$;
  q_vr CONSTANT text := $q$SELECT count(*)::text FROM public.partner_vouches WHERE id = '{95}'$q$;
  q_pm CONSTANT text := $q$INSERT INTO public.payment_milestones (id, project_id, partnership_id, title, amount) VALUES ('{94}', '%s', '%s', 'LG124', 1)$q$;
  q_pr CONSTANT text := $q$SELECT count(*)::text FROM public.payment_milestones WHERE id = '{94}'$q$;
  q_od CONSTANT text := $q$INSERT INTO public.onboarding_deployments (id, project_id, assignment_id, org_id) VALUES ('{93}', '%s', '%s', '{A}')$q$;
  q_or CONSTANT text := $q$SELECT count(*)::text FROM public.onboarding_deployments WHERE id = '{93}'$q$;
  s_yes CONSTANT text := $q$UPDATE public.partnerships SET status = 'active', accepted_at = now() WHERE id = '{24}'$q$;
  s_no  CONSTANT text := $q$UPDATE public.partnerships SET status = 'terminated' WHERE id = '{24}'$q$;
  j_ok CONSTANT text := '{"status": "on_track", "completion_pct": 40}';
  j_v  CONSTANT text := '{"scope_item_name": "LG124 scope V"}';

  -- id, label, actor, setup (trusted), act (as the actor), sql, BEFORE, AFTER. With an act, sql is read by
  -- the owner afterwards; without one, sql runs as the actor. ' OR ' separates accepted values.
  sc text[];
  v_n integer; v_i integer; v_phase integer; v_stage text; v_res text; v_cls text; v_exp text; v_sql text; v_k integer;
  r_cls text[];
  v_actor uuid; v_role text;

  -- Self-checks.
  c_drop CONSTANT text[] := ARRAY['Agencies can view requests to their email', 'Agencies can update requests to their email',
                                  'Partners can view their received invitations', 'Partners can update received invitations'];
  c_alt  CONSTANT text[] := ARRAY['Members insert own company milestone events', 'Agencies can vouch',
                                  'Agency can manage payment milestones', 'Agencies manage onboarding deployments for own projects'];
  c_new  CONSTANT text[] := ARRAY['milestone_events_write_guard', 'invitation_requests_write_guard'];
  v_already boolean := to_regprocedure('public.milestone_events_write_guard()') IS NOT NULL;
  v_pol_before text; v_pol_after text; v_alt_before text; v_alt_after text; v_cnt_before bigint; v_cnt_after bigint; v_cnt_again bigint;
  v_acl_before text; v_acl_after text; v_code_before text; v_code_after text; v_rows_before text; v_rows_after text;
  c_pol CONSTANT text := $q$SELECT md5(coalesce(string_agg(tablename || '|' || policyname || '|' || cmd || '|' || array_to_string(roles, ',') || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''), E'\n' ORDER BY tablename, policyname), ''))
       FROM pg_policies WHERE schemaname = 'public' AND NOT (policyname = ANY ($1))$q$;
  -- What the four altered policies must keep: their command, their roles and their USING.
  c_altq CONSTANT text := $q$SELECT string_agg(policyname || '|' || cmd || '|' || array_to_string(roles, ',') || '|' || coalesce(qual, ''), E'\n' ORDER BY policyname)
       FROM pg_policies WHERE schemaname = 'public' AND policyname = ANY ($1)$q$;
  c_acl CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(c.relname || ':' || coalesce(c.relacl::text, ''), E'\n' ORDER BY c.relname) FROM pg_class c
         WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p', 'f')), ''))
       || md5(coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, ''), E'\n' ORDER BY p.oid::regprocedure::text) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace AND NOT (p.proname::text = ANY ($1))), ''))$q$;
  c_code CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || p.prosecdef::text || ':' || p.prosrc, E'\n' ORDER BY p.oid::regprocedure::text) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace AND NOT (p.proname::text = ANY ($1))), ''))
       || md5(coalesce((SELECT string_agg(pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text, E'\n' ORDER BY t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         WHERE c.relnamespace = 'public'::regnamespace AND NOT (t.tgname::text = ANY ($1))), ''))$q$;
  c_rows CONSTANT text := $q$SELECT md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.milestone_events x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.invitation_requests x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.agency_partner_invitations x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.partner_vouches x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.payment_milestones x), ''))
       || md5(coalesce((SELECT string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id) FROM public.onboarding_deployments x), ''))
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
    RAISE EXCEPTION E'124 IS ALREADY APPLIED. This test is for a database without it. Nothing was tested.' USING ERRCODE = 'LG124';
  END IF;

  ---------------------------------------------------------------------
  -- PEOPLE. Five profiles with different emails.
  ---------------------------------------------------------------------
  SELECT array_agg(x.id ORDER BY x.id) INTO v_u
    FROM (SELECT min(p.id::text)::uuid AS id FROM public.profiles p WHERE length(btrim(coalesce(p.email, ''))) > 0
           GROUP BY lower(btrim(p.email)) ORDER BY 1 LIMIT 5) AS x;
  IF coalesce(array_length(v_u, 1), 0) < 5 THEN
    RAISE EXCEPTION E'DO NOT APPLY 124 YET.  NO SUBJECT: the test borrows five user profiles with an email and found %. Nothing was tested.', coalesce(array_length(v_u, 1), 0)
      USING ERRCODE = 'LG124';
  END IF;
  v_ua := v_u[1]; v_ub := v_u[2]; v_uv := v_u[3]; v_uw := v_u[4]; v_un := v_u[5];
  SELECT email INTO v_mail_a FROM public.profiles WHERE id = v_ua;
  SELECT email INTO v_mail_v FROM public.profiles WHERE id = v_uv;

  ---------------------------------------------------------------------
  -- THROWAWAY ROWS. Ids are 12400000-0000-4000-8000-0000000000nn.
  -- 11 A, 12 B: agencies. 13 V, 14 W, 15 Q: vendors. 21 A-V, 22 A-W, 23 B-V: active. 24 A-Q: pending.
  ---------------------------------------------------------------------
  INSERT INTO public.organizations (id, name, is_lead_agency, is_vendor)
  SELECT ('12400000-0000-4000-8000-0000000000' || w.n)::uuid, 'LG124', w.n IN ('11', '12'), w.n NOT IN ('11', '12')
    FROM unnest(ARRAY['11', '12', '13', '14', '15']) AS w(n);
  INSERT INTO public.org_members (org_id, user_id, role)
  SELECT ('12400000-0000-4000-8000-0000000000' || w.n)::uuid, w.u, 'owner'
    FROM (VALUES ('11', v_ua), ('11', v_ub), ('12', v_ub), ('13', v_uv), ('15', v_uv), ('14', v_uw)) AS w(n, u);
  INSERT INTO public.partnerships (id, lead_org_id, vendor_org_id, status, partner_email, accepted_at)
  SELECT ('12400000-0000-4000-8000-0000000000' || w.n)::uuid, ('12400000-0000-4000-8000-0000000000' || w.l)::uuid,
         ('12400000-0000-4000-8000-0000000000' || w.v)::uuid, w.s, 'lg124-' || w.n || '@example.invalid', CASE w.s WHEN 'active' THEN now() END
    FROM (VALUES ('21', '11', '13', 'active'), ('22', '11', '14', 'active'), ('23', '12', '13', 'active'), ('24', '11', '15', 'pending')) AS w(n, l, v, s);
  -- 31: A's, V awarded and W invited. 32: A's, W awarded. 33: B's, V awarded. 34: A's, V invited.
  INSERT INTO public.projects (id, org_id, name, status)
  SELECT ('12400000-0000-4000-8000-0000000000' || w.n)::uuid, ('12400000-0000-4000-8000-0000000000' || w.o)::uuid, 'LG124', 'active'
    FROM (VALUES ('31', '11'), ('32', '11'), ('33', '12'), ('34', '11')) AS w(n, o);
  INSERT INTO public.project_assignments (id, project_id, partnership_id, status, awarded_at)
  SELECT ('12400000-0000-4000-8000-0000000000' || w.n)::uuid, ('12400000-0000-4000-8000-0000000000' || w.p)::uuid,
         ('12400000-0000-4000-8000-0000000000' || w.s)::uuid, w.st, CASE w.st WHEN 'awarded' THEN now() END
    FROM (VALUES ('41', '31', '21', 'awarded'), ('42', '31', '22', 'invited'), ('43', '32', '22', 'awarded'),
                 ('44', '33', '23', 'awarded'), ('45', '34', '21', 'invited')) AS w(n, p, s, st);
  -- 51 V's with a partnership; 52 W's; 53 by V's email only; 54 V's with no partnership; 55 B's to V.
  INSERT INTO public.partner_rfp_inbox (id, lead_org_id, vendor_org_id, recipient_email, partnership_id, scope_item_id, scope_item_name)
  SELECT ('12400000-0000-4000-8000-0000000000' || w.n)::uuid, ('12400000-0000-4000-8000-0000000000' || w.l)::uuid,
         ('12400000-0000-4000-8000-0000000000' || w.v)::uuid, w.m, ('12400000-0000-4000-8000-0000000000' || w.s)::uuid, 'LG124', 'LG124 scope ' || w.sn
    FROM (VALUES ('51', '11', '13', NULL, '21', 'V'), ('52', '11', '14', NULL, '22', 'W'), ('53', '11', NULL, v_mail_v, NULL, 'E'),
                 ('54', '11', '13', NULL, NULL, 'N'), ('55', '12', '13', NULL, '23', 'B')) AS w(n, l, v, m, s, sn);
  INSERT INTO public.partner_rfp_responses (id, inbox_item_id, vendor_org_id, lead_org_id, status)
  SELECT ('12400000-0000-4000-8000-0000000000' || w.n)::uuid, ('12400000-0000-4000-8000-0000000000' || w.i)::uuid,
         ('12400000-0000-4000-8000-0000000000' || w.v)::uuid, '12400000-0000-4000-8000-000000000011', 'submitted'
    FROM (VALUES ('61', '51', '13'), ('62', '52', '14'), ('63', '54', '13')) AS w(n, i, v);
  INSERT INTO public.invitation_requests (id, vendor_org_id, agency_email)
  VALUES ('12400000-0000-4000-8000-000000000070', '12400000-0000-4000-8000-000000000013', v_mail_a);
  INSERT INTO public.payment_milestones (id, project_id, partnership_id, title, amount)
  VALUES ('12400000-0000-4000-8000-000000000071', '12400000-0000-4000-8000-000000000031', '12400000-0000-4000-8000-000000000021', 'LG124', 1);
  INSERT INTO public.onboarding_deployments (id, project_id, assignment_id, org_id)
  VALUES ('12400000-0000-4000-8000-000000000072', '12400000-0000-4000-8000-000000000031', '12400000-0000-4000-8000-000000000041', '12400000-0000-4000-8000-000000000011');
  INSERT INTO public.partner_vouches (id, lead_org_id, vendor_org_id)
  VALUES ('12400000-0000-4000-8000-000000000073', '12400000-0000-4000-8000-000000000011', '12400000-0000-4000-8000-000000000014');

  ---------------------------------------------------------------------
  -- THE SCENARIOS.
  ---------------------------------------------------------------------
  sc := ARRAY[
    -- M. The feed, vendor side.
    ARRAY['M1',  'status update on awarded work', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'status_update.post', 'project', '{31}', j_ok), q_rd, 'OK:' || j_ok, 'OK:' || j_ok],
    ARRAY['M2',  'status update with extra text in it', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'status_update.post', 'project', '{31}', '{"note": "x", "status": "on_track", "completion_pct": 40}'), q_rd, 'OK:{"note": "x", "status": "on_track", "completion_pct": 40}', 'OK:' || j_ok],
    ARRAY['M3',  'status update, completion 900', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'status_update.post', 'project', '{31}', '{"completion_pct": 900}'), q_rd, 'OK:{"completion_pct": 900}', 'E:42501'],
    ARRAY['M4',  'status update, completion as text', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'status_update.post', 'project', '{31}', '{"completion_pct": "most"}'), q_rd, 'OK:{"completion_pct": "most"}', 'E:42501'],
    ARRAY['M5',  'status update, a sentence as the status', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'status_update.post', 'project', '{31}', '{"status": "Pay us now"}'), q_rd, 'OK:{"status": "Pay us now"}', 'E:42501'],
    ARRAY['M6',  'status update on a project it is not on', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'status_update.post', 'project', '{32}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['M7',  'status update on a project it is only invited to', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'status_update.post', 'project', '{34}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['M8',  'status update on another agency''s project', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'status_update.post', 'project', '{33}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['M9',  'status update about something else', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'status_update.post', 'partnership', '{21}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['M10', 'opened its RFP', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'rfp.view', 'rfp_inbox', '{51}', j_v), q_rd, 'OK:' || j_v, 'OK:' || j_v],
    ARRAY['M11', 'opened its RFP, made-up scope name', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'rfp.view', 'rfp_inbox', '{51}', '{"scope_item_name": "Free text"}'), q_rd, 'OK:{"scope_item_name": "Free text"}', 'OK:' || j_v],
    ARRAY['M12', 'opened a competitor''s RFP', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'rfp.view', 'rfp_inbox', '{52}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['M13', 'opened its RFP, no partnership yet', 'uv', '', format(q_me, '{A}', '{V}', '','rfp.view', 'rfp_inbox', '{54}', '{"scope_item_name": "LG124 scope N"}'), q_rd, 'OK:{"scope_item_name": "LG124 scope N"}', 'OK:{"scope_item_name": "LG124 scope N"}'],
    ARRAY['M14', 'NDA notice on an RFP sent to its email', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'nda.acknowledge', 'rfp_inbox', '{53}', '{"scope_item_name": "LG124 scope E"}'), q_rd, 'OK:{"scope_item_name": "LG124 scope E"}', 'OK:{"scope_item_name": "LG124 scope E"}'],
    ARRAY['M15', 'NDA notice on another agency''s RFP', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'nda.acknowledge', 'rfp_inbox', '{55}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['M16', 'submitted its bid', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'bid.submit', 'bid', '{61}', j_v), q_rd, 'OK:' || j_v, 'OK:' || j_v],
    ARRAY['M17', 'submitted its bid, no partnership yet', 'uv', '', format(q_me, '{A}', '{V}', '','bid.submit', 'bid', '{63}', '{"scope_item_name": "LG124 scope N"}'), q_rd, 'OK:{"scope_item_name": "LG124 scope N"}', 'OK:{"scope_item_name": "LG124 scope N"}'],
    ARRAY['M18', 'submitted a competitor''s bid', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'bid.submit', 'bid', '{62}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['M19', 'revised its bid, with a price in the text', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'bid.revise', 'bid', '{61}', '{"price": 1, "scope_item_name": "x"}'), q_rd, 'OK:{"price": 1, "scope_item_name": "x"}', 'OK:' || j_v],
    ARRAY['M20', 'entry dated in the future', 'uv', '', replace(replace(format(q_me, '{A}', '{V}', '{21}', 'rfp.view', 'rfp_inbox', '{51}', '{}'), 'payload)', 'payload, created_at)'), '::jsonb)', $q$::jsonb, now() + interval '1 year')$q$), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['M21', 'entry dated in the past', 'uv', '', replace(replace(format(q_me, '{A}', '{V}', '{21}', 'rfp.view', 'rfp_inbox', '{51}', '{}'), 'payload)', 'payload, created_at)'), '::jsonb)', $q$::jsonb, now() - interval '1 year')$q$), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['M22', 'vendor writes an award', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'bid.award', 'bid', '{61}', '{}'), q_rd, 'E:42501', 'E:42501'],
    ARRAY['M23', 'vendor writes as another vendor', 'uv', '', format(q_me, '{A}', '{W}', '{22}', 'bid.submit', 'bid', '{62}', '{}'), q_rd, 'E:42501', 'E:42501'],
    ARRAY['M24', 'vendor writes in a colleague''s name', 'uv', '', replace(format(q_me, '{A}', '{V}', '{21}', 'rfp.view', 'rfp_inbox', '{51}', '{}'), 'auth.uid()', '''{UW}'''), q_rd, 'E:42501', 'E:42501'],
    ARRAY['M25', 'vendor writes as the agency', 'uv', '', format(q_ag, '{A}', '{21}', '{21}'), q_rd, 'E:42501', 'E:42501'],
    ARRAY['M26', 'member of both sides, vendor entry on another project', 'ua', $q$INSERT INTO public.org_members (org_id, user_id, role) VALUES ('{V}', '{UA}', 'member')$q$, format(q_me, '{A}', '{V}', '{21}', 'status_update.post', 'project', '{32}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['M27', 'unrelated user', 'un', '', format(q_me, '{A}', '{V}', '{21}', 'rfp.view', 'rfp_inbox', '{51}', '{}'), q_rd, 'E:42501', 'E:42501'],
    ARRAY['M28', 'not signed in', 'anon', '', format(q_me, '{A}', '{V}', '{21}', 'rfp.view', 'rfp_inbox', '{51}', '{}'), q_rd, 'E:42501', 'E:42501'],
    ARRAY['M29', 'service role, a guest''s bid', 'svc', '', $q$INSERT INTO public.milestone_events (id, org_id, actor_email, actor_side, event_type, subject_type, subject_id, payload) VALUES ('{99}', '{A}', 'lg124@example.invalid', 'vendor', 'bid.submit', 'bid', '{61}', '{"k": 1}')$q$, q_rd, 'OK:{"k": 1}', 'OK:{"k": 1}'],
    -- I. Ruling 31. {24} is Q's pending invitation from A. {Q} is Q.
    ARRAY['I1',  'accepts, then the accepted entry', 'uv', '', s_yes || ';' || format(q_me, '{A}', '{Q}', '{24}', 'invitation.accept', 'partnership', '{24}', '{}'), q_rd, 'OK:{}', 'OK:{}'],
    ARRAY['I2',  'declines, then the declined entry', 'uv', '', s_no || ';' || format(q_me, '{A}', '{Q}', '{24}', 'invitation.decline', 'partnership', '{24}', '{}'), q_rd, 'OK:{}', 'OK:{}'],
    ARRAY['I3',  'accepted entry without accepting', 'uv', '', format(q_me, '{A}', '{Q}', '{24}', 'invitation.accept', 'partnership', '{24}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['I4',  'declined entry without declining', 'uv', '', format(q_me, '{A}', '{Q}', '{24}', 'invitation.decline', 'partnership', '{24}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['I5',  'accepted entry after declining', 'uv', '', s_no || ';' || format(q_me, '{A}', '{Q}', '{24}', 'invitation.accept', 'partnership', '{24}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['I6',  'declined entry after accepting', 'uv', '', s_yes || ';' || format(q_me, '{A}', '{Q}', '{24}', 'invitation.decline', 'partnership', '{24}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['I7',  'accepted entry with text in it', 'uv', '', s_yes || ';' || format(q_me, '{A}', '{Q}', '{24}', 'invitation.accept', 'partnership', '{24}', '{"note": "x"}'), q_rd, 'OK:{"note": "x"}', 'OK:{}'],
    ARRAY['I8',  'accepted entry about another partnership', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'invitation.accept', 'partnership', '{22}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['I9',  'accepted entry labelled as a project', 'uv', '', format(q_me, '{A}', '{V}', '{21}', 'invitation.accept', 'project', '{21}', '{}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['I10', 'accepted entry on another vendor''s partnership', 'uv', '', format(q_me, '{A}', '{V}', '{22}', 'invitation.accept', 'partnership', '{22}', '{}'), q_rd, 'E:42501', 'E:42501'],
    ARRAY['I11', 'accepted entry in another agency''s feed', 'uv', '', format(q_me, '{B}', '{V}', '{21}', 'invitation.accept', 'partnership', '{21}', '{}'), q_rd, 'E:42501', 'E:42501'],
    ARRAY['I12', 'accepted entry in another person''s name', 'uv', '', replace(format(q_me, '{A}', '{V}', '{21}', 'invitation.accept', 'partnership', '{21}', '{}'), 'auth.uid()', '''{UW}'''), q_rd, 'E:42501', 'E:42501'],
    ARRAY['I13', 'accepted entry with no partnership', 'uv', '', format(q_me, '{A}', '{V}', '','invitation.accept', 'partnership', '{21}', '{}'), q_rd, 'E:42501', 'E:42501'],
    ARRAY['I14', 'the agency reads the accepted entry', 'ua', s_yes || $q$; INSERT INTO public.milestone_events (org_id, vendor_org_id, partnership_id, actor_id, actor_side, event_type, subject_type, subject_id) VALUES ('{A}', '{Q}', '{24}', '{UV}', 'vendor', 'invitation.accept', 'partnership', '{24}')$q$, '', $q$SELECT count(*)::text FROM public.milestone_events WHERE partnership_id = '{24}' AND event_type = 'invitation.accept'$q$, 'OK:1', 'OK:1'],
    -- G. The feed, agency side (ruling 32). ub belongs to A and B.
    ARRAY['G1',  'agency entry about its own partnership', 'ua', '', format(q_ag, '{A}', '{21}', '{21}'), q_rd, 'OK:{}', 'OK:{}'],
    ARRAY['G2',  'agency entry with no partnership', 'ua', '', format(q_ag, '{A}', '', ''), q_rd, 'OK:{}', 'OK:{}'],
    ARRAY['G3',  'A''s feed names B''s partnership', 'ub', '', format(q_ag, '{A}', '{23}', '{23}'), q_rd, 'OK:{}', 'E:42501'],
    ARRAY['G4',  'the same person, in B''s feed', 'ub', '', format(q_ag, '{B}', '{23}', '{23}'), q_rd, 'OK:{}', 'OK:{}'],
    ARRAY['G5',  'agency entry in another agency''s feed', 'ua', '', format(q_ag, '{B}', '', ''), q_rd, 'E:42501', 'E:42501'],
    -- R. Invitation requests. {70} is V's request to ua's email.
    ARRAY['R1',  'vendor asks for an invitation', 'uv', '', format(q_ir, 'status', '''pending'''), q_i1, 'OK:pending', 'OK:pending'],
    ARRAY['R2',  'vendor asks, already approved', 'uv', '', format(q_ir, 'status', '''approved'''), q_i1, 'OK:approved', 'E:42501'],
    ARRAY['R3',  'vendor sets the review date', 'uv', '', format(q_ir, 'reviewed_at', 'now()'), q_i1, 'OK:pending', 'E:42501'],
    ARRAY['R4',  'vendor backdates its request', 'uv', '', format(q_ir, 'created_at', $q$now() - interval '1 year'$q$), q_i1, 'OK:pending', 'E:42501'],
    ARRAY['R5',  'vendor asks as another vendor', 'uv', '', replace(format(q_ir, 'status', '''pending'''), '{V}', '{W}'), q_i1, 'E:42501', 'E:42501'],
    ARRAY['R6',  'vendor reads its own request', 'uv', '', '', $q$SELECT count(*)::text FROM public.invitation_requests WHERE id = '{70}'$q$, 'OK:1', 'OK:1'],
    ARRAY['R7',  'email holder reads the request', 'ua', '', '', $q$SELECT count(*)::text FROM public.invitation_requests WHERE id = '{70}'$q$, 'OK:1', 'OK:0'],
    ARRAY['R8',  'email holder rewrites who asked', 'ua', '', $q$UPDATE public.invitation_requests SET vendor_org_id = '{W}' WHERE id = '{70}'$q$, q_i2, 'OK:pending other', 'OK:pending V'],
    ARRAY['R9',  'email holder approves it', 'ua', '', $q$UPDATE public.invitation_requests SET status = 'approved' WHERE id = '{70}'$q$, q_i2, 'OK:approved V', 'OK:pending V'],
    ARRAY['R10', 'the guard alone refuses a change', 'ua', $q$CREATE POLICY "LG124 open" ON public.invitation_requests FOR UPDATE TO authenticated USING (true); CREATE POLICY "LG124 read" ON public.invitation_requests FOR SELECT TO authenticated USING (true)$q$, $q$UPDATE public.invitation_requests SET message = 'LG124 changed' WHERE id = '{70}'$q$, $q$SELECT coalesce(message, 'NULL') FROM public.invitation_requests WHERE id = '{70}'$q$, 'OK:LG124 changed', 'E:42501'],
    ARRAY['R11', 'service role approves it', 'svc', '', $q$UPDATE public.invitation_requests SET status = 'approved', reviewed_at = now() WHERE id = '{70}'$q$, q_i2, 'OK:approved V', 'OK:approved V'],
    -- A. Partner invitations. {97} names V; {96} is by uw's email.
    ARRAY['A1',  'vendor reads an invitation by organization', 'uv', s_ap, '', q_ac, 'OK:1', 'OK:0'],
    ARRAY['A2',  'vendor reads an invitation by email', 'uw', s_ap, '', q_ac, 'OK:1', 'OK:0'],
    ARRAY['A3',  'vendor confirms its own invitation', 'uv', s_ap, $q$UPDATE public.agency_partner_invitations SET status = 'confirmed' WHERE id = '{97}'$q$, q_ap, 'OK:pending,confirmed', 'OK:pending,pending'],
    ARRAY['A4',  'vendor confirms by email', 'uw', s_ap, $q$UPDATE public.agency_partner_invitations SET status = 'confirmed' WHERE id = '{96}'$q$, q_ap, 'OK:confirmed,pending', 'OK:pending,pending'],
    ARRAY['A5',  'agency reads what it sent', 'ua', s_ap, '', q_ac, 'OK:2', 'OK:2'],
    ARRAY['A6',  'agency changes what it sent', 'ua', s_ap, $q$UPDATE public.agency_partner_invitations SET status = 'confirmed' WHERE id = '{97}'$q$, q_ap, 'OK:pending,confirmed', 'OK:pending,confirmed'],
    ARRAY['A7',  'agency creates one', 'ua', '', $q$INSERT INTO public.agency_partner_invitations (id, lead_org_id, partner_email) VALUES ('{97}', '{A}', 'lg124@example.invalid')$q$, q_ac, 'OK:1', 'OK:1'],
    -- V. Vouches. {73} is A's vouch for W.
    ARRAY['V1',  'agency vouches for a vendor', 'ua', '', format(q_vo, '{A}', '{V}'), q_vr, 'OK:1', 'OK:1'],
    ARRAY['V2',  'organization vouches for itself', 'ua', '', format(q_vo, '{A}', '{A}'), q_vr, 'OK:1', 'E:42501'],
    ARRAY['V3',  'vendor vouches for itself', 'uv', '', format(q_vo, '{V}', '{V}'), q_vr, 'OK:1', 'E:42501'],
    ARRAY['V4',  'vouch in another agency''s name', 'ua', '', format(q_vo, '{B}', '{V}'), q_vr, 'E:42501', 'E:42501'],
    ARRAY['V5',  'agency takes its vouch back', 'ua', '', $q$DELETE FROM public.partner_vouches WHERE id = '{73}'$q$, $q$SELECT count(*)::text FROM public.partner_vouches WHERE id = '{73}'$q$, 'OK:0', 'OK:0'],
    -- P. Payment milestones. {71} is on A's project with V.
    ARRAY['P1',  'agency adds one for its vendor', 'ua', '', format(q_pm, '{31}', '{21}'), q_pr, 'OK:1', 'OK:1'],
    ARRAY['P2',  'A''s project, B''s partnership', 'ub', '', format(q_pm, '{31}', '{23}'), q_pr, 'OK:1', 'E:42501'],
    ARRAY['P3',  'agency marks one paid', 'ua', '', $q$UPDATE public.payment_milestones SET status = 'paid', paid_at = now() WHERE id = '{71}'$q$, $q$SELECT status FROM public.payment_milestones WHERE id = '{71}'$q$, 'OK:paid', 'OK:paid'],
    ARRAY['P4',  'moved to B''s partnership', 'ub', '', $q$UPDATE public.payment_milestones SET partnership_id = '{23}' WHERE id = '{71}'$q$, $q$SELECT right(partnership_id::text, 2) FROM public.payment_milestones WHERE id = '{71}'$q$, 'OK:23', 'E:42501'],
    ARRAY['P5',  'agency deletes one', 'ua', '', $q$DELETE FROM public.payment_milestones WHERE id = '{71}'$q$, $q$SELECT count(*)::text FROM public.payment_milestones WHERE id = '{71}'$q$, 'OK:0', 'OK:0'],
    ARRAY['P6',  'vendor reads its own', 'uv', '', '', $q$SELECT count(*)::text FROM public.payment_milestones WHERE id = '{71}'$q$, 'OK:1', 'OK:1'],
    ARRAY['P7',  'vendor adds one', 'uv', '', format(q_pm, '{31}', '{21}'), q_pr, 'E:42501', 'E:42501'],
    ARRAY['P8',  'agency adds one on another agency''s project', 'ua', '', format(q_pm, '{33}', '{23}'), q_pr, 'E:42501', 'E:42501'],
    -- D. Onboarding deployments. {72} is on A's project, V's assignment.
    ARRAY['D1',  'agency deploys to an assignment on the project', 'ua', '', format(q_od, '{31}', '{41}'), q_or, 'OK:1', 'OK:1'],
    ARRAY['D2',  'assignment of another of its projects', 'ua', '', format(q_od, '{31}', '{43}'), q_or, 'OK:1', 'E:42501'],
    ARRAY['D3',  'assignment of another agency''s vendor', 'ua', '', format(q_od, '{31}', '{44}'), q_or, 'OK:1', 'E:42501'],
    ARRAY['D4',  'moved to another project''s assignment', 'ua', '', $q$UPDATE public.onboarding_deployments SET assignment_id = '{43}' WHERE id = '{72}'$q$, $q$SELECT right(assignment_id::text, 2) FROM public.onboarding_deployments WHERE id = '{72}'$q$, 'OK:43', 'E:42501'],
    ARRAY['D5',  'vendor reads its own', 'uv', '', '', $q$SELECT count(*)::text FROM public.onboarding_deployments WHERE id = '{72}'$q$, 'OK:1', 'OK:1'],
    ARRAY['D6',  'vendor adds one', 'uv', '', format(q_od, '{31}', '{41}'), q_or, 'E:42501', 'E:42501']
  ];
  v_n := array_length(sc, 1);
  r_cls := array_fill('NOT RUN'::text, ARRAY[v_n * 2]);

  EXECUTE c_pol INTO v_pol_before USING c_drop || c_alt;
  EXECUTE c_altq INTO v_alt_before USING c_alt;
  EXECUTE c_acl INTO v_acl_before USING c_new;
  EXECUTE c_code INTO v_code_before USING c_new;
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
          v_sql := replace(replace(replace(replace(replace(v_sql, '{A}', '{11}'), '{B}', '{12}'), '{V}', '{13}'), '{W}', '{14}'), '{Q}', '{15}');
          v_sql := replace(replace(replace(v_sql, '{UA}', v_ua::text), '{UV}', v_uv::text), '{UW}', v_uw::text);
          v_sql := regexp_replace(v_sql, '\{([0-9][0-9])\}', '12400000-0000-4000-8000-0000000000\1', 'g');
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
                      WHEN v_stage <> 'actor' THEN 'FAULT in ' || v_stage || ' ' || SQLSTATE || ': ' || left(SQLERRM, 160)
                      ELSE 'E:' || SQLSTATE END;
      END;
      r_cls[(v_i - 1) * 2 + v_phase] := v_cls;
    END LOOP;

    IF v_phase = 1 THEN
      -----------------------------------------------------------------
      -- APPLY 124, THEN APPLY IT AGAIN. If it raises, stop here with its full error.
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
        RAISE EXCEPTION E'124 ITSELF RAISED. DO NOT APPLY.  Nothing else was judged, and everything was rolled back.\nSQLSTATE : %\nMESSAGE  : %\nDETAIL   : %\nHINT     : %\nCONTEXT  : %',
          v_state, v_msg, coalesce(nullif(v_detail, ''), '-'), coalesce(nullif(v_hint, ''), '-'), left(v_ctx, 400)
          USING ERRCODE = 'LG124';
      END;
      EXECUTE c_rows INTO v_rows_after;
    END IF;
  END LOOP;
  EXECUTE c_pol INTO v_pol_after USING c_drop || c_alt;
  EXECUTE c_altq INTO v_alt_after USING c_alt;
  EXECUTE c_acl INTO v_acl_after USING c_new;
  EXECUTE c_code INTO v_code_after USING c_new;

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
  s_id := ARRAY['S1  four policies fewer; a second run changes none', 'S2  the four dropped policies are gone',
                'S3  no policy outside the eight changed', 'S4  the four altered policies keep command, roles and USING',
                'S5  both guards: enabled, right timing, caller''s rights', 'S6  no user can call a guard; no other grant changed',
                'S7  no other function or trigger changed', 'S8  no row changed by 124'];
  s_ok := ARRAY[
    v_cnt_after = v_cnt_before - 4 AND v_cnt_again = v_cnt_after,
    NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = ANY (c_drop)),
    v_pol_before = v_pol_after,
    v_alt_before = v_alt_after AND v_alt_before IS NOT NULL,
    (SELECT string_agg(t.tgname::text || ':' || t.tgenabled::text || ':' || t.tgtype || ':' || p.prosecdef, ',' ORDER BY t.tgname::text COLLATE "C")
       FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE t.tgname::text = ANY (c_new) AND NOT t.tgisinternal)
      = 'invitation_requests_write_guard:O:23:false,milestone_events_write_guard:O:7:false',
    v_acl_before = v_acl_after AND NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname::text = ANY (c_new)
      AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'))),
    v_code_before = v_code_after,
    v_rows_before = v_rows_after];
  s_note := ARRAY[format('(before %s ; after %s ; after a second run %s)', v_cnt_before, v_cnt_after, v_cnt_again), '', '', '', '', '', '', ''];
  FOR v_i IN 1 .. array_length(s_id, 1) LOOP
    v_ran := v_ran + 1;
    IF coalesce(s_ok[v_i], false) THEN v_pass := v_pass + 1; v_st := 'PASS';
    ELSE v_fail := v_fail + 1; v_st := 'FAIL'; END IF;
    v_lines := v_lines || E'\n  ' || rpad(s_id[v_i], 63) || v_st || ' ' || s_note[v_i];
  END LOOP;

  v_head := CASE
    WHEN v_ran <> c_expected OR v_pass + v_fail + v_inc <> v_ran THEN
      format('DO NOT APPLY 124.  THE TEST ITSELF IS BROKEN: ran %s of %s.', v_ran, c_expected)
    WHEN v_fail > 0 THEN format('DO NOT APPLY 124.  %s assertion(s) FAILED, %s inconclusive.', v_fail, v_inc)
    WHEN v_inc > 0 THEN format('DO NOT APPLY 124 YET.  Nothing failed, but %s assertion(s) INCONCLUSIVE. Settle each one first.', v_inc)
    ELSE format('SAFE TO APPLY 124.  All %s assertions passed.', v_pass) END;

  RAISE EXCEPTION E'%\n\nran % (expected %) ; PASS % ; FAIL % ; INCONCLUSIVE %\nEverything above this line was rolled back, 124 included.\n%\n\nEVERY SCENARIO, BEFORE AND AFTER 124\n%',
    v_head, v_ran, c_expected, v_pass, v_fail, v_inc, v_lines, v_ba
    USING ERRCODE = 'LG124';
END
$test$;
