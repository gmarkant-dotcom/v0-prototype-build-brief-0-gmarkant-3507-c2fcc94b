/**
 * WHAT A FILE MAY BE, SAID AND CHECKED IN ONE PLACE. Every screen that takes a file reads its limit, its
 * list of types and its words from here, checks the file before sending it, and every upload route checks
 * the same rule again. No screen types a size of its own.
 *
 * Two sizes. A request to the server may carry at most 4.5 MB, and the file shares that with the rest of the
 * form, so 4 MB is what can always arrive that way. A larger file goes straight to storage, with a permission
 * for that one file (app/api/uploads), up to 25 MB. sendUpload() chooses; no screen needs to know.
 *
 * Tests: lib/upload-rules.test.ts.
 */
const MB = 1024 * 1024
/** The largest file a request to the server can carry. */
export const MAX_REQUEST_FILE_BYTES = 4 * MB
/** The largest file that may be stored. */
const MAX_STORED_FILE_BYTES = 25 * MB

const IMAGES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif" }

export type UploadKind = "document" | "image" | "text"

const RULES: Record<UploadKind, { types: Record<string, string>; words: string }> = {
  /** Anything kept and opened again: bid attachments, library and onboarding documents. */
  document: {
    types: {
      ".pdf": "application/pdf",
      ".doc": "application/msword",
      ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ...IMAGES,
    },
    words: "PDF, Word, PowerPoint (.pptx) or an image (JPEG, PNG, WebP, GIF)",
  },
  /** Logos. */
  image: { types: IMAGES, words: "JPEG, PNG, WebP or GIF" },
  /** Files whose text is read into a form. Only these can be read. */
  text: {
    types: {
      ".pdf": "application/pdf",
      ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ".txt": "text/plain",
      ".md": "text/markdown",
      ".csv": "text/csv",
    },
    words: "PDF, Word (.docx) or plain text",
  },
}

export function uploadLimitBytes(kind: UploadKind): number {
  return kind === "image" ? MAX_REQUEST_FILE_BYTES : MAX_STORED_FILE_BYTES
}

export function uploadLimitText(kind: UploadKind): string {
  return `${uploadLimitBytes(kind) / MB} MB`
}

/** For the `accept` attribute of a file field. */
export function uploadAccept(kind: UploadKind): string {
  return Object.keys(RULES[kind].types).join(",")
}

/** The line under a file field: "PDF, ... Up to 25 MB." */
export function uploadHint(kind: UploadKind): string {
  return `${RULES[kind].words}. Up to ${uploadLimitText(kind)}.`
}

/** The type we store and serve, from the browser's word or else the name's ending. Null: not a type we take. */
export function uploadMimeType(file: { name: string; type?: string }, kind: UploadKind): string | null {
  const { types } = RULES[kind]
  if (file.type && Object.values(types).includes(file.type)) return file.type
  const ending = /\.[a-z0-9]+$/.exec(file.name.toLowerCase())?.[0]
  return (ending && types[ending]) || null
}

export function sizeText(bytes: number): string {
  return `${(bytes / MB).toFixed(1)} MB`
}

/** Why this file cannot be sent, in words for the person who chose it. Null: it can. */
export function uploadProblem(file: { name: string; size: number; type?: string }, kind: UploadKind): string | null {
  if (file.size === 0) return `"${file.name}" is empty. Check that it opens on your device, then choose it again.`
  if (!uploadMimeType(file, kind)) return `"${file.name}" is not a type we can take. Use ${RULES[kind].words}.`
  if (file.size > uploadLimitBytes(kind)) return tooLarge(file.name, file.size, uploadLimitText(kind))
  return null
}

function tooLarge(name: string, size: number, limit: string): string {
  return `"${name}" is ${sizeText(size)}. The limit is ${limit}. Make it smaller, or put it online and add a link to it.`
}

export type UploadAnswer<T> = { ok: true; data: T } | { ok: false; message: string }

/**
 * Checks a file and sends it, and answers in words a person can act on, whatever went wrong. Nothing is
 * kept when it answers `ok: false`, and the messages say so where it is not obvious.
 */
export async function sendUpload<T = Record<string, unknown>>(
  url: string,
  file: File,
  kind: UploadKind,
  fields: Record<string, string> = {}
): Promise<UploadAnswer<T>> {
  const problem = uploadProblem(file, kind)
  if (problem) return { ok: false, message: problem }
  if (file.size > MAX_REQUEST_FILE_BYTES) return sendStraightToStorage<T>(url, file, fields)
  const form = new FormData()
  form.append("file", file)
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  return ask<T>(url, form, file)
}

const lost = (name: string) =>
  `The connection was lost, so "${name}" was not sent. Check your internet connection and try again.`

/** Asks permission for this one file, sends it to storage, and has the server look at what arrived. */
async function sendStraightToStorage<T>(url: string, file: File, fields: Record<string, string>): Promise<UploadAnswer<T>> {
  const allowed = await ask<{ pathname: string; contentType: string; permission: string }>(
    "/api/uploads/permission",
    JSON.stringify({ to: url, fields, name: file.name, size: file.size, type: file.type }),
    file
  )
  if (!allowed.ok) return allowed
  const { pathname, contentType, permission } = allowed.data
  try {
    const { put } = await import("@vercel/blob/client")
    await put(pathname, file, { access: "private", token: permission, contentType })
  } catch {
    return { ok: false, message: lost(file.name) }
  }
  return ask<T>("/api/uploads/finish", JSON.stringify({ to: url, fields, name: file.name, pathname }), file)
}

async function ask<T>(url: string, body: FormData | string, file: File): Promise<UploadAnswer<T>> {
  let res: Response
  try {
    const headers = typeof body === "string" ? { "Content-Type": "application/json" } : undefined
    res = await fetch(url, { method: "POST", body, headers, credentials: "same-origin" })
  } catch {
    return { ok: false, message: lost(file.name) }
  }
  const data = await res.json().catch(() => null)
  if (res.ok && data) return { ok: true, data: data as T }
  if (res.status === 413) return { ok: false, message: tooLarge(file.name, file.size, "4 MB") }
  if (res.status === 401) return { ok: false, message: "You have been signed out. Sign in again, then choose the file again." }
  const said = res.status < 500 && typeof data?.error === "string" ? data.error : null
  return { ok: false, message: said ?? `Something went wrong on our side and "${file.name}" was not saved. Try again in a moment.` }
}
