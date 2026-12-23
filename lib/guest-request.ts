import { isBiddingClosed, type BidCloseConfig } from "@/lib/bid-close"
import { formatDate, formatDateTime } from "@/lib/utils"

/**
 * What a guest reads about the time they have. Two clocks run: the agency's deadline, and the link itself,
 * which can stop working first. The page may only promise what both allow.
 */
export type GuestTime = BidCloseConfig & {
  /** When the link stops opening. */
  expires_at?: string | null
  /** The address the request was sent to. */
  vendor_email: string
}

const FINAL = new Set(["awarded", "declined"])

/** May this guest still change the bid they sent? The server decides again when they try. */
export function guestMayEdit(status: string | null | undefined, time: BidCloseConfig, now = Date.now()): boolean {
  return !FINAL.has((status ?? "").toLowerCase()) && !isBiddingClosed(time, now)
}

export function editUntil(time: GuestTime, agencyName: string): string {
  const deadline = time.response_deadline ? new Date(time.response_deadline).getTime() : NaN
  const expires = time.expires_at ? new Date(time.expires_at).getTime() : NaN
  const known = !Number.isNaN(deadline)
  const limit = known ? `the deadline, ${formatDate(time.response_deadline)}` : `${agencyName} decides`
  if (Number.isNaN(expires) || (known && expires >= deadline)) return `You can change your bid until ${limit}.`
  return `You can change your bid here until ${formatDateTime(time.expires_at)}, when this link stops working. With a free account for ${time.vendor_email} you can change it until ${limit}.`
}
