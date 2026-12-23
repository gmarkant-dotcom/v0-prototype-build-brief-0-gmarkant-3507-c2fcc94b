/**
 * MAY THIS AGENCY OPEN THIS STORED FILE? The twin of vendor-file-access.ts, asked by
 * /api/agency/blob-download, which takes a file address from the request.
 *
 * A file opens because it is part of something the caller's company may read, never because its address
 * looks right. The address names the PERSON who uploaded it, and a company's id is not a person's id,
 * so the uploader in the address is never compared with a company.
 *
 *   partner-rfp-bids/{uploaderId}/{inboxId}/...   a vendor's bid attachment. Allowed when a bid on that
 *     request, addressed to the caller's company, lists this file, now or in an earlier version. The
 *     request in the address must be the one the bid answers, so a bid cannot list somebody else's file.
 *   rfp-guest-uploads/{token}/...                 a guest's bid attachment. Allowed when the guest link
 *     belongs to the caller's company and the bid sent through it lists this file.
 *   projects/{projectId}/...                      a project document. Allowed when the project belongs to
 *     the caller's company and one of its document records names this file.
 *
 * Everything is read with the caller's own client, so row security applies as well.
 *
 * Tests: lib/server/agency-file-access.test.ts.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import type { OrgId } from "@/lib/entitlements"
import { isUuid } from "../vercel-blob-url"
import { parseOurBlobUrl, proveProjectDocumentFile, type StoredBlobRef } from "./storage-ownership"
import type { FileDecision } from "./vendor-file-access"

type Caller = {
  /** The caller's signed-in client. */
  session: SupabaseClient
  /** From resolveCallerOrgIds(). */
  orgIds: readonly OrgId[]
}

/** A failed read throws, so it is reported as a failure and never as an answer. */
export async function agencyFileDecision(caller: Caller, ref: StoredBlobRef): Promise<FileDecision> {
  const [folder, second, third] = ref.segments
  if (folder === "partner-rfp-bids" && ref.segments.length >= 4) return bidAttachment(caller, ref, third)
  if (folder === "rfp-guest-uploads" && ref.segments.length >= 3) return guestAttachment(caller, ref, second)
  if (folder === "projects" && ref.segments.length >= 3) return projectDocument(caller, ref, second)
  return "unknown_kind"
}

async function bidAttachment(caller: Caller, ref: StoredBlobRef, inboxId: string): Promise<FileDecision> {
  if (!isUuid(inboxId) || caller.orgIds.length === 0) return "refused"
  const { data, error } = await caller.session
    .from("partner_rfp_responses")
    .select("id, attachments")
    .eq("inbox_item_id", inboxId)
    .in("lead_org_id", [...caller.orgIds])
  if (error) throw new Error(`bid lookup failed: ${error.code ?? "unknown"}`)
  return (await listedInBid(caller, (data || []) as BidRow[], ref)) ? "allowed" : "refused"
}

async function guestAttachment(caller: Caller, ref: StoredBlobRef, token: string): Promise<FileDecision> {
  if (caller.orgIds.length === 0) return "refused"
  const { data: link, error } = await caller.session
    .from("rfp_magic_tokens")
    .select("response_id")
    .eq("token", token)
    .in("org_id", [...caller.orgIds])
    .maybeSingle()
  if (error) throw new Error(`guest link lookup failed: ${error.code ?? "unknown"}`)
  if (!link?.response_id) return "refused"
  const bid = await caller.session
    .from("partner_rfp_responses")
    .select("id, attachments")
    .eq("id", link.response_id)
    .in("lead_org_id", [...caller.orgIds])
  if (bid.error) throw new Error(`bid lookup failed: ${bid.error.code ?? "unknown"}`)
  return (await listedInBid(caller, (bid.data || []) as BidRow[], ref)) ? "allowed" : "refused"
}

async function projectDocument(caller: Caller, ref: StoredBlobRef, projectId: string): Promise<FileDecision> {
  if (!isUuid(projectId) || caller.orgIds.length === 0) return "refused"
  const { data: project, error } = await caller.session
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .in("org_id", [...caller.orgIds])
    .maybeSingle()
  if (error) throw new Error(`project lookup failed: ${error.code ?? "unknown"}`)
  if (!project) return "refused"
  const docs = await caller.session
    .from("project_documents")
    .select("project_id, assignment_id, blob_path, blob_url")
    .eq("project_id", projectId)
    .eq("blob_path", ref.pathname)
  if (docs.error) throw new Error(`document lookup failed: ${docs.error.code ?? "unknown"}`)
  const named = (docs.data || []).some((row) => proveProjectDocumentFile(row)?.pathname === ref.pathname)
  return named ? "allowed" : "refused"
}

type BidRow = { id: string; attachments: unknown }

/** Whether a bid's attachments, as stored, name exactly this file. */
export function attachmentsName(attachments: unknown, pathname: string): boolean {
  if (!Array.isArray(attachments)) return false
  return attachments.some((a) => {
    const url = typeof a === "string" ? a : (a as { url?: unknown } | null)?.url
    return parseOurBlobUrl(url)?.pathname === pathname
  })
}

async function listedInBid(caller: Caller, bids: BidRow[], ref: StoredBlobRef): Promise<boolean> {
  if (bids.some((b) => attachmentsName(b.attachments, ref.pathname))) return true
  if (bids.length === 0) return false
  const { data, error } = await caller.session
    .from("partner_rfp_response_versions")
    .select("attachments")
    .in("response_id", bids.map((b) => b.id))
  if (error) throw new Error(`bid version lookup failed: ${error.code ?? "unknown"}`)
  return (data || []).some((v) => attachmentsName(v.attachments, ref.pathname))
}
