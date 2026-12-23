/**
 * THE ACTUALS FEEDER, PHASE 1 (AGENCY ONLY). The numbers every part of the feeder agrees on.
 *
 * docs/budget-actuals-feeder-plan.md and its owner rulings of 2026-10-14; migration 123
 * (supabase/migrations/123_budget_actuals_feeder.sql). Where a number also lives in 123 it is marked
 * "123:" and the two must change together.
 */

/** Ruling 2. An entry whose category confidence is below this waits for a person. 123: the ledger guard. */
export const REVIEW_THRESHOLD = 0.7

/**
 * The upload cap. A Vercel Function request body is limited to 4.5 MB and the upload goes through
 * the server (the plan, section 6 step 1), so the cap sits below it. 123: budget_document_ingests.byte_size.
 */
export { MAX_REQUEST_FILE_BYTES as MAX_UPLOAD_BYTES } from "../../upload-rules"

/** A PDF with more pages than this is refused before the model is called (cost and timeout bound). */
export const MAX_PDF_PAGES = 30

/** A model answer naming more receipts than this fails the document: nothing is salvaged from it. */
export const MAX_RECEIPTS_PER_DOCUMENT = 200

/** Extraction attempts per document. 123: budget_document_ingests.attempts CHECK. */
export const MAX_ATTEMPTS = 5

/** An extraction left in 'extracting' longer than this may be claimed again. 123: the ingest guard. */
export const STALE_EXTRACTION_MINUTES = 10

/** How long a signed file link stays valid. */
export const FILE_LINK_TTL_SECONDS = 300

/** The content types phase 1 accepts, by content and by extension. 123: budget_document_ingests.content_type. */
export const FEEDER_CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif"] as const
export type FeederContentType = (typeof FEEDER_CONTENT_TYPES)[number]

/** The stored extension for each content type (ruling 8 path shape). */
export const EXTENSION_FOR: Record<FeederContentType, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
}

/** Ruling 1. The ingest states; 'partial' is its own state. 123: budget_document_ingests.state CHECK. */
export const INGEST_STATES = ["queued", "extracting", "extracted", "failed", "partial"] as const
export type IngestState = (typeof INGEST_STATES)[number]

/** The review states. 'rejected' always travels with an R2 void. 123: ledger_entries.review_state CHECK. */
export const REVIEW_STATES = ["needs_review", "accepted", "rejected"] as const
export type ReviewState = (typeof REVIEW_STATES)[number]

/**
 * Failure codes stored on budget_document_ingests.error_code. FIXED CODES ONLY: no free text from a
 * document or a model ever reaches the database or a log. 123: error_code CHECK '^[a-z_]{1,40}$'.
 */
export const INGEST_ERROR_CODES = [
  "storage_unavailable",
  "file_missing",
  "too_many_pages",
  "pages_not_counted",
  "no_categories",
  "ai_unavailable",
  "unreadable_answer",
  "too_many_receipts",
  "no_receipts_found",
  "every_page_failed",
  "save_failed",
  "interrupted",
] as const
export type IngestErrorCode = (typeof INGEST_ERROR_CODES)[number]

export const INGEST_ERROR_TEXT: Record<IngestErrorCode, string> = {
  storage_unavailable: "The file store could not be reached. Try again.",
  file_missing: "The stored file could not be found.",
  too_many_pages: `The file has more than ${MAX_PDF_PAGES} pages. Split it and upload the parts.`,
  pages_not_counted: "This PDF is password protected or damaged, so its pages could not be counted and it was not read. Upload an unprotected copy, or enter its receipts by hand.",
  no_categories: "This project has no budget categories yet. Add categories on the Budget tab, then try again.",
  ai_unavailable: "Receipt reading is unavailable right now. Try again.",
  unreadable_answer: "The receipts could not be read reliably. Try again, or enter them by hand.",
  too_many_receipts: `The file appears to hold more than ${MAX_RECEIPTS_PER_DOCUMENT} receipts. Split it and upload the parts.`,
  no_receipts_found: "No receipt or invoice was found in this file.",
  every_page_failed: "No page could be read reliably. Try again, or enter the receipts by hand.",
  save_failed: "The receipts were read but could not be saved. Try again.",
  interrupted: "An earlier attempt stopped part way. The entries it saved are in the ledger; enter anything missing by hand.",
}
