import { isClosedProject } from "@/lib/project-status"
import { type NextRequest, NextResponse } from 'next/server'
import { resolveRequiredProjectClient } from '@/lib/clients-server'
import { createClient } from '@/lib/supabase/server'
import {
  ORG_CONTACT_SELECT,
  orgWireShape,
  logOrgContactGap,
  resolveOrgContact,
  unwrapOne,
  type OrgEmbed,
} from '@/lib/org-contact'
import { parseDoubleJson } from '@/lib/active-engagement-parse'
import { checkUsageLimit, usageLimitResponse } from '@/lib/usage-tracking'
import { actingRole } from '@/lib/acting-role'
import { agencyEntitlementId, resolveCallerOrgIds, resolveCallerWriteOrgId } from "@/lib/entitlements"
import { agencyGateResponse } from '@/lib/api-auth'
import { recordMilestone } from "@/lib/milestone-events"
import { readVendorProjects } from "@/lib/server/vendor-projects"
import { updatesNeedingAttention } from "@/lib/latest-status-update"
import { readStatusUpdates } from "@/lib/server/read-status-updates"
import { readOwnProfile } from "@/lib/own-profile"
export const dynamic = 'force-dynamic'

type BudgetJson = { amount?: number; currency?: string }

/** Same as /api/agency/utilization: JSON / double-encoded budget_proposal → amount + currency. */
function parsePartnerBudgetProposal(raw: unknown): { amount: number; currency: string } | null {
  const o = parseDoubleJson<BudgetJson>(raw)
  if (!o || o.amount == null || !Number.isFinite(Number(o.amount))) return null
  const currency =
    typeof o.currency === 'string' && o.currency.trim() ? o.currency.trim().toUpperCase() : 'USD'
  return { amount: Number(o.amount), currency }
}

/** Same as /api/agency/utilization: projects.budget_range → number. */
function parseClientBudget(raw: unknown): number | null {
  if (raw == null) return null
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw !== 'string') return null
  const s = raw.replace(/[$,\s]/g, '').trim()
  if (!s) return null
  const n = parseFloat(s)
  return Number.isFinite(n) ? n : null
}

const noStoreHeaders = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate',
} as const

/**
 * 079-EMBED. Fold the two-hop organizations embed back onto the `partner` key the wire
 * shape has always used, so no consumer of GET /api/projects moves. Both nulls are
 * possible and both are logged: a null organization (missing foreign key, or row level
 * security) and a null primary contact. See lib/org-contact.ts.
 */
function normalizeAssignmentPartners(project: Record<string, unknown>): Record<string, unknown> {
  const raw = project.project_assignments
  if (!raw) return project
  const rows = Array.isArray(raw) ? raw : [raw]
  const assignments = rows.map((a) => {
    const row = (a || {}) as Record<string, unknown>
    const pship = unwrapOne(row.partnership as Record<string, unknown> | Record<string, unknown>[] | null)
    if (!pship) return row
    const { vendor_org: embed, ...restPship } = pship
    const contact = resolveOrgContact(embed as OrgEmbed, null)
    if (pship.vendor_org_id) {
      logOrgContactGap('GET /api/projects (agency)', contact, {
        projectId: project.id,
        vendorOrgId: pship.vendor_org_id,
      })
    }
    return { ...row, partnership: { ...restPship, vendor_org: orgWireShape(embed as OrgEmbed, null) } }
  })
  return { ...project, project_assignments: assignments }
}

/**
 * DELETED 2026-09-15: `dashboardWorkflowForProject()` and the `dashboard_workflow_stage` /
 * `dashboard_workflow_label` fields it fed.
 *
 * It was a hand-copied near-duplicate of the LIVE stage classifier in
 * app/api/agency/dashboard/route.ts (`workflowStageForProject`), which is the one that renders
 * the stage pill an agency reads every day. This copy emitted its two fields to NO READER:
 * `grep -rn 'dashboard_workflow'` over the whole tree returned only the lines that wrote them
 * plus documentation. Proved unreferenced across app/, lib/, components/, hooks/, contexts/,
 * scripts/ and every config before removal.
 *
 * WHY IT WAS REMOVED RATHER THAN LEFT. It was one of THREE classifiers for a phrase Greg ruled
 * on 2026-09-15 (Option B: an engagement is one awarded scope commitment). A dead second
 * definition is how the next contradiction gets written: anyone wiring it up would have put a
 * PROJECT-grain "Active Engagements" on a screen, disagreeing with the ruled unit.
 *
 * THE LIVE CLASSIFIER IS UNTOUCHED, in app/api/agency/dashboard/route.ts. If a stage is ever
 * needed on this route, import or reuse that one rather than reintroducing a copy.
 */

/** TEMP: verbose PostgREST / Supabase error logging for debugging 500s on GET /api/projects */
function logSupabaseError(label: string, err: unknown) {
  const e = err as {
    message?: string
    code?: string
    details?: string
    hint?: string
  }
  console.error(`[api/projects] ${label}`, {
    message: e?.message ?? (err instanceof Error ? err.message : String(err)),
    code: e?.code,
    details: e?.details,
    hint: e?.hint,
    full: err,
  })
}

// GET - List projects for current user
export async function GET(request: NextRequest) {
  try {
    const route = '/api/projects'
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    // Acting role, not signup role - see lib/acting-role.ts. A dual-role vendor carrying
    // role='agency' was being served the agency project list in the vendor portal.
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, active_role')
      .eq('id', user.id)
      .single()
    const acting = actingRole(profile)
    console.log('[api] start', { route, method: 'GET', userId: user.id, role: profile?.role ?? null, acting })

    let projects
    let partnerStatusAlertTotal: number | undefined
    let agencyDashboardStats:
      | {
          total_unique_clients: number
          total_client_budget: number | null
          total_partner_spend_usd: number
        }
      | undefined

    if (acting === 'agency') {
      // G1: active_role only CHOOSES this branch; the gate decides whether it is served.
      const refused = await agencyGateResponse(user.id, supabase)
      if (refused) return refused
      // Try rich query first (with relationships), then fallback to plain projects query.
      const rich = await supabase
        // 079-EMBED: rewritten from `partner:profiles!partnerships_partner_id_fkey(...)`.
        // Four embed levels deep (projects -> project_assignments -> partnerships ->
        // organizations -> profiles); four-level nesting was proved against the live
        // database read-only on 2026-08-17 before this was written. Nothing in the
        // application reads this partner today - only `status` is used, both here and by
        // every consumer of the response - but the payload key is normalized back to
        // `partner` below anyway, so a future reader finds the shape it expects.
        .from('projects')
        .select(`
          *,
          project_assignments(
            id,
            status,
            partnership:partnerships(
              vendor_org_id,
              vendor_org:organizations!vendor_org_id(${ORG_CONTACT_SELECT})
            )
          )
        `)
        .in('org_id', callerOrgIds)
        .order('created_at', { ascending: false })

      if (!rich.error) {
        projects = (rich.data || []).map((row) => normalizeAssignmentPartners(row as Record<string, unknown>))
      } else {
        console.error(
          '[api/projects] agency GET rich query failed (falling back to simple projects select)',
          JSON.stringify(rich.error)
        )
        const simple = await supabase
          .from('projects')
          .select('*')
          .in('org_id', callerOrgIds)
          .order('created_at', { ascending: false })

        if (simple.error) {
          console.error('[api/projects] agency GET simple projects query failed', JSON.stringify(simple.error))
          throw simple.error
        }
        projects = simple.data
      }

      const agencyProjectIds = (projects || []).map((p: { id: string }) => p.id).filter(Boolean)

      // The three Sets here (`projectIdsWithAwarded`, `inboxProjectIds`, `bidProjectIds`) and
      // the two queries that filled them were removed on 2026-09-15 with the dead classifier
      // they existed to feed. After `dashboardWorkflowForProject()` went, nothing read them:
      // they were written and never inspected. Removing them drops TWO database round trips per
      // agency GET (partner_rfp_inbox, and a second pass over partner_rfp_responses) and
      // changes no field in the response.

      const countByProject = new Map<string, number>()
      const firstByProject = new Map<
        string,
        {
          project_id: string
          status: string
          budget_status: string
          completion_pct: number
          notes: string | null
          created_at: string
        }
      >()
      // Work that is over asks for nobody's attention.
      const alertProjectIds = (projects || []).filter((p: { status?: string | null }) => !isClosedProject(p.status)).map((p: { id: string }) => p.id).filter(Boolean)
      if (alertProjectIds.length > 0) {
        // Rows come newest first and keep that order, so the first row of a project below is its newest.
        const { data: psuRows, error: psuErr } = await readStatusUpdates(supabase, 'project_id', alertProjectIds)
        const alertRows = updatesNeedingAttention(psuRows)

        if (psuErr) {
          logSupabaseError('agency GET partner_status_updates query failed', psuErr)
        }
        if (!psuErr && alertRows.length) {
          for (const row of alertRows) {
            const pid = row.project_id as string
            countByProject.set(pid, (countByProject.get(pid) || 0) + 1)
            if (!firstByProject.has(pid)) firstByProject.set(pid, row)
          }
        }
      }
      partnerStatusAlertTotal = Array.from(countByProject.values()).reduce((a, b) => a + b, 0)
      projects = (projects || []).map((p: Record<string, unknown>) => {
        const pid = p.id as string
        const first = firstByProject.get(pid)
        const notes = (first?.notes as string | null) || ''
        const alertCount = countByProject.get(pid) ?? 0
        return {
          ...p,
          partner_status_alert_count: alertCount,
          partner_status_alert_preview: first
            ? {
                status: first.status,
                budget_status: first.budget_status,
                completion_pct: first.completion_pct,
                notes_preview: notes.length > 120 ? `${notes.slice(0, 120)}…` : notes || null,
                created_at: first.created_at,
              }
            : null,
        }
      })
      console.log(
        '[api/projects] partner_status_alert_count per project',
        (projects as unknown as { id: string; partner_status_alert_count?: number }[]).map((row) => ({
          id: row.id,
          partner_status_alert_count: row.partner_status_alert_count ?? 0,
        }))
      )

      const clientNameSet = new Set<string>()
      let clientBudgetSum = 0
      let anyClientBudget = false
      for (const p of projects || []) {
        const row = p as { client_name?: string | null; budget_range?: unknown }
        const cn = String(row.client_name ?? '').trim()
        if (cn) clientNameSet.add(cn)
        const b = parseClientBudget(row.budget_range)
        if (b != null) {
          clientBudgetSum += b
          anyClientBudget = true
        }
      }

      let total_partner_spend_usd = 0
      // The sibling query that fed the deleted engagement counts went with them. It selected
      // `partner_rfp_inbox(project_id)` from the SAME table with the SAME filters as the spend
      // query below, so removing it drops one redundant round trip per agency GET and changes
      // no output. See the note directly below.
      const spendResult = await supabase
        .from('partner_rfp_responses')
        .select('budget_proposal')
        .in('lead_org_id', callerOrgIds)
        .eq('status', 'awarded')

      /**
       * DELETED 2026-09-15: `total_active_engagements` and `total_awarded_engagements`, and the
       * whole block that computed them.
       *
       * They were a FIFTH unit for "engagement" - one awarded `partner_rfp_responses` row,
       * duplicates kept, the live one filtered by lib/project-liveness - and NOTHING READ
       * THEM. They reached the client only inside `agency_dashboard_stats`, and
       * `grep -rn 'agency_dashboard_stats'` over the whole tree returned only the single line
       * that writes it, never a read. Proved unreferenced before removal.
       *
       * Greg ruled the unit on 2026-09-15 (Option B: an engagement is one awarded scope
       * commitment - an assignment). This count was close to that grain but not equal to it: it
       * counted awarded RESPONSES, so an assignment carrying two awarded responses scored 2
       * here and 1 under the ruling. Keeping a dead near-miss definition of a just-ruled word is
       * exactly how the next contradiction gets written, so it is gone rather than corrected -
       * correcting it would have meant wiring a new number to a screen, which is not this
       * change.
       *
       * NOTE FOR WHOEVER COMES NEXT: the surviving `agency_dashboard_stats` object is ALSO read
       * by nothing. Its remaining three fields were left because they carry no definition of
       * "engagement" and were outside the named scope of this deletion. See
       * docs/engagement-ruling-report.md.
       */
      // Process spend from spendResult
      if (spendResult.error) {
        logSupabaseError('agency GET awarded partner_rfp_responses for dashboard spend', spendResult.error)
      } else {
        for (const r of spendResult.data || []) {
          const parsed = parsePartnerBudgetProposal((r as { budget_proposal?: unknown }).budget_proposal)
          if (parsed) total_partner_spend_usd += parsed.amount
        }
      }

      agencyDashboardStats = {
        total_unique_clients: clientNameSet.size,
        total_client_budget: anyClientBudget ? clientBudgetSum : null,
        total_partner_spend_usd,
      }
    } else if (acting === 'partner') {
      const { data: userPartnerships, error: pErr } = await supabase
        .from('partnerships')
        .select('id')
        .in('vendor_org_id', callerOrgIds)

      if (pErr) throw pErr

      const partnershipIds = (userPartnerships || []).map((r) => r.id)
      if (partnershipIds.length === 0) {
        console.log('[api] success', { route, method: 'GET', userId: user.id, role: profile?.role ?? null, acting, rowCount: 0 })
        return NextResponse.json({ projects: [] }, { headers: noStoreHeaders })
      }

      const { data, error } = await supabase
        // 079-EMBED: the agency-side one, rewritten from
        // `agency:profiles!projects_agency_id_fkey(...)`. Same treatment against org_id:
        // projects.org_id points at organizations after 079, so the lead agency's company
        // name is organizations.name and the person is its designated primary contact.
        // The `agency` payload key and its `company_name` / `full_name` fields are
        // unchanged, so app/partner/projects/page.tsx does not move.
        .from('project_assignments')
        .select(`
          id,
          status,
          created_at,
          project_id
        `)
        .in('partnership_id', partnershipIds)
        .order('created_at', { ascending: false })

      if (error) throw error

      // 126: the project comes from the vendor-safe read, so an assignment that was not awarded
      // (invited, accepted, declined) returns no project and is left out of this list.
      const { data: vendorProjects, error: vpErr } = await readVendorProjects(
        supabase,
        callerOrgIds,
        (data || []).map((a) => a.project_id as string)
      )
      if (vpErr) throw vpErr
      const vendorProjectById = new Map(vendorProjects.map((p) => [p.id, p]))
      const leadOrgById = new Map<string, OrgEmbed>()
      const leadOrgIds = [...new Set(vendorProjects.map((p) => p.org_id))]
      if (leadOrgIds.length > 0) {
        const { data: leadOrgs, error: loErr } = await supabase
          .from('organizations')
          .select(ORG_CONTACT_SELECT)
          .in('id', leadOrgIds)
        if (loErr) logSupabaseError('vendor GET lead organizations query failed', loErr)
        for (const org of (leadOrgs || []) as unknown[]) {
          leadOrgById.set((org as { id: string }).id, org as OrgEmbed)
        }
      }

      projects = (data || [])
        .map((a) => {
          const row = a as {
            id: string
            status: string
            created_at: string
            project_id: string
          }
          const proj = vendorProjectById.get(row.project_id)
          if (!proj) return null
          // 079-EMBED. The lead agency's identity now arrives as an organization plus its
          // primary contact. Both can be null - a missing foreign key, a deleted contact
          // (ON DELETE SET NULL), or row level security - and both are logged rather than
          // allowed to render blank downstream.
          const leadContact = resolveOrgContact(leadOrgById.get(proj.org_id) ?? null, null)
          if (proj.org_id) {
            logOrgContactGap('GET /api/projects (vendor)', leadContact, {
              projectId: proj.id,
              leadOrgId: proj.org_id,
            })
          }
          // Wire key `lead_org`, renamed from `agency` by Greg's ruling. The fields name
          // their own sources: name is organizations.name, contact_name is the primary
          // contact's profiles.full_name.
          const leadOrg = leadContact.orgMissing
            ? null
            : {
                name: leadContact.orgName,
                contact_name: leadContact.contactFullName,
              }
          const title = (proj.name ?? '').trim() || 'Untitled project'
          return {
            id: proj.id,
            title,
            name: title,
            client_name: proj.client_name,
            status: proj.status as string,
            lead_org: leadOrg
              ? {
                  name: leadOrg.name ?? null,
                  contact_name: leadOrg.contact_name ?? null,
                }
              : null,
            assignment: {
              id: row.id,
              status: row.status,
              invited_at: row.created_at,
              responded_at: null as string | null,
            },
          }
        })
        .filter(Boolean)
    } else {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    console.log('[api] success', { route, method: 'GET', userId: user.id, role: profile?.role ?? null, rowCount: Array.isArray(projects) ? projects.length : 0 })
    return NextResponse.json(
      {
        projects,
        ...(partnerStatusAlertTotal !== undefined ? { partner_status_alert_total: partnerStatusAlertTotal } : {}),
        ...(agencyDashboardStats !== undefined ? { agency_dashboard_stats: agencyDashboardStats } : {}),
      },
      { headers: noStoreHeaders }
    )
  } catch (error) {
    console.error('[api] failure GET /api/projects detailed', {
      isError: error instanceof Error,
      message: error instanceof Error ? error.message : String(error),
      stringified: JSON.stringify(error),
      keys: error && typeof error === 'object' ? Object.keys(error as object) : [],
    })
    return NextResponse.json({ error: 'Failed to fetch projects' }, { status: 500, headers: noStoreHeaders })
  }
}

// POST - Create a new project (agency only)
export async function POST(request: NextRequest) {
  try {
    const route = '/api/projects'
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)
    // 079: a write is attributed to the caller's OWN organization. Never a visibility set.
    const writeOrgId = await resolveCallerWriteOrgId(user.id, supabase)
    if (!writeOrgId) {
      return NextResponse.json({ error: "Your account is not linked to an organization yet" }, { status: 403, headers: noStoreHeaders })
    }

    const { data: profile } = await readOwnProfile<{ role: string | null; active_role: string | null; is_admin: boolean | null }>(supabase, user.id, 'role, active_role, is_admin')
    console.log('[api] start', { route, method: 'POST', userId: user.id, role: profile?.role ?? null })

    // G1: the active organization must be a paid lead agency. This replaces the canActAs()
    // role test and the 092 entitlement test that stood here; no role column is read.
    const refused = await agencyGateResponse(user.id, supabase)
    if (refused) return refused

    // 079: agencyEntitlementId() starts resolving auth.uid() to organizations.id, so a
    // colleague's project counts against the organization's quota rather than opening a
    // fresh usage_tracking row of their own.
    const usageCheck = await checkUsageLimit(await agencyEntitlementId(user.id, supabase), supabase, 'projects')
    if (!usageCheck.allowed) return usageLimitResponse(usageCheck)

    const body = await request.json()
    const { name, description, budgetRange, startDate, endDate } = body

    if (!name || typeof name !== 'string') {
      return NextResponse.json({ error: 'Project name required' }, { status: 400 })
    }

    // A PROJECT REQUIRES A CLIENT PROFILE (ruling 2026-10-08), enforced here and not only in the
    // dialog. The id is a claim: it is verified against the ONE organization this project is
    // attributed to, so a profile belonging to another organization is refused. A typed
    // clientName is not accepted in its place, and the profile's own name becomes client_name.
    const requiredClient = await resolveRequiredProjectClient(supabase, [writeOrgId], (body as Record<string, unknown>).client_id)
    if (!requiredClient.ok) {
      return NextResponse.json(
        { error: requiredClient.error, ...(requiredClient.code ? { code: requiredClient.code } : {}) },
        { status: requiredClient.status, headers: noStoreHeaders }
      )
    }

    const safeName = name.trim()
    const { data: existingNamedProjects, error: existingNamedProjectsError } = await supabase
      .from("projects")
      .select("id")
      .in("org_id", callerOrgIds)
      .ilike("name", safeName)

    if (existingNamedProjectsError) {
      console.warn("[api/projects] duplicate-name warning check failed", {
        message: existingNamedProjectsError.message,
        code: existingNamedProjectsError.code,
      })
    } else if ((existingNamedProjects || []).length > 0) {
      return NextResponse.json({ error: "A project with this name already exists" }, { status: 409 })
    }

    const insertPayload: Record<string, unknown> = {
      org_id: writeOrgId,
      name: safeName,
      status: 'draft',
      description: description || null,
      budget_range: budgetRange || null,
      start_date: startDate || null,
      end_date: endDate || null,
    }
    Object.assign(insertPayload, requiredClient.fields)

    const { data: project, error: insertError } = await supabase
      .from('projects')
      .insert(insertPayload)
      .select('*')
      .single()

    if (insertError || !project) {
      const msg = insertError?.message || insertError?.details || insertError?.hint || 'Project creation failed'
      throw new Error(String(msg))
    }

    // project.create - LAST, AND NON-FATAL. The project exists and has been returned to
    // the caller by the time this runs; a lost breadcrumb must never turn a successful
    // creation into an error. recordMilestone() catches everything and returns void.
    //
    // AGENCY-SIDE, so actorSide is left to its "agency" default and no partnership is
    // involved: 080's INSERT policy asks only that org_id is one of the caller's
    // organizations, and writeOrgId was resolved from membership above.
    //
    // NOTHING HAD TO BE WIDENED FOR THIS. lib/activity-feed.ts already renders
    // project.create at :383 and already records its expected subject_type as "project" at
    // :504. It is the ONE agency-side event type in the whole vocabulary that had a
    // renderer and no emitter - the other eighteen need a renderer written first, which is
    // a copy decision rather than a mechanical one. See docs/emitter-coverage.md.
    //
    // NOT vendor-visible, deliberately and correctly: project.create is absent from
    // vendor_visible_event_types(), so this row is agency-internal. A vendor has no
    // business seeing that a project exists before they are invited to bid on it.
    await recordMilestone(supabase, {
      eventType: 'project.create',
      orgId: writeOrgId,
      actorId: user.id,
      // actorEmail deliberately absent: it is only for an actor with no account, and setting it
      // beside actorId logged an error on every project created (lib/milestone-events.ts).
      subjectType: 'project',
      subjectId: project.id as string,
      payload: { project_name: safeName },
    })

    console.log('[api] success', { route, method: 'POST', userId: user.id, role: profile?.role ?? null, recordId: project.id })
    return NextResponse.json({ project })
  } catch (error) {
    console.error('[api] failure', {
      route: '/api/projects',
      method: 'POST',
      code: 500,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: 'Failed to create the project' }, { status: 500 })
  }
}
