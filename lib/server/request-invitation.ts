/**
 * ONE INVITATION TO ANSWER A REQUEST, read by its link. The page behind the button in the email
 * (app/invitation/[token]), the claim route and the vendor's request list all use this file.
 *
 * THE LINK PROVES ONE THING: that its holder may know who asked, for what, and which address was
 * asked. It never opens the request. That takes a signed-in account whose CONFIRMED address is the
 * invited one, read from the authentication service and never from the request or a profile row.
 */
import { createClient as createServiceClient, type SupabaseClient, type User } from "@supabase/supabase-js"
import { callerOwnsOrg, hasVendorOrganization, resolveCallerOrgIds, resolveCallerWriteOrgId, type OrgId } from "@/lib/entitlements"
import { isBiddingClosed } from "@/lib/bid-close"
import { exactEmailIlike, normalizeEmail, sameEmail } from "@/lib/email-match"
import { isRfpClosureStatus } from "@/lib/rfp-closure"
import { switchActiveRole } from "@/lib/server/active-role-switch"
import { claimPartnershipInvitesForEmail } from "@/lib/server/claim-partnership-invites"

export function serviceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createServiceClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

export type RequestInvitation = {
  inboxId: string
  leadOrgId: string | null
  vendorOrgId: string | null
  claimed: boolean
  invitedEmail: string
  agencyName: string
  requestName: string
  ndaRequired: boolean
  /** Why it can no longer be answered, or null while it can. */
  ended: "expired" | "closed" | "deadline" | null
  deadline: string | null
}

type Row = {
  id: string
  lead_org_id: string | null
  vendor_org_id: string | null
  recipient_email: string | null
  claimed_at: string | null
  invite_token_expires_at: string | null
  agency_company_name: string | null
  scope_item_name: string | null
  nda_gate_enforced: boolean | null
  nda_confirmed_at: string | null
  status: string | null
  response_deadline: string | null
  close_bidding_at_deadline: boolean | null
}

const COLUMNS =
  "id, lead_org_id, vendor_org_id, recipient_email, claimed_at, invite_token_expires_at, agency_company_name, scope_item_name, nda_gate_enforced, nda_confirmed_at, status, response_deadline, close_bidding_at_deadline"

/** Null when no invitation has this link. Throws when it cannot be looked up. */
export async function readRequestInvitation(service: SupabaseClient, token: string): Promise<RequestInvitation | null> {
  if (!/^[\w-]{8,100}$/.test(token)) return null
  const { data: row, error } = await service.from("partner_rfp_inbox").select(COLUMNS).eq("invite_token", token).maybeSingle<Row>()
  if (error) throw new Error(`invitation lookup failed (${error.code ?? "unknown"})`)
  if (!row) return null

  const { data: org } = row.lead_org_id
    ? await service.from("organizations").select("name").eq("id", row.lead_org_id).maybeSingle<{ name: string | null }>()
    : { data: null }
  const claimed = Boolean(row.vendor_org_id || row.claimed_at)
  // No end date: the email never went out (lib/invitation-resend.ts), so its 30 days never began.
  const lapsed = Boolean(row.invite_token_expires_at) && new Date(row.invite_token_expires_at!).getTime() <= Date.now()
  return {
    inboxId: row.id,
    leadOrgId: row.lead_org_id,
    vendorOrgId: row.vendor_org_id,
    claimed,
    invitedEmail: normalizeEmail(row.recipient_email),
    agencyName: org?.name?.trim() || row.agency_company_name?.trim() || "The agency",
    requestName: row.scope_item_name?.trim() || "their project",
    ndaRequired: row.nda_gate_enforced === true && !row.nda_confirmed_at,
    ended: isRfpClosureStatus(row.status) ? "closed" : isBiddingClosed(row) ? "deadline" : !claimed && lapsed ? "expired" : null,
    deadline: row.response_deadline,
  }
}

/** The address this session has proved it owns, or "". */
export function confirmedEmail(user: User): string {
  return user.email_confirmed_at ? normalizeEmail(user.email) : ""
}

/**
 * Gives a company every request addressed to one of its people that nobody has taken yet and that has
 * not run out, and every invitation to join an agency's vendors with it.
 *
 * THE CALLER VOUCHES FOR BOTH VALUES: `email` is confirmedEmail() of the session and `orgId` that
 * session's own company.
 */
export async function claimRequestsForEmail(service: SupabaseClient, params: { email: string; orgId: OrgId }): Promise<{ ok: boolean }> {
  const email = normalizeEmail(params.email)
  if (!email) return { ok: false }
  const { data, error } = await service
    .from("partner_rfp_inbox")
    .select("id, recipient_email")
    .is("vendor_org_id", null)
    .is("claimed_at", null)
    .not("invite_token", "is", null)
    .or(`invite_token_expires_at.is.null,invite_token_expires_at.gt.${new Date().toISOString()}`)
    .ilike("recipient_email", exactEmailIlike(email))
    .limit(200)
  if (error) {
    console.error("[request-invitation] read failed", { code: error.code })
    return { ok: false }
  }
  // The read only narrows; this decides.
  const ids = (data ?? []).filter((r) => sameEmail(r.recipient_email as string | null, email)).map((r) => r.id as string)
  if (ids.length > 0) {
    const now = new Date().toISOString()
    const { error: writeError } = await service
      .from("partner_rfp_inbox")
      .update({ vendor_org_id: params.orgId, claimed_at: now, updated_at: now })
      .in("id", ids)
      .is("vendor_org_id", null)
      .is("claimed_at", null)
    if (writeError) {
      console.error("[request-invitation] claim failed", { code: writeError.code, count: ids.length })
      return { ok: false }
    }
  }
  const joined = await claimPartnershipInvitesForEmail(service, { email, orgId: params.orgId })
  if (!joined.ok) console.error("[request-invitation] vendor invitations not linked", { code: joined.code })
  return { ok: true }
}

export type OpenOutcome =
  | { kind: "open"; path: string }
  /** Signed in with an address that was not the one asked. */
  | { kind: "other-account"; signedInAs: string }
  /** Answered from another company's account already. */
  | { kind: "taken" }
  | { kind: "ended" }
  /** The account belongs to an agency, which cannot answer requests. */
  | { kind: "not-a-vendor" }
  | { kind: "failed" }

/** Opens an invitation for the person signed in. The only place that decides whether they may. */
export async function openInvitationFor(
  session: SupabaseClient,
  service: SupabaseClient,
  user: User,
  invitation: RequestInvitation
): Promise<OpenOutcome> {
  const orgIds = await resolveCallerOrgIds(user.id, session)
  const path = `/partner/rfps/${invitation.inboxId}${invitation.ndaRequired ? "?nda=required" : ""}`

  // Vendor pages are closed to an account that is on the agency side, so the side is changed first.
  const opened = async (): Promise<OpenOutcome> => {
    const outcome = await switchActiveRole(session, user.id, "partner")
    if (outcome.ok) return { kind: "open", path }
    return outcome.status === 403 ? { kind: "not-a-vendor" } : { kind: "failed" }
  }

  if (callerOwnsOrg(orgIds, invitation.vendorOrgId)) return opened()
  if (confirmedEmail(user) !== invitation.invitedEmail || !invitation.invitedEmail) {
    return { kind: "other-account", signedInAs: user.email ?? "" }
  }
  if (invitation.claimed) return { kind: "taken" }
  if (invitation.ended) return { kind: "ended" }
  if (!(await hasVendorOrganization(user.id, session))) return { kind: "not-a-vendor" }

  const orgId = await resolveCallerWriteOrgId(user.id, session)
  if (!orgId) return { kind: "failed" }
  const claimed = await claimRequestsForEmail(service, { email: confirmedEmail(user), orgId })
  return claimed.ok ? opened() : { kind: "failed" }
}
