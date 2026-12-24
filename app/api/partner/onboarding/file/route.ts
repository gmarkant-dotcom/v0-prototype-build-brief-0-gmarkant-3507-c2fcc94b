import { resolveCallerOrgIds, callerOwnsOrg } from "@/lib/entitlements"
import { get } from "@vercel/blob"
import { type NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { displayFilenameFromBlobUrl, ourBlobStoreAccess } from "@/lib/vercel-blob-url"
import { resolveOrgMemberUserIds } from "@/lib/notifications"
import { recordFileOpen } from "@/lib/server/file-opens"
import {
  blobWithinScope,
  onboardingDocumentLegacyUploader,
  onboardingDocumentOrgScoped,
} from "@/lib/server/storage-ownership"

export const dynamic = "force-dynamic"

function safeDispositionFilename(name: string): string {
  const cleaned = name.replace(/[^\w.\- ()[\]]+/g, "_").slice(0, 200)
  return cleaned || "download"
}

/**
 * Partner download for a row in onboarding_package_documents they can access.
 * Query: documentId=<uuid>
 */
export async function GET(request: NextRequest) {
  try {
    const documentId = request.nextUrl.searchParams.get("documentId")
    if (!documentId) {
      return NextResponse.json({ error: "documentId required" }, { status: 400 })
    }

    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const { data: profile } = await supabase.from("profiles").select("role, active_role").eq("id", user.id).single()
    if (profile?.role !== "partner" && profile?.active_role !== "partner") {
      return NextResponse.json({ error: "Vendor only" }, { status: 403 })
    }

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const { data: docRow, error: docErr } = await supabase
      .from("onboarding_package_documents")
      .select("id, label, url, package_id")
      .eq("id", documentId)
      .single()

    if (docErr || !docRow) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const { data: pkg } = await supabase
      .from("onboarding_packages")
      .select("partnership_id")
      .eq("id", docRow.package_id as string)
      .single()

    if (!pkg) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const { data: ship } = await supabase
      .from("partnerships")
      .select("vendor_org_id, lead_org_id")
      .eq("id", pkg.partnership_id as string)
      .single()

    if (!ship || !callerOwnsOrg(callerOrgIds, ship.vendor_org_id)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const url = docRow.url as string
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return NextResponse.json({ error: "Invalid stored url" }, { status: 400 })
    }

    // Anything outside THIS deployment's store is an external link the agency attached. It is
    // redirected to, never fetched with the app's token.
    if (!ourBlobStoreAccess(url)) {
      return NextResponse.redirect(url)
    }

    // Ruling 10: the checks above prove the vendor may see this ROW. The file must also belong
    // to the partnership's lead agency, or an agency could attach another tenant's private file
    // and have the server read it for its vendor.
    //   - Organization-prefixed (`{agency-library|reference-materials}/org/{orgId}/...`): the
    //     path's org must be the lead organization.
    //   - Legacy shapes with no org (agency onboarding uploads, older library files): the
    //     uploader the path names must be a member of the lead organization. That roster read
    //     needs the service role (org_members is not readable across organizations), which
    //     resolveOrgMemberUserIds uses; without it the check fails closed.
    // Anything else, including every vendor-side folder, is a 404.
    let file = onboardingDocumentOrgScoped(url, ship.lead_org_id)
    if (!file) {
      const legacy = onboardingDocumentLegacyUploader(url)
      if (legacy) {
        const members = await resolveOrgMemberUserIds(supabase, ship.lead_org_id as string)
        if (members.includes(legacy.uploaderId)) {
          file = blobWithinScope(url, { prefixes: [], grandfatheredPathname: legacy.pathname, accept: "url" })
        }
      }
    }
    if (!file) {
      console.error("[partner/onboarding/file] blob outside the lead organization", { documentId, userId: user.id })
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const result = await get(file.target, {
      access: file.access ?? "private",
      ifNoneMatch: request.headers.get("if-none-match") ?? undefined,
    })
    if (!result) {
      return NextResponse.json({ error: "File not found" }, { status: 404 })
    }
    await recordFileOpen({
      kind: "onboarding_document", orgId: ship.lead_org_id as string, fileId: documentId, fileName: (docRow.label as string) || displayFilenameFromBlobUrl(url),
      personId: user.id, personOrgIds: [ship.vendor_org_id as string], action: "downloaded",
    })
    if (result.statusCode === 304) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: result.blob.etag, "Cache-Control": "private, no-store" },
      })
    }

    const filename =
      safeDispositionFilename((docRow.label as string) || displayFilenameFromBlobUrl(url) || "document")

    return new NextResponse(result.stream as unknown as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": result.blob?.contentType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${filename}"`,
        ETag: result.blob.etag,
        "Cache-Control": "private, no-store",
      },
    })
  } catch (e) {
    console.error("[partner/onboarding/file]", e)
    return NextResponse.json({ error: "Failed" }, { status: 500 })
  }
}
