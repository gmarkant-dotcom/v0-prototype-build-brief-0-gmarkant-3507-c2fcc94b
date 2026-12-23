/**
 * WHEN A BID WAS RECEIVED.
 *
 * partner_rfp_responses.submitted_at is written for guest-link bids only: a signed-in vendor may not
 * set it (migration 121) and no route does it for them. Counting on that column alone left out every bid
 * from a vendor with an account. Their submission date is on version 1 of the bid
 * (partner_rfp_response_versions), and created_at is the last resort.
 *
 * The bid's status now does not matter: an awarded or declined bid was still received. A draft was not.
 *
 * Tests: lib/bids-received.test.ts.
 */
type Bid = {
  id: string
  status?: string | null
  submitted_at?: string | null
  created_at?: string | null
  updated_at?: string | null
}

const isAtOrAfter = (value: string | null | undefined, since: string) =>
  Boolean(value) && Date.parse(value as string) >= Date.parse(since)

/** The bids whose first version has to be read. One not touched since `since` was not received since. */
export function bidsNeedingVersionDate(bids: Bid[], since: string): string[] {
  return bids
    .filter((b) => b.status !== "draft" && !b.submitted_at && isAtOrAfter(b.updated_at ?? b.created_at, since))
    .map((b) => b.id)
}

export function countBidsReceivedSince(
  bids: Bid[],
  firstSubmittedAt: ReadonlyMap<string, string>,
  since: string
): number {
  return bids.filter(
    (b) => b.status !== "draft" && isAtOrAfter(b.submitted_at ?? firstSubmittedAt.get(b.id) ?? b.created_at, since)
  ).length
}
