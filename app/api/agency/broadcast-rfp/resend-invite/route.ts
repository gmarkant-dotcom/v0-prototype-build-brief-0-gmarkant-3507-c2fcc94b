import { NextResponse } from "next/server"
import { agencyGateResponse } from "@/lib/api-auth"
import { orgIdFromColumn, resolveCallerOrgIds } from "@/lib/entitlements"
import { can, capabilityDeniedMessage } from "@/lib/capabilities"
import { buildRequestInvitationEmail, resolveOrgNotificationRecipients, sendTransactionalEmail } from "@/lib/email"
import { exactEmailIlike, normalizeEmail, sameEmail } from "@/lib/email-match"
import { RFP_INVITE_RESEND_NOT_EMAILED } from "@/lib/email-outcome-copy"
import { canSendNow, invitationEnd, requestSendState } from "@/lib/invitation-resend"
import { isRfpClosureStatus } from "@/lib/rfp-closure"
import { reserveInvitations } from "@/lib/server/invitation-limit"
import { logSafeError } from "@/lib/server/log-safe-error"
import { serviceClient } from "@/lib/server/request-invitation"
import { createClient } from "@/lib/supabase/server"
import { formatDateTime } from "@/lib/utils"
import { readOwnProfile } from "@/lib/own-profile"

/**
 * POST { inboxItemId }: sends a request's invitation again, to the address it was first sent to.
 *
 * THE LINK STAYS THE SAME. The first email keeps working beside the new one, and both open the same
 * request, so there is never an old link that half works. Its 30 days start again.
 *
 * Everything this company has waiting for the same address goes in the one email, so three requests
 * are one reminder and not three. The new end date is written BEFORE the email, and only over the one
 * that was read: of two clicks at once, one sends and the other is told it was just sent.
 */
type Row = {
  id: string
  lead_org_id: string
  vendor_org_id: string | null
  recipient_email: string | null
  scope_item_name: string | null
  agency_company_name: string | null
  invite_token: string | null
  invite_token_expires_at: string | null
  nda_gate_enforced: boolean | null
  nda_confirmed_at: string | null
  claimed_at: string | null
  status: string | null
  response_deadline: string | null
}
const COLUMNS =
  "id, lead_org_id, vendor_org_id, recipient_email, scope_item_name, agency_company_name, invite_token, invite_token_expires_at, nda_gate_enforced, nda_confirmed_at, claimed_at, status, response_deadline"

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 })

    const refused = await agencyGateResponse(user.id, supabase)
    if (refused) return refused
    const { data: profile } = await readOwnProfile<{ role: string | null; active_role: string | null; is_admin: boolean | null }>(supabase, user.id, "role, active_role, is_admin")
    if (!can(profile, "rfp.broadcast")) {
      return NextResponse.json({ error: capabilityDeniedMessage("rfp.broadcast") }, { status: 403 })
    }

    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)
    const body = await request.json().catch(() => ({}))
    const inboxItemId = typeof body.inboxItemId === "string" ? body.inboxItemId.trim() : ""
    if (!/^[0-9a-f-]{36}$/i.test(inboxItemId)) {
      return NextResponse.json({ error: "Choose the request to send again." }, { status: 400 })
    }

    const { data: row, error: readError } = await supabase
      .from("partner_rfp_inbox")
      .select(COLUMNS)
      .eq("id", inboxItemId)
      .in("lead_org_id", callerOrgIds)
      .maybeSingle<Row>()
    if (readError) throw new Error(`inbox read failed (${readError.code})`)
    if (!row) return NextResponse.json({ error: "This request was not found. Refresh the page and try again." }, { status: 404 })
    if (isRfpClosureStatus(row.status)) {
      return NextResponse.json({ error: "This request is closed, so its invitation cannot be sent again." }, { status: 409 })
    }

    const state = requestSendState(row)
    if (state.kind === "none") {
      return NextResponse.json({ error: "The vendor already has this request in their Ligament account." }, { status: 409 })
    }
    if (!canSendNow(state)) {
      const from = state.kind === "sent" ? ` You can send it again from ${formatDateTime(state.nextSendAt)}.` : ""
      return NextResponse.json(
        { error: `This invitation was sent less than a day ago.${from}`, ...(state.kind === "sent" ? { next_send_at: state.nextSendAt } : {}) },
        { status: 429 }
      )
    }

    // The address on the request, or for a vendor in the pool the people of that company who get its email.
    const invited = normalizeEmail(row.recipient_email)
    let to = invited ? [invited] : []
    if (to.length === 0 && row.vendor_org_id) {
      const service = serviceClient()
      const people = service ? await resolveOrgNotificationRecipients(orgIdFromColumn(row.vendor_org_id), service) : []
      to = people.map((p) => p.email)
    }
    if (to.length === 0) {
      return NextResponse.json({ error: "There is no email address for this vendor, so nothing was sent." }, { status: 409 })
    }

    // The rest of what this company has waiting for the same address and may be sent again now.
    const { data: siblings } = invited
      ? await supabase
          .from("partner_rfp_inbox")
          .select(COLUMNS)
          .eq("lead_org_id", row.lead_org_id)
          .neq("id", row.id)
          .is("claimed_at", null)
          .ilike("recipient_email", exactEmailIlike(invited))
          .limit(50)
      : { data: [] }
    const others = ((siblings ?? []) as Row[]).filter(
      (r) => sameEmail(r.recipient_email, invited) && !isRfpClosureStatus(r.status) && canSendNow(requestSendState(r))
    )

    const ends = invitationEnd()
    const renew = async (r: Row, from: string | null, until: string | null) => {
      const write = supabase
        .from("partner_rfp_inbox")
        .update({ invite_token_expires_at: until, updated_at: new Date().toISOString() })
        .eq("id", r.id)
        .in("lead_org_id", callerOrgIds)
      const { data, error } = await (from === null ? write.is("invite_token_expires_at", null) : write.eq("invite_token_expires_at", from)).select("id")
      if (error) throw new Error(`invitation renewal failed (${error.code})`)
      return (data ?? []).length > 0
    }

    // Only an address that was typed in is an invitation. A vendor in the pool is told about a request.
    const invitations = await reserveInvitations(row.lead_org_id, invited ? 1 : 0)
    if (invitations.refused) return invitations.refused

    if (!(await renew(row, row.invite_token_expires_at, ends))) {
      return NextResponse.json({ error: "This invitation was sent again a moment ago. Refresh the page to see when." }, { status: 409 })
    }
    const renewed = [row]
    for (const r of others) if (await renew(r, r.invite_token_expires_at, ends)) renewed.push(r)

    const { data: org } = await supabase.from("organizations").select("name").eq("id", row.lead_org_id).maybeSingle<{ name: string | null }>()
    const mail = buildRequestInvitationEmail({
      agencyName: org?.name?.trim() || row.agency_company_name?.trim() || "An agency",
      recipientName: "there",
      requests: renewed.map((r) => ({
        name: r.scope_item_name?.trim() || "their project",
        requiresNda: r.nda_gate_enforced === true && !r.nda_confirmed_at,
      })),
      token: row.invite_token!,
      again: state.kind === "sent",
      // Several requests can have several dates. One date is named only when there is one.
      deadline: new Set(renewed.map((r) => r.response_deadline)).size === 1 ? renewed[0].response_deadline : null,
    })
    let sent = 0
    for (const address of to) if (await sendTransactionalEmail({ to: address, ...mail })) sent++

    if (sent === 0) {
      // Not sent, so nothing was renewed: put the old date back and the button stays usable.
      for (const r of renewed) await renew(r, ends, r.invite_token_expires_at)
      return NextResponse.json({ error: RFP_INVITE_RESEND_NOT_EMAILED }, { status: 502 })
    }
    invitations.sent()
    return NextResponse.json({ success: true, sent_requests: renewed.length })
  } catch (error) {
    console.error("[broadcast-rfp/resend-invite] failed", logSafeError(error))
    return NextResponse.json({ error: "The invitation was not sent again. Please try again in a moment." }, { status: 500 })
  }
}
