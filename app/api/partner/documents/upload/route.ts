import type { NextRequest } from "next/server"
import { keepUpload } from "@/lib/server/keep-upload"
import { vendorDocumentPlace } from "@/lib/server/upload-place"

/** A vendor's own paper, such as its certificate of insurance. See lib/server/upload-place.ts. */
export async function POST(request: NextRequest) {
  return keepUpload(request, "/api/partner/documents/upload", (form) => vendorDocumentPlace(String(form.get("docId") ?? "")))
}
