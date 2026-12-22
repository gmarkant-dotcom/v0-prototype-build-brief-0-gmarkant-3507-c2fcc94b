import type { SupabaseClient } from "@supabase/supabase-js"
import {
  BUDGET_RPCS,
  BUDGET_TABLES,
  DOCUMENT_FEEDER_COLUMNS,
  RPC_PROJECT_ARG,
  SOURCE_DOCUMENT_COLUMNS,
  budgetBlobPrefix,
  cols,
  type SourceDocument,
} from "./schema"
import { fail, fromDbError, isMissingColumn, ok, type BudgetResult } from "./result"
import type { AgencyProject } from "./scope"

/**
 * SOURCE DOCUMENTS (104), AGENCY SIDE ONLY. METADATA ONLY: nothing here uploads, fetches or deletes
 * a file. There is no vendor helper and no vendor route; a vendor's read of source_documents is
 * its own policy's business and is not exposed by this layer.
 *
 *  - recordManualDocument files the "no file" document a manual ledger entry needs (ruling 7). After
 *    123 it is kind 'manual' with no blob_path. Before 123 the kind column does not exist, so it
 *    falls back to the UI run's placeholder path under budget/<projectId>/manual/ (no bytes). Files
 *    are recorded only by the feeder's upload route (./feeder.ts), under ruling 8's path.
 *  - The visibility toggle needs a partnership (CHECK source_documents_toggle_needs_partnership).
 *  - Archive and unarchive go through 104's R3 functions, per project. They touch archived_at only
 *    and change no one's access.
 */

const SELECT_WITH_KIND = cols([...SOURCE_DOCUMENT_COLUMNS, ...DOCUMENT_FEEDER_COLUMNS])

export async function listProjectDocuments(
  client: SupabaseClient,
  project: AgencyProject,
  opts: { includeArchived?: boolean } = {}
): Promise<BudgetResult<SourceDocument[]>> {
  const read = (withKind: boolean) => {
    let query = client
      .from(BUDGET_TABLES.sourceDocuments)
      .select(withKind ? SELECT_WITH_KIND : cols(SOURCE_DOCUMENT_COLUMNS))
      .eq("project_id", project.projectId)
      .order("created_at", { ascending: true })
    if (!opts.includeArchived) query = query.is("archived_at", null)
    return query
  }
  let { data, error } = await read(true)
  if (error && isMissingColumn(error, DOCUMENT_FEEDER_COLUMNS)) ({ data, error } = await read(false))
  if (error) return fromDbError(error)
  return ok((data ?? []) as unknown as SourceDocument[])
}

/** Ruling 7: the document behind a manual ledger entry. No file, no path from the browser. */
export async function recordManualDocument(
  client: SupabaseClient,
  project: AgencyProject,
  input: { fileName: unknown }
): Promise<BudgetResult<SourceDocument>> {
  const file_name = typeof input.fileName === "string" ? input.fileName.trim() : ""
  if (!file_name || file_name.length > 300) return fail("invalid", "A document needs a name")
  const base = { project_id: project.projectId, partnership_id: null, uploader_side: "agency", visible_to_vendor: false, file_name }

  const after = await client
    .from(BUDGET_TABLES.sourceDocuments)
    .insert({ ...base, kind: "manual", blob_path: null })
    .select(SELECT_WITH_KIND)
    .single()
  if (!after.error) return ok(after.data as unknown as SourceDocument)
  if (!isMissingColumn(after.error, DOCUMENT_FEEDER_COLUMNS)) return fromDbError(after.error)

  // Before 123: the placeholder path, generated here (never taken from the request).
  const { data, error } = await client
    .from(BUDGET_TABLES.sourceDocuments)
    .insert({ ...base, blob_path: `${budgetBlobPrefix(project.projectId)}manual/${crypto.randomUUID()}` })
    .select(cols(SOURCE_DOCUMENT_COLUMNS))
    .single()
  if (error) return fromDbError(error)
  return ok(data as unknown as SourceDocument)
}

/**
 * The per-document toggle. Turning it on for a document with no partnership is refused by the
 * database (invalid). `partnershipId` may be given to SHARE an unshared document (NULL to a
 * value); a set partnership can never be changed (source_documents_guard).
 */
export async function setDocumentVisibility(
  client: SupabaseClient,
  project: AgencyProject,
  documentId: string,
  input: { visibleToVendor: unknown; partnershipId?: unknown }
): Promise<BudgetResult<SourceDocument>> {
  if (typeof input.visibleToVendor !== "boolean") return fail("invalid", "visibleToVendor must be true or false")
  const patch: Record<string, unknown> = { visible_to_vendor: input.visibleToVendor }
  if (input.partnershipId !== undefined) {
    if (typeof input.partnershipId !== "string" || !input.partnershipId) return fail("invalid", "Invalid partnership")
    patch.partnership_id = input.partnershipId
  }
  const { data, error } = await client
    .from(BUDGET_TABLES.sourceDocuments)
    .update(patch)
    .eq("project_id", project.projectId)
    .eq("id", documentId)
    .select(cols(SOURCE_DOCUMENT_COLUMNS))
    .maybeSingle()
  if (error) return fromDbError(error)
  if (!data) return fail("not_found", "Document not found")
  return ok(data as unknown as SourceDocument)
}

/** R3. Returns the number of documents whose archived_at changed. */
export async function setProjectDocumentsArchived(
  client: SupabaseClient,
  project: AgencyProject,
  archived: boolean
): Promise<BudgetResult<{ changed: number }>> {
  const fn = archived ? BUDGET_RPCS.archiveProjectDocuments : BUDGET_RPCS.unarchiveProjectDocuments
  const { data, error } = await client.rpc(fn, { [RPC_PROJECT_ARG]: project.projectId })
  if (error) return fromDbError(error)
  return ok({ changed: typeof data === "number" ? data : Number(data) || 0 })
}
