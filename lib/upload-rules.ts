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
import { looksLike } from "./file-signature"

const MB = 1024 * 1024
/** The largest file a request to the server can carry. */
export const MAX_REQUEST_FILE_BYTES = 4 * MB
/** The largest file that may be stored. */
const MAX_STORED_FILE_BYTES = 25 * MB

const IMAGES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif" }

export type UploadKind = "document" | "image" | "text" | "invoice"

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
  /** A vendor's invoice. The database holds it to these types and to 4 MB (migration 129). */
  invoice: { types: { ".pdf": "application/pdf", ...IMAGES }, words: "PDF or an image (JPEG, PNG, WebP, GIF)" },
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
  return kind === "image" || kind === "invoice" ? MAX_REQUEST_FILE_BYTES : MAX_STORED_FILE_BYTES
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

/** What the file claims to be: the browser's word, or else the name's ending. Null: not a type we take. */
export function uploadMimeType(file: { name: string; type?: string }, kind: UploadKind): string | null {
  const { types } = RULES[kind]
  if (file.type && Object.values(types).includes(file.type)) return file.type
  const ending = /\.[a-z0-9]+$/.exec(file.name.toLowerCase())?.[0]
  return (ending && types[ending]) || null
}

/** The types a file shows by its first bytes alone. Word and PowerPoint share theirs, and text has none. */
const SHOWS_ITSELF = ["application/pdf", ...new Set(Object.values(IMAGES))]

/**
 * What the file IS, from its first kilobyte: what it claims to be if that fits, or else what it shows itself
 * to be, so a photograph called .png and a PDF with no ending are taken for what they are. Null: neither.
 */
export function uploadTypeOf(file: { name: string; type?: string }, first: Uint8Array, kind: UploadKind): string | null {
  const claims = [uploadMimeType(file, kind), uploadMimeType({ name: file.name }, kind)].filter((t): t is string => t !== null)
  const isText = (t: string) => t.startsWith("text/")
  // Text last: almost anything passes for text.
  const order = [...claims.filter((t) => !isText(t)), ...SHOWS_ITSELF.filter((t) => isUploadType(t, kind)), ...claims.filter(isText)]
  return order.find((t) => looksLike(first, t)) ?? null
}

export function isUploadType(type: string, kind: UploadKind): boolean {
  return Object.values(RULES[kind].types).includes(type)
}

/** The name with an ending that fits the type, because the name decides how a stored file opens later. */
export function uploadName(name: string, type: string, kind: UploadKind): string {
  const { types } = RULES[kind]
  if (uploadMimeType({ name }, kind) === type) return name
  return name + (Object.keys(types).find((e) => types[e] === type) ?? "")
}

/** The whole check of a file in hand: in the browser before it is sent, and on the server when it arrives. */
export async function checkUploadFile(file: File, kind: UploadKind): Promise<{ ok: true; type: string; name: string } | { ok: false; message: string }> {
  const refuse = (message: string) => ({ ok: false as const, message })
  let first: Uint8Array
  try {
    first = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  } catch {
    return refuse(`"${file.name}" could not be opened. It may have been moved or changed. Choose it again.`)
  }
  const type = uploadTypeOf(file, first, kind)
  const problem = uploadProblem(type ? { name: file.name, size: file.size, type } : file, kind)
  if (problem) return refuse(problem)
  if (!type) return refuse(`"${file.name}" is not what its name says it is. Check that it opens on your device, then save it again as ${RULES[kind].words}.`)
  return { ok: true, type, name: uploadName(file.name, type, kind) }
}

export function sizeText(bytes: number): string {
  return `${(bytes / MB).toFixed(1)} MB`
}

/** Why this file cannot be sent, in words for the person who chose it. Null: it can. */
export function uploadProblem(file: { name: string; size: number; type?: string }, kind: UploadKind): string | null {
  if (file.size === 0) return `"${file.name}" is empty. Check that it opens on your device, then choose it again.`
  if (!uploadMimeType(file, kind)) return `"${file.name}" is not a type we can take. Use ${RULES[kind].words}.`
  if (file.size > uploadLimitBytes(kind)) return tooLarge(file.name, file.size, uploadLimitText(kind), kind)
  return null
}

function tooLarge(name: string, size: number, limit: string, kind?: UploadKind): string {
  // An invoice is the file itself: its form has no place for a link.
  const otherwise = kind === "invoice" ? "Save it as a smaller PDF, then choose it again." : "Make it smaller, or put it online and add a link to it."
  return `"${name}" is ${sizeText(size)}. The limit is ${limit}. ${otherwise}`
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
  const checked = await checkUploadFile(file, kind)
  if (!checked.ok) return checked
  if (file.size > MAX_REQUEST_FILE_BYTES) return sendStraightToStorage<T>(url, file, checked.type, fields)
  const form = new FormData()
  form.append("file", file)
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  return ask<T>(url, form, file)
}

const lost = (name: string) =>
  `The connection was lost, so "${name}" was not sent. Check your internet connection and try again.`

/** Asks permission for this one file, sends it to storage, and has the server look at what arrived. */
async function sendStraightToStorage<T>(url: string, file: File, type: string, fields: Record<string, string>): Promise<UploadAnswer<T>> {
  const allowed = await ask<{ pathname: string; contentType: string; permission: string }>(
    "/api/uploads/permission",
    JSON.stringify({ to: url, fields, name: file.name, size: file.size, type }),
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
