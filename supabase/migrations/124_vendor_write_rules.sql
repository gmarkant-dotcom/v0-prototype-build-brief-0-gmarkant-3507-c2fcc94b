-- =====================================================================
-- 124. VENDOR WRITE RULES: what 122 left out. The activity feed, invitation requests, partner
-- invitations, vouches, payment milestones and onboarding deployments.
--
-- AUTHORED 2026-12-22 on feat/124-write-rules (unattended run). NOT APPLIED. Run only against a local
-- copy of the live structure, never against the live database. OWNER-RUN, in the Supabase SQL Editor.
-- Specification: docs/vendor-write-pass-2-design.md sections 8, 9 and 11, and the report at commit
-- c3f0429. Report: docs/124-vendor-write-rules-report.md.
--
-- ORDER. After 122 and 126 (the pre-flight enforces both). It runs the same with or without 123, 125
-- and 127: the policy total is captured and the CHANGE is checked, never the total.
--
-- RULINGS. Ruling 31 was answered by the owner on 2026-12-22: a vendor session may still write its
-- accepted or declined invitation to the feed, for its own partnership only, with every value checked.
-- Rulings 29, 30, 32, 33 (b), 34 (a), 38 and 39 are built on their recommended options.
--
-- WHAT IT DOES
--   1. milestone_events_write_guard(), BEFORE INSERT FOR EACH ROW (rulings 29, 30, 31). It leaves alone
--      the trusted path (118: the service role, migrations, the SQL Editor) and an agency row
--      (actor_side 'agency') written by a member of org_id. EVERY OTHER INSERT is a vendor's:
--        * created_at is the default, no column outside the twelve known today is set;
--        * actor_side is vendor, actor_id is the signed-in person, actor_email is NULL, and
--          vendor_org_id is one of that person's organizations;
--        * the event type is one of seven, and its subject is pinned:
--            invitation.accept, invitation.decline   the partnership itself: partnership_id is set,
--              the subject is that partnership, its lead is org_id and its vendor is vendor_org_id, and
--              its status is active (accept) or terminated (decline). The payload is emptied.
--            rfp.view, nda.acknowledge   an inbox row of that lead that is the caller's, by
--              organization or by recipient email. The payload is only the scope name, from the row.
--            bid.submit, bid.revise      a bid of that lead and that vendor organization. The payload
--              is only the scope name, from the bid's inbox row.
--            status_update.post          a project awarded to that partnership by org_id. The payload
--              keeps completion_pct (0 to 100) and status (a lower case code), and nothing else.
--      A vendor cannot read public.projects after 126, so the project's organization comes from
--      vendor_awarded_projects(). That is why 124 needs 126.
--   2. invitation_requests_write_guard(), BEFORE INSERT OR UPDATE FOR EACH ROW (ruling 34 (a)). Every
--      session but the trusted path: UPDATE is refused; an INSERT is pending, reviewed_at is NULL and
--      created_at is the default.
--   3. POLICIES, net minus 4:
--        DROP "Agencies can view requests to their email" ON invitation_requests          (34 (a))
--        DROP "Agencies can update requests to their email" ON invitation_requests        (34 (a))
--        DROP "Partners can view their received invitations" ON agency_partner_invitations (33 (b))
--        DROP "Partners can update received invitations" ON agency_partner_invitations     (33 (b))
--        ALTER "Members insert own company milestone events" WITH CHECK: a partnership named on an
--              agency's row is led by that agency                                          (32)
--        ALTER "Agencies can vouch" WITH CHECK: not for itself                             (38)
--        ALTER "Agency can manage payment milestones" WITH CHECK: the partnership is led by the
--              project's organization                                                      (39)
--        ALTER "Agencies manage onboarding deployments for own projects" WITH CHECK: the assignment is
--              on the row's project                                                        (39)
--   Both functions are SECURITY INVOKER, search_path pinned, EXECUTE revoked from PUBLIC, anon and
--   authenticated. No row is written. No other policy, grant, table or column changes.
--
-- A DIFFERENCE FROM THE REPORT. It planned to drop a stale trigger of scripts/003 if live. The live
-- structure (read 2026-12-22) has no trigger on any of the six tables, so there is nothing to drop. The
-- pre-flight refuses if one appears.
--
-- THE PRE-FLIGHT (LG124, fail-closed, inside the transaction; nothing is written when it refuses):
--   * the trusted path; 122's assignment guard and 126's vendor_awarded_projects() are in place;
--   * row level security is on, and the six tables carry exactly the policies expected, PERMISSIVE and
--     TO authenticated; the four altered ones read as 079, 080 or 124 wrote them;
--   * vendor_emittable_event_types() is exactly the seven types the guard knows;
--   * no trigger on the six tables but 124's own; the exact columns of the two guarded tables;
--   * DRIFT: every count B1 to B9 of supabase/sql-checks/124-drift.sql is 0.
--
-- IDEMPOTENCY: CREATE OR REPLACE, DROP POLICY IF EXISTS, ALTER POLICY. A second run changes nothing and
-- its NOTICE says "124 already applied".
--
-- DOWN: 124_vendor_write_rules_down.sql. It must run BEFORE the 126 and 122 down files: the feed guard
-- calls a function that 126's down file removes.
--
-- =====================================================================
-- STOP-GATE. EVERY ONE OF THESE MUST BE TRUE BEFORE YOU PASTE THIS FILE.
-- =====================================================================
--   [ ] The code of this branch is DEPLOYED. It works before and after 124. Without it, only people who
--       belong to two or more organizations are affected: some of their feed lines go missing.
--   [ ] Migrations 122 and 126 are applied. The pre-flight enforces it.
--   [ ] supabase/sql-checks/124-drift.sql has been run: every value is 0.
--   [ ] P1 and P2 below answer as EXPECTED. Write the total of P2 down.
--   [ ] The pre-apply test's first line reads "SAFE TO APPLY 124.".
--   [ ] The DRY RUN has been done and PROVED to have rolled back (P2 unchanged).
--
-- =====================================================================
-- APPLY SEQUENCE
-- =====================================================================
--   1. Deploy the code. Run the drift check, P1 and P2; record the answers.
--   2. Paste supabase/migrations/124_preapply_test.sql and run it ONCE. The result is a red error box;
--      its first line must read "SAFE TO APPLY 124.".
--   3. DRY RUN: replace the final COMMIT statement (line number at the foot of this header) with
--      ROLLBACK and run the file. Prove it rolled back: P2 must answer exactly as in step 1.
--   4. Restore the COMMIT statement and run the file for real.
--   5. Run V1 to V3. Each must return EXACTLY the EXPECTED values.
--   6. Update the migrations table in LIGAMENT_CONTEXT.md and the state of record.
--   Rollback: supabase/migrations/124_vendor_write_rules_down.sql.
--
-- =====================================================================
-- PRE-FLIGHT CAPTURE. READ-ONLY.
-- =====================================================================
--
-- P1. 122 AND 126 ARE THERE, 124 IS NOT. EXPECTED: non-null, non-null, null.
--   SELECT to_regprocedure('public.project_assignments_write_guard()'),
--          to_regprocedure('public.vendor_awarded_projects(uuid[])'),
--          to_regprocedure('public.milestone_events_write_guard()');
--
-- P2. THE POLICIES ON THE SIX TABLES, AND THE PUBLIC TOTAL. EXPECTED: 22 rows; public_total is 160
--     without 125 and 167 with it.
--   SELECT tablename, policyname, cmd, roles, qual, with_check,
--          (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS public_total
--   FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('milestone_events', 'invitation_requests',
--     'agency_partner_invitations', 'partner_vouches', 'payment_milestones', 'onboarding_deployments') ORDER BY 1, 2;
--
-- =====================================================================
-- VERIFICATION. RUN AFTER THE REAL COMMIT.
-- =====================================================================
--
-- V1. THE POLICIES. EXPECTED: P2 again, 18 rows; public_total is P2's total minus 4.
--
-- V2. THE GUARDS. EXPECTED: two rows. invitation_requests_write_guard O 23 and
--     milestone_events_write_guard O 7; for both prosecdef f, anon_x f, auth_x f.
--   SELECT t.tgname, t.tgenabled::text, t.tgtype, p.prosecdef, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
--   FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
--   WHERE NOT t.tgisinternal AND t.tgrelid IN ('public.milestone_events'::regclass, 'public.invitation_requests'::regclass) ORDER BY 1;
--
-- V3. IN THE BROWSER: a vendor accepts an invitation; the agency's activity feed shows the accepted line.
--
-- BEGIN, COMMIT and body-marker line numbers of the transaction below (BODY START 131, BODY END 637):
-- BEGIN is at line 130 and COMMIT is at line 638. Requires PostgreSQL 14+ (CREATE OR REPLACE TRIGGER).

BEGIN;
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
COMMIT;
