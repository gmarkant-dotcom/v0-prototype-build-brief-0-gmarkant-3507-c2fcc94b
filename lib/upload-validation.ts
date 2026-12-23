import { MAX_UPLOAD_BYTES, sizeText, uploadProblem, UPLOAD_LIMIT_TEXT, type UploadKind } from "./upload-rules"

/** What an upload route answers about a file. The rule and its words are lib/upload-rules.ts. */
export function validateUploadFile(file: File, kind: UploadKind = "document"): { ok: true } | { ok: false; message: string } {
  if (!file) return { ok: false, message: "No file provided." }
  const problem = uploadProblem(file, kind)
  return problem ? { ok: false, message: problem } : { ok: true }
}

// Broader allowlist for project document uploads (app/api/documents/upload). These
// support office docs, spreadsheets, plain text, and video review files in addition
// to the PDF/image types allowed for general uploads.
const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "text/csv",
  "video/mp4",
  "video/quicktime",
])

const DOCUMENT_EXTENSION_TO_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
}

export const DOCUMENT_UPLOAD_VALIDATION_MESSAGE =
  "This type of file cannot be kept here. Use PDF, Word, Excel, plain text, CSV, an image or a video."

export function validateDocumentUploadFile(
  file: File
): { ok: true; mimeType: string } | { ok: false; message: string } {
  if (!file) {
    return { ok: false, message: "No file provided." }
  }

  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, message: file.size ? `This file is ${sizeText(file.size)}. The limit is ${UPLOAD_LIMIT_TEXT}.` : "This file is empty." }
  }

  let effectiveType = file.type
  if (!effectiveType || !ALLOWED_DOCUMENT_MIME_TYPES.has(effectiveType)) {
    const lower = file.name.toLowerCase()
    const ext = Object.keys(DOCUMENT_EXTENSION_TO_MIME).find((e) => lower.endsWith(e))
    if (ext) {
      effectiveType = DOCUMENT_EXTENSION_TO_MIME[ext]
    }
  }

  if (!ALLOWED_DOCUMENT_MIME_TYPES.has(effectiveType)) {
    return { ok: false, message: DOCUMENT_UPLOAD_VALIDATION_MESSAGE }
  }

  return { ok: true, mimeType: effectiveType }
}

// Used when serving previously-uploaded files: never trust a stored/client-supplied
// content type directly (it may predate validation or have been set by an attacker),
// re-derive a safe Content-Type from the filename extension instead.
export function getSafeContentTypeForFilename(filename: string): string {
  const lower = filename.toLowerCase()
  const ext = Object.keys(DOCUMENT_EXTENSION_TO_MIME).find((e) => lower.endsWith(e))
  return ext ? DOCUMENT_EXTENSION_TO_MIME[ext] : "application/octet-stream"
}

// Only image/* and PDF are safe to render inline in a browser tab; everything else
// (including HTML-adjacent or script-executable types) must be forced to download.
export function isSafeToRenderInline(contentType: string): boolean {
  return contentType.startsWith("image/") || contentType === "application/pdf"
}
