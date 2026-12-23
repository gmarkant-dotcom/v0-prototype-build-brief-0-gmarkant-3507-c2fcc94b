/**
 * WHEN AN INVITATION WAS LAST SENT, AND WHEN IT MAY BE SENT AGAIN. One rule for the server that
 * refuses and the screen that shows the button. Pure, tested in lib/invitation-resend.test.ts.
 *
 * A request keeps its last send in the end date of its link: every email starts 30 new days, so the
 * end date minus 30 days is when it last went out. A link with NO end date has never been emailed.
 */
const HOUR = 60 * 60 * 1000
export const RESEND_AFTER_HOURS = 24
export const INVITATION_DAYS = 30

export type SendState =
  /** Nothing to send again: the vendor already has it, or there is no invitation. */
  | { kind: "none" }
  /** The email did not go out. It can be tried again at once. */
  | { kind: "not-sent" }
  | { kind: "sent"; lastSentAt: string; nextSendAt: string }

/** For something whose last send is known (a vendor in the pool). */
export function sendStateFrom(lastSentAt: string | null | undefined): SendState {
  const at = lastSentAt ? new Date(lastSentAt).getTime() : NaN
  if (Number.isNaN(at)) return { kind: "not-sent" }
  return { kind: "sent", lastSentAt: new Date(at).toISOString(), nextSendAt: new Date(at + RESEND_AFTER_HOURS * HOUR).toISOString() }
}

export function requestSendState(row: {
  invite_token?: string | null
  invite_token_expires_at?: string | null
  claimed_at?: string | null
  vendor_org_id?: string | null
}): SendState {
  if (!row.invite_token) return { kind: "none" }
  if (!row.invite_token_expires_at) return { kind: "not-sent" }
  if (row.claimed_at || row.vendor_org_id) return { kind: "none" }
  const ends = new Date(row.invite_token_expires_at).getTime()
  if (Number.isNaN(ends)) return { kind: "not-sent" }
  return sendStateFrom(new Date(ends - INVITATION_DAYS * 24 * HOUR).toISOString())
}

export function canSendNow(state: SendState, now = Date.now()): boolean {
  return state.kind === "not-sent" || (state.kind === "sent" && new Date(state.nextSendAt).getTime() <= now)
}

/** The end date of a link emailed now. */
export function invitationEnd(now = Date.now()): string {
  return new Date(now + INVITATION_DAYS * 24 * HOUR).toISOString()
}
