-- =====================================================================
-- 124 DRIFT CHECK. ONE READ-ONLY QUERY, ONE RESULT SET. RUN BEFORE THE 124 PRE-APPLY TEST.
--
-- AUTHORED 2026-12-22 on feat/124-write-rules. It writes nothing. Paste it into the Supabase SQL Editor
-- (role postgres) and Run.
--
-- EXPECTED: nine rows, every value 0. Migration 124's pre-flight runs the same nine counts and refuses
-- while any is above 0. The OWNER decides those rows; neither this file nor 124 changes them.
-- B2 does not count a row whose subject has been deleted: deleting a project leaves its feed rows behind.
-- =====================================================================
SELECT 'B1' AS item, 'feed rows dated in the future' AS what, count(*) AS value
  FROM public.milestone_events e WHERE e.created_at > now()
UNION ALL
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
 WHERE a.project_id <> o.project_id
ORDER BY item;
