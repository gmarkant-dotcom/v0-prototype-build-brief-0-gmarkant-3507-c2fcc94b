/**
 * Permission to send ONE file straight to storage. A request to the server carries 4.5 MB at most, so a
 * larger file cannot come through it. The caller, the company and the row are checked here exactly as the
 * upload route it stands in for checks them (lib/server/upload-place.ts); then the server fixes the path,
 * the type and the largest size, and the permission is for that one file, for ten minutes.
 *
 * Nothing is recorded here. /api/uploads/finish looks at the stored file before anything may use it, so an
 * upload that is given up leaves no record.
 */
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client"
import { NextResponse } from "next/server"
import { logSafeError } from "@/lib/server/log-safe-error"
import { safeFileName, uploadRoute } from "@/lib/server/upload-place"
import { uploadLimitBytes, uploadMimeType, uploadName, uploadProblem } from "@/lib/upload-rules"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as { to?: unknown; fields?: unknown; name?: unknown; size?: unknown; type?: unknown } | null
    const route = uploadRoute(body?.to, body?.fields)
    if (!route || typeof body?.name !== "string" || typeof body.size !== "number" || !Number.isFinite(body.size)) {
      return NextResponse.json({ error: "Choose the file again." }, { status: 400 })
    }
    const answer = await route()
    if (!answer.ok) return answer.response
    const { folder, kind } = answer.place
    // Logos are small and go elsewhere.
    if (kind === "image") return NextResponse.json({ error: "Choose the file again." }, { status: 400 })

    const file = { name: body.name, size: body.size, type: typeof body.type === "string" ? body.type : "" }
    const problem = uploadProblem(file, kind)
    if (problem) return NextResponse.json({ error: problem }, { status: 400 })

    // The browser has looked at the first bytes (lib/upload-rules.ts, checkUploadFile) and says what the file
    // is. That is the type permitted here, and what /api/uploads/finish holds the file to.
    const contentType = uploadMimeType(file, kind)!
    const pathname = `${folder}/${Date.now()}-${safeFileName(uploadName(file.name, contentType, kind))}`
    const permission = await generateClientTokenFromReadWriteToken({
      pathname,
      maximumSizeInBytes: uploadLimitBytes(kind),
      allowedContentTypes: [contentType],
      validUntil: Date.now() + 10 * 60 * 1000,
      addRandomSuffix: false,
      allowOverwrite: false,
    })
    return NextResponse.json({ pathname, contentType, permission }, { headers: { "Cache-Control": "private, no-store" } })
  } catch (e) {
    console.error("[uploads/permission]", logSafeError(e))
    return NextResponse.json({ error: "Upload failed" }, { status: 500 })
  }
}
