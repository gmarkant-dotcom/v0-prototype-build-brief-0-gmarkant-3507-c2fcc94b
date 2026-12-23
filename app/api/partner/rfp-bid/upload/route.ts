import type { NextRequest } from "next/server"
import { keepUpload } from "@/lib/server/keep-upload"
import { bidUploadPlace } from "@/lib/server/upload-place"

/** An attachment of a signed-in vendor's bid. Who may, and where it goes: lib/server/upload-place.ts. */
export async function POST(request: NextRequest) {
  return keepUpload(request, "/api/partner/rfp-bid/upload", (form) => bidUploadPlace(String(form.get("inboxId") ?? "")))
}
