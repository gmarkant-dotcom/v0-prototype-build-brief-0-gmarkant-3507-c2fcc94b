/**
 * The server looks at a file that went straight to storage, before anything may use it. The caller is
 * checked again and must own the folder the file is in; then the size, the type and the first bytes of the
 * stored file are read. One that is not what was allowed is deleted. The answer is the same as the upload
 * route it stands in for gives, so a screen cannot tell the two apart.
 */
import { BlobNotFoundError, del, get, head } from "@vercel/blob"
import { NextResponse } from "next/server"
import { looksLike } from "@/lib/file-signature"
import { readFileText } from "@/lib/server/file-text"
import { logSafeError } from "@/lib/server/log-safe-error"
import { parseStoredBlobRef } from "@/lib/server/storage-ownership"
import { uploadRoute } from "@/lib/server/upload-place"
import { isUploadType, uploadLimitBytes } from "@/lib/upload-rules"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as { to?: unknown; fields?: unknown; name?: unknown; pathname?: unknown } | null
    const route = uploadRoute(body?.to, body?.fields)
    const ref = parseStoredBlobRef(body?.pathname, "pathname")
    if (!route || !ref) return NextResponse.json({ error: "Choose the file again." }, { status: 400 })
    const answer = await route()
    if (!answer.ok) return answer.response
    const { folder, kind, readOnly } = answer.place
    const name = ref.segments.at(-1)!
    if (ref.segments.slice(0, -1).join("/") !== folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    let stored: Awaited<ReturnType<typeof head>>
    try {
      stored = await head(ref.target)
    } catch (e) {
      if (!(e instanceof BlobNotFoundError)) throw e
      return NextResponse.json({ error: "The file did not arrive. Choose it again." }, { status: 400 })
    }
    // Storage takes only the one type the permission was for, so this is what was permitted.
    const type = stored.contentType
    const content = await get(ref.target, { access: "private" })
    const first = await firstBytes(content?.stream ?? null)
    if (!isUploadType(type, kind) || stored.size === 0 || stored.size > uploadLimitBytes(kind) || !looksLike(first, type)) {
      await del(ref.target)
      return NextResponse.json({ error: "This file is not what its name says it is, so it was not kept. Check that it opens on your device, then choose it again." }, { status: 400 })
    }

    const shownName = typeof body?.name === "string" && body.name.trim() ? body.name.trim().slice(0, 200) : name.replace(/^\d+-/, "")
    if (readOnly) {
      const whole = await get(ref.target, { access: "private" })
      const buffer = Buffer.from(await new Response(whole?.stream ?? null).arrayBuffer())
      await del(ref.target)
      const read = await readFileText(buffer, name)
      return read.ok
        ? NextResponse.json({ text: read.text, fileName: shownName, warning: read.warning })
        : NextResponse.json({ error: read.error }, { status: 422 })
    }
    return NextResponse.json({ url: stored.url, pathname: stored.pathname, filename: shownName, size: stored.size, contentType: type })
  } catch (e) {
    console.error("[uploads/finish]", logSafeError(e))
    return NextResponse.json({ error: "Upload failed" }, { status: 500 })
  }
}

/** The first kilobyte, without fetching the rest. */
async function firstBytes(stream: ReadableStream<Uint8Array> | null): Promise<Uint8Array> {
  if (!stream) return new Uint8Array()
  const reader = stream.getReader()
  let bytes = new Uint8Array()
  while (bytes.length < 1024) {
    const { done, value } = await reader.read()
    if (done) break
    const next = new Uint8Array(bytes.length + value.length)
    next.set(bytes)
    next.set(value, bytes.length)
    bytes = next
  }
  await reader.cancel().catch(() => undefined)
  return bytes
}
