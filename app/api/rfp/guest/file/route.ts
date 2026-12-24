import { get } from "@vercel/blob"
import { type NextRequest, NextResponse } from "next/server"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { displayFilenameFromBlobUrl } from "@/lib/vercel-blob-url"
import { resolveOrgMemberUserIds } from "@/lib/notifications"
import { guestMayOpen, type GuestLinkRow } from "@/lib/server/guest-file-access"
import { parseOurBlobUrl } from "@/lib/server/storage-ownership"
import { logSafeError } from "@/lib/server/log-safe-error"
import { recordFileOpen } from "@/lib/server/file-opens"

export const dynamic = "force-dynamic"

function safeDispositionFilename(name: string): string {
  const cleaned = name.replace(/[^\w.\- ()[\]]+/g, "_").slice(0, 200)
  return cleaned || "download"
}

export async function GET(request: NextRequest) {
  const route = "/api/rfp/guest/file"
  try {
    const token = (request.nextUrl.searchParams.get("token") || "").trim()
    const raw = request.nextUrl.searchParams.get("url")
    if (!token) return NextResponse.json({ error: "Missing token" }, { status: 400 })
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

    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json({ error: "Missing Supabase service configuration" }, { status: 500 })
    }
    const serviceSupabase = createServiceClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    )

    const { data: tokenRow, error: tokenErr } = await serviceSupabase
      .from("rfp_magic_tokens")
      .select("token, expires_at, org_id, project_id, reference_materials")
      .eq("token", token)
      .maybeSingle()

    if (tokenErr) {
      console.error("[api] failure", { route, method: "GET", code: 500, message: tokenErr.message })
      return NextResponse.json({ error: "Failed to validate token" }, { status: 500 })
    }
    if (!tokenRow || new Date(tokenRow.expires_at as string).getTime() <= Date.now()) {
      return NextResponse.json({ error: "Invalid or expired invitation link" }, { status: 400 })
    }

    // Uploaded through this link, or attached to this request by the agency that sent it.
    const mayOpen = await guestMayOpen(tokenRow as GuestLinkRow, ref, (orgId) => resolveOrgMemberUserIds(serviceSupabase, orgId))
    if (!mayOpen) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const result = await get(blobUrl, {
      access: ref.access ?? "private",
      ifNoneMatch: request.headers.get("if-none-match") ?? undefined,
    })
    if (!result) {
      return NextResponse.json({ error: "File not found" }, { status: 404 })
    }
    // A guest has no account, so nobody is named.
    await recordFileOpen({
      kind: ref.segments[0] === "rfp-guest-uploads" ? "guest_bid_attachment" : "reference_material",
      orgId: tokenRow.org_id as string | null, projectId: tokenRow.project_id as string | null, fileName: displayFilenameFromBlobUrl(blobUrl),
      personId: null, personOrgIds: [], action: "downloaded",
    }, serviceSupabase)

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
    console.error("[rfp/guest/file]", logSafeError(e))
    return NextResponse.json({ error: "Failed to download" }, { status: 500 })
  }
}
