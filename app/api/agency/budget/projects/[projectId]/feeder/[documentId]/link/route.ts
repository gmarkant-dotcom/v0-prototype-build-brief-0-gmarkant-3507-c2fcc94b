import { NextResponse } from "next/server"
import { fileLinkKey, makeFileLink } from "@/lib/budget/feeder/storage"
import { FILE_LINK_TTL_SECONDS } from "@/lib/budget/feeder/constants"
import { getDocumentFile } from "@/lib/server/budget/feeder"
import { budgetRouteProject, failureResponse, noStore, projectBaseUrl, serverError } from "@/lib/server/budget/http"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ projectId: string; documentId: string }> }

/**
 * GET: a short-lived signed link to view one uploaded document. AGENCY ONLY.
 *
 * The link is bound to this document AND this user and dies in FILE_LINK_TTL_SECONDS. It points at
 * this app's own file route, which checks the signature and then the same session, gate and row again
 * before it reads a byte (lib/budget/feeder/storage.ts). No Blob URL or path is ever sent.
 */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { projectId, documentId } = await params
    const gate = await budgetRouteProject(projectId)
    if (!gate.ok) return gate.response
    const { session, project } = gate.value

    const file = await getDocumentFile(session.client, project, documentId)
    if (!file.ok) return failureResponse(file, "feeder link")
    const key = fileLinkKey(process.env.BLOB_READ_WRITE_TOKEN)
    if (!key) return NextResponse.json({ error: "File storage is unavailable right now.", code: "storage_unavailable" }, { status: 503, headers: noStore })

    const { exp, sig } = makeFileLink(key, documentId, session.userId, Date.now() / 1000)
    const url = `${projectBaseUrl(project.projectId)}/feeder/${encodeURIComponent(documentId)}/file?exp=${exp}&sig=${sig}`
    return NextResponse.json({ url, expiresInSeconds: FILE_LINK_TTL_SECONDS }, { headers: noStore })
  } catch (e) {
    return serverError("feeder link GET", e instanceof Error ? e.name : "unknown")
  }
}
