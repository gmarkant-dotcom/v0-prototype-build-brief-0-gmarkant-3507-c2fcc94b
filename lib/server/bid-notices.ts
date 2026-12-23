/**
 * WHO IS EMAILED ABOUT A BID, WHERE A BID CAN COME FROM SOMEBODY WITHOUT AN ACCOUNT.
 */
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { resolveOrgNotificationRecipients, type OrgRecipient, type RecipientLookupClient } from "@/lib/email"
import { orgIdFromColumn } from "@/lib/entitlements"

const AN_HOUR = 60 * 60 * 1000

/**
 * May the agency be emailed that this bid was CHANGED? At most once an hour for one bid, so a vendor
 * correcting three words does not send three emails to everybody. A first submission never asks.
 *
 * The record is the notification written with each edit, which says whether an email went with it
 * (data.emailed). When it cannot be read the answer is yes: one email too many beats a change nobody saw.
 */
export async function bidEditEmailDue(responseId: string, now = Date.now(), client?: RecipientLookupClient): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!client && (!url || !key)) return true
  const service: RecipientLookupClient = client ?? createServiceClient(url!, key!, { auth: { persistSession: false } })
  const { data, error } = await service
    .from("notifications")
    .select("id")
    .eq("type", "bid_submitted")
    .contains("data", { responseId, isRevision: true, emailed: true })
    .gte("created_at", new Date(now - AN_HOUR).toISOString())
    .limit(1)
  if (error) {
    console.error("[bid-notices] could not read the last edit email", { code: error.code })
    return true
  }
  return (data ?? []).length === 0
}

export type Bidder = {
  recipients: OrgRecipient[]
  /** Where the button leads: their request in the portal, the guest link, or sign-up once that link has stopped. */
  path: string
  /** They answered from a link and have no account. */
  isGuest: boolean
}

/**
 * The person or company behind a bid, to tell them what the agency decided. A guest's bid carries no
 * company, so the address the link was sent to is written to instead. Without this a guest who was
 * awarded, declined or given feedback heard nothing.
 *
 * `client` is the agency's own session, so only its own links are ever read.
 */
export async function resolveBidder(
  client: RecipientLookupClient,
  bid: { responseId: string; vendorOrgId: unknown; inboxItemId: string | null; actorId: string }
): Promise<Bidder> {
  const orgId = orgIdFromColumn(bid.vendorOrgId as string | null)
  if (orgId) {
    return {
      recipients: await resolveOrgNotificationRecipients(orgId, client, { excludeUserId: bid.actorId }),
      path: bid.inboxItemId ? `/partner/rfps/${bid.inboxItemId}` : "/partner/rfps",
      isGuest: false,
    }
  }
  const { data: link, error } = await client
    .from("rfp_magic_tokens")
    .select("token, vendor_email, vendor_name, expires_at")
    .eq("response_id", bid.responseId)
    .limit(1)
    .maybeSingle()
  if (error) console.error("[bid-notices] could not read who a guest bid is from", { code: error.code })
  const email = (link?.vendor_email as string | null | undefined)?.trim()
  if (!link || !email) return { recipients: [], path: "/partner/rfps", isGuest: true }
  const live = new Date(link.expires_at as string).getTime() > Date.now()
  const name = (link.vendor_name as string | null)?.trim() || null
  return {
    recipients: [{ user_id: "", email, full_name: name && /[a-zA-Z]/.test(name) ? name : null, company_name: null }],
    path: live ? `/rfp/respond/${link.token}` : guestSignUpPath(email),
    isGuest: true,
  }
}

/** Sign-up for the address a guest answered from. Their bids are waiting once they have the account. */
export function guestSignUpPath(email: string, next = "/partner/rfps"): string {
  return `/auth/sign-up?${new URLSearchParams({ email, source: "magic_link", next })}`
}
