-- =====================================================================
-- 126 INVENTORY. READ-ONLY. ONE RESULT SET. Run it before 126, in the Supabase SQL Editor.
-- No name, client or budget is printed: ids, statuses and counts only.
--
-- HOW TO READ IT
--   R1  how many assignments sit in each status. Everything outside 'awarded' (and 'completed' with an
--       award date) is a project a vendor can read today and will not after 126.
--   R2  EXPECTED 0. Awards where the project belongs to a different organization than the partnership's
--       lead. 126 does not show these to the vendor. Any row here deserves a look.
--   R3  awards with no awarded bid behind them. Some are normal (onboarding creates them directly). It
--       matters because until 126 a vendor could write its own award: an award you do not recognize may
--       be one of those.
--   R4  'completed' with no award date. 126 does not show these to the vendor. If one was real work, the
--       fix is to set its awarded_at.
--   R5  every policy on projects. EXPECTED: the four agency policies and projects_partner_select_assigned.
--   R6  triggers on project_assignments (tells you whether migration 122's guard is live).
--   R7  EXPECTED none. Views that read projects.
--   R8  EXPECTED none. Functions a signed-in user can run with elevated rights that name budget_range.
--   R9  invitations whose released budget equals the project's master budget. Until the 126 code, a
--       Lightning invitation sent with "release budget" on and no figure entered released the master
--       budget. 126 does not change these rows. Decide per row whether the release was meant.
-- =====================================================================
WITH awards AS (
  SELECT pa.id, pa.project_id, pa.partnership_id, pa.status::text AS status, pa.awarded_at,
         ps.lead_org_id, ps.vendor_org_id, pr.org_id
  FROM public.project_assignments pa
  JOIN public.partnerships ps ON ps.id = pa.partnership_id
  JOIN public.projects pr ON pr.id = pa.project_id
)
SELECT 'R1' AS id, 'assignments with status ' || status AS what, count(*)::text AS value FROM awards GROUP BY status
UNION ALL
SELECT 'R2', 'award across organizations: assignment', id::text FROM awards
 WHERE status IN ('awarded', 'completed') AND lead_org_id IS DISTINCT FROM org_id
UNION ALL
SELECT 'R2', 'count', count(*)::text FROM awards
 WHERE status IN ('awarded', 'completed') AND lead_org_id IS DISTINCT FROM org_id
UNION ALL
SELECT 'R3', 'award with no awarded bid: assignment', a.id::text FROM awards a
 WHERE a.status = 'awarded'
   AND NOT EXISTS (SELECT 1 FROM public.partner_rfp_responses r
                     JOIN public.partner_rfp_inbox i ON i.id = r.inbox_item_id
                    WHERE r.status = 'awarded' AND r.vendor_org_id = a.vendor_org_id AND i.project_id = a.project_id)
UNION ALL
SELECT 'R4', 'completed with no award date: assignment', id::text FROM awards WHERE status = 'completed' AND awarded_at IS NULL
UNION ALL
SELECT 'R5', policyname || ' (' || cmd || ')', array_to_string(roles, ',') FROM pg_policies
 WHERE schemaname = 'public' AND tablename = 'projects'
UNION ALL
SELECT 'R6', t.tgname::text, t.tgenabled::text FROM pg_trigger t
 WHERE t.tgrelid = 'public.project_assignments'::regclass AND NOT t.tgisinternal
UNION ALL
SELECT DISTINCT 'R7', 'view reading projects', c.oid::regclass::text
  FROM pg_depend d
  JOIN pg_rewrite r ON r.oid = d.objid AND d.classid = 'pg_rewrite'::regclass
  JOIN pg_class c ON c.oid = r.ev_class AND c.relkind IN ('v', 'm')
 WHERE d.refclassid = 'pg_class'::regclass AND d.refobjid = 'public.projects'::regclass
UNION ALL
SELECT 'R8', 'function naming budget_range', p.oid::regprocedure::text FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND p.prosrc ILIKE '%budget_range%'
   AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'))
UNION ALL
SELECT 'R9', 'released budget equals the master budget: inbox row', i.id::text
  FROM public.partner_rfp_inbox i JOIN public.projects pr ON pr.id = i.project_id
 WHERE nullif(btrim(i.estimated_budget::text), '') = btrim(pr.budget_range::text)
ORDER BY 1, 2, 3;
