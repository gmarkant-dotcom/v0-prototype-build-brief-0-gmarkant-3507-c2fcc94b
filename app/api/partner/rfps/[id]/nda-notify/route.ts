import { resolveCallerOrgIds, callerOwnsOrg, orgIdFromColumn, resolveCallerWriteOrgId } from "@/lib/entitlements"
import { recordMilestone } from "@/lib/milestone-events"
import { NextResponse } from "next/server"
import { buildBrandedEmailHtml, resolveOrgNotificationRecipients, sendTransactionalEmail, siteBaseUrl } from "@/lib/email"
import { NDA_NOTIFY_NOT_EMAILED } from "@/lib/email-outcome-copy"
import { requirePartnerRole } from "@/lib/api-auth"

function isSameEmail(a: string | null | undefined, b: string | null | undefined) {
  return (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase()
}

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const auth = await requirePartnerRole()
    if (!auth.authorized) return auth.response
    const { user, supabase } = auth

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const { data: profile } = await supabase
      .from("profiles")
      .select("email, company_name, full_name")
      .eq("id", user.id)
      .maybeSingle<{
        email: string | null
        company_name: string | null
        full_name: string | null
      }>()

    const { data: inbox, error: inboxError } = await supabase
      .from("partner_rfp_inbox")
      .select(
        // Step C: master_rfp_json was selected here and never read.
        "id, lead_org_id, vendor_org_id, recipient_email, project_id, scope_item_name, nda_gate_enforced, agency_nda_notified_at"
      )
      .eq("id", id)
      .maybeSingle<{
        id: string
        lead_org_id: string
        vendor_org_id: string | null
        recipient_email: string | null
        project_id: string | null
        scope_item_name: string | null
        nda_gate_enforced: boolean | null
        agency_nda_notified_at: string | null
      }>()

    if (inboxError) return NextResponse.json({ error: "Failed to load RFP" }, { status: 500 })
    if (!inbox) return NextResponse.json({ error: "RFP not found" }, { status: 404 })

    const ownsByPartnerId = callerOwnsOrg(callerOrgIds, inbox.vendor_org_id)
    const ownsByEmail = isSameEmail(inbox.recipient_email, profile?.email || user.email)
    if (!ownsByPartnerId && !ownsByEmail) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 })
    }

    if (!inbox.nda_gate_enforced) {
      return NextResponse.json({ error: "This RFP is not NDA-gated." }, { status: 400 })
    }

    if (inbox.agency_nda_notified_at) {
      const last = new Date(inbox.agency_nda_notified_at).getTime()
      if (!Number.isNaN(last) && Date.now() - last < 24 * 60 * 60 * 1000) {
        return NextResponse.json(
          { error: "Agency has already been notified. Please wait for their confirmation." },
          { status: 429 }
        )
      }
    }

    // 079: an ORGANISATION id. This is the one of the eleven that already failed loudly
    // (it 500s below rather than skipping), and it keeps doing so.
    const [agencyRecipients, { data: projectRow }] = await Promise.all([
      resolveOrgNotificationRecipients(orgIdFromColumn(inbox.lead_org_id), supabase),
      inbox.project_id
        ? supabase.from("projects").select("id, title").eq("id", inbox.project_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ])
    const agencyProfile = agencyRecipients[0] ?? null

    if (!agencyProfile?.email) {
      console.error("[api] nda-notify: no notification recipients for the lead agency", {
        leadOrgId: inbox.lead_org_id,
      })
      return NextResponse.json({ error: "Agency email not found" }, { status: 500 })
    }

    const partnerName = profile?.company_name || profile?.full_name || profile?.email || "Vendor"
    const scopeName = inbox.scope_item_name || "Scope"
    const projectName = (projectRow as { title?: string } | null)?.title || "Project"
    const baseUrl = siteBaseUrl()
    const agencyRecipient =
      agencyProfile.company_name?.trim() ||
      agencyProfile.full_name?.trim() ||
      agencyProfile.email.trim()
    // Telling the agency IS this action, and the stamp below blocks a retry for 24 hours, so a
    // refused email returns before the stamp.
    let sent = false
    try {
      sent = await sendTransactionalEmail({
        to: agencyProfile.email,
        subject: `${partnerName} has signed the NDA for ${scopeName}`,
        html: buildBrandedEmailHtml({
          title: "NDA completed by vendor",
          recipientName: agencyRecipient,
          body: `${partnerName} has completed the NDA for ${scopeName} on ${projectName}.\n\nLog in to confirm the NDA and unlock their access to the RFP.`,
          ctaText: "Confirm NDA",
          ctaUrl: `${baseUrl}/agency/pool`,
        }),
      })
    } catch (emailErr) {
      console.error("[nda-notify] email send failed", emailErr)
      return NextResponse.json({ error: "Failed to send agency notification" }, { status: 500 })
    }
    if (!sent) return NextResponse.json({ error: NDA_NOTIFY_NOT_EMAILED }, { status: 500 })

    const now = new Date().toISOString()
    const { error: updateError } = await supabase
      .from("partner_rfp_inbox")
      .update({ agency_nda_notified_at: now, updated_at: now })
      .eq("id", id)
    if (updateError) return NextResponse.json({ error: "Failed to update notification status" }, { status: 500 })

    // nda.acknowledge - LAST, AND NON-FATAL.
    //
    // After the stamp, deliberately: the agency has already been emailed and the row
    // already records that, so a breadcrumb that fails must not turn a completed
    // notification into an error the vendor sees. recordMilestone() catches everything and
    // returns void; the try/catch here is for the two lookups below it.
    //
    // NOTHING HAD TO BE WIDENED FOR THIS. nda.acknowledge is already on
    // vendor_emittable_event_types() (088:411) and on vendor_visible_event_types() (080),
    // and lib/activity-feed.ts already renders it at :407. The emitter was never written.
    //
    // THE SUBJECT IS THE INBOX ROW, not a partnership. The vendor acknowledged the NDA for
    // ONE scope item on one RFP, and that is the thing the agency's feed line names.
    try {
      const writeOrgId = await resolveCallerWriteOrgId(user.id, supabase)

      // partnership_id is not in this route's select list, so it is resolved the same
      // two-step way the bid.submit emitter does at
      // app/api/partner/rfps/[id]/response/route.ts:495.
      const { data: link } = await supabase
        .from("partner_rfp_inbox")
        .select("partnership_id")
        .eq("id", id)
        .maybeSingle<{ partnership_id: string | null }>()

      let milestonePartnershipId = link?.partnership_id ?? null
      if (!milestonePartnershipId) {
        const { data: pair } = await supabase
          .from("partnerships")
          .select("id")
          .eq("lead_org_id", inbox.lead_org_id)
          .in("vendor_org_id", callerOrgIds)
          .limit(1)
          .maybeSingle()
        milestonePartnershipId = (pair?.id as string | null) ?? null
      }

      // KNOWN RESIDUAL, NOT FIXED HERE. 088's vendor INSERT policy requires
      // partnership_id IS NOT NULL, so a vendor with no partnership loses this breadcrumb.
      // The only fix is a policy change - docs/emitter-rulings-owed.md ruling 6.
      //
      // NOT SILENT ANY MORE, AND THIS IS THE WORST OF THE THREE VENDOR SITES. The drop now
      // reaches Sentry (lib/milestone-events.ts, drop_reason "insert-failed"). It matters
      // more here than at rfp.view or bid.submit because nda.acknowledge is NOT on
      // UNION_REPLACING_EVENT_TYPES and the dashboard has no derived source for it: unlike
      // those two, a refused row here means the agency's feed has no line at all for an
      // acknowledgement that did happen, rather than a line missing its actor.
      await recordMilestone(supabase, {
        eventType: "nda.acknowledge",
        actorSide: "vendor",
        orgId: orgIdFromColumn(inbox.lead_org_id),
        actorId: user.id,
        // actorEmail deliberately absent: 088's policy requires actor_email IS NULL on a
        // vendor row.
        vendorOrgId: writeOrgId,
        partnershipId: milestonePartnershipId,
        subjectType: "rfp_inbox",
        subjectId: inbox.id,
        payload: {
          scope_item_name: inbox.scope_item_name?.trim() || null,
        },
      })
    } catch (milestoneErr) {
      console.error("[partner/rfps/[id]/nda-notify] nda.acknowledge milestone failed (non-fatal)", milestoneErr)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[partner/rfps/[id]/nda-notify] failed:", error)
    return NextResponse.json({ error: "Failed to notify agency" }, { status: 500 })
  }
}
