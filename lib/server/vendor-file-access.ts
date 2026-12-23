/**
 * MAY THIS VENDOR OPEN THIS STORED FILE? Asked by /api/partner/blob-download, which takes a file
 * address from the request. Working on a project is not enough to open what is filed under it.
 *
 * Two kinds of file, and everything else is refused:
 *
 *   projects/{projectId}/...                       a project document. Allowed when the file was shared
 *     with the caller's company: the document is on an assignment of that company, or it is shared with
 *     all vendors and the company was awarded work on that project. Also allowed when the caller
 *     uploaded it. A document marked for the agency only is never opened here.
 *   partner-rfp-bids/{uploaderId}/{inboxId}/...    a bid attachment. Allowed for the person who uploaded
 *     it, and for a colleague in the company whose request for proposal it answers.
 *   rfp-guest-uploads/{token}/...                  an attachment sent before the vendor had an account.
 *     Allowed once that guest link was joined to a request addressed to the caller's company.
 *   partner-documents/{uploaderId}/...             a vendor's own paper, such as its certificate of
 *     insurance. Allowed for the person who uploaded it.
 *
 * A project document is found by its path, and EVERY row naming that path must be one the caller may
 * open. A vendor may add document rows to a project it works on, so one row in its favour proves
 * nothing while another row says the file is not shared. That is why the rows are read with the service
 * client: row security would hide exactly the ones that refuse.
 *
 * Tests: lib/server/vendor-file-access.test.ts.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import type { OrgId } from "@/lib/entitlements"
import { isUuid } from "../vercel-blob-url"
import { proveProjectDocumentFile, type StoredBlobRef } from "./storage-ownership"
import { mayOpenSharedDocument } from "./vendor-projects"

export type FileDecision = "allowed" | "refused" | "unknown_kind"

type DocumentRow = {
  project_id: string | null
  assignment_id: string | null
  uploaded_by: string | null
  visibility: string | null
  blob_path: string | null
  blob_url: string | null
}

type Caller = {
  /** The caller's signed-in client. */
  session: SupabaseClient
  /** Reads document rows, and which request a guest link was joined to. Nothing else. */
  service: SupabaseClient
  userId: string
  /** From resolveCallerOrgIds(). */
  orgIds: readonly OrgId[]
}

/** A failed read throws, so it is reported as a failure and never as an answer. */
export async function vendorFileDecision(caller: Caller, ref: StoredBlobRef): Promise<FileDecision> {
  const [folder, second, third] = ref.segments
  if (folder === "projects" && ref.segments.length >= 3) return projectDocument(caller, ref)
  if (folder === "partner-rfp-bids" && ref.segments.length >= 4) return bidAttachment(caller, second, third)
  if (folder === "rfp-guest-uploads" && ref.segments.length >= 3) return guestAttachment(caller, second)
  if (folder === "partner-documents" && ref.segments.length >= 3) return second === caller.userId ? "allowed" : "refused"
  return "unknown_kind"
}

async function guestAttachment(caller: Caller, token: string): Promise<FileDecision> {
  if (caller.orgIds.length === 0) return "refused"
  const { data: link, error } = await caller.service
    .from("rfp_magic_tokens")
    .select("attached_inbox_id")
    .eq("token", token)
    .maybeSingle()
  if (error) throw new Error(`guest link lookup failed: ${error.code ?? "unknown"}`)
  if (!link?.attached_inbox_id) return "refused"
  const { data: inbox, error: inboxErr } = await caller.session
    .from("partner_rfp_inbox")
    .select("id")
    .eq("id", link.attached_inbox_id)
    .in("vendor_org_id", [...caller.orgIds])
    .maybeSingle()
  if (inboxErr) throw new Error(`inbox lookup failed: ${inboxErr.code ?? "unknown"}`)
  return inbox ? "allowed" : "refused"
}

async function projectDocument(caller: Caller, ref: StoredBlobRef): Promise<FileDecision> {
  if (caller.orgIds.length === 0) return "refused"
  const { data, error } = await caller.service
    .from("project_documents")
    .select("project_id, assignment_id, uploaded_by, visibility, blob_path, blob_url")
    .eq("blob_path", ref.pathname)
  if (error) throw new Error(`document lookup failed: ${error.code ?? "unknown"}`)
  const rows = (data || []) as DocumentRow[]
  if (rows.length === 0) return "refused"
  for (const row of rows) {
    if (!(await mayOpenDocument(caller, row, ref.pathname))) return "refused"
  }
  return "allowed"
}

async function mayOpenDocument(caller: Caller, row: DocumentRow, pathname: string): Promise<boolean> {
  // The row must name this file, in its own project and assignment folder.
  if (proveProjectDocumentFile(row)?.pathname !== pathname) return false
  if (row.uploaded_by && row.uploaded_by === caller.userId) return true

  if (row.assignment_id && (row.visibility === "assignment" || row.visibility === "all_partners")) {
    const { data, error } = await caller.session
      .from("project_assignments")
      .select("id, partnerships!inner(vendor_org_id)")
      .eq("id", row.assignment_id)
      .eq("project_id", row.project_id)
      .in("partnerships.vendor_org_id", [...caller.orgIds])
    if (error) throw new Error(`assignment lookup failed: ${error.code ?? "unknown"}`)
    if ((data || []).length > 0) return true
  }

  const shared = await mayOpenSharedDocument(caller.session, caller.orgIds, row)
  if (shared.error) throw new Error(`award lookup failed: ${shared.error.code ?? "unknown"}`)
  return shared.allowed
}

async function bidAttachment(caller: Caller, uploaderId: string, inboxId: string): Promise<FileDecision> {
  // The upload route builds this path from the signed-in person's id, so the path names the uploader.
  if (uploaderId === caller.userId) return "allowed"
  if (!isUuid(uploaderId) || !isUuid(inboxId) || caller.orgIds.length === 0) return "refused"

  const { data: inbox, error: inboxErr } = await caller.session
    .from("partner_rfp_inbox")
    .select("vendor_org_id")
    .eq("id", inboxId)
    .in("vendor_org_id", [...caller.orgIds])
    .maybeSingle()
  if (inboxErr) throw new Error(`inbox lookup failed: ${inboxErr.code ?? "unknown"}`)
  if (!inbox?.vendor_org_id) return "refused"

  const { data: member, error: memberErr } = await caller.session
    .from("org_members")
    .select("user_id")
    .eq("org_id", inbox.vendor_org_id)
    .eq("user_id", uploaderId)
    .maybeSingle()
  if (memberErr) throw new Error(`member lookup failed: ${memberErr.code ?? "unknown"}`)
  return member ? "allowed" : "refused"
}
