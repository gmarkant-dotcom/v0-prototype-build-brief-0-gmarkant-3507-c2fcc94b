import type { NextRequest } from "next/server"
import { keepUpload } from "@/lib/server/keep-upload"
import { generalUploadPlace } from "@/lib/server/upload-place"

/** Logos, library files, reference materials and onboarding documents. See lib/server/upload-place.ts. */
export async function POST(request: NextRequest) {
  return keepUpload(request, "/api/upload", (form) => generalUploadPlace(String(form.get("folder") || "documents")))
}
