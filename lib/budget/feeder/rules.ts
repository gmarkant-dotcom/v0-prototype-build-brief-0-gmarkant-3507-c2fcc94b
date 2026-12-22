import { MAX_ATTEMPTS, STALE_EXTRACTION_MINUTES, type IngestErrorCode, type IngestState, type ReviewState } from "./constants"

/**
 * THE FEEDER'S STATE AND MONEY RULES, AS PURE FUNCTIONS. Migration 123's guards enforce the same
 * rules in the database; these let the routes refuse early with a clear message and let the rules
 * be tested without a database. Where they disagree, the database wins.
 */

// ---------------------------------------------------------------------------------------------
// Review states (ruling 2, 3; the 2026-11-06 scope rule: accept, re-categorise or reject).
// ---------------------------------------------------------------------------------------------

/** needs_review -> accepted | rejected. accepted and rejected never go back. Same -> same is a no-op. */
export function canChangeReview(from: ReviewState, to: ReviewState): boolean {
  if (from === to) return true
  return from === "needs_review" && (to === "accepted" || to === "rejected")
}

/** Ruling 3: an entry may be re-categorised while pending or accepted; a rejected entry is closed. */
export function canRecategorise(state: ReviewState): boolean {
  return state !== "rejected"
}

// ---------------------------------------------------------------------------------------------
// Ingest states (ruling 1: 'partial' is its own state).
// ---------------------------------------------------------------------------------------------

export function canChangeIngest(from: IngestState, to: IngestState, opts: { minutesSinceUpdate?: number; attempts?: number; documentHasEntries?: boolean } = {}): boolean {
  if (to === "extracting") {
    if ((opts.attempts ?? 0) >= MAX_ATTEMPTS) return false
    if (opts.documentHasEntries) return false
    if (from === "queued" || from === "failed") return true
    return from === "extracting" && (opts.minutesSinceUpdate ?? 0) >= STALE_EXTRACTION_MINUTES
  }
  if (to === "extracted" || to === "partial" || to === "failed") return from === "extracting"
  return false
}

/** An extraction that stopped part way: still 'extracting' after STALE_EXTRACTION_MINUTES. It may be claimed again. */
export function isStaleExtraction(ingest: { state: IngestState; updated_at: string }, nowMs: number): boolean {
  return ingest.state === "extracting" && nowMs - Date.parse(ingest.updated_at) >= STALE_EXTRACTION_MINUTES * 60_000
}

/**
 * Whether the screen offers to read this document. An 'interrupted' document already saved its entries,
 * and 123 never reads those twice, so it gets no button.
 */
export function canOfferRead(ingest: { state: IngestState; updated_at: string; attempts: number; error_code: string | null }, nowMs: number): boolean {
  if (ingest.attempts >= MAX_ATTEMPTS || ingest.error_code === "interrupted") return false
  return ingest.state === "queued" || ingest.state === "failed" || isStaleExtraction(ingest, nowMs)
}

/**
 * The state a finished extraction lands in. A document with any failed page is 'partial', never
 * 'extracted' (plan section 6 step 7). A document-level failure is 'failed' with its code.
 */
export function finalIngest(
  result: { ok: true; entryCount: number; pagesTotal: number; failedPages: number[] } | { ok: false; code: IngestErrorCode }
): { state: "extracted" | "partial" | "failed"; errorCode: IngestErrorCode | null; pagesTotal: number | null; pagesFailed: number | null; entriesFound: number } {
  if (!result.ok) return { state: "failed", errorCode: result.code, pagesTotal: null, pagesFailed: null, entriesFound: 0 }
  const pagesFailed = result.failedPages.length
  return {
    state: pagesFailed > 0 ? "partial" : "extracted",
    errorCode: null,
    pagesTotal: result.pagesTotal,
    pagesFailed,
    entriesFound: result.entryCount,
  }
}

// ---------------------------------------------------------------------------------------------
// Duplicates (plan section 3 item 4, section 6 step 6). A FLAG for a person; never a void.
// ---------------------------------------------------------------------------------------------

/** Lower case, letters and digits only. "ACME Rentals, Inc." and "acme rentals inc" are the same payee. */
export function normalizePayee(payee: string | null | undefined): string {
  return (payee ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "")
}

export type DedupeCandidate = { id: string; payeeName: string | null; entryDate: string | null; amountCents: number }

const dedupeKey = (e: DedupeCandidate) => {
  const payee = normalizePayee(e.payeeName)
  if (!payee || !e.entryDate) return null
  return `${payee}|${e.entryDate}|${e.amountCents}`
}

/**
 * For each NEW entry, the id of the first entry with the same payee (normalised), date and amount in
 * cents: an existing non-voided entry of the project first, else an earlier new entry of this batch.
 * Entries with no payee or no date are never flagged. Returns new id -> suspected original id.
 */
export function findSuspectedDuplicates(newEntries: DedupeCandidate[], existing: DedupeCandidate[]): Map<string, string> {
  const first = new Map<string, string>()
  for (const e of existing) {
    const k = dedupeKey(e)
    if (k && !first.has(k)) first.set(k, e.id)
  }
  const out = new Map<string, string>()
  for (const e of newEntries) {
    const k = dedupeKey(e)
    if (!k) continue
    const hit = first.get(k)
    if (hit && hit !== e.id) out.set(e.id, hit)
    else if (!hit) first.set(k, e.id)
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Refunds (ruling 6): a separate NEGATIVE entry linked to the original, never an edit of it.
// ---------------------------------------------------------------------------------------------

export type RefundCheck = { ok: true } | { ok: false; reason: string }

/**
 * `originalCents` is the original entry's amount; `otherRefundsCents` the amounts of the non-voided
 * refunds already linked to it (negative); `refundCents` the new refund. Refunds never total more
 * than the original (a partial refund is at most the whole). 123: the ledger guard.
 */
export function checkRefund(input: { originalCents: number; originalIsRefund: boolean; originalVoided: boolean; otherRefundsCents: number[]; refundCents: number }): RefundCheck {
  if (input.refundCents >= 0) return { ok: false, reason: "A refund is a negative amount." }
  if (input.originalIsRefund) return { ok: false, reason: "A refund cannot be linked to another refund." }
  if (input.originalVoided) return { ok: false, reason: "The original entry is voided." }
  if (input.originalCents <= 0) return { ok: false, reason: "A refund links to an original entry with a positive amount." }
  const already = input.otherRefundsCents.reduce((a, c) => a + Math.abs(c), 0)
  if (already + Math.abs(input.refundCents) > input.originalCents) {
    return { ok: false, reason: "Refunds linked to this entry would total more than the entry itself." }
  }
  return { ok: true }
}

// ---------------------------------------------------------------------------------------------
// Actual (R2, R5, ruling 2b): the signed sum of non-voided entries, pending review INCLUDED.
// ---------------------------------------------------------------------------------------------

export type ActualEntry = { amountCents: number; voided: boolean; reviewState: ReviewState }

export function summarizeActual(entries: ActualEntry[]): { actualCents: number; pendingCents: number; pendingCount: number } {
  let actualCents = 0
  let pendingCents = 0
  let pendingCount = 0
  for (const e of entries) {
    if (e.voided) continue
    actualCents += e.amountCents
    if (e.reviewState === "needs_review") {
      pendingCents += e.amountCents
      pendingCount += 1
    }
  }
  return { actualCents, pendingCents, pendingCount }
}
