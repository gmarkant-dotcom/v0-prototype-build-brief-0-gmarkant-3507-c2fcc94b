/**
 * Plain assertion test for lib/budget/feeder/rules.ts and storage.ts. No framework:
 *   npx -y tsx lib/budget/feeder/rules.test.ts
 *
 * Covers: review and ingest state transitions (rulings 1, 2, 3), the final ingest state, matching
 * duplicates, refunds (ruling 6), Actual with pending entries (ruling 2b), the ruling 8 path and the
 * signed view link.
 */
import assert from "node:assert/strict"
import { canChangeIngest, canChangeReview, canOfferRead, canRecategorise, checkRefund, finalIngest, findSuspectedDuplicates, isStaleExtraction, normalizePayee, summarizeActual } from "./rules"
import { feederBlobPath, fileLinkKey, isFeederBlobPathFor, makeFileLink, verifyFileLink } from "./storage"
import { FILE_LINK_TTL_SECONDS, MAX_ATTEMPTS } from "./constants"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

// ---- review transitions ----
check("pending -> accepted", canChangeReview("needs_review", "accepted"), true)
check("pending -> rejected", canChangeReview("needs_review", "rejected"), true)
check("accepted -> pending refused", canChangeReview("accepted", "needs_review"), false)
check("accepted -> rejected refused (void it instead)", canChangeReview("accepted", "rejected"), false)
check("rejected -> accepted refused", canChangeReview("rejected", "accepted"), false)
check("accepted -> accepted no-op", canChangeReview("accepted", "accepted"), true)
check("ruling 3: accepted may be re-categorised", canRecategorise("accepted"), true)
check("pending may be re-categorised", canRecategorise("needs_review"), true)
check("rejected is closed", canRecategorise("rejected"), false)

// ---- ingest transitions (ruling 1) ----
check("queued -> extracting", canChangeIngest("queued", "extracting"), true)
check("failed -> extracting (retry)", canChangeIngest("failed", "extracting"), true)
check("retry refused once entries exist", canChangeIngest("failed", "extracting", { documentHasEntries: true }), false)
check("retry refused at the attempt cap", canChangeIngest("failed", "extracting", { attempts: MAX_ATTEMPTS }), false)
check("fresh extracting not reclaimed", canChangeIngest("extracting", "extracting", { minutesSinceUpdate: 2 }), false)
check("stale extracting reclaimed", canChangeIngest("extracting", "extracting", { minutesSinceUpdate: 11 }), true)
check("queued -> extracted refused", canChangeIngest("queued", "extracted"), false)
check("extracting -> partial", canChangeIngest("extracting", "partial"), true)
check("extracted -> extracting refused", canChangeIngest("extracted", "extracting"), false)
check("partial -> extracting refused", canChangeIngest("partial", "extracting"), false)
check("extracted -> queued refused", canChangeIngest("extracted", "queued"), false)

// ---- a read that died: what the screen shows and offers ----
const at = Date.parse("2026-12-22T12:00:00.000Z")
const minutesAgo = (m: number) => new Date(at - m * 60_000).toISOString()
const doc1 = (over: Partial<Parameters<typeof canOfferRead>[0]> = {}) => ({ state: "extracting" as const, updated_at: minutesAgo(11), attempts: 1, error_code: null, ...over })
check("extracting for 11 minutes is stopped", isStaleExtraction(doc1(), at), true)
check("extracting for exactly 10 minutes is stopped, as the route reads it", isStaleExtraction(doc1({ updated_at: minutesAgo(10) }), at), true)
check("extracting for 9 minutes is still reading", isStaleExtraction(doc1({ updated_at: minutesAgo(9) }), at), false)
check("an old failed document is not stopped", isStaleExtraction(doc1({ state: "failed" }), at), false)
check("retry offered on a stopped read", canOfferRead(doc1(), at), true)
check("no button while reading", canOfferRead(doc1({ updated_at: minutesAgo(2) }), at), false)
check("no button on a stopped read at the attempt cap", canOfferRead(doc1({ attempts: MAX_ATTEMPTS }), at), false)
check("queued offered", canOfferRead(doc1({ state: "queued", attempts: 0 }), at), true)
check("failed offered", canOfferRead(doc1({ state: "failed", error_code: "ai_unavailable" }), at), true)
check("interrupted not offered: its entries are saved", canOfferRead(doc1({ state: "failed", error_code: "interrupted" }), at), false)
check("extracted not offered", canOfferRead(doc1({ state: "extracted" }), at), false)
check("partial not offered", canOfferRead(doc1({ state: "partial" }), at), false)

check(
  "no failed page is extracted",
  finalIngest({ ok: true, entryCount: 3, pagesTotal: 2, failedPages: [] }),
  { state: "extracted", errorCode: null, pagesTotal: 2, pagesFailed: 0, entriesFound: 3 }
)
check(
  "any failed page is partial, never extracted",
  finalIngest({ ok: true, entryCount: 3, pagesTotal: 4, failedPages: [2] }),
  { state: "partial", errorCode: null, pagesTotal: 4, pagesFailed: 1, entriesFound: 3 }
)
check(
  "document failure is failed with a code",
  finalIngest({ ok: false, code: "unreadable_answer" }),
  { state: "failed", errorCode: "unreadable_answer", pagesTotal: null, pagesFailed: null, entriesFound: 0 }
)

// ---- matching duplicates ----
check("payee normalised", normalizePayee("ACME Rentals, Inc."), normalizePayee("acme rentals inc"))
const existing = [
  { id: "e1", payeeName: "Acme Rentals", entryDate: "2026-10-01", amountCents: 50000 },
  { id: "e2", payeeName: null, entryDate: "2026-10-01", amountCents: 1000 },
]
const dups = findSuspectedDuplicates(
  [
    { id: "n1", payeeName: "ACME RENTALS.", entryDate: "2026-10-01", amountCents: 50000 },
    { id: "n2", payeeName: "Acme Rentals", entryDate: "2026-10-02", amountCents: 50000 },
    { id: "n3", payeeName: "Taxi", entryDate: "2026-10-03", amountCents: 2500 },
    { id: "n4", payeeName: "taxi", entryDate: "2026-10-03", amountCents: 2500 },
    { id: "n5", payeeName: null, entryDate: "2026-10-01", amountCents: 1000 },
  ],
  existing
)
check("same payee, date, amount flagged against the existing entry", dups.get("n1"), "e1")
check("different date not flagged", dups.has("n2"), false)
check("first of a pair in the batch not flagged", dups.has("n3"), false)
check("second of a pair in the batch flagged against the first", dups.get("n4"), "n3")
check("no payee never flagged", dups.has("n5"), false)

// ---- refunds (ruling 6) ----
const r = (over: Partial<Parameters<typeof checkRefund>[0]> = {}) =>
  checkRefund({ originalCents: 10000, originalIsRefund: false, originalVoided: false, otherRefundsCents: [], refundCents: -3000, ...over }).ok
check("partial refund ok", r(), true)
check("full refund ok", r({ refundCents: -10000 }), true)
check("two partials up to the whole ok", r({ otherRefundsCents: [-7000], refundCents: -3000 }), true)
check("refunds over the original refused", r({ otherRefundsCents: [-8000], refundCents: -3000 }), false)
check("positive refund refused", r({ refundCents: 3000 }), false)
check("refund of a refund refused", r({ originalIsRefund: true }), false)
check("refund of a voided entry refused", r({ originalVoided: true }), false)
check("refund of a negative entry refused", r({ originalCents: -500 }), false)

// ---- Actual, ruling 2b: pending counts ----
check(
  "pending counts toward Actual, voided does not, refund lowers it",
  summarizeActual([
    { amountCents: 10000, voided: false, reviewState: "accepted" },
    { amountCents: 5000, voided: false, reviewState: "needs_review" },
    { amountCents: -3000, voided: false, reviewState: "needs_review" },
    { amountCents: 9999, voided: true, reviewState: "rejected" },
    { amountCents: 7777, voided: true, reviewState: "accepted" },
  ]),
  { actualCents: 12000, pendingCents: 2000, pendingCount: 2 }
)

// ---- ruling 8 path ----
const org = "11111111-1111-4111-8111-111111111111"
const proj = "22222222-2222-4222-8222-222222222222"
const doc = "33333333-3333-4333-8333-333333333333"
const sha = "a".repeat(64)
const path = feederBlobPath(org, proj, doc, sha, "pdf")
check("path shape", path, `budget/${org}/${proj}/${doc}/${sha}.pdf`)
check("path matches its own row", isFeederBlobPathFor(path, org, proj, doc), true)
check("another org's path refused", isFeederBlobPathFor(path, "44444444-4444-4444-8444-444444444444", proj, doc), false)
check("another document's path refused", isFeederBlobPathFor(path, org, proj, "55555555-5555-4555-8555-555555555555"), false)
check("grandfathered budget/<project>/ path refused", isFeederBlobPathFor(`budget/${proj}/manual/x`, org, proj, doc), false)
check("traversal refused", isFeederBlobPathFor(`budget/${org}/${proj}/${doc}/../x.pdf`, org, proj, doc), false)
check("null path refused", isFeederBlobPathFor(null, org, proj, doc), false)
assert.throws(() => feederBlobPath("../x", proj, doc, sha, "pdf"))
passed++

// ---- signed view link ----
const key = fileLinkKey("vercel_blob_rw_store_secret")!
check("no secret, no key", fileLinkKey(undefined), null)
const now = 1_800_000_000
const link = makeFileLink(key, doc, "user-1", now)
check("link expires after the TTL", link.exp, now + FILE_LINK_TTL_SECONDS)
check("link verifies for its user", verifyFileLink(key, doc, "user-1", String(link.exp), link.sig, now + 10), true)
check("link refused for another user", verifyFileLink(key, doc, "user-2", String(link.exp), link.sig, now + 10), false)
check("link refused for another document", verifyFileLink(key, proj, "user-1", String(link.exp), link.sig, now + 10), false)
check("link refused after expiry", verifyFileLink(key, doc, "user-1", String(link.exp), link.sig, link.exp + 1), false)
check("link with a far-future exp refused", verifyFileLink(key, doc, "user-1", String(now + 99999), link.sig, now), false)
check("tampered signature refused", verifyFileLink(key, doc, "user-1", String(link.exp), link.sig.replace(/^./, link.sig[0] === "a" ? "b" : "a"), now + 10), false)
check("malformed signature refused", verifyFileLink(key, doc, "user-1", String(link.exp), "zz", now), false)
check("another key refused", verifyFileLink(fileLinkKey("other")!, doc, "user-1", String(link.exp), link.sig, now + 10), false)

console.log(`rules.test.ts: ${passed} passed`)
