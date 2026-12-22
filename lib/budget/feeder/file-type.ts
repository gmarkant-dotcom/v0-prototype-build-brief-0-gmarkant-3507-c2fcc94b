import { EXTENSION_FOR, MAX_PDF_PAGES, MAX_UPLOAD_BYTES, type FeederContentType } from "./constants"

/**
 * THE UPLOAD ALLOW-LIST, CHECKED BY CONTENT AND BY EXTENSION. A file is accepted only when its
 * leading bytes are one of the allowed types AND its name ends in an extension of that same type.
 * The browser's declared type is not trusted and not used. HEIC is not accepted: the model does not
 * read it (convert to JPEG first).
 */

const EXTENSIONS: Record<string, FeederContentType> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
}

const startsWith = (bytes: Uint8Array, sig: number[], offset = 0) =>
  bytes.length >= offset + sig.length && sig.every((b, i) => bytes[offset + i] === b)

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0))

/** The content type the bytes ARE, or null. */
export function sniffContentType(bytes: Uint8Array): FeederContentType | null {
  if (startsWith(bytes, ascii("%PDF-"))) return "application/pdf"
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg"
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png"
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "image/webp"
  if (startsWith(bytes, ascii("GIF87a")) || startsWith(bytes, ascii("GIF89a"))) return "image/gif"
  return null
}

export function extensionOf(fileName: string): string | null {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(fileName.trim())
  return m ? m[1].toLowerCase() : null
}

export type UploadCheck =
  | { ok: true; contentType: FeederContentType; extension: string; fileName: string }
  | { ok: false; code: "empty" | "too_large" | "bad_name" | "bad_type" | "type_mismatch"; message: string }

export const UPLOAD_TYPES_TEXT = "PDF, JPEG, PNG, WebP or GIF"

/**
 * A display file name: no path, no control characters, no angle brackets, at most 200 characters.
 * Only ever shown as text.
 */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ""
  return base.replace(/[\u0000-\u001f\u007f<>"]/g, "").replace(/\s+/g, " ").trim().slice(0, 200)
}

export function checkUpload(input: { fileName: string; size: number; bytes: Uint8Array }): UploadCheck {
  if (input.size <= 0 || input.bytes.length === 0) return { ok: false, code: "empty", message: "The file is empty." }
  if (input.size > MAX_UPLOAD_BYTES || input.bytes.length > MAX_UPLOAD_BYTES) {
    return { ok: false, code: "too_large", message: `The file is larger than ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.` }
  }
  const fileName = cleanFileName(input.fileName)
  const ext = extensionOf(fileName)
  if (!fileName || !ext) return { ok: false, code: "bad_name", message: `The file needs a name ending in a ${UPLOAD_TYPES_TEXT} extension.` }
  const byName = EXTENSIONS[ext]
  const byContent = sniffContentType(input.bytes)
  if (!byName || !byContent) return { ok: false, code: "bad_type", message: `Only ${UPLOAD_TYPES_TEXT} files are accepted.` }
  if (byName !== byContent) return { ok: false, code: "type_mismatch", message: "The file's contents do not match its extension." }
  return { ok: true, contentType: byContent, extension: EXTENSION_FOR[byContent], fileName }
}

/**
 * Pages in a PDF, counted from its page objects. A HEURISTIC used only to refuse a file that is
 * clearly too long and to report "n of m pages"; never a security decision. Images are one page.
 * Returns at least 1 for a PDF.
 */
export function countPages(bytes: Uint8Array, contentType: FeederContentType): number {
  if (contentType !== "application/pdf") return 1
  // latin1 keeps one character per byte, so binary streams cannot break the match.
  let text = ""
  const step = 65536
  for (let i = 0; i < bytes.length; i += step) text += String.fromCharCode(...bytes.subarray(i, i + step))
  const matches = text.match(/\/Type\s*\/Page(?![A-Za-z])/g)
  return Math.max(1, matches ? matches.length : 1)
}

export const tooManyPages = (pages: number) => pages > MAX_PDF_PAGES
