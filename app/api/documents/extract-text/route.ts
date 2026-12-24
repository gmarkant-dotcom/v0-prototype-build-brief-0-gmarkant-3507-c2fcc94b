import { NextResponse } from "next/server"
import { readFileText } from "@/lib/server/file-text"
import { logSafeError } from "@/lib/server/log-safe-error"
import { briefTextPlace } from "@/lib/server/upload-place"
import { checkUploadFile } from "@/lib/upload-rules"

export const runtime = "nodejs"

/**
 * The text of a brief or a template, for the agency's request forms. The file is read and not kept. One
 * too large for a request goes through app/api/uploads instead and is read there, in the same way.
 */
export async function POST(req: Request) {
  try {
    const answer = await briefTextPlace()
    if (!answer.ok) return answer.response

    const file = (await req.formData()).get("file")
    if (!(file instanceof File)) return NextResponse.json({ error: "No file provided" }, { status: 400 })
    const checked = await checkUploadFile(file, answer.place.kind)
    if (!checked.ok) return NextResponse.json({ error: checked.message }, { status: 400 })

    const read = await readFileText(Buffer.from(await file.arrayBuffer()), checked.name)
    return read.ok
      ? NextResponse.json({ text: read.text, fileName: file.name, warning: read.warning })
      : NextResponse.json({ error: read.error }, { status: 422 })
  } catch (error) {
    console.error("[documents/extract-text]", logSafeError(error))
    return NextResponse.json({ error: "Failed to extract text from document" }, { status: 500 })
  }
}
