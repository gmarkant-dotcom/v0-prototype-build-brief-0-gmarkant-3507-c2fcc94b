import { resolveCallerOrgIds, callerOwnsOrg } from "@/lib/entitlements"
import { type NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { actingRole } from '@/lib/acting-role'
import { agencyGateResponse } from '@/lib/api-auth'
import { dbRefusalResponse } from '@/lib/server/db-refusal'
import { readVendorProjects } from '@/lib/server/vendor-projects'
import { buildBrandedEmailHtml, sendTransactionalEmail, siteBaseUrl } from '@/lib/email'

/** Partner marks NDA or SOW as signed (or lead agency updates status). */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; agreementId: string }> }
) {
  try {
    const { id: projectId, agreementId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { status } = body as { status?: string }

    if (!status || !['viewed', 'signed', 'declined'].includes(status)) {
      return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
    }

    const { data: agreement, error: aErr } = await supabase
      .from('assignment_agreements')
      .select('id, assignment_id')
      .eq('id', agreementId)
      .single()

    if (aErr || !agreement) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const { data: pa, error: pErr } = await supabase
      .from('project_assignments')
      .select(`
        id,
        project_id,
        partnership:partnerships(vendor_org_id)
      `)
      .eq('id', agreement.assignment_id)
      .single()

    if (pErr || !pa || pa.project_id !== projectId) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const partnership = pa.partnership as unknown as { vendor_org_id: string | null } | null

    const { data: profile } = await supabase
      .from('profiles')
      .select('role, active_role, full_name, company_name, email')
      .eq('id', user.id)
      .single()

    // Acting role, not signup role - see lib/acting-role.ts. Branching on role denied a
    // dual-role vendor (role='agency', active_role='partner') the right to sign their own
    // assignment agreement, because isPartner could never be true for them.
    const acting = actingRole(profile)
    // 079: both columns are ORGANIZATION ids. Comparing either to user.id is correct only
    // while every organization id happens to equal its founding user's id. Resolve
    // membership instead. An empty set makes both false, which is the direction an
    // authorization check should fail.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)
    const isPartner = acting === 'partner' && callerOwnsOrg(callerOrgIds, partnership?.vendor_org_id)

    // 126: a vendor reads a project only through readVendorProjects, which answers only for awarded
    // work. On work not yet awarded the agreement still saves, and no email is sent.
    let projectRow: { org_id: string; name: string | null } | null = null
    if (isPartner) {
      const { data: vendorProjects, error: projectErr } = await readVendorProjects(supabase, callerOrgIds, [projectId])
      if (projectErr) console.error('agreement PATCH: project read failed, no email', { projectId, code: projectErr.code })
      projectRow = vendorProjects[0] ?? null
    } else if (acting === 'agency') {
      const { data } = await supabase.from('projects').select('org_id, name').eq('id', projectId).maybeSingle()
      projectRow = data
    }
    const isAgency = acting === 'agency' && callerOwnsOrg(callerOrgIds, projectRow?.org_id)

    if (!isPartner && !isAgency) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    if (isAgency) {
      // G1: the agency branch needs the active organization to be a paid lead agency.
      const refused = await agencyGateResponse(user.id, supabase)
      if (refused) return refused
    }

    const updates: Record<string, unknown> = {
      status,
      updated_at: new Date().toISOString(),
    }

    if (status === 'signed' && isPartner) {
      updates.signed_at = new Date().toISOString()
      updates.signed_by = user.id
    }

    const { data: updated, error: upErr } = await supabase
      .from('assignment_agreements')
      .update(updates)
      .eq('id', agreementId)
      .select()
      .single()

    if (upErr) throw upErr

    const counterpartUserId = isPartner ? projectRow?.org_id || null : partnership?.vendor_org_id || null
    const partyName =
      profile?.company_name?.trim() || profile?.full_name?.trim() || profile?.email?.trim() || 'A teammate'
    const projectName = projectRow?.name?.trim() || 'Project'
    try {
      if (counterpartUserId) {
        const { data: counterpartProfile } = await supabase
          .from('profiles')
          .select('email, company_name, full_name')
          .eq('id', counterpartUserId)
          .maybeSingle()
        const recipientEmail = counterpartProfile?.email?.trim()
        if (recipientEmail) {
          // Which side the counterpart is on is already decided by which side WE are on -
          // counterpartUserId was picked from projectRow.org_id or partnership.vendor_org_id
          // directly above. Reading the counterpart's profiles.role to re-derive it was the
          // same signup-role confusion, and it cannot be resolved by active_role because a
          // recipient's current portal is not a fact this request can know.
          const recipientIsAgency = isPartner
          const viewPath = recipientIsAgency
            ? `/agency/dashboard`
            : `/partner/projects`
          const viewUrl = `${siteBaseUrl()}${viewPath}`
          const recipientDisplay =
            counterpartProfile?.company_name?.trim() ||
            counterpartProfile?.full_name?.trim() ||
            recipientEmail

          const emailByStatus: Record<
            'viewed' | 'signed' | 'declined',
            { subject: string; title: string; body: string }
          > = {
            viewed: {
              subject: `${partyName} viewed the agreement for ${projectName}`,
              title: "Agreement viewed",
              body: `${partyName} has viewed the agreement for ${projectName}. Log in to review the latest agreement status.`,
            },
            signed: {
              subject: `${partyName} signed the agreement for ${projectName}`,
              title: "Agreement signed",
              body: `${partyName} has signed the agreement for ${projectName}. Log in to view the signed document.`,
            },
            declined: {
              subject: `${partyName} declined the agreement for ${projectName}`,
              title: "Agreement declined",
              body: `${partyName} has declined to sign the agreement for ${projectName}. Log in to review and follow up.`,
            },
          }
          const content = emailByStatus[status as 'viewed' | 'signed' | 'declined']
          await sendTransactionalEmail({
            to: recipientEmail,
            subject: content.subject,
            html: buildBrandedEmailHtml({
              title: content.title,
              recipientName: recipientDisplay,
              body: content.body,
              ctaText: "View Agreement",
              ctaUrl: viewUrl,
            }),
          })
        }
      }
    } catch (emailError) {
      console.error('agreement PATCH notification failed:', emailError)
    }

    return NextResponse.json({ agreement: updated })
  } catch (e) {
    console.error('agreement PATCH:', e)
    return dbRefusalResponse(e) ?? NextResponse.json({ error: 'Update failed' }, { status: 500 })
  }
}
