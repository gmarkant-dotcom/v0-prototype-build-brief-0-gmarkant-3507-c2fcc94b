import { createHash, randomUUID } from "node:crypto"
import { put } from "@vercel/blob"
import { NextResponse } from "next/server"
import { checkUpload } from "@/lib/budget/feeder/file-type"
import { MAX_UPLOAD_BYTES } from "@/lib/budget/feeder/constants"
import { feederBlobPath } from "@/lib/budget/feeder/storage"
import { findIngestBySha, listIngests, registerUpload } from "@/lib/server/budget/feeder"
import { budgetRouteProject, failureResponse, noStore, serverError } from "@/lib/server/budget/http"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

type Ctx = { params: Promise<{ projectId: string }> }

/**
 * POST multipart { file }: upload one invoice or receipt to this project. AGENCY ONLY.
 *
 * SECURITY
 *  - The budget gate first (401 / 402 paid lead agency / 403 / 404 project), then 123 must be applied
 *    (404 "not enabled" before it, checked before any byte is stored).
 *  - The file is checked by CONTENT and by extension against the allow-list (PDF, JPEG, PNG, WebP,
 *    GIF), and capped at 4 MB (lib/budget/feeder/file-type.ts). The browser's declared type is ignored.
 *  - Stored PRIVATE in the Blob store under ruling 8's path, budget/<orgId>/<projectId>/<documentId>/
 *    <sha256>.<ext>, built here from the session's project row: nothing in the path comes from the
 *    request. 123's guard refuses any other path.
 *  - The same bytes in the same project converge on the first upload (SHA-256): no second blob, no
 *    second document.
 *  - Registered through 123's register function on the caller's session client (invoker rights).
 *  - Nothing is extracted here and nothing from the file is logged.
 */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { projectId } = await params
    const gate = await budgetRouteProject(projectId)
    if (!gate.ok) return gate.response
    const { session, project } = gate.value

    // 123 first: no byte is stored for a feature that is not enabled.
    const probe = await listIngests(session.client, project)
    if (!probe.ok) return failureResponse(probe, "feeder upload probe")
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return NextResponse.json({ error: "File storage is unavailable right now.", code: "storage_unavailable" }, { status: 503, headers: noStore })
    }

    const declared = Number(req.headers.get("content-length") ?? "0")
    if (declared > MAX_UPLOAD_BYTES + 64 * 1024) {
      return NextResponse.json({ error: `The file is larger than ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`, code: "too_large" }, { status: 413, headers: noStore })
    }
    const form = await req.formData().catch(() => null)
    const file = form?.get("file")
    if (!file || typeof file === "string") return NextResponse.json({ error: "Choose a file to upload." }, { status: 400, headers: noStore })

    const bytes = new Uint8Array(await file.arrayBuffer())
    const checked = checkUpload({ fileName: file.name, size: file.size, bytes })
    if (!checked.ok) {
      return NextResponse.json({ error: checked.message, code: checked.code }, { status: checked.code === "too_large" ? 413 : 400, headers: noStore })
    }

    const sha256 = createHash("sha256").update(bytes).digest("hex")
    const existing = await findIngestBySha(session.client, project, sha256)
    if (!existing.ok) return failureResponse(existing, "feeder upload sha")
    if (existing.data) {
      return NextResponse.json({ documentId: existing.data, created: false }, { status: 200, headers: noStore })
    }

    const documentId = randomUUID()
    const blobPath = feederBlobPath(project.orgId, project.projectId, documentId, sha256, checked.extension)
    try {
      await put(blobPath, Buffer.from(bytes), { access: "private", contentType: checked.contentType, addRandomSuffix: false })
    } catch (e) {
      console.error("[api/agency/budget] feeder upload put", { projectId: project.projectId, error: e instanceof Error ? e.name : "unknown" })
      return NextResponse.json({ error: "The file could not be stored. Try again.", code: "storage_unavailable" }, { status: 503, headers: noStore })
    }

    const registered = await registerUpload(session.client, project, {
      documentId,
      fileName: checked.fileName,
      blobPath,
      sha256,
      contentType: checked.contentType,
      byteSize: bytes.length,
    })
    if (!registered.ok) return failureResponse(registered, "feeder upload register")
    if (!registered.data.created) {
      // A concurrent upload of the same bytes won; the blob just stored is not referenced by any row.
      console.warn("[api/agency/budget] feeder upload converged on an existing document", { projectId: project.projectId })
    }
    return NextResponse.json(registered.data, { status: registered.data.created ? 201 : 200, headers: noStore })
  } catch (e) {
    return serverError("feeder upload POST", e instanceof Error ? e.name : "unknown")
  }
}
