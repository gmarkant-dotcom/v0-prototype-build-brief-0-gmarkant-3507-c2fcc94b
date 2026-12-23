/**
 * WHAT A FILE MAY BE, SAID AND CHECKED IN ONE PLACE. Every screen that takes a file reads its limit, its
 * list of types and its words from here, checks the file before sending it, and every upload route checks
 * the same rule again. No screen types a size of its own.
 *
 * The limit is real: a request to the server may carry at most 4.5 MB, and the file shares that with the
 * rest of the form, so 4 MB is what can always arrive. A larger file never reaches our code at all.
 *
 * Tests: lib/upload-rules.test.ts.
 */
export const MAX_UPLOAD_MB = 4
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
export const UPLOAD_LIMIT_TEXT = `${MAX_UPLOAD_MB} MB`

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

/** For the `accept` attribute of a file field. */
export function uploadAccept(kind: UploadKind): string {
  return Object.keys(RULES[kind].types).join(",")
}

/** The line under a file field: "PDF, ... Up to 4 MB." */
export function uploadHint(kind: UploadKind): string {
  return `${RULES[kind].words}. Up to ${UPLOAD_LIMIT_TEXT}.`
}

/** The type we store and serve, from the browser's word or else the name's ending. Null: not a type we take. */
export function uploadMimeType(file: { name: string; type?: string }, kind: UploadKind): string | null {
  const { types } = RULES[kind]
  if (file.type && Object.values(types).includes(file.type)) return file.type
  const ending = /\.[a-z0-9]+$/.exec(file.name.toLowerCase())?.[0]
  return (ending && types[ending]) || null
}

export function sizeText(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Why this file cannot be sent, in words for the person who chose it. Null: it can. */
export function uploadProblem(file: { name: string; size: number; type?: string }, kind: UploadKind): string | null {
  if (file.size === 0) return `"${file.name}" is empty. Check that it opens on your device, then choose it again.`
  if (!uploadMimeType(file, kind)) return `"${file.name}" is not a type we can take. Use ${RULES[kind].words}.`
  if (file.size > MAX_UPLOAD_BYTES) return tooLarge(file.name, file.size)
  return null
}

function tooLarge(name: string, size: number): string {
  return `"${name}" is ${sizeText(size)}. The limit is ${UPLOAD_LIMIT_TEXT}. Make it smaller, or put it online and add a link to it.`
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
  const form = new FormData()
  form.append("file", file)
  for (const [key, value] of Object.entries(fields)) form.append(key, value)

  let res: Response
  try {
    res = await fetch(url, { method: "POST", body: form, credentials: "same-origin" })
  } catch {
    return { ok: false, message: `The connection was lost, so "${file.name}" was not sent. Check your internet connection and try again.` }
  }
  const data = await res.json().catch(() => null)
  if (res.ok && data) return { ok: true, data: data as T }
  if (res.status === 413) return { ok: false, message: tooLarge(file.name, file.size) }
  if (res.status === 401) return { ok: false, message: "You have been signed out. Sign in again, then choose the file again." }
  const said = res.status < 500 && typeof data?.error === "string" ? data.error : null
  return { ok: false, message: said ?? `Something went wrong on our side and "${file.name}" was not saved. Try again in a moment.` }
}
