import { randomUUID } from "node:crypto"
import { get } from "@vercel/blob"
import { NextResponse } from "next/server"
import { agencyEntitlementId, canUseAgencyAi, type EntitlementProfile } from "@/lib/entitlements"
import { checkUsageLimit, incrementAiAnalysis, usageLimitResponse } from "@/lib/usage-tracking"
import { FEEDER_CONTENT_TYPES, INGEST_ERROR_TEXT, type FeederContentType, type IngestErrorCode } from "@/lib/budget/feeder/constants"
import { sniffContentType } from "@/lib/budget/feeder/file-type"
import { initialReviewState, parseExtraction } from "@/lib/budget/feeder/extraction"
import { findSuspectedDuplicates, finalIngest, isStaleExtraction } from "@/lib/budget/feeder/rules"
import { isFeederBlobPathFor } from "@/lib/budget/feeder/storage"
import {
  claimExtraction,
  documentHasEntries,
  extractionChart,
  finishExtraction,
  getDocumentFile,
  getIngest,
  insertExtractedEntries,
  type NewEntryRow,
} from "@/lib/server/budget/feeder"
import { extractReceipts } from "@/lib/server/budget/feeder-extract"
import { listLedgerEntries } from "@/lib/server/budget/ledger"
import { checkPages } from "@/lib/server/budget/pdf-pages"
import { toCents } from "@/lib/server/budget/result"
import { budgetRouteProject, failureResponse, noStore, serverError } from "@/lib/server/budget/http"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300

type Ctx = { params: Promise<{ projectId: string; documentId: string }> }

/**
 * POST: read one uploaded document into proposed ledger entries. AGENCY ONLY.
 *
 * ORDER, AND WHY
 *  1. The budget gate (401 / 402 paid lead agency / 403 / 404 project).
 *  2. canUseAgencyAi (403 ai_not_entitled), the API key (503), then the ai_analyses quota (402
 *     usage_limit_reached), all BEFORE the document is claimed, so a refusal costs no attempt.
 *  3. The project needs live categories (409), also before the claim.
 *  4. Claim: queued or failed -> extracting, attempts + 1 (123's guard: never twice into the ledger).
 *  5. The file is read from the private store only after the row was read under the caller's session
 *     AND its stored path is exactly ruling 8's shape for this organization, project and document.
 *     Its content is sniffed again and its pages are counted; a file over the page limit, or one whose
 *     pages cannot be counted, fails here with a fixed code and no model call.
 *  6. One model call, no tools. The answer is parsed against the fixed schema; failing pages are
 *     dropped whole; refunds, other currencies, new-category suggestions, missing dates or payees and
 *     suspected duplicates go to review whatever the confidence; below 0.7 always does (123 too).
 *  7. All entries in one insert; then the ingest state: extracted, partial (any failed page) or failed
 *     with a fixed code. The quota is counted once per successful model call.
 *  The model can only propose entries for THIS document: it names keys this route handed out, never an
 *  id, table, status or user. NOTHING from the document or the answer is logged.
 */
export async function POST(_req: Request, { params }: Ctx) {
  const where = "feeder extract"
  try {
    const { projectId, documentId } = await params
    const gate = await budgetRouteProject(projectId)
    if (!gate.ok) return gate.response
    const { session, project } = gate.value

    const ingest = await getIngest(session.client, project, documentId)
    if (!ingest.ok) return failureResponse(ingest, `${where} ingest`)
    if (ingest.data.state === "extracted" || ingest.data.state === "partial") {
      return NextResponse.json({ error: "This document has been read. Its entries are in the ledger.", code: "already_read" }, { status: 409, headers: noStore })
    }
    // An extraction that died after saving its entries is never read again (123's guard): close it.
    const stale = isStaleExtraction(ingest.data, Date.now())
    if (ingest.data.state === "extracting" && !stale) {
      return NextResponse.json({ error: "This document is already being read. Refresh in a moment.", code: "already_reading" }, { status: 409, headers: noStore })
    }
    if (stale) {
      const has = await documentHasEntries(session.client, project, documentId)
      if (!has.ok) return failureResponse(has, `${where} entries`)
      if (has.data) {
        const closed = await finishExtraction(session.client, project, documentId, finalIngest({ ok: false, code: "interrupted" }))
        if (!closed.ok) return failureResponse(closed, `${where} close`)
        return NextResponse.json({ ingest: closed.data, created: 0, needsReview: 0, error: INGEST_ERROR_TEXT.interrupted }, { status: 409, headers: noStore })
      }
    }

    const { data: profile } = await session.client.from("profiles").select("id").eq("id", session.userId).maybeSingle()
    const entitlementProfile: EntitlementProfile = profile ? {} : null
    if (!(await canUseAgencyAi(entitlementProfile, session.userId, session.client))) {
      return NextResponse.json({ error: "Reading receipts is not included in your plan.", code: "ai_not_entitled" }, { status: 403, headers: noStore })
    }
    if (!process.env.ANTHROPIC_API_KEY || !process.env.BLOB_READ_WRITE_TOKEN) {
      return NextResponse.json({ error: INGEST_ERROR_TEXT.ai_unavailable, code: "ai_unavailable" }, { status: 503, headers: noStore })
    }
    const entitlementId = await agencyEntitlementId(session.userId, session.client)
    const usage = await checkUsageLimit(entitlementId, session.client, "ai_analyses")
    if (!usage.allowed) {
      // The shared 402 body, plus a code so the budget client can tell the quota from the plan gate.
      const body = await usageLimitResponse(usage).json()
      return NextResponse.json({ ...body, code: "usage_limit_reached" }, { status: 402, headers: noStore })
    }

    const chart = await extractionChart(session.client, project)
    if (!chart.ok) return failureResponse(chart, `${where} chart`)
    if (chart.data.categories.length === 0) {
      return NextResponse.json({ error: INGEST_ERROR_TEXT.no_categories, code: "no_categories" }, { status: 409, headers: noStore })
    }

    const claimed = await claimExtraction(session.client, project, ingest.data)
    if (!claimed.ok) return failureResponse(claimed, `${where} claim`)

    const finishFailed = async (code: IngestErrorCode, status = 200) => {
      const done = await finishExtraction(session.client, project, documentId, finalIngest({ ok: false, code }))
      if (!done.ok) return failureResponse(done, `${where} finish`)
      return NextResponse.json({ ingest: done.data, created: 0, needsReview: 0, error: INGEST_ERROR_TEXT[code] }, { status, headers: noStore })
    }

    // The file: the row under the caller's session, then the path fence, then the bytes.
    const file = await getDocumentFile(session.client, project, documentId)
    if (!file.ok) return finishFailed("file_missing")
    if (!isFeederBlobPathFor(file.data.blobPath, project.orgId, project.projectId, documentId)) return finishFailed("file_missing")
    let bytes: Uint8Array
    try {
      const blob = await get(file.data.blobPath as string, { access: "private" })
      if (!blob?.stream) return finishFailed("file_missing")
      bytes = new Uint8Array(await new Response(blob.stream as unknown as BodyInit).arrayBuffer())
    } catch (e) {
      console.error(`[api/agency/budget] ${where} get`, { projectId: project.projectId, error: e instanceof Error ? e.name : "unknown" })
      return finishFailed("storage_unavailable")
    }
    const contentType = sniffContentType(bytes)
    if (!contentType || contentType !== file.data.contentType || !FEEDER_CONTENT_TYPES.includes(contentType as FeederContentType)) {
      return finishFailed("file_missing")
    }
    const pages = await checkPages(bytes, contentType)
    if (!pages.ok) return finishFailed(pages.code)
    const { pagesTotal } = pages

    let raw: unknown
    try {
      raw = await extractReceipts({ bytes, contentType, categories: chart.data.categories, lines: chart.data.lines, signal: AbortSignal.timeout(240_000) })
    } catch (e) {
      // Name only: an AI SDK error can carry the model's text.
      console.error(`[api/agency/budget] ${where} model`, { projectId: project.projectId, error: e instanceof Error ? e.name : "unknown" })
      return finishFailed(e instanceof Error && e.name === "AI_NoObjectGeneratedError" ? "unreadable_answer" : "ai_unavailable")
    }
    // The model answered: that is one analysis, whatever the answer turns out to be worth.
    await incrementAiAnalysis(entitlementId, session.client)

    const parsed = parseExtraction(raw, { categories: chart.data.categories, lines: chart.data.lines, pagesTotal })
    if (!parsed.ok) return finishFailed(parsed.code)

    // Duplicates across the WHOLE project (plan section 6 step 6): a flag, never a void.
    const existing = await listLedgerEntries(session.client, project)
    if (!existing.ok) return finishFailed("save_failed")
    const rows: NewEntryRow[] = parsed.entries.map((e) => ({
      id: randomUUID(),
      categoryId: e.categoryId,
      budgetLineId: e.budgetLineId,
      amountCents: e.amountCents,
      payeeName: e.payeeName,
      entryDate: e.entryDate,
      confidence: e.confidence,
      reasoning: e.reasoning,
      reviewState: initialReviewState(e),
      suspectedDuplicateOf: null,
    }))
    const dups = findSuspectedDuplicates(
      rows.map((r) => ({ id: r.id, payeeName: r.payeeName, entryDate: r.entryDate, amountCents: r.amountCents })),
      existing.data.map((x) => ({ id: x.id, payeeName: x.payee_name, entryDate: x.entry_date, amountCents: toCents(x.amount) }))
    )
    for (const r of rows) {
      const of = dups.get(r.id)
      if (of) {
        r.suspectedDuplicateOf = of
        r.reviewState = "needs_review"
      }
    }

    const inserted = await insertExtractedEntries(session.client, project, documentId, rows)
    if (!inserted.ok) {
      console.error(`[api/agency/budget] ${where} insert`, { projectId: project.projectId, code: inserted.code, count: rows.length })
      return finishFailed("save_failed")
    }

    const final = finalIngest({ ok: true, entryCount: rows.length, pagesTotal: parsed.pagesTotal, failedPages: parsed.failedPages })
    const done = await finishExtraction(session.client, project, documentId, final)
    if (!done.ok) return failureResponse(done, `${where} finish`)
    const needsReview = rows.filter((r) => r.reviewState === "needs_review").length
    console.log(`[api/agency/budget] ${where} done`, { projectId: project.projectId, state: final.state, entries: rows.length, needsReview, pagesFailed: final.pagesFailed })
    return NextResponse.json({ ingest: done.data, created: rows.length, needsReview }, { headers: noStore })
  } catch (e) {
    return serverError(`${where} POST`, e instanceof Error ? e.name : "unknown")
  }
}
