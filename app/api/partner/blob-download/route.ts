import { resolveCallerOrgIds } from "@/lib/entitlements"
import { get } from "@vercel/blob"
import { type NextRequest, NextResponse } from "next/server"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { createClient } from "@/lib/supabase/server"
import { displayFilenameFromBlobUrl } from "@/lib/vercel-blob-url"
import { parseOurBlobUrl } from "@/lib/server/storage-ownership"
import { vendorFileDecision } from "@/lib/server/vendor-file-access"
import { logSafeError } from "@/lib/server/log-safe-error"
import { recordStoredFileOpen } from "@/lib/server/file-opens"

export const dynamic = "force-dynamic"

function safeDispositionFilename(name: string): string {
  const cleaned = name.replace(/[^\w.\- ()[\]]+/g, "_").slice(0, 200)
  return cleaned || "download"
}

/**
 * Stream a stored file to a vendor: one that was shared with its company, or one it uploaded.
 * Query: ?url=<encodeURIComponent(blobUrl)>. The rule is lib/server/vendor-file-access.ts.
 */
export async function GET(request: NextRequest) {
  try {
    const raw = request.nextUrl.searchParams.get("url")
    if (!raw) return NextResponse.json({ error: "Missing url" }, { status: 400 })

    let blobUrl: string
    try {
      blobUrl = decodeURIComponent(raw)
      new URL(blobUrl)
    } catch {
      return NextResponse.json({ error: "Invalid url" }, { status: 400 })
    }

    // Only THIS deployment's store, parsed with no traversal; get() fetches the checked URL.
    const ref = parseOurBlobUrl(blobUrl)
    if (!ref) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }
    blobUrl = ref.target

    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const { data: profile } = await supabase.from("profiles").select("role, active_role").eq("id", user.id).single()
    if (profile?.role !== "partner" && profile?.active_role !== "partner") {
      return NextResponse.json({ error: "Vendor only" }, { status: 403 })
    }

    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json({ error: "Missing Supabase service configuration" }, { status: 500 })
    }
    const service = createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const orgIds = await resolveCallerOrgIds(user.id, supabase)
    const decision = await vendorFileDecision({ session: supabase, service, userId: user.id, orgIds }, ref)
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
    await recordStoredFileOpen(ref, "vendor", { id: user.id, orgIds }, service)

    if (result.statusCode === 304) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: result.blob.etag, "Cache-Control": "private, no-store" },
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
    console.error("[partner/blob-download]", logSafeError(e))
    return NextResponse.json({ error: "Failed to download" }, { status: 500 })
  }
}
