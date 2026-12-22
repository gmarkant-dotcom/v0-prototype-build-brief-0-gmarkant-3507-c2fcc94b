import type { SupabaseClient } from "@supabase/supabase-js"
import { BUDGET_RPCS, BUDGET_TABLES, INGEST_COLUMNS, LEDGER_FEEDER_COLUMNS, cols, type DocumentIngest, type LedgerEntry } from "./schema"
import { fail, fromDbError, isMissingColumn, ok, toCents, type BudgetResult, type DbError } from "./result"
import { LEDGER_SELECT_WITH_FEEDER, normalizeEntry } from "./ledger"
import { listCategoryMerges, listProjectCategories } from "./chart"
import { listLines } from "./lines"
import type { AgencyProject } from "./scope"
import { canChangeReview, canRecategorise, checkRefund } from "@/lib/budget/feeder/rules"
import { centsToDecimalString } from "@/lib/budget/money"
import type { CategoryRef, LineRef } from "@/lib/budget/feeder/extraction"
import type { IngestErrorCode } from "@/lib/budget/feeder/constants"

/**
 * THE ACTUALS FEEDER, PHASE 1, DATABASE SIDE. AGENCY ONLY.
 *
 * Every call takes the CALLER'S session client: row level security and migration 123's guards
 * decide every read and write (budget_document_ingests is readable only through
 * current_user_entitled_lead_org_ids(), the paid lead agency). No service role, no vendor helper.
 *
 * Before 123 the ingest table, the register function and the review columns do not exist: every
 * helper here answers `disabled` and the routes say "not enabled yet".
 */

export const FEEDER_DISABLED = fail("disabled", "Reading receipts is not enabled yet")

/** 42P01 / PGRST205 naming the ingest table, 42883 / PGRST202 naming the register function, or a missing review column. */
export function isFeederMissing(err: DbError): boolean {
  if (!err) return false
  const code = err.code ?? ""
  const text = `${err.message ?? ""} ${err.details ?? ""}`
  if ((code === "42P01" || code === "PGRST205") && text.includes(BUDGET_TABLES.documentIngests)) return true
  if ((code === "42883" || code === "PGRST202") && text.includes(BUDGET_RPCS.registerFeederDocument)) return true
  return isMissingColumn(err, [...LEDGER_FEEDER_COLUMNS, "kind"])
}

const feederError = (err: NonNullable<DbError>) => (isFeederMissing(err) ? FEEDER_DISABLED : fromDbError(err))

function normalizeIngest(row: Record<string, unknown>): DocumentIngest {
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v))
  return {
    ...(row as unknown as DocumentIngest),
    pages_total: n(row.pages_total),
    pages_failed: n(row.pages_failed),
    entries_found: n(row.entries_found),
    byte_size: Number(row.byte_size) || 0,
    attempts: Number(row.attempts) || 0,
  }
}

export async function listIngests(client: SupabaseClient, project: AgencyProject): Promise<BudgetResult<DocumentIngest[]>> {
  const { data, error } = await client
    .from(BUDGET_TABLES.documentIngests)
    .select(cols(INGEST_COLUMNS))
    .eq("project_id", project.projectId)
    .order("created_at", { ascending: true })
  if (error) return feederError(error)
  return ok(((data ?? []) as unknown as Record<string, unknown>[]).map(normalizeIngest))
}

export async function getIngest(client: SupabaseClient, project: AgencyProject, documentId: string): Promise<BudgetResult<DocumentIngest>> {
  const { data, error } = await client
    .from(BUDGET_TABLES.documentIngests)
    .select(cols(INGEST_COLUMNS))
    .eq("project_id", project.projectId)
    .eq("document_id", documentId)
    .maybeSingle()
  if (error) return feederError(error)
  if (!data) return fail("not_found", "Document not found")
  return ok(normalizeIngest(data as unknown as Record<string, unknown>))
}

/** The document already holding these bytes in this project, if any (plan section 3 item 2). */
export async function findIngestBySha(client: SupabaseClient, project: AgencyProject, sha256: string): Promise<BudgetResult<string | null>> {
  const { data, error } = await client
    .from(BUDGET_TABLES.documentIngests)
    .select("document_id")
    .eq("project_id", project.projectId)
    .eq("content_sha256", sha256)
    .maybeSingle()
  if (error) return feederError(error)
  return ok(data ? (data as { document_id: string }).document_id : null)
}

/** 123's register function: the document and its queued ingest in one transaction, or the existing one. */
export async function registerUpload(
  client: SupabaseClient,
  project: AgencyProject,
  input: { documentId: string; fileName: string; blobPath: string; sha256: string; contentType: string; byteSize: number }
): Promise<BudgetResult<{ documentId: string; created: boolean }>> {
  const { data, error } = await client.rpc(BUDGET_RPCS.registerFeederDocument, {
    p_project_id: project.projectId,
    p_document_id: input.documentId,
    p_file_name: input.fileName,
    p_blob_path: input.blobPath,
    p_sha256: input.sha256,
    p_content_type: input.contentType,
    p_byte_size: input.byteSize,
  })
  if (error) return feederError(error)
  const row = (Array.isArray(data) ? data[0] : data) as { r_document_id?: string; r_created?: boolean } | null
  if (!row?.r_document_id) return fail("error", "The upload was not recorded")
  return ok({ documentId: row.r_document_id, created: row.r_created === true })
}

/** The stored file of one of this project's documents: read under the caller's session first. */
export async function getDocumentFile(
  client: SupabaseClient,
  project: AgencyProject,
  documentId: string
): Promise<BudgetResult<{ fileName: string; blobPath: string | null; contentType: string }>> {
  const doc = await client
    .from(BUDGET_TABLES.sourceDocuments)
    .select("id, file_name, blob_path, kind")
    .eq("project_id", project.projectId)
    .eq("id", documentId)
    .maybeSingle()
  if (doc.error) return feederError(doc.error)
  if (!doc.data) return fail("not_found", "Document not found")
  const row = doc.data as { file_name: string; blob_path: string | null; kind: string }
  if (row.kind !== "file") return fail("not_found", "This document has no file")
  const ingest = await getIngest(client, project, documentId)
  if (!ingest.ok) return ingest
  return ok({ fileName: row.file_name, blobPath: row.blob_path, contentType: ingest.data.content_type })
}

/**
 * Claim a document for extraction: queued or failed -> extracting, attempts + 1, as one conditional
 * update (the attempts value is the lock). 123's guard also refuses a document that already has
 * entries and a fresh extraction someone else holds. `conflict` when another request won.
 */
export async function claimExtraction(client: SupabaseClient, project: AgencyProject, ingest: DocumentIngest): Promise<BudgetResult<DocumentIngest>> {
  const { data, error } = await client
    .from(BUDGET_TABLES.documentIngests)
    .update({ state: "extracting", attempts: ingest.attempts + 1 })
    .eq("project_id", project.projectId)
    .eq("document_id", ingest.document_id)
    .eq("attempts", ingest.attempts)
    .eq("state", ingest.state)
    .select(cols(INGEST_COLUMNS))
    .maybeSingle()
  if (error) return error.code === "23514" ? fail("conflict", "This document cannot be read again. Enter anything missing by hand.", error.code) : feederError(error)
  if (!data) return fail("conflict", "This document is already being read. Refresh in a moment.")
  return ok(normalizeIngest(data as unknown as Record<string, unknown>))
}

export async function finishExtraction(
  client: SupabaseClient,
  project: AgencyProject,
  documentId: string,
  result: { state: "extracted" | "partial" | "failed"; errorCode: IngestErrorCode | null; pagesTotal: number | null; pagesFailed: number | null; entriesFound: number }
): Promise<BudgetResult<DocumentIngest>> {
  const { data, error } = await client
    .from(BUDGET_TABLES.documentIngests)
    .update({
      state: result.state,
      error_code: result.errorCode,
      pages_total: result.pagesTotal,
      pages_failed: result.pagesFailed,
      entries_found: result.entriesFound,
    })
    .eq("project_id", project.projectId)
    .eq("document_id", documentId)
    .eq("state", "extracting")
    .select(cols(INGEST_COLUMNS))
    .maybeSingle()
  if (error) return feederError(error)
  if (!data) return fail("conflict", "The extraction was no longer in progress")
  return ok(normalizeIngest(data as unknown as Record<string, unknown>))
}

/** Does any ledger entry (voided or not) name this document? 123 refuses to extract it again if so. */
export async function documentHasEntries(client: SupabaseClient, project: AgencyProject, documentId: string): Promise<BudgetResult<boolean>> {
  const { count, error } = await client
    .from(BUDGET_TABLES.ledgerEntries)
    .select("id", { count: "exact", head: true })
    .eq("project_id", project.projectId)
    .eq("source_document_id", documentId)
  if (error) return feederError(error)
  return ok((count ?? 0) > 0)
}

/** The project's live categories and lines, keyed c1.. and l1.. for the model (never ids). */
export async function extractionChart(client: SupabaseClient, project: AgencyProject): Promise<BudgetResult<{ categories: CategoryRef[]; lines: LineRef[] }>> {
  const [categories, merges, lines] = await Promise.all([
    listProjectCategories(client, project),
    listCategoryMerges(client, project),
    listLines(client, project),
  ])
  if (!categories.ok) return categories
  if (!merges.ok) return merges
  if (!lines.ok) return lines
  const retired = new Set(merges.data.map((m) => m.from_category_id))
  const live = categories.data.filter((c) => !c.archived_at && !retired.has(c.id))
  const liveIds = new Set(live.map((c) => c.id))
  return ok({
    categories: live.map((c, i) => ({ key: `c${i + 1}`, id: c.id, name: c.name })),
    lines: lines.data.lines
      .filter((l) => !l.archived_at && liveIds.has(l.category_id))
      .map((l, i) => ({ key: `l${i + 1}`, id: l.id, categoryId: l.category_id, name: l.name })),
  })
}

export type NewEntryRow = {
  id: string
  categoryId: string
  budgetLineId: string | null
  amountCents: number
  payeeName: string | null
  entryDate: string | null
  confidence: number
  reasoning: string
  reviewState: "needs_review" | "accepted"
  suspectedDuplicateOf: string | null
}

/**
 * One multi-row insert: all of a document's entries, or none. original_category_id is left to 104's
 * trigger; review_state is sent and 123's guard still files anything below 0.7 for review.
 */
export async function insertExtractedEntries(
  client: SupabaseClient,
  project: AgencyProject,
  documentId: string,
  rows: NewEntryRow[]
): Promise<BudgetResult<number>> {
  if (rows.length === 0) return ok(0)
  const payload = rows.map((r) => ({
    id: r.id,
    project_id: project.projectId,
    source_document_id: documentId,
    category_id: r.categoryId,
    budget_line_id: r.budgetLineId,
    amount: centsToDecimalString(r.amountCents),
    payee_name: r.payeeName,
    entry_date: r.entryDate,
    category_confidence: r.confidence,
    category_reasoning: r.reasoning || null,
    review_state: r.reviewState,
    suspected_duplicate_of: r.suspectedDuplicateOf,
  }))
  const { error } = await client.from(BUDGET_TABLES.ledgerEntries).insert(payload)
  if (error) return feederError(error)
  return ok(rows.length)
}

// ---------------------------------------------------------------------------------------------
// REVIEW ACTIONS (the 2026-11-06 scope rule: accept, re-categorise or reject; plus the duplicate
// flag and the refund link). Each is one update of one entry of this project.
// ---------------------------------------------------------------------------------------------

async function readEntry(client: SupabaseClient, project: AgencyProject, entryId: string): Promise<BudgetResult<LedgerEntry>> {
  const { data, error } = await client
    .from(BUDGET_TABLES.ledgerEntries)
    .select(LEDGER_SELECT_WITH_FEEDER)
    .eq("project_id", project.projectId)
    .eq("id", entryId)
    .maybeSingle()
  if (error) return feederError(error)
  if (!data) return fail("not_found", "Entry not found")
  return ok(normalizeEntry(data as unknown as Record<string, unknown>))
}

async function updateEntry(client: SupabaseClient, project: AgencyProject, entryId: string, patch: Record<string, unknown>): Promise<BudgetResult<LedgerEntry>> {
  const { data, error } = await client
    .from(BUDGET_TABLES.ledgerEntries)
    .update(patch)
    .eq("project_id", project.projectId)
    .eq("id", entryId)
    .select(LEDGER_SELECT_WITH_FEEDER)
    .maybeSingle()
  if (error) {
    if (error.code === "23503") return fail("invalid", "The category, line or entry named is not in this project", error.code)
    return feederError(error)
  }
  if (!data) return fail("not_found", "Entry not found")
  return ok(normalizeEntry(data as unknown as Record<string, unknown>))
}

export type ReviewAction =
  | { action: "accept" }
  | { action: "recategorise"; categoryId: string; budgetLineId: string | null }
  | { action: "reject"; reason: string }
  | { action: "keep_both" }
  | { action: "link_refund"; refundOf: string }

export async function reviewEntry(client: SupabaseClient, project: AgencyProject, entryId: string, input: ReviewAction): Promise<BudgetResult<LedgerEntry>> {
  const current = await readEntry(client, project, entryId)
  if (!current.ok) return current
  const entry = current.data

  switch (input.action) {
    case "accept":
      if (entry.voided_at) return fail("invalid", "A voided entry is not reviewed")
      if (entry.review_state === "accepted") return ok(entry)
      if (!canChangeReview(entry.review_state, "accepted")) return fail("invalid", "Only an entry waiting for review can be accepted")
      return updateEntry(client, project, entryId, { review_state: "accepted" })

    case "reject":
      if (entry.review_state !== "needs_review") return fail("invalid", "Only an entry waiting for review can be rejected")
      if (entry.voided_at) return fail("invalid", "This entry is already voided")
      // A rejection is an R2 void: kept, readable, excluded from Actual.
      return updateEntry(client, project, entryId, { review_state: "rejected", voided_at: new Date().toISOString(), void_reason: input.reason })

    case "recategorise": {
      if (!canRecategorise(entry.review_state)) return fail("invalid", "A rejected entry cannot be re-categorised")
      const chart = await extractionChart(client, project)
      if (!chart.ok) return chart
      if (!chart.data.categories.some((c) => c.id === input.categoryId)) return fail("invalid", "Choose one of this project's categories")
      if (input.budgetLineId && !chart.data.lines.some((l) => l.id === input.budgetLineId && l.categoryId === input.categoryId)) {
        return fail("invalid", "The line must be in the chosen category")
      }
      // Ruling 3: original_category_id stays frozen (104's guard).
      return updateEntry(client, project, entryId, { category_id: input.categoryId, budget_line_id: input.budgetLineId })
    }

    case "keep_both":
      if (!entry.suspected_duplicate_of) return ok(entry)
      return updateEntry(client, project, entryId, { suspected_duplicate_of: null })

    case "link_refund": {
      if (entry.refund_of) return fail("invalid", "This refund is already linked")
      if (input.refundOf === entryId) return fail("invalid", "A refund cannot be linked to itself")
      const original = await readEntry(client, project, input.refundOf)
      if (!original.ok) return original.kind === "not_found" ? fail("invalid", "The original entry is not in this project") : original
      const { data: others, error } = await client
        .from(BUDGET_TABLES.ledgerEntries)
        .select("amount")
        .eq("project_id", project.projectId)
        .eq("refund_of", input.refundOf)
        .is("voided_at", null)
      if (error) return feederError(error)
      const check = checkRefund({
        originalCents: toCents(original.data.amount),
        originalIsRefund: Boolean(original.data.refund_of),
        originalVoided: Boolean(original.data.voided_at),
        otherRefundsCents: ((others ?? []) as Array<{ amount: unknown }>).map((r) => toCents(r.amount)),
        refundCents: toCents(entry.amount),
      })
      if (!check.ok) return fail("invalid", check.reason)
      // Ruling 6: the refund counts against its original's category and line.
      return updateEntry(client, project, entryId, {
        refund_of: input.refundOf,
        category_id: original.data.category_id,
        budget_line_id: original.data.budget_line_id,
      })
    }
  }
}
