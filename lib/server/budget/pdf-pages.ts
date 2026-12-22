import { constants as zlibConstants, inflateSync } from "node:zlib"
import type { FeederContentType, IngestErrorCode } from "@/lib/budget/feeder/constants"
import { tooManyPages } from "@/lib/budget/feeder/file-type"

/**
 * PAGES IN AN UPLOADED FILE, COUNTED ON THE SERVER BEFORE THE MODEL IS CALLED.
 *
 * SERVER ONLY: node:zlib and the PDF parser stay out of lib/budget/feeder/file-type.ts, which the
 * browser imports.
 *
 * Most PDF writers keep page objects inside compressed object streams, so searching the raw bytes
 * undercounts. unpdf (PDF.js, already used by lib/extract-pdf-text.ts) reads the document structure
 * instead. The count is the one the file's page tree declares: a damaged file that declares fewer pages
 * than it holds is counted as declared.
 *
 * Nothing from the file is logged or returned: a failure is an error name in the log and a fixed code.
 */

/** The most that a file's object and cross-reference streams may inflate to, together. */
export const MAX_STRUCTURE_BYTES = 64 * 1024 * 1024

const decodeNames = (s: string) => s.replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))

/**
 * PDF.js inflates object and cross-reference streams while it opens a file, with no limit, and a small
 * file can inflate to gigabytes. So each one is inflated here first, against one shared limit. These
 * streams use one FlateDecode filter or none in practice; any other filter chain is refused because
 * its size cannot be bounded this way. Page contents and images are not inflated by a page count.
 */
function structureWithinLimit(bytes: Uint8Array, limit: number): boolean {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let left = limit
  let from = 0
  for (let at = buf.indexOf("stream"); at !== -1; at = buf.indexOf("stream", at + 6)) {
    // The stream's own dictionary: what follows the last "n g obj" since the previous stream keyword.
    const before = decodeNames(buf.toString("latin1", from, at))
    from = at + 6
    if (before.endsWith("end")) continue
    const dict = before.split(/\d\s+obj(?![A-Za-z])/).pop() ?? ""
    const holdsStructure = /\/(ObjStm|XRef)(?![A-Za-z])/.test(dict) || (/\/First(?![A-Za-z])/.test(dict) && /\/N(?![A-Za-z])/.test(dict))
    const filter = /\/Filter(?![A-Za-z])\s*(\[[^\]]*\]|\/[^\s/<>[\]()]+)?/.exec(dict)
    if (!holdsStructure || !filter) continue
    const names = filter[1]?.match(/[^\s/[\]]+/g) ?? []
    if (names.length !== 1 || !["FlateDecode", "Fl"].includes(names[0])) return false
    let start = at + 6
    if (buf[start] === 0x0d) start++
    if (buf[start] === 0x0a) start++
    try {
      left -= inflateSync(buf.subarray(start), { maxOutputLength: left, finishFlush: zlibConstants.Z_SYNC_FLUSH }).length
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") return false
      // Damaged or encrypted: PDF.js decides below, and it cannot inflate more than was tried here.
    }
    if (left <= 0) return false
  }
  return true
}

/**
 * The number of pages, or null when they cannot be counted: not a readable PDF, over the inflation
 * limit, or encrypted. An encrypted file is refused even when it opens without a password, because the
 * model does not accept one.
 */
export async function countPages(bytes: Uint8Array, contentType: FeederContentType, structureLimit = MAX_STRUCTURE_BYTES): Promise<number | null> {
  if (contentType !== "application/pdf") return 1
  try {
    if (!structureWithinLimit(bytes, structureLimit)) return null
    const { getDocumentProxy } = await import("unpdf")
    // A copy: PDF.js takes ownership of the buffer it is given and empties the caller's.
    const pdf = await getDocumentProxy(bytes.slice(), { verbosity: 0 })
    try {
      const { info } = await pdf.getMetadata()
      if ((info as { EncryptFilterName?: string | null }).EncryptFilterName) return null
      return Number.isInteger(pdf.numPages) && pdf.numPages >= 1 ? pdf.numPages : null
    } finally {
      await pdf.destroy()
    }
  } catch (e) {
    // Name only (PasswordException, InvalidPDFException, or a parser that did not load).
    console.warn("[budget] pdf pages not counted", { error: e instanceof Error ? e.name : "unknown" })
    return null
  }
}

export type PageCheck = { ok: true; pagesTotal: number } | { ok: false; code: Extract<IngestErrorCode, "pages_not_counted" | "too_many_pages"> }

/** The gate in front of the model: a counted file of at most MAX_PDF_PAGES pages, or a fixed code. */
export async function checkPages(bytes: Uint8Array, contentType: FeederContentType): Promise<PageCheck> {
  const pagesTotal = await countPages(bytes, contentType)
  if (pagesTotal === null) return { ok: false, code: "pages_not_counted" }
  if (tooManyPages(pagesTotal)) return { ok: false, code: "too_many_pages" }
  return { ok: true, pagesTotal }
}
