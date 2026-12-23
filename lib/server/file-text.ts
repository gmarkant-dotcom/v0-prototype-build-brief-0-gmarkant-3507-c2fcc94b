/** The text of a brief or a template, for a form to be filled from. The types are upload-rules.ts "text". */
import mammoth from "mammoth"
import { extractPdfTextFromBuffer } from "@/lib/extract-pdf-text"

const MAX_CHARS = 120_000
/** A PDF with less text than this is a scan. */
const MIN_PDF_TEXT_CHARS = 80

export type FileText = { ok: true; text: string; warning: string | null } | { ok: false; error: string }

export async function readFileText(buffer: Buffer, name: string): Promise<FileText> {
  const lower = name.toLowerCase()
  let text = ""
  let unreadable = false
  try {
    if (/\.(txt|md|csv)$/.test(lower)) text = buffer.toString("utf-8")
    else if (lower.endsWith(".docx")) text = (await mammoth.extractRawText({ buffer })).value
    else if (lower.endsWith(".pdf")) text = await extractPdfTextFromBuffer(buffer, name)
  } catch (e) {
    console.error("[file-text] could not be read", { ending: lower.split(".").pop(), kind: e instanceof Error ? e.name : "unknown" })
    unreadable = true
  }
  const trimmed = text.replace(/\u0000/g, "").trim()
  if (!unreadable && lower.endsWith(".pdf") && trimmed.length < MIN_PDF_TEXT_CHARS) {
    return { ok: false, error: "This PDF is a scan or an image, so there is no text in it to read. Use a PDF with selectable text, or paste the text instead." }
  }
  if (!trimmed) {
    return { ok: true, text: "", warning: unreadable ? "This file could not be read. Paste the text instead." : "No text was found in this file. Paste the text instead." }
  }
  if (trimmed.length <= MAX_CHARS) return { ok: true, text: trimmed, warning: null }
  return {
    ok: true,
    text: `${trimmed.slice(0, MAX_CHARS)}\n\n[... truncated for processing ...]`,
    warning: "This file is very long. Only the first part of it was read.",
  }
}
