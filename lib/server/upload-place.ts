/**
 * MAY THIS PERSON STORE A FILE HERE, AND WHERE DOES IT GO? One answer for each kind of upload, asked by the
 * route that takes the file in the request and by the two that let a larger file go straight to storage
 * (app/api/uploads). The folder is built from the session and from rows read on the server; what the
 * browser says is only ever a question ("a file for this request"), never a path.
 */
import { list } from "@vercel/blob"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { NextResponse } from "next/server"
import { agencyGateResponse } from "@/lib/api-auth"
import { canUploadFiles, canUploadVendorFiles, resolveCallerOrgIds, resolveCallerWriteOrgId } from "@/lib/entitlements"
import { partnerCanAccessPartnerRfpInbox } from "@/lib/partner-inbox-access"
import { createClient } from "@/lib/supabase/server"
import type { UploadKind } from "@/lib/upload-rules"
import { orgScopedLibraryFolder } from "@/lib/vercel-blob-url"
import { readOwnProfile } from "@/lib/own-profile"

export type UploadPlace = {
  /** Where the file goes, with no slash at the end. */
  folder: string
  kind: UploadKind
  /** The file is only read for its text, and is not kept. */
  readOnly?: true
}
export type UploadPlaceAnswer = { ok: true; place: UploadPlace } | { ok: false; response: NextResponse }

const no = (status: number, error: string, more: Record<string, unknown> = {}): UploadPlaceAnswer => ({
  ok: false,
  response: NextResponse.json({ error, ...more }, { status }),
})
const yes = (folder: string, kind: UploadKind = "document"): UploadPlaceAnswer => ({ ok: true, place: { folder, kind } })

/** The upload routes a larger file may stand in for, by their own address. */
const UPLOAD_ROUTES = {
  "/api/partner/rfp-bid/upload": (f: Fields) => bidUploadPlace(f.inboxId ?? ""),
  "/api/rfp/guest/upload": (f: Fields) => guestUploadPlace(f.token ?? ""),
  "/api/partner/documents/upload": (f: Fields) => vendorDocumentPlace(f.docId ?? ""),
  "/api/upload": (f: Fields) => generalUploadPlace(f.folder ?? ""),
  "/api/documents/extract-text": () => briefTextPlace(),
} as const
type Fields = Record<string, string | undefined>

/** The question a browser asks, or null when it names anything but one of the five. */
export function uploadRoute(to: unknown, fields: unknown): (() => Promise<UploadPlaceAnswer>) | null {
  if (typeof to !== "string" || !Object.hasOwn(UPLOAD_ROUTES, to)) return null
  const words: Fields = {}
  if (fields && typeof fields === "object") {
    for (const [key, value] of Object.entries(fields)) if (typeof value === "string") words[key] = value
  }
  return () => UPLOAD_ROUTES[to as keyof typeof UPLOAD_ROUTES](words)
}

/** The words after the last slash, with nothing in them that means something in a path. */
export function safeFileName(name: string): string {
  const base = name.split(/[/\\]/).pop() || "file"
  return base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-150) || "file"
}

async function signedIn() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return { supabase, user }
}

// 092: profiles.is_paid here is the leftover column, on purpose. Vendors have no entitlement, and
// canUploadVendorFiles() uses it only to choose between two refusals. THE MIGRATION THAT DROPS THE COLUMN
// MUST DROP IT FROM THIS LIST IN THE SAME CHANGE, or the read fails (42703).
const VENDOR_UPLOAD_COLUMNS = "role, active_role, is_paid, is_admin, email"
type VendorUploadProfile = { role: string | null; active_role: string | null; is_paid: boolean | null; is_admin: boolean | null; email: string | null }

/** An attachment of a signed-in vendor's bid. */
export async function bidUploadPlace(inboxId: string): Promise<UploadPlaceAnswer> {
  const { supabase, user } = await signedIn()
  if (!user) return no(401, "Unauthorized")
  const { data: profile } = await readOwnProfile<VendorUploadProfile>(supabase, user.id, VENDOR_UPLOAD_COLUMNS)
  if (!canUploadVendorFiles(profile)) return no(403, "The file was not uploaded: this account may not add files here. If your agency is waiting for approval, you can add files after it.")
  // Only a pure agency account is refused; one with both roles may be answering as a vendor.
  if (profile?.role === "agency" && profile?.active_role !== "partner") return no(403, "Vendors only")
  if (!inboxId.trim() || inboxId === "general") return no(400, "inboxId required")

  const { data: inbox, error } = await supabase
    .from("partner_rfp_inbox")
    .select("id, vendor_org_id, recipient_email, nda_gate_enforced, nda_confirmed_at")
    .eq("id", inboxId.trim())
    .maybeSingle()
  if (error || !inbox) return no(404, "RFP not found or access denied")
  const access = partnerCanAccessPartnerRfpInbox(
    {
      vendor_org_id: (inbox.vendor_org_id as string | null) ?? null,
      recipient_email: (inbox.recipient_email as string | null) ?? null,
      nda_gate_enforced: (inbox.nda_gate_enforced as boolean | null) ?? false,
      nda_confirmed_at: (inbox.nda_confirmed_at as string | null) ?? null,
    },
    await resolveCallerOrgIds(user.id, supabase),
    profile?.email
  )
  if (!access.allowed) {
    return access.reason === "nda_required" ? no(403, "nda_required", { inboxItemId: inboxId }) : no(404, "RFP not found or access denied")
  }
  return yes(`partner-rfp-bids/${user.id}/${inbox.id}`)
}

/** A bid holds 10 files. A guest may change their mind, so a link may store more than that, but not without end. */
const MAX_FILES_PER_GUEST_LINK = 30

/** An attachment of a guest's bid. The guest has no session: the link is what is checked. */
export async function guestUploadPlace(token: string): Promise<UploadPlaceAnswer> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return no(500, "Missing Supabase service configuration")
  }
  if (!token.trim()) return no(400, "Missing token")
  // Service role: there is no session for row security to look at.
  const service = createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  const { data: link, error } = await service.from("rfp_magic_tokens").select("token, expires_at").eq("token", token.trim()).maybeSingle()
  if (error) return no(500, "Failed to validate token")
  if (!link || new Date(link.expires_at as string).getTime() <= Date.now()) return no(400, "Invalid or expired invitation link")
  const folder = `rfp-guest-uploads/${link.token}`
  const stored = await list({ prefix: `${folder}/`, limit: MAX_FILES_PER_GUEST_LINK })
  if (stored.blobs.length >= MAX_FILES_PER_GUEST_LINK) {
    return no(400, "This invitation has reached its limit of uploaded files. Add a link to your file instead.")
  }
  return yes(folder)
}

/** A vendor's own paper, such as its certificate of insurance. */
export async function vendorDocumentPlace(docId: string): Promise<UploadPlaceAnswer> {
  const { supabase, user } = await signedIn()
  if (!user) return no(401, "Unauthorized")
  const { data: profile } = await readOwnProfile<VendorUploadProfile>(supabase, user.id, VENDOR_UPLOAD_COLUMNS)
  if (!canUploadVendorFiles(profile)) return no(403, "The file was not uploaded: this account may not add files here. If your agency is waiting for approval, you can add files after it.")
  return yes(`partner-documents/${user.id}/${docId.trim().replace(/[^a-zA-Z0-9_-]/g, "_") || "document"}`)
}

/** Logos go to a bucket anyone can read. They are images, and small. */
export const LOGO_FOLDERS: ReadonlySet<string> = new Set(["avatars", "logos", "agency-logos", "partner-logos"])
const PRIVATE_FOLDERS = new Set(["documents", "agency-documents", "agency-onboarding", "onboarding-project", "partner-onboarding"])
// Files an agency attaches to a request: "reference-materials/{anything}[/{projectId}]". They are stored
// privately like the rest and open for a guest through /api/rfp/guest/file.
const REFERENCE_MATERIALS = /^reference-materials\/[a-zA-Z0-9_-]+(?:\/([a-zA-Z0-9_-]+))?$/

/**
 * Everything /api/upload keeps. Library files and reference materials go under the caller's own company,
 * read from org_members and never from the request: agency_library_documents accepts an address only under
 * that company, so the folder is what stops a row from pointing at another company's file.
 */
export async function generalUploadPlace(folder: string): Promise<UploadPlaceAnswer> {
  const { supabase, user } = await signedIn()
  if (!user) return no(401, "Unauthorized")
  // The vendor side stores for free; the agency side needs a paid company (092: organizations.is_paid).
  const { data: profile } = await readOwnProfile<{ role: string | null; active_role: string | null; is_admin: boolean | null }>(supabase, user.id, "role, active_role, is_admin")
  if (!(await canUploadFiles(profile, user.id, supabase))) return no(403, "The file was not uploaded: this account may not add files here. If your agency is waiting for approval, you can add files after it.")

  if (LOGO_FOLDERS.has(folder)) return yes(user.id, "image")
  if (PRIVATE_FOLDERS.has(folder)) return yes(`${folder}/${user.id}`)
  const material = REFERENCE_MATERIALS.exec(folder)
  if (folder !== "agency-library" && !material) return no(400, "Invalid folder")
  const orgId = await resolveCallerWriteOrgId(user.id, supabase)
  if (!orgId) return no(403, "Your account is not linked to an organization yet")
  return yes(`${orgScopedLibraryFolder(material ? "reference-materials" : "agency-library", orgId, material?.[1] ?? null)}/${user.id}`)
}

/** A brief or template whose text is read into a form. Agencies with access only. */
export async function briefTextPlace(): Promise<UploadPlaceAnswer> {
  const { supabase, user } = await signedIn()
  if (!user) return no(401, "Unauthorized")
  const refused = await agencyGateResponse(user.id, supabase)
  if (refused) return { ok: false, response: refused }
  return { ok: true, place: { folder: `brief-reading/${user.id}`, kind: "text", readOnly: true } }
}
