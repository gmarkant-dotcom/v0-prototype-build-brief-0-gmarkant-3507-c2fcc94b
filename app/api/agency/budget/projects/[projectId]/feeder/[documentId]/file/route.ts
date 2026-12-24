import { get } from "@vercel/blob"
import { NextResponse } from "next/server"
import { fileLinkKey, isFeederBlobPathFor, verifyFileLink } from "@/lib/budget/feeder/storage"
import { FEEDER_CONTENT_TYPES, type FeederContentType } from "@/lib/budget/feeder/constants"
import { getDocumentFile } from "@/lib/server/budget/feeder"
import { budgetRouteProject, noStore, serverError } from "@/lib/server/budget/http"
import { recordFileOpen } from "@/lib/server/file-opens"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ projectId: string; documentId: string }> }

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore })

/**
 * GET ?exp&sig: stream one uploaded document, for viewing. AGENCY ONLY. Every check, in order:
 *  1. the budget gate on the caller's session (401 / 402 paid lead agency / 403 / 404 project);
 *  2. the signature: this document, THIS user, not expired (../link);
 *  3. the document row read under the caller's session (RLS), kind 'file', with its ingest row;
 *  4. its stored path is exactly ruling 8's shape for this organization, project and document
 *     (a grandfathered or foreign path is never served);
 *  5. only then the private Blob read.
 * The response type comes from the allow-listed ingest type, never the stored blob's, with nosniff;
 * nothing is cached. Any refusal after step 1 is a plain 404 (no oracle).
 */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const { projectId, documentId } = await params
    const gate = await budgetRouteProject(projectId)
    if (!gate.ok) return gate.response
    const { session, project } = gate.value

    const search = new URL(req.url).searchParams
    const key = fileLinkKey(process.env.BLOB_READ_WRITE_TOKEN)
    if (!key || !verifyFileLink(key, documentId, session.userId, search.get("exp"), search.get("sig"), Date.now() / 1000)) return notFound()

    const file = await getDocumentFile(session.client, project, documentId)
    if (!file.ok) return notFound()
    if (!isFeederBlobPathFor(file.data.blobPath, project.orgId, project.projectId, documentId)) return notFound()
    const contentType = file.data.contentType as FeederContentType
    if (!FEEDER_CONTENT_TYPES.includes(contentType)) return notFound()

    const blob = await get(file.data.blobPath as string, { access: "private" })
    if (!blob?.stream) return notFound()
    await recordFileOpen({
      kind: "budget_document", orgId: project.orgId, projectId: project.projectId, fileId: documentId, fileName: file.data.fileName,
      personId: session.userId, personOrgIds: session.orgIds, action: "opened",
    })

    const name = file.data.fileName.replace(/[^\w.\- ()]+/g, "_").slice(0, 200) || "document"
    const headers: Record<string, string> = {
      ...noStore,
      "Content-Type": contentType,
      "Content-Disposition": `inline; filename="${name}"`,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    }
    // Images get a locked-down policy; a PDF needs the browser's viewer, so it gets none.
    if (contentType !== "application/pdf") headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"
    return new NextResponse(blob.stream as unknown as BodyInit, { headers })
  } catch (e) {
    return serverError("feeder file GET", e instanceof Error ? e.name : "unknown")
  }
}
