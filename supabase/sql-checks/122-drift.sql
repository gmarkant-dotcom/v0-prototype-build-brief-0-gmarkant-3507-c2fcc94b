-- =====================================================================
-- 122 DRIFT CHECK. ONE READ-ONLY QUERY, ONE RESULT SET. RUN BEFORE THE 122 PRE-APPLY TEST.
--
-- AUTHORED 2026-11-06 on feat/122-vendor-write-guards (unattended run). RUN LIVE 2026-12-22 by
-- the owner: B1 to B13 are all 0. Section 7 and R14 were added after that run. It writes nothing (no TEMP table, no function, no DDL), so a failed run
-- costs nothing and the error names the line. Paste the whole file into the Supabase SQL Editor
-- (role postgres) and Run. Export the grid. docs/122-vendor-write-guards-report.md explains each row.
--
-- WHY. Migration 122 adds rules that existing rows may already break (design rulings 5, 6, 10, 12,
-- 15, 18, 19, 25-27, 35). Each "B" row below counts the rows that break one of them. 122's
-- fail-closed pre-flight (LG122) runs the same B counts inside its transaction and refuses to apply
-- while any is above zero, listing the ids. The OWNER decides those rows before apply; neither this
-- file nor 122 changes them. The "R" rows are counts the rulings asked to see that 122 does not
-- enforce (record only). The "C", "P", "T" and "F" rows record the live catalog the migration pins.
--
-- READ THE ROWS (columns: section, item, expected, value, detail)
--   1 BLOCKING   122 refuses to apply while any of these is above 0 (the pre-flight repeats them)
--     B1  project_assignments: the project's org_id is not the partnership's lead_org_id (ruling 5)
--     B2  partnerships: lead_org_id = vendor_org_id, a self-partnership (ruling 6)
--     B3  onboarding_packages: org_id is not the project's org_id (ruling 19)
--     B4  project_documents: blob_path NULL, or not under projects/{project_id}/ (ruling 10)
--     B5  project_documents: blob_url NULL, or not ending in '/' || blob_path (ruling 10)
--     B6  project_documents: assignment_id names an assignment of another project (ruling 12)
--     B7  project_messages: assignment_id names an assignment of another project (ruling 12)
--     B8  project_messages: parent_id names a message of another project (section 4.4)
--     B9  partner_status_updates: the assignment, project and partnership do not form one chain,
--         or the partnership's lead is not the project's organization (section 6.4)
--     B10 partner_rfp_response_versions: lead_org_id or vendor_org_id differs from the bid's (7.4)
--     B11 assignment_agreements: status signed with signed_at or signed_by NULL (ruling 15)
--     B12 onboarding_packages: status reviewed with partner_reviewed_at NULL, or a stamp in the
--         future (ruling 18)
--     B13 partner_access_requests: status not pending and reviewed_at NULL (ruling 35)
--   2 RECORD     counts the rulings asked to read; 122 does not enforce them on existing rows
--     R1  project_assignments awarded or completed with no awarded bid of that vendor and lead on
--         that project (PA-3 evidence; guest bids have no inbox row, so expect some noise)
--     R2  project_assignments created_at later than updated_at (a rewritten stamp)
--     R3  assignment_agreements signed_by not a member of the assignment's vendor organization
--     R4  onboarding_packages status sent with partner_reviewed_at set (an un-review, OB-3)
--     R5  partner_status_updates whose notes start with "[Agency override]" (ruling 23)
--     R6  partner_status_updates on an assignment that is not awarded (ruling 20)
--     R7  partner_status_updates on a removed partnership (ruling 21)
--     R8  partner_status_updates created_at in the future (SU-5)
--     R9  partner_rfp_response_versions status_at_submission other than submitted (RV-3)
--     R10 partner_rfp_response_versions: bids whose numbering has a gap or a duplicate (ruling 26)
--     R11 partner_access_requests created_at later than updated_at
--     R12 org_members: a membership of a user with more than one, and no accepted invitation into
--         that organization (OM-1 evidence; the founding membership also lands here, so read it)
--     R13 row counts of the nine tables 122 guards
--     R14 project_assignments per status, withdrawn included. A withdrawn row blocks nothing: 122
--         leaves it as it is, and from then on only the agency can change it
--   3 COLUMNS    the live columns of the guarded tables; 122's pre-flight pins these exact lists
--   4 POLICIES   one row per policy on the ten tables 122 reads, and the public total (EXPECTED 161)
--   5 TRIGGERS   one row per non-internal trigger on those tables (tgenabled::text)
--   6 FUNCTIONS  prosecdef of the org_members writers (EXPECTED true): ruling 37's pre-flight
--   7 STATUS LISTS  the values each status CHECK allows. 122 refuses to apply when one of the first
--                five differs (that is how the live run of 2026-12-22 refused). The bid list is record
--                only: the version guard names submitted, shortlisted and meeting_requested
-- =====================================================================

WITH
doc AS (
  SELECT d.id, d.project_id, d.assignment_id, d.blob_path, d.blob_url
  FROM public.project_documents d
),
msg AS (
  SELECT m.id, m.project_id, m.assignment_id, m.parent_id
  FROM public.project_messages m
),
b1 AS (
  SELECT pa.id FROM public.project_assignments pa
  LEFT JOIN public.projects pr ON pr.id = pa.project_id
  LEFT JOIN public.partnerships p ON p.id = pa.partnership_id
  WHERE pr.org_id IS DISTINCT FROM p.lead_org_id
),
b2 AS (
  SELECT p.id FROM public.partnerships p WHERE p.vendor_org_id = p.lead_org_id
),
b3 AS (
  SELECT o.id FROM public.onboarding_packages o
  LEFT JOIN public.projects pr ON pr.id = o.project_id
  WHERE pr.org_id IS DISTINCT FROM o.org_id
),
b4 AS (
  SELECT d.id FROM doc d
  WHERE d.blob_path IS NULL
     OR lower(left(d.blob_path, length('projects/' || d.project_id::text || '/')))
        IS DISTINCT FROM 'projects/' || d.project_id::text || '/'
),
b5 AS (
  SELECT d.id FROM doc d
  WHERE d.blob_url IS NULL OR d.blob_path IS NULL
     OR right(d.blob_url, length(d.blob_path) + 1) IS DISTINCT FROM '/' || d.blob_path
),
b6 AS (
  SELECT d.id FROM doc d JOIN public.project_assignments pa ON pa.id = d.assignment_id
  WHERE pa.project_id IS DISTINCT FROM d.project_id
),
b7 AS (
  SELECT m.id FROM msg m JOIN public.project_assignments pa ON pa.id = m.assignment_id
  WHERE pa.project_id IS DISTINCT FROM m.project_id
),
b8 AS (
  SELECT m.id FROM msg m JOIN public.project_messages pm ON pm.id = m.parent_id
  WHERE pm.project_id IS DISTINCT FROM m.project_id
),
b9 AS (
  SELECT s.id FROM public.partner_status_updates s
  LEFT JOIN public.projects pr ON pr.id = s.project_id
  LEFT JOIN public.partnerships p ON p.id = s.partnership_id
  WHERE NOT EXISTS (SELECT 1 FROM public.project_assignments pa
                     WHERE pa.id = s.project_assignment_id
                       AND pa.project_id = s.project_id
                       AND pa.partnership_id = s.partnership_id)
     OR p.lead_org_id IS DISTINCT FROM pr.org_id
),
b10 AS (
  SELECT v.id FROM public.partner_rfp_response_versions v
  LEFT JOIN public.partner_rfp_responses b ON b.id = v.response_id
  WHERE b.lead_org_id IS DISTINCT FROM v.lead_org_id OR b.vendor_org_id IS DISTINCT FROM v.vendor_org_id
),
b11 AS (
  SELECT a.id FROM public.assignment_agreements a
  WHERE a.status = 'signed' AND (a.signed_at IS NULL OR a.signed_by IS NULL)
),
b12 AS (
  SELECT o.id FROM public.onboarding_packages o
  WHERE (o.status = 'reviewed' AND o.partner_reviewed_at IS NULL) OR o.partner_reviewed_at > now()
),
b13 AS (
  SELECT r.id FROM public.partner_access_requests r
  WHERE r.status IS DISTINCT FROM 'pending' AND r.reviewed_at IS NULL
),
guarded(tname) AS (
  VALUES ('project_assignments'), ('project_documents'), ('project_messages'), ('assignment_agreements'),
         ('onboarding_packages'), ('partner_status_updates'), ('partner_rfp_response_versions'),
         ('partner_access_requests'), ('org_members'), ('partnerships')
),
rows_out AS (
  -- 1 BLOCKING
  SELECT 1 AS s, '1 BLOCKING' AS section, 'B1  assignment project org is not the partnership lead' AS item, '0' AS expected,
         (SELECT count(*) FROM b1)::text AS value,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b1 ORDER BY id LIMIT 50) x), '') AS detail
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B2  partnership with lead_org_id = vendor_org_id', '0',
         (SELECT count(*) FROM b2)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b2 ORDER BY id LIMIT 50) x), '')
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B3  onboarding package org_id is not the project org', '0',
         (SELECT count(*) FROM b3)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b3 ORDER BY id LIMIT 50) x), '')
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B4  document blob_path not under projects/{project_id}/', '0',
         (SELECT count(*) FROM b4)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b4 ORDER BY id LIMIT 50) x), '')
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B5  document blob_url not ending in / || blob_path', '0',
         (SELECT count(*) FROM b5)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b5 ORDER BY id LIMIT 50) x), '')
         || ' (if these rows came from /api/documents/upload, the rule is wrong, not the rows: do not apply; re-rule 10)'
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B6  document assignment on another project', '0',
         (SELECT count(*) FROM b6)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b6 ORDER BY id LIMIT 50) x), '')
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B7  message assignment on another project', '0',
         (SELECT count(*) FROM b7)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b7 ORDER BY id LIMIT 50) x), '')
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B8  message parent on another project', '0',
         (SELECT count(*) FROM b8)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b8 ORDER BY id LIMIT 50) x), '')
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B9  status update chain broken (assignment, project, partnership, lead)', '0',
         (SELECT count(*) FROM b9)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b9 ORDER BY id LIMIT 50) x), '')
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B10 response version lead or vendor differs from its bid', '0',
         (SELECT count(*) FROM b10)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b10 ORDER BY id LIMIT 50) x), '')
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B11 agreement signed without signed_at or signed_by', '0',
         (SELECT count(*) FROM b11)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b11 ORDER BY id LIMIT 50) x), '')
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B12 package reviewed without a stamp, or stamped in the future', '0',
         (SELECT count(*) FROM b12)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b12 ORDER BY id LIMIT 50) x), '')
  UNION ALL
  SELECT 1, '1 BLOCKING', 'B13 access request decided without reviewed_at', '0',
         (SELECT count(*) FROM b13)::text,
         coalesce((SELECT string_agg(id::text, ' ' ORDER BY id) FROM (SELECT id FROM b13 ORDER BY id LIMIT 50) x), '')

  -- 2 RECORD
  UNION ALL
  SELECT 2, '2 RECORD', 'R1  assignment awarded/completed with no awarded bid on that project', 'count only',
         (SELECT count(*) FROM public.project_assignments pa
            JOIN public.partnerships p ON p.id = pa.partnership_id
           WHERE pa.status IN ('awarded', 'completed')
             AND NOT EXISTS (SELECT 1 FROM public.partner_rfp_responses b
                               JOIN public.partner_rfp_inbox i ON i.id = b.inbox_item_id
                              WHERE b.status = 'awarded' AND b.vendor_org_id = p.vendor_org_id
                                AND b.lead_org_id = p.lead_org_id AND i.project_id = pa.project_id))::text,
         'of ' || (SELECT count(*) FROM public.project_assignments WHERE status IN ('awarded', 'completed'))::text || ' awarded or completed'
  UNION ALL
  SELECT 2, '2 RECORD', 'R2  assignment created_at later than updated_at', 'count only',
         (SELECT count(*) FROM public.project_assignments WHERE created_at > updated_at)::text, ''
  UNION ALL
  SELECT 2, '2 RECORD', 'R3  agreement signed_by not a member of the vendor organization', 'count only',
         (SELECT count(*) FROM public.assignment_agreements a
            JOIN public.project_assignments pa ON pa.id = a.assignment_id
            JOIN public.partnerships p ON p.id = pa.partnership_id
           WHERE a.signed_by IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM public.org_members m WHERE m.org_id = p.vendor_org_id AND m.user_id = a.signed_by))::text, ''
  UNION ALL
  SELECT 2, '2 RECORD', 'R4  package sent with partner_reviewed_at set', 'count only',
         (SELECT count(*) FROM public.onboarding_packages WHERE status = 'sent' AND partner_reviewed_at IS NOT NULL)::text, ''
  UNION ALL
  SELECT 2, '2 RECORD', 'R5  status update notes start with [Agency override]', 'count only',
         (SELECT count(*) FROM public.partner_status_updates WHERE left(ltrim(coalesce(notes, '')), 17) = '[Agency override]')::text,
         'no agency INSERT policy exists, so a live row is vendor-written or service-written'
  UNION ALL
  SELECT 2, '2 RECORD', 'R6  status update on an assignment that is not awarded', 'count only',
         (SELECT count(*) FROM public.partner_status_updates s JOIN public.project_assignments pa ON pa.id = s.project_assignment_id
           WHERE pa.status IS DISTINCT FROM 'awarded')::text, ''
  UNION ALL
  SELECT 2, '2 RECORD', 'R7  status update on a removed partnership', 'count only',
         (SELECT count(*) FROM public.partner_status_updates s JOIN public.partnerships p ON p.id = s.partnership_id
           WHERE p.status = 'removed')::text, ''
  UNION ALL
  SELECT 2, '2 RECORD', 'R8  status update created_at in the future', 'count only',
         (SELECT count(*) FROM public.partner_status_updates WHERE created_at > now())::text, ''
  UNION ALL
  SELECT 2, '2 RECORD', 'R9  version status_at_submission other than submitted', 'count only',
         (SELECT count(*) FROM public.partner_rfp_response_versions WHERE status_at_submission IS DISTINCT FROM 'submitted')::text,
         coalesce((SELECT string_agg(DISTINCT status_at_submission, ', ') FROM public.partner_rfp_response_versions), '')
  UNION ALL
  SELECT 2, '2 RECORD', 'R10 bids whose version numbers have a gap or a duplicate', 'count only',
         (SELECT count(*) FROM (SELECT response_id FROM public.partner_rfp_response_versions
                                 GROUP BY response_id
                                HAVING max(version_number) <> count(*) OR count(DISTINCT version_number) <> count(*)) g)::text, ''
  UNION ALL
  SELECT 2, '2 RECORD', 'R11 access request created_at later than updated_at', 'count only',
         (SELECT count(*) FROM public.partner_access_requests WHERE created_at > updated_at)::text, ''
  UNION ALL
  SELECT 2, '2 RECORD', 'R12 extra memberships with no accepted invitation', 'count only',
         (SELECT count(*) FROM public.org_members m
           WHERE (SELECT count(*) FROM public.org_members y WHERE y.user_id = m.user_id) > 1
             AND NOT EXISTS (SELECT 1 FROM public.org_invitations i
                              WHERE i.org_id = m.org_id AND i.accepted_by = m.user_id AND i.status = 'accepted'))::text,
         'each such user also has a founding membership, which lands here too'
  UNION ALL
  SELECT 2, '2 RECORD', 'R13 rows: assignments/documents/messages/agreements/packages', 'record',
         (SELECT count(*) FROM public.project_assignments)::text || '/' || (SELECT count(*) FROM public.project_documents)::text
         || '/' || (SELECT count(*) FROM public.project_messages)::text || '/' || (SELECT count(*) FROM public.assignment_agreements)::text
         || '/' || (SELECT count(*) FROM public.onboarding_packages)::text,
         'status updates/versions/access requests/memberships: '
         || (SELECT count(*) FROM public.partner_status_updates)::text || '/' || (SELECT count(*) FROM public.partner_rfp_response_versions)::text
         || '/' || (SELECT count(*) FROM public.partner_access_requests)::text || '/' || (SELECT count(*) FROM public.org_members)::text
  UNION ALL
  SELECT 2, '2 RECORD', 'R14 assignments per status', 'record',
         (SELECT count(*) FROM public.project_assignments WHERE status = 'withdrawn')::text || ' withdrawn',
         coalesce((SELECT string_agg(g.status || ' ' || g.n::text, ', ' ORDER BY g.status)
                     FROM (SELECT status, count(*) AS n FROM public.project_assignments GROUP BY status) g), 'no rows')

  -- 3 COLUMNS
  UNION ALL
  SELECT 3, '3 COLUMNS', c.relname::text, 'record', count(a.attnum)::text,
         string_agg(a.attname::text || CASE WHEN a.attnotnull THEN ' NN' ELSE '' END
                    || coalesce(' = ' || pg_get_expr(d.adbin, d.adrelid), ''), ', ' ORDER BY a.attname)
  FROM pg_class c
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN (SELECT tname FROM guarded)
  GROUP BY c.relname

  -- 4 POLICIES
  UNION ALL
  SELECT 4, '4 POLICIES', 'P0 public policy total', '161', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')::text, ''
  UNION ALL
  SELECT 4, '4 POLICIES', p.tablename || ' | ' || p.policyname, p.cmd || ' ' || p.roles::text,
         p.permissive,
         'USING ' || coalesce(p.qual, '(none)') || ' || WITH CHECK ' || coalesce(p.with_check, '(none)')
  FROM pg_policies p
  WHERE p.schemaname = 'public' AND p.tablename IN (SELECT tname FROM guarded)

  -- 5 TRIGGERS
  UNION ALL
  SELECT 5, '5 TRIGGERS', c.relname || ' | ' || t.tgname, 'record', t.tgenabled::text,
         'function ' || t.tgfoid::regproc::text || '; tgtype ' || t.tgtype::text
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
  WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
    AND c.relname IN (SELECT tname FROM guarded)

  -- 6 FUNCTIONS
  UNION ALL
  SELECT 6, '6 FUNCTIONS', 'accept_org_invitation(text) SECURITY DEFINER', 'true',
         coalesce((SELECT p.prosecdef::text FROM pg_proc p WHERE p.oid = to_regprocedure('public.accept_org_invitation(text)')), 'missing'), ''
  UNION ALL
  SELECT 6, '6 FUNCTIONS', 'handle_new_user() SECURITY DEFINER', 'true',
         coalesce((SELECT p.prosecdef::text FROM pg_proc p WHERE p.oid = to_regprocedure('public.handle_new_user()')), 'missing'),
         'triggers on auth.users calling it: '
         || (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid = to_regclass('auth.users')
               AND t.tgfoid = to_regprocedure('public.handle_new_user()'))::text
  UNION ALL
  SELECT 6, '6 FUNCTIONS', 'non-definer public functions that insert into org_members', '0',
         (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND NOT p.prosecdef
            AND p.prosrc ~* 'insert\s+into\s+(public\.)?org_members')::text,
         coalesce((SELECT string_agg(p.oid::regprocedure::text, ', ') FROM pg_proc p
                    WHERE p.pronamespace = 'public'::regnamespace AND NOT p.prosecdef
                      AND p.prosrc ~* 'insert\s+into\s+(public\.)?org_members'), '')

  -- 7 STATUS LISTS
  UNION ALL
  SELECT 7, '7 STATUS LISTS', x.tname || '.status', x.vals,
         CASE WHEN live.vals IS NOT DISTINCT FROM x.vals THEN 'match' ELSE 'DIFFERENT' END,
         coalesce(live.vals, 'no CHECK')
  FROM (VALUES ('project_assignments', 'accepted, awarded, completed, declined, invited, withdrawn'),
               ('assignment_agreements', 'declined, pending, sent, signed, viewed'),
               ('onboarding_packages', 'reviewed, sent'),
               ('partner_access_requests', 'approved, declined, pending'),
               ('partnerships', 'active, pending, removed, suspended, terminated'),
               ('partner_rfp_responses', 'awarded, declined, draft, meeting_requested, shortlisted, submitted, under_review')) AS x(tname, vals)
  LEFT JOIN LATERAL (
    SELECT string_agg(DISTINCT m[1], ', ' ORDER BY m[1]) AS vals
      FROM pg_constraint k
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
     CROSS JOIN LATERAL regexp_matches(pg_get_constraintdef(k.oid), '''([a-z_]+)''', 'g') AS m
     WHERE k.conrelid = to_regclass('public.' || x.tname) AND k.contype::text = 'c' AND a.attname = 'status') live ON true
)
SELECT section, item, expected, value, detail
FROM rows_out
ORDER BY s, item;
