/** Takes a file sent in the request itself (4 MB at most) and stores it where upload-place.ts says. */
import { put } from "@vercel/blob"
import { NextResponse } from "next/server"
import { logSafeError } from "@/lib/server/log-safe-error"
import { createClient } from "@/lib/supabase/server"
import { safeFileName, type UploadPlaceAnswer } from "@/lib/server/upload-place"
import { checkUploadFile } from "@/lib/upload-rules"

export async function keepUpload(request: Request, route: string, where: (form: FormData) => Promise<UploadPlaceAnswer>) {
  try {
    const form = await request.formData()
    const answer = await where(form)
    if (!answer.ok) return answer.response
    const { folder, kind } = answer.place
    const file = form.get("file")
    if (!(file instanceof File)) return NextResponse.json({ error: "No file provided" }, { status: 400 })
    const checked = await checkUploadFile(file, kind)
    if (!checked.ok) return NextResponse.json({ error: checked.message }, { status: 400 })
    const contentType = checked.type

    if (kind === "image") return keepLogo(file, folder, checked)
    const blob = await put(`${folder}/${Date.now()}-${safeFileName(checked.name)}`, file, { access: "private", contentType })
    // The path is not logged: a guest's contains the token of their link.
    console.log("[api] success", { route, method: "POST", size: file.size })
    return NextResponse.json({ url: blob.url, pathname: blob.pathname, filename: file.name, size: file.size, contentType })
  } catch (error) {
    console.error("[api] failure", { route, method: "POST", code: 500, ...logSafeError(error) })
    // A fixed message: the reason is in the log and is not for the person uploading.
    return NextResponse.json({ error: "Upload failed" }, { status: 500 })
  }
}

/** Logos are shown to people without an account, so they go to the public image bucket. */
async function keepLogo(file: File, folder: string, { type: contentType, name }: { type: string; name: string }) {
  const supabase = await createClient()
  const pathname = `${folder}/${Date.now()}${/\.[a-z0-9]+$/.exec(name.toLowerCase())?.[0] ?? ".jpg"}`
  const bucket = supabase.storage.from("avatars")
  const { error } = await bucket.upload(pathname, file, { upsert: true, contentType })
  if (error) throw error
  return NextResponse.json({ url: bucket.getPublicUrl(pathname).data.publicUrl, pathname, filename: file.name, size: file.size, contentType })
}
