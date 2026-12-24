import { createHash, randomUUID } from "node:crypto"
import { BlobNotFoundError, get, head } from "@vercel/blob"
import { NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { OrgId } from "@/lib/entitlements"
import { resolveCallerOrgIds } from "@/lib/entitlements"
import { createClient } from "@/lib/supabase/server"
import { parseDoubleJson } from "@/lib/active-engagement-parse"
import { FEEDER_CONTENT_TYPES, STALE_EXTRACTION_MINUTES, type FeederContentType } from "@/lib/budget/feeder/constants"
import { isFeederBlobPathFor } from "@/lib/budget/feeder/storage"
import { centsToDecimalString } from "@/lib/budget/money"
import {
  INVOICES_NOT_ENABLED,
  invoiceWarnings,
  type InvoiceClaim,
  type InvoiceForWarnings,
  type InvoiceReading,
  type InvoiceStatus,
} from "@/lib/invoices/invoices"
import type { AgencyInvoice, AgencyInvoices, VendorInvoice, VendorInvoices } from "@/lib/invoices/api-types"
import { isMissingTableOrFunction } from "@/lib/server/db-missing"
import { recordFileOpen } from "@/lib/server/file-opens"
import type { AgencyProject } from "@/lib/server/budget/scope"
import { toCents, type DbError } from "@/lib/server/budget/result"
import { isAwardedAssignment, readVendorProjects } from "@/lib/server/vendor-projects"

/**
 * VENDOR INVOICES, SERVER SIDE (migration 129). Every read and write is on the CALLER'S session client:
 * the policies decide what comes back and the four functions decide who may act. There is no service
 * role here. Before 129 the table is missing, and everything here says "not switched on yet".
 */

export const invoiceNoStore = { "Cache-Control": "private, no-store, no-cache, must-revalidate" } as const

export const refuse = (status: number, error: string, code?: string) =>
  NextResponse.json({ error, ...(code ? { code } : {}) }, { status, headers: invoiceNoStore })

export const notEnabled = () => refuse(503, INVOICES_NOT_ENABLED, "not_enabled")

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isId = (v: unknown): v is string => typeof v === "string" && UUID.test(v)

/** A database answer as a response. The words are ours: a database message never reaches a person. */
export function invoiceDbError(where: string, error: NonNullable<DbError>, words: { refused: string; conflict: string }): NextResponse {
  if (isMissingTableOrFunction(error)) return notEnabled()
  console.error(`[invoices] ${where}`, { code: error.code })
  switch (error.code) {
    case "42501":
      return refuse(403, words.refused, "refused")
    case "55000":
      return refuse(409, words.conflict, "changed")
    case "54000":
      return refuse(429, "Fifty of your invoices are already waiting for review on this project. Withdraw one, or wait for an answer.", "too_many")
    case "22023":
    case "22004":
    case "22P02":
    case "23514":
      return refuse(400, "Some of that is not valid. Check it and try again.", "invalid")
    default:
      return refuse(500, "That was not saved. Please try again.", "failed")
  }
}

const COLUMNS =
  "id, project_id, partnership_id, document_id, milestone_id, corrects_invoice_id, amount, invoice_number, invoice_date, note, content_sha256, content_type, status, submitted_at, decided_at, return_reason, withdrawn_at"

type InvoiceRow = {
  id: string
  project_id: string
  partnership_id: string
  document_id: string
  milestone_id: string | null
  corrects_invoice_id: string | null
  amount: unknown
  invoice_number: string
  invoice_date: string
  note: string | null
  content_sha256: string
  content_type: string
  status: InvoiceStatus
  submitted_at: string
  decided_at: string | null
  return_reason: string | null
  withdrawn_at: string | null
}

const PAGE = 1000

/** Every matching row: PostgREST answers at most 1000 at a time. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: DbError }>): Promise<{ data: T[]; error: DbError }> {
  const data: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data: rows, error } = await page(from, from + PAGE - 1)
    if (error) return { data: [], error }
    const batch = (rows ?? []) as T[]
    data.push(...batch)
    if (batch.length < PAGE) return { data, error: null }
  }
}

async function namesById(client: SupabaseClient, table: "organizations" | "source_documents" | "payment_milestones", column: string, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await client.from(table).select(`id, ${column}`).in("id", ids.slice(i, i + 100))
    if (error) console.error("[invoices] names not read", { table, code: error.code })
    for (const r of (data ?? []) as unknown as Array<Record<string, unknown>>) {
      const name = String(r[column] ?? "").trim()
      if (name) out.set(String(r.id), name)
    }
  }
  return out
}

const unique = (xs: Array<string | null | undefined>) => [...new Set(xs.filter((x): x is string => Boolean(x)))]

// ---------------------------------------------------------------------------------------------
// THE VENDOR
// ---------------------------------------------------------------------------------------------

export type VendorSession = { client: SupabaseClient; userId: string; orgIds: OrgId[] }

/** Signed in, a vendor, and a member of an organization. */
export async function vendorSession(): Promise<{ ok: true; value: VendorSession } | { ok: false; response: NextResponse }> {
  const client = await createClient()
  const {
    data: { user },
  } = await client.auth.getUser()
  if (!user) return { ok: false, response: refuse(401, "Unauthorized") }
  const { data: profile, error } = await client.from("profiles").select("role, active_role").eq("id", user.id).single()
  if (error || (profile?.role !== "partner" && profile?.active_role !== "partner")) return { ok: false, response: refuse(403, "Vendors only") }
  const orgIds = await resolveCallerOrgIds(user.id, client)
  if (orgIds.length === 0) return { ok: false, response: refuse(403, "Your account is not linked to a company yet. Write to us from the contact page.") }
  return { ok: true, value: { client, userId: user.id, orgIds } }
}

export type VendorPartnership = { id: string; leadOrgId: string; vendorOrgId: string }

/** The caller's own partnerships as a vendor. Status is not read: money owed survives the relationship. */
async function vendorPartnerships(s: VendorSession): Promise<{ data: VendorPartnership[]; error: DbError }> {
  const { data, error } = await s.client.from("partnerships").select("id, lead_org_id, vendor_org_id").in("vendor_org_id", s.orgIds)
  return {
    data: ((data ?? []) as Array<{ id: string; lead_org_id: string; vendor_org_id: string }>).map((p) => ({ id: p.id, leadOrgId: p.lead_org_id, vendorOrgId: p.vendor_org_id })),
    error,
  }
}

/** The partnership this project was awarded under, or null. The database asks again when the invoice is sent. */
export async function awardedPartnership(s: VendorSession, projectId: string, partnershipId: string | null): Promise<{ data: VendorPartnership | null; projectName: string; error: DbError }> {
  const none = { data: null, projectName: "" }
  const [partnerships, projects] = await Promise.all([vendorPartnerships(s), readVendorProjects(s.client, s.orgIds, [projectId])])
  if (partnerships.error || projects.error) return { ...none, error: partnerships.error ?? projects.error }
  const project = projects.data.find((p) => p.id === projectId)
  if (!project) return { ...none, error: null }
  const mine = partnerships.data.filter((p) => p.leadOrgId === project.org_id && (!partnershipId || p.id === partnershipId))
  if (mine.length === 0) return { ...none, error: null }
  const { data, error } = await s.client
    .from("project_assignments")
    .select("partnership_id, status, awarded_at")
    .eq("project_id", projectId)
    .in("partnership_id", mine.map((p) => p.id))
  if (error) return { ...none, error }
  const awarded = ((data ?? []) as Array<{ partnership_id: string; status: string | null; awarded_at: string | null }>).find(isAwardedAssignment)
  return { data: mine.find((p) => p.id === awarded?.partnership_id) ?? null, projectName: project.name?.trim() || "Project", error: null }
}

/** Is migration 129 there? Asked before a byte is stored. */
export async function invoicesSwitchedOn(client: SupabaseClient): Promise<{ enabled: boolean; error: DbError }> {
  const { error } = await client.from("vendor_invoices").select("id").limit(1)
  if (!error) return { enabled: true, error: null }
  return { enabled: false, error: isMissingTableOrFunction(error) ? null : error }
}

/** The vendor's invoices, and the work it may invoice. Nothing here says anything about the agency's budget. */
export async function readVendorInvoices(s: VendorSession, projectId: string | null): Promise<{ data: VendorInvoices; error: DbError }> {
  const empty: VendorInvoices = { enabled: true, projects: [], invoices: [] }
  // Asked even with no partnership, so that "not switched on yet" is the same for everyone.
  const on = await invoicesSwitchedOn(s.client)
  if (!on.enabled) return { data: { ...empty, enabled: Boolean(on.error) }, error: on.error }

  const partnerships = await vendorPartnerships(s)
  if (partnerships.error) return { data: empty, error: partnerships.error }
  const ids = partnerships.data.map((p) => p.id)
  if (ids.length === 0) return { data: empty, error: null }
  const byPartnership = new Map(partnerships.data.map((p) => [p.id, p]))

  let assignmentsQuery = s.client.from("project_assignments").select("project_id, partnership_id, status, awarded_at").in("partnership_id", ids)
  let milestonesQuery = s.client.from("payment_milestones").select("id, project_id, partnership_id, title, amount, currency, status, due_date").in("partnership_id", ids).order("due_date", { ascending: true })
  if (projectId) {
    assignmentsQuery = assignmentsQuery.eq("project_id", projectId)
    milestonesQuery = milestonesQuery.eq("project_id", projectId)
  }
  const [rows, assignments, milestones, projects] = await Promise.all([
    readAll<InvoiceRow>((from, to) => {
      let q = s.client.from("vendor_invoices").select(COLUMNS).in("partnership_id", ids)
      if (projectId) q = q.eq("project_id", projectId)
      return q.order("submitted_at", { ascending: false }).order("id").range(from, to)
    }),
    assignmentsQuery,
    milestonesQuery,
    readVendorProjects(s.client, s.orgIds, projectId ? [projectId] : undefined),
  ])
  const error = rows.error ?? assignments.error ?? milestones.error ?? projects.error
  if (error) return { data: empty, error }

  const project = new Map(projects.data.map((p) => [p.id, p]))
  const [agencyName, fileName] = await Promise.all([
    namesById(s.client, "organizations", "name", unique(partnerships.data.map((p) => p.leadOrgId))),
    namesById(s.client, "source_documents", "file_name", rows.data.map((r) => r.document_id)),
  ])
  const milestoneRows = (milestones.data ?? []) as Array<{ id: string; project_id: string; partnership_id: string; title: string; amount: unknown; currency: string | null; status: string; due_date: string | null }>
  const milestoneTitle = new Map(milestoneRows.map((m) => [m.id, m.title]))
  const agencyOf = (partnershipId: string) => agencyName.get(byPartnership.get(partnershipId)?.leadOrgId ?? "") ?? "Lead agency"

  const corrected = new Set(rows.data.filter((r) => r.corrects_invoice_id && r.status !== "withdrawn").map((r) => r.corrects_invoice_id))
  const numberOf = new Map(rows.data.map((r) => [r.id, r.invoice_number]))
  const invoices: VendorInvoice[] = rows.data.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    projectName: project.get(r.project_id)?.name?.trim() || "Project",
    agencyName: agencyOf(r.partnership_id),
    partnershipId: r.partnership_id,
    amountCents: toCents(r.amount),
    invoiceNumber: r.invoice_number,
    invoiceDate: r.invoice_date,
    note: r.note,
    fileName: fileName.get(r.document_id) ?? "Invoice file",
    milestoneId: r.milestone_id,
    milestoneTitle: r.milestone_id ? (milestoneTitle.get(r.milestone_id) ?? null) : null,
    status: r.status,
    submittedAt: r.submitted_at,
    decidedAt: r.decided_at,
    returnReason: r.return_reason,
    withdrawnAt: r.withdrawn_at,
    correctsNumber: r.corrects_invoice_id ? (numberOf.get(r.corrects_invoice_id) ?? null) : null,
    corrected: corrected.has(r.id),
  }))

  const seen = new Set<string>()
  const invoiceable: VendorInvoices["projects"] = []
  for (const a of (assignments.data ?? []) as Array<{ project_id: string; partnership_id: string; status: string | null; awarded_at: string | null }>) {
    const p = project.get(a.project_id)
    const key = `${a.project_id}:${a.partnership_id}`
    if (!isAwardedAssignment(a) || !p || p.org_id !== byPartnership.get(a.partnership_id)?.leadOrgId || seen.has(key)) continue
    seen.add(key)
    invoiceable.push({
      projectId: a.project_id,
      partnershipId: a.partnership_id,
      projectName: p.name?.trim() || "Project",
      agencyName: agencyOf(a.partnership_id),
      milestones: milestoneRows
        .filter((m) => m.project_id === a.project_id && m.partnership_id === a.partnership_id)
        .map((m) => ({ id: m.id, title: m.title, amountCents: toCents(m.amount), currency: m.currency || "USD", status: m.status, dueDate: m.due_date })),
    })
  }
  invoiceable.sort((x, y) => x.projectName.localeCompare(y.projectName))
  return { data: { enabled: true, projects: invoiceable, invoices }, error: null }
}

export async function submitInvoice(
  client: SupabaseClient,
  input: {
    projectId: string
    partnershipId: string
    documentId: string
    fileName: string
    blobPath: string
    sha256: string
    contentType: string
    byteSize: number
    claim: InvoiceClaim
    milestoneId: string | null
    correctsInvoiceId: string | null
  }
): Promise<{ invoiceId: string | null; error: DbError }> {
  const { data, error } = await client.rpc("submit_vendor_invoice", {
    p_project_id: input.projectId,
    p_partnership_id: input.partnershipId,
    p_document_id: input.documentId,
    p_file_name: input.fileName,
    p_blob_path: input.blobPath,
    p_sha256: input.sha256,
    p_content_type: input.contentType,
    p_byte_size: input.byteSize,
    p_amount: centsToDecimalString(input.claim.amountCents),
    p_invoice_number: input.claim.invoiceNumber,
    p_invoice_date: input.claim.invoiceDate,
    p_note: input.claim.note,
    p_milestone_id: input.milestoneId,
    p_corrects_invoice_id: input.correctsInvoiceId,
  })
  return { invoiceId: (data as { invoice_id?: string } | null)?.invoice_id ?? null, error }
}

/**
 * The document id of one sending. The form makes one key when it opens, so a second click, or a second try
 * after a lost answer, is the same document, and the database takes a document once. It is mixed with the
 * person and with everything that was sent: a changed invoice is another one, and nobody can aim at a
 * document of somebody else.
 */
export function documentIdFor(userId: string, sendId: string | null, sent: unknown): string {
  if (!sendId) return randomUUID()
  const h = createHash("sha256").update(JSON.stringify([userId, sendId.toLowerCase(), sent])).digest("hex")
  // The marks of a version 8 id: a number made from other data.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** Did the row land although the answer was lost? null when that cannot be told either. */
export async function findInvoiceByDocument(client: SupabaseClient, documentId: string): Promise<{ known: boolean; invoiceId: string | null }> {
  const { data, error } = await client.from("vendor_invoices").select("id").eq("document_id", documentId).maybeSingle()
  return { known: !error, invoiceId: (data as { id?: string } | null)?.id ?? null }
}

export type InvoiceContext = {
  id: string
  projectId: string
  documentId: string
  leadOrgId: string
  vendorOrgId: string
  partnershipId: string
  invoiceNumber: string
  amountCents: number
  returnReason: string | null
  fileName: string
  blobPath: string | null
  contentType: string
  sha256: string
  status: InvoiceStatus
  claim: InvoiceClaim
}

/** One invoice with its file row and both companies, under the caller's own policies. null: not theirs, or not there. */
export async function readInvoice(client: SupabaseClient, invoiceId: string): Promise<{ data: InvoiceContext | null; error: DbError }> {
  const { data, error } = await client.from("vendor_invoices").select(COLUMNS).eq("id", invoiceId).maybeSingle()
  if (error || !data) return { data: null, error }
  const r = data as unknown as InvoiceRow
  const [doc, partnership] = await Promise.all([
    client.from("source_documents").select("file_name, blob_path").eq("id", r.document_id).maybeSingle(),
    client.from("partnerships").select("lead_org_id, vendor_org_id").eq("id", r.partnership_id).maybeSingle(),
  ])
  if (doc.error || partnership.error) return { data: null, error: doc.error ?? partnership.error }
  if (!doc.data || !partnership.data) return { data: null, error: null }
  const amountCents = toCents(r.amount)
  return {
    data: {
      id: r.id,
      projectId: r.project_id,
      documentId: r.document_id,
      leadOrgId: String(partnership.data.lead_org_id),
      vendorOrgId: String(partnership.data.vendor_org_id),
      partnershipId: r.partnership_id,
      invoiceNumber: r.invoice_number,
      amountCents,
      returnReason: r.return_reason,
      fileName: String(doc.data.file_name),
      blobPath: (doc.data.blob_path as string | null) ?? null,
      contentType: r.content_type,
      sha256: r.content_sha256,
      status: r.status,
      claim: { amountCents, invoiceNumber: r.invoice_number, invoiceDate: r.invoice_date, note: r.note },
    },
    error: null,
  }
}

/** One invoice of this project of the caller's agency, or null. */
export async function agencyInvoice(client: SupabaseClient, project: AgencyProject, invoiceId: string): Promise<{ data: InvoiceContext | null; error: DbError }> {
  if (!isId(invoiceId)) return { data: null, error: null }
  const { data, error } = await readInvoice(client, invoiceId)
  return { data: data && data.projectId === project.projectId && data.leadOrgId === project.orgId ? data : null, error }
}

// ---------------------------------------------------------------------------------------------
// THE FILE
// ---------------------------------------------------------------------------------------------

/** The stored path, only when it is exactly this invoice's own (ruling 8). */
function ownBlobPath(i: InvoiceContext): string | null {
  return isFeederBlobPathFor(i.blobPath, i.leadOrgId, i.projectId, i.documentId) ? i.blobPath : null
}

/** Is there really a file behind the invoice? A row can be written by the database function alone. */
export async function invoiceFileState(i: InvoiceContext): Promise<"there" | "missing" | "unknown"> {
  const path = ownBlobPath(i)
  if (!path) return "missing"
  try {
    await head(path)
    return "there"
  } catch (e) {
    if (e instanceof BlobNotFoundError) return "missing"
    console.error("[invoices] file not checked", { error: e instanceof Error ? e.name : "unknown" })
    return "unknown"
  }
}

export async function readInvoiceBytes(i: InvoiceContext): Promise<Uint8Array | null> {
  const path = ownBlobPath(i)
  if (!path) return null
  const blob = await get(path, { access: "private" })
  if (!blob?.stream) return null
  return new Uint8Array(await new Response(blob.stream as unknown as BodyInit).arrayBuffer())
}

/**
 * The file, for viewing, after the caller's session has read the row. The type comes from the row's
 * allow-listed type, never from the store, with nosniff. Every refusal is the same 404.
 */
export async function invoiceFileResponse(i: InvoiceContext | null, by: { userId: string; side: "agency" | "vendor" }): Promise<NextResponse> {
  const notFound = () => refuse(404, "Not found")
  const path = i ? ownBlobPath(i) : null
  if (!i || !path || !FEEDER_CONTENT_TYPES.includes(i.contentType as FeederContentType)) return notFound()
  const blob = await get(path, { access: "private" })
  if (!blob?.stream) return notFound()
  const orgId = by.side === "agency" ? i.leadOrgId : i.vendorOrgId
  await recordFileOpen({
    kind: "vendor_invoice", orgId, projectId: i.projectId, fileId: i.id, fileName: i.fileName,
    personId: by.userId, personOrgIds: [orgId], action: "opened",
  })
  const name = i.fileName.replace(/[^\w.\- ()]+/g, "_").slice(0, 200) || "invoice"
  const headers: Record<string, string> = {
    ...invoiceNoStore,
    "Content-Type": i.contentType,
    "Content-Disposition": `inline; filename="${name}"`,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  }
  // Images get a locked-down policy; a PDF needs the browser's viewer, so it gets none.
  if (i.contentType !== "application/pdf") headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"
  return new NextResponse(blob.stream as unknown as BodyInit, { headers })
}

// ---------------------------------------------------------------------------------------------
// THE AGENCY
// ---------------------------------------------------------------------------------------------

type ReadingRow = {
  invoice_id: string
  state: "reading" | "read" | "failed"
  error_code: string | null
  attempts: number
  started_at: string
  amount: unknown
  currency: string | null
  invoice_number: string | null
  invoice_date: string | null
  category_id: string | null
  budget_line_id: string | null
  confidence: unknown
  reasoning: string | null
}

const READING_COLUMNS = "invoice_id, state, error_code, attempts, started_at, amount, currency, invoice_number, invoice_date, category_id, budget_line_id, confidence, reasoning"

export function toReading(r: ReadingRow): InvoiceReading {
  return {
    amountCents: r.amount === null || r.amount === undefined ? null : toCents(r.amount),
    currency: r.currency,
    invoiceNumber: r.invoice_number,
    invoiceDate: r.invoice_date,
    categoryId: r.category_id,
    budgetLineId: r.budget_line_id,
    confidence: r.confidence === null || r.confidence === undefined ? null : Number(r.confidence),
    reasoning: r.reasoning,
  }
}

export const isStaleReading = (r: Pick<ReadingRow, "state" | "started_at">, now = Date.now()) =>
  r.state === "reading" && now - Date.parse(r.started_at) > STALE_EXTRACTION_MINUTES * 60_000

export async function readReading(client: SupabaseClient, invoiceId: string): Promise<{ data: ReadingRow | null; error: DbError }> {
  const { data, error } = await client.from("vendor_invoice_readings").select(READING_COLUMNS).eq("invoice_id", invoiceId).maybeSingle()
  return { data: (data as ReadingRow | null) ?? null, error }
}

async function readReadings(client: SupabaseClient, invoiceIds: string[]): Promise<{ data: ReadingRow[]; error: DbError }> {
  const out: ReadingRow[] = []
  for (let i = 0; i < invoiceIds.length; i += 100) {
    const { data, error } = await client.from("vendor_invoice_readings").select(READING_COLUMNS).in("invoice_id", invoiceIds.slice(i, i + 100))
    if (error) return { data: out, error }
    out.push(...((data ?? []) as ReadingRow[]))
  }
  return { data: out, error: null }
}

/** Awarded to each vendor on this project, in cents. A vendor with an award in another currency has null. */
async function awardedByVendor(client: SupabaseClient, project: AgencyProject): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>()
  const { data: inbox, error } = await client.from("partner_rfp_inbox").select("id").eq("project_id", project.projectId).eq("lead_org_id", project.orgId)
  if (error) {
    console.error("[invoices] awarded amounts not read", { code: error.code })
    return out
  }
  const inboxIds = ((inbox ?? []) as Array<{ id: string }>).map((r) => r.id)
  for (let i = 0; i < inboxIds.length; i += 100) {
    const { data, error: responseError } = await client
      .from("partner_rfp_responses")
      .select("vendor_org_id, budget_proposal")
      .eq("lead_org_id", project.orgId)
      .eq("status", "awarded")
      .in("inbox_item_id", inboxIds.slice(i, i + 100))
    if (responseError) {
      console.error("[invoices] awarded amounts not read", { code: responseError.code })
      return new Map()
    }
    for (const r of (data ?? []) as Array<{ vendor_org_id: string | null; budget_proposal: unknown }>) {
      if (!r.vendor_org_id) continue
      const b = parseDoubleJson<{ amount?: unknown; currency?: unknown }>(r.budget_proposal)
      const amount = Number(b?.amount)
      const usable = b?.amount != null && Number.isFinite(amount) && (b.currency == null || b.currency === "" || b.currency === "USD")
      const before = out.has(r.vendor_org_id) ? out.get(r.vendor_org_id)! : 0
      out.set(r.vendor_org_id, usable && before !== null ? before + Math.round(amount * 100) : null)
    }
  }
  return out
}

/** Every invoice on one of the agency's projects, with what the agency alone may know about it. */
export async function readAgencyInvoices(client: SupabaseClient, project: AgencyProject): Promise<{ data: AgencyInvoices; error: DbError }> {
  const empty: AgencyInvoices = { enabled: true, invoices: [], waitingCount: 0, waitingCents: 0 }
  const rows = await readAll<InvoiceRow>((from, to) =>
    client.from("vendor_invoices").select(COLUMNS).eq("project_id", project.projectId).order("submitted_at", { ascending: false }).order("id").range(from, to)
  )
  if (rows.error) return isMissingTableOrFunction(rows.error) ? { data: { ...empty, enabled: false }, error: null } : { data: empty, error: rows.error }
  if (rows.data.length === 0) return { data: empty, error: null }

  const partnershipIds = unique(rows.data.map((r) => r.partnership_id))
  const documentIds = rows.data.map((r) => r.document_id)
  const [partnerships, sameVendor, readings, entries, hashes, awarded] = await Promise.all([
    client.from("partnerships").select("id, vendor_org_id, company_name").in("id", partnershipIds),
    readAll<InvoiceRow>((from, to) => client.from("vendor_invoices").select(COLUMNS).in("partnership_id", partnershipIds).order("id").range(from, to)),
    readReadings(client, rows.data.map((r) => r.id)),
    readAll<{ id: string; source_document_id: string; voided_at: string | null; amount: unknown; category_id: string }>((from, to) =>
      client.from("ledger_entries").select("id, source_document_id, voided_at, amount, category_id").eq("project_id", project.projectId).order("id").range(from, to)
    ),
    readAll<{ content_sha256: string }>((from, to) =>
      client.from("budget_document_ingests").select("content_sha256").eq("project_id", project.projectId).order("document_id").range(from, to)
    ),
    awardedByVendor(client, project),
  ])
  const error = partnerships.error ?? sameVendor.error ?? entries.error
  if (error) return { data: empty, error }
  // Only a suggestion and a warning depend on these two.
  if (readings.error) console.error("[invoices] readings not read", { code: readings.error.code })
  if (hashes.error) console.error("[invoices] uploaded files not read", { code: hashes.error.code })

  const partnership = new Map(((partnerships.data ?? []) as Array<{ id: string; vendor_org_id: string | null; company_name: string | null }>).map((p) => [p.id, p]))
  const [orgName, fileName, milestoneTitle] = await Promise.all([
    namesById(client, "organizations", "name", unique([...partnership.values()].map((p) => p.vendor_org_id))),
    namesById(client, "source_documents", "file_name", documentIds),
    namesById(client, "payment_milestones", "title", unique(rows.data.map((r) => r.milestone_id))),
  ])
  const readingOf = new Map(readings.data.map((r) => [r.invoice_id, r]))
  const entryOf = new Map(entries.data.map((e) => [e.source_document_id, e]))
  const agencyFileHashes = new Set(hashes.data.map((h) => h.content_sha256))

  const forWarnings = (r: InvoiceRow): InvoiceForWarnings => ({
    id: r.id,
    partnershipId: r.partnership_id,
    status: r.status,
    submittedAt: r.submitted_at,
    amountCents: toCents(r.amount),
    invoiceNumber: r.invoice_number,
    sha256: r.content_sha256,
    correctsInvoiceId: r.corrects_invoice_id,
  })
  const vendorHistory = sameVendor.data.map(forWarnings)
  const numberOf = new Map(sameVendor.data.map((r) => [r.id, r.invoice_number]))
  const acceptedCents = new Map<string, number>()
  for (const r of rows.data) {
    const entry = entryOf.get(r.document_id)
    if (r.status !== "accepted" || !entry || entry.voided_at) continue
    acceptedCents.set(r.partnership_id, (acceptedCents.get(r.partnership_id) ?? 0) + toCents(entry.amount))
  }

  const invoices: AgencyInvoice[] = rows.data.map((r) => {
    const p = partnership.get(r.partnership_id)
    const entry = entryOf.get(r.document_id)
    const reading = readingOf.get(r.id)
    return {
      id: r.id,
      documentId: r.document_id,
      vendorName: (p?.vendor_org_id && orgName.get(p.vendor_org_id)) || p?.company_name?.trim() || "Unnamed vendor",
      amountCents: toCents(r.amount),
      invoiceNumber: r.invoice_number,
      invoiceDate: r.invoice_date,
      note: r.note,
      fileName: fileName.get(r.document_id) ?? "Invoice file",
      milestoneTitle: r.milestone_id ? (milestoneTitle.get(r.milestone_id) ?? null) : null,
      status: r.status,
      submittedAt: r.submitted_at,
      decidedAt: r.decided_at,
      returnReason: r.return_reason,
      withdrawnAt: r.withdrawn_at,
      correctsNumber: r.corrects_invoice_id ? (numberOf.get(r.corrects_invoice_id) ?? null) : null,
      categoryId: entry?.category_id ?? null,
      removedFromBudget: Boolean(entry?.voided_at),
      warnings:
        r.status === "submitted"
          ? invoiceWarnings(forWarnings(r), {
              sameVendor: vendorHistory,
              agencyFileHashes,
              acceptedCents: acceptedCents.get(r.partnership_id) ?? 0,
              awardedCents: (p?.vendor_org_id ? awarded.get(p.vendor_org_id) : null) ?? null,
            })
          : [],
      reading: reading
        ? {
            state: isStaleReading(reading) ? "failed" : reading.state,
            errorCode: isStaleReading(reading) ? "interrupted" : reading.error_code,
            values: reading.state === "read" ? toReading(reading) : null,
          }
        : null,
    }
  })
  const waiting = invoices.filter((i) => i.status === "submitted")
  return { data: { enabled: true, invoices, waitingCount: waiting.length, waitingCents: waiting.reduce((a, i) => a + i.amountCents, 0) }, error: null }
}

/** How many invoices wait on each of these projects. Empty before 129, and when the read fails. */
export async function countWaitingInvoices(client: SupabaseClient, projectIds: ReadonlySet<string>): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const { data, error } = await readAll<{ project_id: string }>((from, to) =>
    client.from("vendor_invoices").select("project_id").eq("status", "submitted").order("id").range(from, to)
  )
  if (error && !isMissingTableOrFunction(error)) console.error("[invoices] waiting invoices not counted", { code: error.code })
  // The policy also returns the caller's own invoices as a vendor. Only the agency's projects count here.
  for (const r of data) if (projectIds.has(r.project_id)) out.set(r.project_id, (out.get(r.project_id) ?? 0) + 1)
  return out
}
