import { orgIdFromColumn, resolveCallerOrgIds, resolveCallerWriteOrgId, type OrgId } from "@/lib/entitlements"
import { type NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { buildBrandedEmailHtml, resolveOrgNotificationRecipients, sendToOrgRecipients, siteBaseUrl } from '@/lib/email'
import { actingRole } from '@/lib/acting-role'
import { agencyGateResponse } from '@/lib/api-auth'
import { dbRefusalResponse } from '@/lib/server/db-refusal'
import { readVendorProjects } from '@/lib/server/vendor-projects'
import { vendorMessageAssignment } from '@/lib/vendor-message-assignment'
import { companyNameOf } from "@/lib/server/company-name"

export const dynamic = 'force-dynamic'

const noStoreHeaders = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate',
} as const

// GET - List messages for a project/assignment
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const route = '/api/projects/[id]/messages'
    const { id: projectId } = await params
    const assignmentId = request.nextUrl.searchParams.get('assignmentId')
    
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    // Acting role, not signup role - see lib/acting-role.ts.
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, active_role')
      .eq('id', user.id)
      .single()

    const acting = actingRole(profile)
    if (!acting) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    console.log('[api] start', { route, method: 'GET', userId: user.id, role: profile?.role ?? null, acting })

    // The vendor's own assignments on this project, captured by the gate below and used by
    // the message query. Null while acting as an agency, which is correct: an agency reads the
    // whole project's messages by design.
    let vendorAssignmentIds: string[] | null = null

    if (acting === 'agency') {
      // G1: active_role only CHOOSES this branch; the gate decides whether it is served.
      const refused = await agencyGateResponse(user.id, supabase)
      if (refused) return refused
      const { data: project } = await supabase
        .from('projects')
        .select('id')
        .eq('id', projectId)
        .in('org_id', callerOrgIds)
        .single()
      if (!project) {
        return NextResponse.json({ error: 'Project not found' }, { status: 404 })
      }
      if (assignmentId) {
        const { data: assignOnProject } = await supabase
          .from('project_assignments')
          .select('id')
          .eq('id', assignmentId)
          .eq('project_id', projectId)
          .maybeSingle()
        if (!assignOnProject) {
          return NextResponse.json({ error: 'Assignment not found' }, { status: 404 })
        }
      }
    } else if (acting === 'partner') {
      // A list, not .single(): a person in two vendor companies on one project has two, and
      // .single() turned that into a refusal.
      const { data: ownAssignments, error: assignmentErr } = await supabase
        .from('project_assignments')
        .select('id, partnerships!inner(vendor_org_id)')
        .eq('project_id', projectId)
        .in('partnerships.vendor_org_id', callerOrgIds)
      if (assignmentErr) throw assignmentErr
      if (!ownAssignments || ownAssignments.length === 0) {
        return NextResponse.json({ error: 'Not assigned to this project' }, { status: 403 })
      }
      // THE ASSIGNMENTS THIS GATE PROVED ARE NOW USED, NOT DISCARDED. See the message query
      // below for why that matters.
      vendorAssignmentIds = ownAssignments.map((a) => String(a.id))
      if (assignmentId) {
        const { data: scopedJoin } = await supabase
          .from('project_assignments')
          .select('id, partnerships!inner(vendor_org_id)')
          .eq('id', assignmentId)
          .eq('project_id', projectId)
          .in('partnerships.vendor_org_id', callerOrgIds)
          .maybeSingle()
        if (!scopedJoin) {
          return NextResponse.json({ error: 'Assignment not found' }, { status: 404 })
        }
      }
    } else {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    // Build query based on whether we're filtering by assignment
    let query = supabase
      .from('project_messages')
      .select(`
        *,
        sender:profiles!project_messages_sender_id_fkey(
          id, email, full_name, company_name, role
        )
      `)
      .eq('project_id', projectId)
      .order('created_at', { ascending: true })

    if (assignmentId) {
      query = query.eq('assignment_id', assignmentId)
    } else if (acting === 'partner' && vendorAssignmentIds) {
      // READ-SCOPE CLASS, AGENCY-ARM-INTO-VENDOR-BRANCH. `project_messages` carries both an
      // agency SELECT ("Agencies can view messages for their projects", keyed on
      // projects.org_id) and a vendor SELECT ("Partners can view messages for their
      // assignments", keyed on project_assignments.id). Permissive policies OR together, so
      // an unqualified `.eq('project_id', projectId)` returns the union of both arms.
      //
      // This handler branches on actingRole() correctly and the partner branch PROVED an
      // assignment above - then threw the id away and filtered on the project instead. For an
      // ordinary vendor that is invisible, because the vendor arm already requires
      // `pa.id = project_messages.assignment_id` and the gate above is `.single()`, so the
      // rows RLS returns are exactly the rows this filter now names: no set changes. For a
      // caller who is BOTH the lead agency of the project and an assigned vendor on it, the
      // agency arm ORs in and the vendor portal renders every message on the project,
      // including other vendors' - which is a portal error, not an access one. They can still
      // read all of it by switching to the agency portal, which is where it belongs.
      //
      // RLS RELIANCE IS KEPT. The policy still decides what may be seen; this decides where.
      query = query.in('assignment_id', vendorAssignmentIds)
    }

    const { data: messages, error } = await query

    if (error) throw error

    console.log('[api] success', { route, method: 'GET', userId: user.id, role: profile?.role ?? null, acting, rowCount: messages?.length || 0 })
    return NextResponse.json({ messages }, { headers: noStoreHeaders })
  } catch (error) {
    console.error('[api] failure', {
      route: '/api/projects/[id]/messages',
      method: 'GET',
      code: 500,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: 'Failed to fetch messages' }, { status: 500, headers: noStoreHeaders })
  }
}

// POST - Send a message
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const route = '/api/projects/[id]/messages'
    const { id: projectId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { assignmentId, content, messageType, parentId } = await request.json()

    if (!content) {
      return NextResponse.json({ error: 'Message content required' }, { status: 400 })
    }

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    // Verify access to project (RLS will handle this, but extra check)
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, active_role, full_name, company_name, email')
      .eq('id', user.id)
      .single()
    const acting = actingRole(profile)
    console.log('[api] start', { route, method: 'POST', userId: user.id, role: profile?.role ?? null, acting })

    let messageAssignmentId: string | null = assignmentId || null
    // The other COMPANY, not a person: everybody there who wants email is written to below.
    let counterpartOrgId: OrgId | null = null
    let projectMeta: { name: string | null; org_id: string | null } | null = null

    if (acting === 'agency') {
      // G1: active_role only CHOOSES this branch; the gate decides whether it is served.
      const refused = await agencyGateResponse(user.id, supabase)
      if (refused) return refused
      // Agency must own the project
      const { data: project } = await supabase
        .from('projects')
        .select('id, name, org_id')
        .eq('id', projectId)
        .in('org_id', callerOrgIds)
        .single()

      if (!project) {
        return NextResponse.json({ error: 'Project not found' }, { status: 404 })
      }
      projectMeta = project
      if (assignmentId) {
        const { data: assignOnProject } = await supabase
          .from('project_assignments')
          .select('id, partnerships!inner(vendor_org_id)')
          .eq('id', assignmentId)
          .eq('project_id', projectId)
          .maybeSingle()
        if (!assignOnProject) {
          return NextResponse.json({ error: 'Assignment not found' }, { status: 404 })
        }
        counterpartOrgId = orgIdFromColumn((assignOnProject.partnerships as { vendor_org_id?: string } | null)?.vendor_org_id)
      } else {
        const { data: anyAssign } = await supabase
          .from('project_assignments')
          .select('id, partnerships!inner(vendor_org_id)')
          .eq('project_id', projectId)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        counterpartOrgId = orgIdFromColumn((anyAssign?.partnerships as { vendor_org_id?: string } | null)?.vendor_org_id)
      }
    } else if (acting === 'partner') {
      // The caller's own assignments on this project. The join is not renamed: the filter names it.
      const { data: ownAssignments, error: assignmentErr } = await supabase
        .from('project_assignments')
        .select('id, partnerships!inner(vendor_org_id)')
        .eq('project_id', projectId)
        .in('partnerships.vendor_org_id', callerOrgIds)
      if (assignmentErr) throw assignmentErr

      const resolved = vendorMessageAssignment((ownAssignments || []).map((a) => String(a.id)), assignmentId)
      if (!resolved.ok) {
        return NextResponse.json({ error: resolved.error }, { status: resolved.status })
      }
      messageAssignmentId = resolved.assignmentId
      // 126: the vendor-safe read, awarded work only. On work not yet awarded the message is saved and
      // no email is sent.
      const { data: vendorProjects, error: projectErr } = await readVendorProjects(supabase, callerOrgIds, [projectId])
      if (projectErr) console.error('[messages] project read failed, no email', { projectId, code: projectErr.code })
      projectMeta = vendorProjects[0] ?? null
      counterpartOrgId = orgIdFromColumn(projectMeta?.org_id)
    } else {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const { data: message, error } = await supabase
      .from('project_messages')
      .insert({
        project_id: projectId,
        assignment_id: messageAssignmentId,
        sender_id: user.id,
        content,
        message_type: messageType || 'message',
        parent_id: parentId || null,
      })
      .select(`
        *,
        sender:profiles!project_messages_sender_id_fkey(
          id, email, full_name, company_name, role
        )
      `)
      .single()

    if (error) throw error

    try {
      if (counterpartOrgId) {
        const recipients = await resolveOrgNotificationRecipients(counterpartOrgId, supabase, { excludeUserId: user.id })
        if (recipients.length > 0) {
          const senderOrgId = acting === 'agency' ? projectMeta?.org_id : await resolveCallerWriteOrgId(user.id, supabase)
          const senderName = await companyNameOf(supabase, senderOrgId, 'Your project team', profile)
          const projectName = projectMeta?.name?.trim() || 'Project'
          const viewPath =
            acting === 'agency'
              ? `/partner/projects`
              : `/agency/dashboard`
          const viewUrl = `${siteBaseUrl()}${viewPath}`
          await sendToOrgRecipients(recipients, (recipientName) => ({
            subject: `New message on ${projectName}`,
            html: buildBrandedEmailHtml({
              title: "New project message",
              recipientName,
              body: `You have a new message on ${projectName} from ${senderName}.\n\nLog in to view the conversation and reply.`,
              ctaText: "View Message",
              ctaUrl: viewUrl,
            }),
          }))
        }
      }
    } catch (emailError) {
      console.error('[messages] notification email failed', emailError)
    }

    console.log('[api] success', { route, method: 'POST', userId: user.id, role: profile?.role ?? null, recordId: message?.id })
    return NextResponse.json({ message })
  } catch (error) {
    console.error('[api] failure', {
      route: '/api/projects/[id]/messages',
      method: 'POST',
      code: 500,
      message: error instanceof Error ? error.message : String(error),
      dbCode: (error as { code?: unknown } | null)?.code ?? null,
    })
    return dbRefusalResponse(error) ?? NextResponse.json({ error: 'Failed to send message' }, { status: 500 })
  }
}
