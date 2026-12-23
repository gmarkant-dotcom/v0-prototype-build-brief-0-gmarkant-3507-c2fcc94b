import type { NextRequest } from "next/server"
import { keepUpload } from "@/lib/server/keep-upload"
import { guestUploadPlace } from "@/lib/server/upload-place"

export const dynamic = "force-dynamic"

/** An attachment of a guest's bid. Who may, and where it goes: lib/server/upload-place.ts. */
export async function POST(request: NextRequest) {
  return keepUpload(request, "/api/rfp/guest/upload", (form) => guestUploadPlace(String(form.get("token") ?? "")))
}
