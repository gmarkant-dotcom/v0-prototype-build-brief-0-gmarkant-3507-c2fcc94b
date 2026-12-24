/**
 * INVITING A VENDOR AGAIN ON THE ROW THE AGENCY ALREADY HAS.
 *
 * Used for a declined or ended partnership (`terminated`) and, since the owner's decision C of
 * 2026-12-22, for a former vendor the agency removed (`removed`). Both the invite route and the Add
 * vendor form come here, so neither can add a second row or skip the invitation.
 *
 * The row goes to `pending`, never to `active`: only the vendor's own Accept does that. It keeps its id,
 * so the bids, projects and notes filed against it stay where they are.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { orgIdFromColumn } from "@/lib/entitlements"
import { buildBrandedEmailHtml, sendTransactionalEmail, siteBaseUrl } from "@/lib/email"
import { recordMilestone } from "@/lib/milestone-events"
import { notifyPartnershipInvitation } from "@/lib/notifications"
import { companyNameOf } from "@/lib/server/company-name"

export type ReinviteFrom = "terminated" | "removed"

/** What the row says while the new invitation waits for an answer. */
export function reinvitePatch(from: ReinviteFrom, message: string | null, now: string): Record<string, unknown> {
  return {
    status: "pending",
    invitation_message: message,
    accepted_at: null,
    updated_at: now,
    // The old send time would file a removed vendor under Invited even if this email never goes out.
    ...(from === "removed" ? { invitation_sent_at: null } : {}),
  }
}

export type ReinviteResult =
  | { ok: true; partnership: Record<string, unknown>; emailSent: boolean }
  /** The row was no longer in the state it was read in, so nothing was sent. */
  | { ok: false }

export async function reinviteVendor(
  supabase: SupabaseClient,
  params: {
    partnershipId: string
    from: ReinviteFrom
    vendorOrgId: string | null
    acceptedAt: string | null
    toEmail: string
    message: string | null
    inviteeHasAccount: boolean
    userId: string
  }
): Promise<ReinviteResult> {
  const { partnershipId, from, vendorOrgId, toEmail, inviteeHasAccount, userId } = params
  const message = params.message?.trim() || null

  const { data: reactivated, error } = await supabase
    .from("partnerships")
    .update(reinvitePatch(from, message, new Date().toISOString()))
    .eq("id", partnershipId)
    .eq("status", from)
    .select("*")
    .maybeSingle()
  if (error) throw error
  if (!reactivated) return { ok: false }

  const { data: agencyProfile } = await supabase
    .from("profiles")
    .select("company_name, full_name")
    .eq("id", userId)
    .single()
  const agencyName = await companyNameOf(supabase, reactivated.lead_org_id, "A lead agency", agencyProfile)

  if (vendorOrgId) {
    await notifyPartnershipInvitation(supabase, vendorOrgId, agencyName, partnershipId)
  }

  const acceptUrl = inviteeHasAccount
    ? `${siteBaseUrl()}/partner/invitations`
    : `${siteBaseUrl()}/auth/sign-up?invite_type=partnership&email=${encodeURIComponent(toEmail)}&next=${encodeURIComponent("/partner/invitations")}`
  let body = `${agencyName} would like to reconnect with you on Ligament and has sent a new partnership invitation.`
  if (message) body += `\n\nPersonal message:\n${message}`

  let emailSent = false
  try {
    emailSent = await sendTransactionalEmail({
      to: toEmail,
      subject: `${agencyName} has re-invited you to their vendor network on Ligament`,
      html: buildBrandedEmailHtml({
        title: "Partnership re-invitation",
        recipientName: toEmail,
        body,
        ctaText: inviteeHasAccount ? "View Invitation" : "Accept Invitation",
        ctaUrl: acceptUrl,
      }),
    })
    if (emailSent) {
      await supabase
        .from("partnerships")
        .update({ invitation_sent_at: new Date().toISOString() })
        .eq("id", partnershipId)
    }
  } catch (emailErr) {
    console.error("[reinvite-vendor] email failed", emailErr instanceof Error ? emailErr.message : String(emailErr))
  }

  // Milestone: vendor.invite, not vendor.invite_resend: a fresh invitation to a relationship that had
  // ended. The partnership's own lead is the acting organization, because the caller may belong to more
  // than one and 124 refuses a row naming another agency's partnership.
  await recordMilestone(supabase, {
    eventType: "vendor.invite",
    orgId: orgIdFromColumn(reactivated.lead_org_id),
    actorId: userId,
    vendorOrgId: orgIdFromColumn(vendorOrgId),
    partnershipId,
    subjectType: "partnership",
    subjectId: partnershipId,
    payload: {
      partner_email: toEmail,
      reactivated_from: from,
      // accepted_at is cleared above, so the feed keeps when they first joined.
      ...(from === "removed" && params.acceptedAt ? { previously_accepted_at: params.acceptedAt } : {}),
      invitee_has_account: inviteeHasAccount,
    },
  })

  return { ok: true, partnership: reactivated as Record<string, unknown>, emailSent }
}
