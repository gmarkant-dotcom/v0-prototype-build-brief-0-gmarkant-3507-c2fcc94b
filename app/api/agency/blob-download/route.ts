import { resolveCallerOrgIds } from "@/lib/entitlements"
import { get } from "@vercel/blob"
import { type NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { agencyGateResponse } from "@/lib/api-auth"
import { agencyFileDecision } from "@/lib/server/agency-file-access"
import { parseOurBlobUrl } from "@/lib/server/storage-ownership"
import { logSafeError } from "@/lib/server/log-safe-error"
import { recordStoredFileOpen } from "@/lib/server/file-opens"
import { displayFilenameFromBlobUrl } from "@/lib/vercel-blob-url"

export const dynamic = "force-dynamic"

function safeDispositionFilename(name: string): string {
  const cleaned = name.replace(/[^\w.\- ()[\]]+/g, "_").slice(0, 200)
  return cleaned || "download"
}

/**
 * Stream a stored file to an agency: an attachment of a bid it received, or a document of its project.
 * Query: ?url=<encodeURIComponent(blobUrl)>. The rule is lib/server/agency-file-access.ts.
 */
export async function GET(request: NextRequest) {
  try {
    const raw = request.nextUrl.searchParams.get("url")
    if (!raw) {
      return NextResponse.json({ error: "Missing url" }, { status: 400 })
    }

    let blobUrl: string
    try {
      blobUrl = decodeURIComponent(raw)
      new URL(blobUrl)
    } catch {
      return NextResponse.json({ error: "Invalid url" }, { status: 400 })
    }

    // Only THIS deployment's store, parsed with no traversal. get() below sends the app token to
    // any *.blob.vercel-storage.com host, and fetches the canonical URL that was checked, never
    // the raw query value.
    const ref = parseOurBlobUrl(blobUrl)
    if (!ref) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }
    blobUrl = ref.target

    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // G1: the active organization must be a paid lead agency. No role column is read.
    const refused = await agencyGateResponse(user.id, supabase)
    if (refused) return refused

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const orgIds = await resolveCallerOrgIds(user.id, supabase)
    const decision = await agencyFileDecision({ session: supabase, orgIds }, ref)
    if (decision === "unknown_kind") {
      return NextResponse.json({ error: "Unrecognized blob path" }, { status: 400 })
    }
    // 404, not 403, so the answer says nothing about what exists.
    if (decision !== "allowed") {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const result = await get(blobUrl, {
      access: "private",
      ifNoneMatch: request.headers.get("if-none-match") ?? undefined,
    })

    if (!result) {
      return NextResponse.json({ error: "Blob not found" }, { status: 404 })
    }
    await recordStoredFileOpen(ref, "agency", { id: user.id, orgIds })

    if (result.statusCode === 304) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: result.blob.etag,
          "Cache-Control": "private, no-store",
        },
      })
    }

    const filename = safeDispositionFilename(displayFilenameFromBlobUrl(blobUrl))

    return new NextResponse(result.stream, {
      headers: {
        "Content-Type": result.blob.contentType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${filename}"`,
        ETag: result.blob.etag,
        "Cache-Control": "private, no-store",
      },
    })
  } catch (e) {
    // A guest's file address contains the guest link's token.
    console.error("[agency/blob-download]", logSafeError(e))
    return NextResponse.json({ error: "Failed to download" }, { status: 500 })
  }
}
