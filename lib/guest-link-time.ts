/**
 * HOW LONG A GUEST LINK WORKS (owner ruling, December 2026): until the bid date, at least 72 hours from the
 * sending and at most 90 days. No bid date: 72 hours. Sending it again counts from that moment. Every place
 * that writes an expiry or speaks of one asks here. Pure.
 */
const HOUR = 60 * 60 * 1000
export const GUEST_LINK_MIN_MS = 72 * HOUR
export const GUEST_LINK_MAX_MS = 90 * 24 * HOUR

export function guestLinkExpiry(deadline: string | null | undefined, nowMs = Date.now()): string {
  const due = deadline ? new Date(deadline).getTime() : Number.NaN
  const wanted = Number.isFinite(due) ? Math.max(due, nowMs + GUEST_LINK_MIN_MS) : nowMs + GUEST_LINK_MIN_MS
  return new Date(Math.min(wanted, nowMs + GUEST_LINK_MAX_MS)).toISOString()
}

/** The end of "The link works ...", for an email, which cannot know the reader's clock. `day` is the bid date as the email prints it. */
export function guestLinkLasts(deadline: string | null | undefined, day: string, nowMs = Date.now()): string {
  const left = new Date(guestLinkExpiry(deadline, nowMs)).getTime() - nowMs
  if (left <= GUEST_LINK_MIN_MS) return "for 72 hours"
  if (left >= GUEST_LINK_MAX_MS) return "for 90 days"
  return `until the bids are due, on ${day}`
}
