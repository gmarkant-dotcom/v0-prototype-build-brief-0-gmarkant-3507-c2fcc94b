import { put } from "@vercel/blob"
import { type NextRequest, NextResponse } from "next/server"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { logSafeError } from "@/lib/server/log-safe-error"
import { uploadProblem } from "@/lib/upload-rules"

export const dynamic = "force-dynamic"

/** Strips path separators so a guest-supplied filename can't escape the token's blob prefix. */
function sanitizeFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() || "file"
  return base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-180) || "file"
}

export async function POST(request: NextRequest) {
  const route = "/api/rfp/guest/upload"
  try {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json({ error: "Missing Supabase service configuration" }, { status: 500 })
    }
    // Service role required: guest uploader has no authenticated session to satisfy RLS.
    const serviceSupabase = createServiceClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    )

    const formData = await request.formData()
    const file = formData.get("file") as File | null
    const token = (formData.get("token") as string | null)?.trim() || ""

    if (!token) {
      return NextResponse.json({ error: "Missing token" }, { status: 400 })
    }
    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 })
    }

    const { data: tokenRow, error: tokenErr } = await serviceSupabase
      .from("rfp_magic_tokens")
      .select("expires_at")
      .eq("token", token)
      .maybeSingle()

    if (tokenErr) {
      console.error("[api] failure", { route, method: "POST", code: 500, message: tokenErr.message })
      return NextResponse.json({ error: "Failed to validate token" }, { status: 500 })
    }
    if (!tokenRow || new Date(tokenRow.expires_at as string).getTime() <= Date.now()) {
      return NextResponse.json({ error: "Invalid or expired invitation link" }, { status: 400 })
    }

    const problem = uploadProblem(file, "document")
    if (problem) {
      return NextResponse.json({ error: problem }, { status: 400 })
    }

    // Numbered, so a second file with the same name does not collide with the first.
    const filename = `${Date.now()}-${sanitizeFilename(file.name)}`
    const blob = await put(`rfp-guest-uploads/${token}/${filename}`, file, { access: "private" })

    // The stored path contains the link's token, so it is not logged.
    console.log("[api] success", { route, method: "POST", size: file.size })
    return NextResponse.json({ url: blob.url, filename: file.name, size: file.size })
  } catch (error) {
    console.error("[api] failure", { route, method: "POST", code: 500, ...logSafeError(error) })
    // A fixed message: the storage error is logged above and is not for an unauthenticated caller.
    return NextResponse.json({ error: "Upload failed" }, { status: 500 })
  }
}
