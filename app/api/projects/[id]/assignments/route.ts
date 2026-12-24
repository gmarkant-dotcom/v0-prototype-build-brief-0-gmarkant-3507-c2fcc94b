import { resolveCallerOrgIds, callerOwnsOrg, orgIdFromColumn } from "@/lib/entitlements"
import { type NextRequest, NextResponse } from 'next/server'
import { agencyGateResponse, requireAgencyEntitlement, requireAuth } from "@/lib/api-auth"
import { createClient } from '@/lib/supabase/server'
import {
  ORG_CONTACT_SELECT,
  orgWireShape,
  logOrgContactGap,
  orgGreetingName,
  resolveOrgContact,
  unwrapOne,
  type OrgEmbed,
} from '@/lib/org-contact'
import {
  notifyProjectAssignment,
  notifyProjectResponse,
  notifyProjectAwarded,
} from '@/lib/notifications'
import {
  buildBrandedEmailHtml,
  resolveOrgNotificationRecipients,
  sendToOrgRecipients,
  sendTransactionalEmail,
  siteBaseUrl,
} from '@/lib/email'
import { dbRefusalResponse } from '@/lib/server/db-refusal'
import { readVendorProjects } from '@/lib/server/vendor-projects'
import { statusAfterAward } from '@/lib/project-status'
import { companyNameOf } from "@/lib/server/company-name"
import { withRecordNotes, withoutNotes, writeRecordNote } from "@/lib/server/record-notes"

export const dynamic = 'force-dynamic'

const noStoreHeaders = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate',
} as const

// GET - List assignments for a project
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const route = '/api/projects/[id]/assignments'
    const { id: projectId } = await params
    // G1: agency-only read. Session plus the paid-lead-agency gate.
    const auth = await requireAgencyEntitlement()
    if (!auth.authorized) return auth.response
    const { user, supabase } = auth

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)
    console.log('[api] start', { route, method: 'GET', userId: user.id, role: 'agency' })

    const { data: project } = await supabase
      .from('projects')
      .select('org_id')
      .eq('id', projectId)
      .single()

    if (!project || !callerOwnsOrg(callerOrgIds, project.org_id)) {
      return NextResponse.json({ error: 'Project not found or access denied' }, { status: 404 })
    }

    const { data: assignments, error } = await supabase
      // 079-EMBED: rewritten from `partner:profiles!partnerships_partner_id_fkey(...)`.
      // The response key stays `partner` so components/stage-03-onboarding-production.tsx
      // does not move; only the query shape changes. lib/org-contact.ts owns the fragment
      // and the null rule.
      .from('project_assignments')
      .select(`
        *,
        partnership:partnerships(
          id,
          vendor_org_id,
          partner_email,
          vendor_org:organizations!vendor_org_id(${ORG_CONTACT_SELECT})
        )
      `)
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })

    if (error) throw error

    // The agency's own notes live beside the assignment, where the vendor cannot read them (131).
    const noted = await withRecordNotes(supabase, 'assignment', (assignments || []) as Record<string, unknown>[])
    if (noted.error) console.error('[api] assignment notes not read', { projectId, code: noted.error.code })

    const shapedAssignments = noted.rows.map((row) => {
      const record = row as Record<string, unknown>
      const pship = unwrapOne(record.partnership as Record<string, unknown> | Record<string, unknown>[] | null)
      if (!pship) return record
      const { vendor_org: embed, ...restPship } = pship
      const rowEmail = (pship.partner_email as string | null) ?? null
      const contact = resolveOrgContact(embed as OrgEmbed, rowEmail)
      if (pship.vendor_org_id) {
        logOrgContactGap('GET /api/projects/[id]/assignments', contact, {
          projectId,
          assignmentId: record.id,
          vendorOrgId: pship.vendor_org_id,
        })
      }
      return {
        ...record,
        partnership: { ...restPship, vendor_org: orgWireShape(embed as OrgEmbed, rowEmail) },
      }
    })

    console.log('[api] success', { route, method: 'GET', userId: user.id, role: 'agency', rowCount: shapedAssignments.length })
    return NextResponse.json({ assignments: shapedAssignments }, { headers: noStoreHeaders })
  } catch (error) {
    console.error('[api] failure', {
      route: '/api/projects/[id]/assignments',
      method: 'GET',
      code: 500,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: 'Failed to fetch assignments' }, { status: 500, headers: noStoreHeaders })
  }
}

// POST - Assign a partner to a project (Tier 2 - creates closed loop)
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: projectId } = await params
    // G1: agency-only write. Session plus the paid-lead-agency gate.
    const auth = await requireAgencyEntitlement()
    if (!auth.authorized) return auth.response
    const { user, supabase } = auth

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const { data: project } = await supabase
      .from('projects')
      .select('org_id, status, name')
      .eq('id', projectId)
      .single()

    if (!project || !callerOwnsOrg(callerOrgIds, project.org_id)) {
      return NextResponse.json({ error: 'Project not found or access denied' }, { status: 404 })
    }

    const { partnershipId, notes } = await request.json()

    if (!partnershipId) {
      return NextResponse.json({ error: 'Partnership ID required' }, { status: 400 })
    }

    const { data: partnership } = await supabase
      .from('partnerships')
      .select('id, lead_org_id, vendor_org_id, status')
      .eq('id', partnershipId)
      .in('lead_org_id', callerOrgIds)
      .single()

    if (!partnership) {
      return NextResponse.json({ error: 'Partnership not found' }, { status: 404 })
    }

    if (partnership.status !== 'active' || !partnership.vendor_org_id) {
      return NextResponse.json({ error: 'This vendor has not joined with an account yet, so they cannot be assigned. Nothing was saved.' }, { status: 400 })
    }

    const { data: existing } = await supabase
      .from('project_assignments')
      .select('id')
      .eq('project_id', projectId)
      .eq('partnership_id', partnershipId)
      .single()

    if (existing) {
      return NextResponse.json({ error: 'Vendor already assigned to this project' }, { status: 400 })
    }

    const insertPayload: Record<string, unknown> = {
      project_id: projectId,
      partnership_id: partnershipId,
      status: 'invited',
    }

    const { data: assignment, error } = await supabase
      // 079-EMBED: rewritten from `partner:profiles!partnerships_partner_id_fkey(...)`.
      // Returned to the caller with the same `partner` key, and read below to address the
      // invitation email.
      .from('project_assignments')
      .insert(insertPayload)
      .select(`
        *,
        partnership:partnerships(
          vendor_org_id,
          partner_email,
          vendor_org:organizations!vendor_org_id(${ORG_CONTACT_SELECT})
        )
      `)
      .single()

    if (error) throw error

    const noteText = typeof notes === 'string' ? notes.trim() : ''
    if (noteText) {
      // The assignment stands without its note, so a failure is recorded and the vendor is still told.
      const { error: noteErr } = await writeRecordNote(supabase, 'assignment', assignment.id, noteText)
      if (noteErr) console.error('[api] assignment note not saved', { assignmentId: assignment.id, code: noteErr.code })
    }

    // Inviting a vendor does not change the project's status. This used to write 'open', which the
    // database refuses, so a draft project has always stayed a draft until work is awarded.

    const { data: agencyProfile } = await supabase
      .from('profiles')
      .select('company_name, full_name')
      .eq('id', user.id)
      .single()

    const agencyName = await companyNameOf(supabase, partnership.lead_org_id, 'Lead agency', agencyProfile)
    const projectName = project.name || 'Project'

    await notifyProjectAssignment(
      supabase,
      partnership.vendor_org_id,
      projectName,
      agencyName,
      assignment.id,
      projectId
    )

    // 079-EMBED. The vendor's address is the designated primary contact's, falling back
    // to the partnership's own pre-claim partner_email. If neither exists the send is
    // SKIPPED AND LOGGED rather than attempted against an empty address: the assignment is
    // already created, so a silent no-email is the failure to make visible.
    const assignmentPship = unwrapOne(
      (assignment as Record<string, unknown>).partnership as
        | Record<string, unknown>
        | Record<string, unknown>[]
        | null
    )
    const assignmentEmbed = assignmentPship?.vendor_org as OrgEmbed
    const assignmentRowEmail = (assignmentPship?.partner_email as string | null) ?? null
    const vendorContact = resolveOrgContact(assignmentEmbed, assignmentRowEmail)
    logOrgContactGap('POST /api/projects/[id]/assignments', vendorContact, {
      projectId,
      assignmentId: assignment.id,
      vendorOrgId: partnership.vendor_org_id,
    })

    const shapedAssignment = {
      ...(assignment as Record<string, unknown>),
      partnership: assignmentPship
        ? (() => {
            const { vendor_org: _embed, ...restPship } = assignmentPship
            return { ...restPship, vendor_org: orgWireShape(assignmentEmbed, assignmentRowEmail) }
          })()
        : assignmentPship,
    }

    const partnerEmail = vendorContact.contactEmail
    if (!partnerEmail) {
      console.warn('[api] POST /api/projects/[id]/assignments no address for the vendor, invitation email skipped', {
        projectId,
        assignmentId: assignment.id,
        vendorOrgId: partnership.vendor_org_id,
      })
    }
    if (partnerEmail) {
      const base = siteBaseUrl()
      await sendTransactionalEmail({
        to: partnerEmail,
        subject: `New RFP from ${agencyName}: ${projectName}`,
        html: buildBrandedEmailHtml({
          title: "New RFP in your inbox",
          recipientName: orgGreetingName(vendorContact, partnerEmail),
          body: `${agencyName} has sent you an RFP for ${projectName} on Ligament.\n\nReview the scope, timeline, and budget details, then submit your bid directly through the platform.`,
          ctaText: "View RFP",
          ctaUrl: `${base}/partner/rfps`,
        }),
      })
    }

    return NextResponse.json({ assignment: shapedAssignment })
  } catch (error) {
    console.error('[projects/assignments] Error creating assignment:', error)
    return dbRefusalResponse(error) ?? NextResponse.json({ error: 'Failed to create assignment' }, { status: 500 })
  }
}

// PATCH - Update assignment status
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: projectId } = await params
    const auth = await requireAuth()
    if (!auth.authorized) return auth.response
    const { user, supabase } = auth

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const { assignmentId, status } = await request.json()

    if (!assignmentId || !status) {
      return NextResponse.json({ error: 'Assignment ID and status required' }, { status: 400 })
    }

    const { data: assignment } = await supabase
      .from('project_assignments')
      .select(`
        *,
        partnership:partnerships(lead_org_id, vendor_org_id)
      `)
      .eq('id', assignmentId)
      .eq('project_id', projectId)
      .single()

    if (!assignment) {
      return NextResponse.json({ error: 'Assignment not found' }, { status: 404 })
    }

    // 126: the project is not embedded above, because a vendor cannot read the project row. Only the
    // partnership's lead organization reads it here, and only its own project.
    const { data: project } = callerOwnsOrg(callerOrgIds, assignment.partnership?.lead_org_id)
      ? await supabase
          .from('projects')
          .select('id, org_id, name, status')
          .eq('id', projectId)
          .in('org_id', callerOrgIds)
          .maybeSingle()
      : { data: null }

    const isAgency = Boolean(project)
    const isPartner = callerOwnsOrg(callerOrgIds, assignment.partnership?.vendor_org_id)

    if (!isAgency && !isPartner) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 })
    }

    if (isPartner && assignment.status === 'invited') {
      if (!['accepted', 'declined'].includes(status)) {
        return NextResponse.json({ error: 'Invalid status for vendor' }, { status: 400 })
      }

      const { data: updated, error } = await supabase
        .from('project_assignments')
        .update({ 
          status, 
          updated_at: new Date().toISOString()
        })
        .eq('id', assignmentId)
        .select()
        .single()

      if (error) throw error

      const { data: partnerProfile } = await supabase
        .from('profiles')
        .select('company_name, full_name')
        .eq('id', user.id)
        .single()

      const partnerName = await companyNameOf(supabase, assignment.partnership.vendor_org_id, 'Vendor', partnerProfile)
      // 126: the vendor-safe read answers only for awarded work, so an invited vendor usually gets no
      // name here. The reader is the agency that owns the project, hence "your project".
      const { data: vendorProjects } = await readVendorProjects(supabase, callerOrgIds, [projectId])
      const projectTitle = vendorProjects[0]?.name?.trim() || 'your project'

      await notifyProjectResponse(
        supabase,
        assignment.partnership.lead_org_id,
        partnerName,
        projectTitle,
        status === 'accepted',
        projectId
      )

      // lead_org_id is a company's id: everybody there who takes email is told.
      const agencyRecipients = await resolveOrgNotificationRecipients(
        orgIdFromColumn(assignment.partnership.lead_org_id),
        supabase,
        { excludeUserId: user.id }
      )
      if (agencyRecipients.length > 0) {
        const responseSubject =
          status === 'accepted'
            ? `${partnerName} accepted the RFP for ${projectTitle}`
            : `${partnerName} declined the RFP for ${projectTitle}`
        const responsePlain =
          status === 'accepted'
            ? `${partnerName} has accepted the RFP and confirmed their interest in ${projectTitle}.\n\nYou can now expect a bid submission from them in the platform.`
            : `${partnerName} has declined the RFP for ${projectTitle}.\n\nYou may want to send this scope to other vendors, or write to them in Ligament.`
        await sendToOrgRecipients(agencyRecipients, (recipientName) => ({
          subject: responseSubject,
          html: buildBrandedEmailHtml({
            title: status === 'accepted' ? "Vendor accepted RFP" : "Vendor declined RFP",
            recipientName,
            body: responsePlain,
            ctaText: "View Assignment",
            ctaUrl: `${siteBaseUrl()}/agency/bids`,
          }),
        }))
      }

      return NextResponse.json({ assignment: withoutNotes(updated) })
    }

    if (isAgency) {
      // G1: the agency branch needs the active organization to be a paid lead agency.
      const refused = await agencyGateResponse(user.id, supabase)
      if (refused) return refused
      if (!['awarded', 'completed', 'declined'].includes(status)) {
        return NextResponse.json({ error: 'Invalid status for agency' }, { status: 400 })
      }

      const updates: Record<string, unknown> = {
        status,
        updated_at: new Date().toISOString(),
      }
      if (status === 'awarded') {
        updates.awarded_at = new Date().toISOString()
      }

      const { data: updated, error } = await supabase
        .from('project_assignments')
        .update(updates)
        .eq('id', assignmentId)
        .select()
        .single()

      if (error) throw error

      if (status === 'awarded') {
        // 'active', as the bid award route does. The database refuses 'in_progress'.
        const nextStatus = statusAfterAward(project?.status)
        if (nextStatus) {
          const { error: projUpdErr } = await supabase
            .from('projects')
            .update({ status: nextStatus, updated_at: updates.updated_at as string })
            .eq('id', projectId)
            .in('org_id', callerOrgIds)
          if (projUpdErr) {
            console.error('[api] PATCH assignment awarded: project status bump failed', {
              projectId,
              message: projUpdErr.message,
              code: projUpdErr.code,
            })
          }
        }
      }

      if (status === 'awarded' && assignment.partnership.vendor_org_id) {
        const { data: agencyProfile } = await supabase
          .from('profiles')
          .select('company_name, full_name')
          .eq('id', user.id)
          .single()

        const agencyName = await companyNameOf(supabase, assignment.partnership.lead_org_id, 'Lead agency', agencyProfile)
        const projectTitle = project?.name || 'Project'

        await notifyProjectAwarded(
          supabase,
          assignment.partnership.vendor_org_id,
          projectTitle,
          agencyName,
          projectId
        )

        const vendorRecipients = await resolveOrgNotificationRecipients(
          orgIdFromColumn(assignment.partnership.vendor_org_id),
          supabase,
          { excludeUserId: user.id }
        )
        await sendToOrgRecipients(vendorRecipients, (recipientName) => ({
          subject: `You've been awarded ${projectTitle}`,
          html: buildBrandedEmailHtml({
            title: "You have been awarded",
            recipientName,
            body: `Congratulations, you have been selected for ${projectTitle}.\n\nSign in to Ligament to see the full award and prepare for onboarding.`,
            ctaText: "View Award",
            ctaUrl: `${siteBaseUrl()}/partner/projects`,
          }),
        }))
      }

      return NextResponse.json({ assignment: updated })
    }

    return NextResponse.json({ error: 'Invalid operation' }, { status: 400 })
  } catch (error) {
    console.error('[projects/assignments] Error updating assignment:', error)
    return dbRefusalResponse(error) ?? NextResponse.json({ error: 'Failed to update assignment' }, { status: 500 })
  }
}
