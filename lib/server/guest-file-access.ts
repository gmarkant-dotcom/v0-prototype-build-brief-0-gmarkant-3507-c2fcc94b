/**
 * MAY THE HOLDER OF THIS GUEST LINK OPEN THIS STORED FILE? Asked by /api/rfp/guest/file, which takes a
 * file address from the request. Two kinds of file, and everything else is refused:
 *
 *   rfp-guest-uploads/{token}/...   a file uploaded through this very link.
 *   agency-library/... and reference-materials/...   a file the agency attached to this request. It must
 *     be listed on the link itself, AND belong to the agency that made the link: a link's list is written
 *     by an agency, so being listed does not prove whose file it is.
 *
 * Tests: lib/server/agency-file-access.test.ts.
 */
import { parseLibraryBlobPath } from "../vercel-blob-url"
import { parseOurBlobUrl, type StoredBlobRef } from "./storage-ownership"

export type GuestLinkRow = { token: string; org_id: string | null; reference_materials: unknown }

/**
 * The files and links an agency attached to a request. Stored as { materials: [...] }; rows from before
 * that shape hold the list itself. Nothing else on the stored value is for a guest.
 */
export function guestReferenceMaterials(raw: unknown): { type: string; label: string; url: string }[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { materials?: unknown }).materials)
      ? ((raw as { materials: unknown[] }).materials)
      : []
  const out: { type: string; label: string; url: string }[] = []
  for (const item of list) {
    if (!item || typeof item !== "object") continue
    const m = item as Record<string, unknown>
    const url = typeof m.url === "string" ? m.url : ""
    if (!url) continue
    out.push({
      type: m.type === "file" ? "file" : "link",
      label: typeof m.label === "string" ? m.label : "",
      url,
    })
  }
  return out
}

export async function guestMayOpen(
  link: GuestLinkRow,
  ref: StoredBlobRef,
  /** The people in a company, by its id. Asked only for files stored before addresses named the company. */
  membersOf: (orgId: string) => Promise<string[]>
): Promise<boolean> {
  if (ref.segments[0] === "rfp-guest-uploads") return ref.segments.length >= 3 && ref.segments[1] === link.token
  if (!link.org_id) return false
  const file = parseLibraryBlobPath(ref.target)
  if (!file || file.pathname !== ref.pathname) return false
  const listed = guestReferenceMaterials(link.reference_materials).some((m) => parseOurBlobUrl(m.url)?.pathname === ref.pathname)
  if (!listed) return false
  if (file.scope === "org") return file.orgId === link.org_id
  return (await membersOf(link.org_id)).includes(file.uploaderId)
}
