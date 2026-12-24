import { NextResponse, type NextRequest } from "next/server"
import { buildBrandedEmailHtml, buildBrandedEmailText, sendTransactionalEmail, siteBaseUrl } from "@/lib/email"
import { POOL_RESEND_NOT_EMAILED } from "@/lib/email-outcome-copy"
import { exactEmailIlike, normalizeEmail, sameEmail } from "@/lib/email-match"
import { canSendNow, sendStateFrom } from "@/lib/invitation-resend"
import { hasLigamentAccount } from "@/lib/server/account-existence"
import { reserveInvitations } from "@/lib/server/invitation-limit"
import { logSafeError } from "@/lib/server/log-safe-error"
import { requireAgencyRole } from "@/lib/api-auth"
import { orgIdFromColumn, resolveCallerOrgIds } from "@/lib/entitlements"
import { recordMilestone } from "@/lib/milestone-events"
import { formatDateTime } from "@/lib/utils"

export const dynamic = "force-dynamic"

/**
 * POST { vendorEmail, vendorName? }: invites somebody who is already in the caller's pool to join it,
 * the first time or again after 24 hours. It never touches rfp_magic_tokens: sending a guest link
 * again there would reset a bid the vendor has already sent.
 *
 * ONLY AN ADDRESS THAT IS IN THE POOL. The address in the request picks one of the caller's own rows;
 * the email goes to the address on that row.
 *
 * The send time is written before the email, and only over the one that was read, so two clicks at
 * once send one email. It is put back when the email is refused, because a row counts as Invited
 * from the moment it has a send time (lib/partnership-state.ts).
 */
type PoolRow = { id: string; lead_org_id: string; vendor_org_id: string | null; partner_email: string | null; status: string | null; invitation_sent_at: string | null }

export async function POST(request: NextRequest) {
  const route = "/api/agency/pool/resend-invitation"
  try {
    const auth = await requireAgencyRole()
    if (!auth.authorized) return auth.response
    const { user, supabase } = auth

    const body = await request.json().catch(() => ({}))
    const vendorEmail = normalizeEmail(String(body.vendorEmail || ""))
    if (!vendorEmail) return NextResponse.json({ error: "Choose the vendor to invite." }, { status: 400 })

    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)
    const { data: found, error: readError } = await supabase
      .from("partnerships")
      .select("id, lead_org_id, vendor_org_id, partner_email, status, invitation_sent_at")
      .in("lead_org_id", callerOrgIds)
      .ilike("partner_email", exactEmailIlike(vendorEmail))
      .neq("status", "removed")
      .order("created_at", { ascending: false })
    if (readError) throw new Error(`pool read failed (${readError.code})`)
    const mine = ((found ?? []) as PoolRow[]).filter((r) => sameEmail(r.partner_email, vendorEmail))
    const row = mine.find((r) => r.status === "pending")
    if (!row) {
      return NextResponse.json(
        mine.length > 0
          ? { error: "This vendor has already answered your invitation. Refresh the page to see where they are now." }
          : { error: "This address is not in your vendor pool. Add the vendor first, then invite them." },
        { status: mine.length > 0 ? 409 : 404 }
      )
    }

    const state = sendStateFrom(row.invitation_sent_at)
    if (state.kind === "sent" && !canSendNow(state)) {
      return NextResponse.json(
        {
          error: `This invitation was sent less than a day ago. You can send it again from ${formatDateTime(state.nextSendAt)}.`,
          next_send_at: state.nextSendAt,
        },
        { status: 429 }
      )
    }

    const invitations = await reserveInvitations(row.lead_org_id, 1)
    if (invitations.refused) return invitations.refused

    const setSentAt = async (from: string | null, to: string | null) => {
      const write = supabase.from("partnerships").update({ invitation_sent_at: to, updated_at: new Date().toISOString() }).eq("id", row.id).eq("status", "pending")
      const { data, error } = await (from === null ? write.is("invitation_sent_at", null) : write.eq("invitation_sent_at", from)).select("id")
      if (error) throw new Error(`pool write failed (${error.code})`)
      return (data ?? []).length > 0
    }
    const sentAt = new Date().toISOString()
    if (!(await setSentAt(row.invitation_sent_at, sentAt))) {
      return NextResponse.json({ error: "This invitation was sent a moment ago. Refresh the page to see when." }, { status: 409 })
    }

    // Service role inside: an agency cannot see the profile of somebody it has no partnership with.
    const hasAccount = await hasLigamentAccount(vendorEmail)

    // Only somebody who did bid is told that they did.
    const [guestBids, bids, org] = await Promise.all([
      supabase.from("rfp_magic_tokens").select("id", { count: "exact", head: true }).eq("org_id", row.lead_org_id).eq("vendor_email", vendorEmail).not("response_id", "is", null),
      row.vendor_org_id
        ? supabase.from("partner_rfp_responses").select("id", { count: "exact", head: true }).eq("lead_org_id", row.lead_org_id).eq("vendor_org_id", row.vendor_org_id)
        : Promise.resolve({ count: 0 }),
      supabase.from("organizations").select("name").eq("id", row.lead_org_id).maybeSingle<{ name: string | null }>(),
    ])
    const hasBid = (guestBids.count ?? 0) + (bids.count ?? 0) > 0
    const agencyName = org.data?.name?.trim() || "An agency"

    const subject = `${agencyName} has invited you to join their vendors on Ligament`
    const mail = {
      title: "You are invited to join their vendors",
      recipientName: String(body.vendorName || "").trim().slice(0, 200) || "there",
      body: `${agencyName} would like to work with you on Ligament, where agencies and their vendors work together.${
        hasBid ? " They have already received a bid from you." : ""
      }\n\nOnce you accept, they can send you requests for proposal and work with you on projects. ${
        hasAccount ? "Sign in to read and accept the invitation." : "Create a free vendor account to accept. The invitation will be waiting for you there."
      }`,
      ctaText: hasAccount ? "View the invitation" : "Create your account",
      ctaUrl: hasAccount
        ? `${siteBaseUrl()}/partner/invitations`
        : `${siteBaseUrl()}/auth/sign-up?invite_type=partnership&source=pool_resend&email=${encodeURIComponent(vendorEmail)}&next=${encodeURIComponent("/partner/invitations")}`,
    }
    const sent = await sendTransactionalEmail({ to: vendorEmail, subject, html: buildBrandedEmailHtml(mail), text: buildBrandedEmailText(mail) })
    if (!sent) {
      await setSentAt(sentAt, row.invitation_sent_at)
      return NextResponse.json({ error: POOL_RESEND_NOT_EMAILED }, { status: 502 })
    }

    invitations.sent()

    // vendor.invite_resend is readable by the vendor behind this partnership, so its payload holds only
    // what the email they just received told them.
    await recordMilestone(supabase, {
      eventType: "vendor.invite_resend",
      orgId: orgIdFromColumn(row.lead_org_id),
      actorId: user.id,
      vendorOrgId: orgIdFromColumn(row.vendor_org_id),
      partnershipId: row.id,
      subjectType: "partnership",
      subjectId: row.id,
      payload: { partner_email: vendorEmail, invitee_has_account: hasAccount },
    })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[api] failure", { route, method: "POST", code: 500, ...logSafeError(error) })
    return NextResponse.json({ error: "The invitation was not sent. Please try again in a moment." }, { status: 500 })
  }
}
