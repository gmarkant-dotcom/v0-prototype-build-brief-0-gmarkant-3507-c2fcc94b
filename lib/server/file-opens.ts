/**
 * WHO OPENED WHICH PRIVATE FILE (migration 131, record_file_open).
 *
 * Every route that hands out a private file calls recordFileOpen() once it holds the file and before it
 * answers. Kept: who, from which company, which file, when. Never the content or an address.
 *
 * WHOSE RECORD IT IS. The company that keeps the file reads the record: the agency, for everything on its
 * projects, its requests and its library, and also when a vendor or a guest opens something it shared. A
 * vendor opening its own bid file, invoice or company paper is recorded for the vendor.
 *
 * A record that cannot be written does not keep a person from the file: it is reported in the server log.
 * Before 131 there is nothing to write to, and nothing is reported.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { isMissingTableOrFunction } from "@/lib/server/db-missing"
import { serviceClient } from "@/lib/server/service-client"
import type { StoredBlobRef } from "@/lib/server/storage-ownership"
import { displayFilenameFromBlobUrl, isUuid } from "@/lib/vercel-blob-url"

export type FileKind =
  | "project_document" | "bid_attachment" | "guest_bid_attachment" | "vendor_paper" | "library_document"
  | "reference_material" | "onboarding_document" | "budget_document" | "vendor_invoice"

export type FileOpen = {
  /** The company that keeps the file. */
  orgId: string | null
  projectId?: string | null
  kind: FileKind
  fileId?: string | null
  fileName: string
  /** Null for a guest, who has no account. */
  personId: string | null
  /** The companies the person is in. The keeping company, when it is one of them; otherwise the first. */
  personOrgIds: readonly string[]
  action: "opened" | "downloaded"
}

export async function recordFileOpen(open: FileOpen, client: SupabaseClient | null = serviceClient()): Promise<void> {
  try {
    if (!client || !open.orgId) {
      console.error("[file-opens] not recorded", { kind: open.kind, reason: client ? "no company" : "no server key" })
      return
    }
    const { error } = await client.rpc("record_file_open", {
      p_org_id: open.orgId,
      p_project_id: open.projectId ?? null,
      p_kind: open.kind,
      p_file_id: open.fileId ?? null,
      p_file_name: open.fileName,
      p_person_id: open.personId,
      p_person_org_id: open.personOrgIds.find((id) => id === open.orgId) ?? open.personOrgIds[0] ?? null,
      p_action: open.action,
    })
    if (error && !isMissingTableOrFunction(error)) console.error("[file-opens] not recorded", { kind: open.kind, code: error.code })
  } catch (e) {
    console.error("[file-opens] not recorded", { kind: open.kind, reason: e instanceof Error ? e.name : "unknown" })
  }
}

/** The agency a project belongs to. A vendor cannot read the project row, so this is asked with the server's key. */
export async function ownerOfProject(projectId: string, client: SupabaseClient | null = serviceClient()): Promise<string | null> {
  return client ? ((await client.from("projects").select("org_id").eq("id", projectId).maybeSingle()).data?.org_id ?? null) : null
}

type Stored = Pick<FileOpen, "orgId" | "projectId" | "kind" | "fileId" | "fileName">

/**
 * Whose file a stored address is, for the two routes that are asked for an address and not for a record.
 * Call it only after the access rule allowed the file: it decides nothing.
 */
async function describe(service: SupabaseClient, ref: StoredBlobRef, side: "agency" | "vendor", personOrgIds: readonly string[]): Promise<Stored> {
  const [folder, second, third] = ref.segments
  const fileName = displayFilenameFromBlobUrl(ref.target)
  const own = personOrgIds[0] ?? null
  if (folder === "projects") {
    const [project, document] = await Promise.all([
      isUuid(second) ? service.from("projects").select("org_id").eq("id", second).maybeSingle() : { data: null },
      service.from("project_documents").select("id, name").eq("blob_path", ref.pathname).limit(1).maybeSingle(),
    ])
    return { kind: "project_document", orgId: project.data?.org_id ?? null, projectId: second, fileId: document.data?.id ?? null, fileName: document.data?.name ?? fileName }
  }
  if (folder === "partner-rfp-bids" || folder === "rfp-guest-uploads") {
    const guest = folder === "rfp-guest-uploads"
    let request: { project_id: string | null; lead_org_id: string | null; vendor_org_id: string | null } | null = null
    if (guest) {
      const { data } = await service.from("rfp_magic_tokens").select("org_id, project_id").eq("token", second).maybeSingle()
      request = data ? { project_id: data.project_id, lead_org_id: data.org_id, vendor_org_id: null } : null
    } else if (isUuid(third)) {
      request = (await service.from("partner_rfp_inbox").select("project_id, lead_org_id, vendor_org_id").eq("id", third).maybeSingle()).data
    }
    return {
      kind: guest ? "guest_bid_attachment" : "bid_attachment",
      orgId: side === "agency" ? (request?.lead_org_id ?? null) : (request?.vendor_org_id ?? own),
      projectId: request?.project_id ?? null,
      fileName,
    }
  }
  return { kind: "vendor_paper", orgId: own, fileName }
}

export async function recordStoredFileOpen(
  ref: StoredBlobRef,
  side: "agency" | "vendor",
  person: { id: string; orgIds: readonly string[] },
  client: SupabaseClient | null = serviceClient()
): Promise<void> {
  try {
    if (!client) return await recordFileOpen({ orgId: null, kind: "project_document", fileName: "", personId: person.id, personOrgIds: [], action: "downloaded" }, null)
    await recordFileOpen({ ...(await describe(client, ref, side, person.orgIds)), personId: person.id, personOrgIds: person.orgIds, action: "downloaded" }, client)
  } catch (e) {
    console.error("[file-opens] not recorded", { reason: e instanceof Error ? e.name : "unknown" })
  }
}
