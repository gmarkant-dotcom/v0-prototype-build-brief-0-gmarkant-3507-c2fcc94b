/**
 * What a screen says when the record was saved but Resend did not accept the email. Pure, tested in
 * lib/email.test.ts. Same phrasing as describeInviteOutcome (lib/agency-invite-request.ts), which
 * covers the guest-link invitations.
 */

import { formatDateTime } from "@/lib/utils"

/** POST /api/partnerships: the row is in the vendor pool, where Send / Resend Invitation retries it. */
export const POOL_INVITE_NOT_EMAILED =
  "The invitation is saved, but the email did not go out. Find this vendor in your vendor pool and send the invitation again in a few minutes."

/** POST /api/agency/pool/resend-invitation. Nothing is written before the send. */
export const POOL_RESEND_NOT_EMAILED = "The invitation email did not go out. Please try again in a few minutes."

/** POST /api/agency/broadcast-rfp/resend-invite, once the invite's lapsed expiry is put back. */
export const RFP_INVITE_RESEND_NOT_EMAILED =
  "The invite is still saved, but the email did not go out. Please try again in a few minutes."

/** POST /api/partner/rfps/[id]/nda-notify. The notification is not stamped, so it can be retried. */
export const NDA_NOTIFY_NOT_EMAILED =
  "The email to the agency did not go out, so they have not been notified. Please try again in a few minutes."

/** Beside the recipients a broadcast saved an RFP for but could not email. */
export const BROADCAST_NOT_EMAILED =
  "The request is saved for these vendors, but the email did not go out. Open Bid Management and choose Try again beside the vendor. Sending the whole request again would add a second copy."

/** One guest link's own time, from the row that was saved. */
export function linkWorksUntil(expiresAt: string): string {
  return `The link works until ${formatDateTime(expiresAt)}.`
}

/** A Lightning send whose email failed. The link itself works, and Copy all links is on the same screen. */
export function lightningNotEmailed(attached: boolean, expiresAt?: string | null): string {
  return attached
    ? "Saved to their Ligament inbox, but the email did not go out. Use Copy all links to send it yourself."
    : "The invitation is saved, but the email did not go out. Use Copy all links to send it yourself." + (expiresAt ? ` ${linkWorksUntil(expiresAt)}` : "")
}

/** `not_emailed` from POST /api/agency/broadcast-rfp. Anything unexpected reads as nobody. */
export function readNotEmailed(payload: unknown): string[] {
  const list = (payload as { not_emailed?: unknown } | null | undefined)?.not_emailed
  return Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : []
}

/** The broadcast completion heading. A failed guest invitation outranks an email that did not go out. */
export function broadcastHeading(anyFailed: boolean, anyNotEmailed: boolean): string {
  if (anyFailed) return "Sent, but some guest links did not go out"
  if (anyNotEmailed) return "Requests saved, but some emails did not go out"
  return "Your requests are sent"
}
