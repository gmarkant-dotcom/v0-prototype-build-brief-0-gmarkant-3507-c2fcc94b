/**
 * Plain assertion test for lib/server/budget/pdf-pages.ts. No framework:
 *   npx -y tsx lib/server/budget/pdf-pages.test.ts
 *
 * Every PDF is built here: plain, with its page objects inside compressed object streams, over the page
 * limit, encrypted with and without a password, over the inflation limit, and damaged.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { deflateSync } from "node:zlib"
import { getDocumentProxy } from "unpdf"
import { checkPages, countPages } from "./pdf-pages"
import { parseExtraction } from "@/lib/budget/feeder/extraction"
import { INGEST_ERROR_CODES, INGEST_ERROR_TEXT, MAX_PDF_PAGES } from "@/lib/budget/feeder/constants"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

const latin1 = (s: string) => Buffer.from(s, "latin1")
const PDF = "application/pdf" as const

/** Object 1 is the catalog, 2 the page tree, 3 onwards the pages. */
function documentObjects(pages: number): string[] {
  const kids = Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(" ")
  return [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages} /Kids [${kids}] >>`,
    ...Array.from({ length: pages }, () => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>"),
  ]
}

/** Every object in the open, with a classic cross-reference table. */
function plainPdf(pages: number, extraObjects: string[] = [], extraTrailer = ""): Uint8Array {
  const objects = [...documentObjects(pages), ...extraObjects]
  let out = "%PDF-1.4\n"
  const offsets: number[] = []
  objects.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${extraTrailer} >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(latin1(out))
}

/** Every object inside one compressed object stream, with a compressed cross-reference stream (PDF 1.5). */
function compressedPdf(pages: number, opts: { padding?: number; filter?: string; type?: string } = {}): Uint8Array {
  const objects = documentObjects(pages)
  const container = objects.length + 1
  const xrefNumber = container + 1
  let index = ""
  let bodies = ""
  objects.forEach((o, i) => {
    index += `${i + 1} ${bodies.length} `
    bodies += `${o} `
  })
  const data = deflateSync(latin1(index + bodies + " ".repeat(opts.padding ?? 0)))
  const head = latin1("%PDF-1.5\n")
  const stream = Buffer.concat([
    latin1(`${container} 0 obj\n<< /Type ${opts.type ?? "/ObjStm"} /N ${objects.length} /First ${index.length} /Filter ${opts.filter ?? "/FlateDecode"} /Length ${data.length} >>\nstream\n`),
    data,
    latin1("\nendstream\nendobj\n"),
  ])
  const xrefAt = head.length + stream.length
  // One row per object: type (1 byte), offset or container (4 bytes), index (2 bytes).
  const row = (type: number, a: number, b: number) => {
    const r = Buffer.alloc(7)
    r.writeUInt8(type, 0)
    r.writeUInt32BE(a, 1)
    r.writeUInt16BE(b, 5)
    return r
  }
  const table = deflateSync(Buffer.concat([row(0, 0, 65535), ...objects.map((_, i) => row(2, container, i)), row(1, head.length, 0), row(1, xrefAt, 0)]))
  return new Uint8Array(
    Buffer.concat([
      head,
      stream,
      latin1(`${xrefNumber} 0 obj\n<< /Type /XRef /Size ${xrefNumber + 1} /W [1 4 2] /Root 1 0 R /Filter /FlateDecode /Length ${table.length} >>\nstream\n`),
      table,
      latin1(`\nendstream\nendobj\nstartxref\n${xrefAt}\n%%EOF\n`),
    ])
  )
}

/** RC4, for the 40-bit standard encryption below. OpenSSL 3 no longer offers it. */
function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255
    ;[s[i], s[j]] = [s[j], s[i]]
  }
  let i = 0
  let j = 0
  return Buffer.from(
    data.map((b) => {
      i = (i + 1) & 255
      j = (j + s[i]) & 255
      ;[s[i], s[j]] = [s[j], s[i]]
      return b ^ s[(s[i] + s[j]) & 255]
    })
  )
}

/** Standard security handler, revision 2 (PDF 32000-1, 7.6.3). */
function encryptedPdf(pages: number, userPassword: string): Uint8Array {
  const PAD = Buffer.from("28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a", "hex")
  const md5 = (...parts: Buffer[]) => createHash("md5").update(Buffer.concat(parts)).digest()
  const pad = (p: string) => Buffer.concat([latin1(p), PAD]).subarray(0, 32)
  const id = Buffer.alloc(16, 7)
  const permissions = Buffer.alloc(4)
  permissions.writeInt32LE(-4)
  const owner = rc4(md5(pad("example-owner")).subarray(0, 5), pad(userPassword))
  const key = md5(pad(userPassword), owner, permissions, id).subarray(0, 5)
  const encrypt = `<< /Filter /Standard /V 1 /R 2 /O <${owner.toString("hex")}> /U <${rc4(key, PAD).toString("hex")}> /P -4 >>`
  return plainPdf(pages, [encrypt], `/Encrypt ${pages + 3} 0 R /ID [<${id.toString("hex")}> <${id.toString("hex")}>]`)
}

/** What the old counter did: search the raw bytes. */
const rawPageObjects = (b: Uint8Array) => (Buffer.from(b).toString("latin1").match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length

async function main() {
  // ---- counting ----
  check("plain, 3 pages", await countPages(plainPdf(3), PDF), 3)
  const three = compressedPdf(3)
  check("the compressed file shows no page object in its raw bytes", rawPageObjects(three), 0)
  check("compressed, 3 pages", await countPages(three, PDF), 3)
  check("one page", await countPages(compressedPdf(1), PDF), 1)
  check("an image is one page", await countPages(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), "image/png"), 1)

  const size = three.length
  const copy = Buffer.from(three).toString("hex")
  await countPages(three, PDF)
  check("the caller's bytes survive (the model is sent them next)", [three.length, Buffer.from(three).toString("hex") === copy], [size, true])

  // ---- the gate in front of the model ----
  check("compressed 3 pages passes", await checkPages(three, PDF), { ok: true, pagesTotal: 3 })
  check("compressed, at the limit", await checkPages(compressedPdf(MAX_PDF_PAGES), PDF), { ok: true, pagesTotal: MAX_PDF_PAGES })
  check("compressed, 31 pages refused", await checkPages(compressedPdf(31), PDF), { ok: false, code: "too_many_pages" })
  check("plain, 31 pages refused", await checkPages(plainPdf(31), PDF), { ok: false, code: "too_many_pages" })

  const refused = { ok: false, code: "pages_not_counted" }
  check("password protected refused", await checkPages(encryptedPdf(3, "example"), PDF), refused)
  check("encrypted, opens without a password: refused, the model takes no encrypted file", await checkPages(encryptedPdf(3, ""), PDF), refused)
  // The two fixtures are what they claim: one asks for its password, the other opens and counts.
  const opened = async (b: Uint8Array) => getDocumentProxy(b.slice(), { verbosity: 0 }).then((p) => p.numPages, (e: Error) => e.name)
  check("the protected fixture asks for a password", await opened(encryptedPdf(3, "example")), "PasswordException")
  check("the other encrypted fixture opens", await opened(encryptedPdf(3, "")), 3)
  check("no document structure refused", await checkPages(new Uint8Array(latin1("%PDF-1.4")), PDF), refused)
  check("damaged file refused", await checkPages(three.slice(0, 60), PDF), refused)

  // ---- the inflation limit ----
  const bomb = compressedPdf(3, { padding: 80 * 1024 * 1024 })
  check("the oversized file is small on disk", bomb.length < 200_000, true)
  check("over the inflation limit refused", await checkPages(bomb, PDF), refused)
  check("over the limit with an escaped type name refused", await checkPages(compressedPdf(3, { padding: 80 * 1024 * 1024, type: "/Obj#53tm" }), PDF), refused)
  check("a filter chain on an object stream refused", await checkPages(compressedPdf(3, { filter: "[/FlateDecode /FlateDecode]" }), PDF), refused)
  check("a one-filter array is ordinary", await countPages(compressedPdf(3, { filter: "[/FlateDecode]" }), PDF), 3)
  // An outline names /First; an image stream after it must not be taken for an object stream.
  const image = "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /DCTDecode /Length 1 >>\nstream\nx\nendstream"
  check("an outline before an image does not refuse the file", await countPages(plainPdf(3, ["<< /Type /Outlines /First 7 0 R /N 1 >>", image]), PDF), 3)

  // ---- the error code ----
  check("the new code satisfies 123's check", INGEST_ERROR_CODES.every((c) => /^[a-z_]{1,40}$/.test(c)), true)
  check("the new code has a message", INGEST_ERROR_TEXT.pages_not_counted.length > 0, true)

  // ---- what the wrong count used to break ----
  const answer = {
    receipts: [
      { page: 2, payee: "Example Hall", date: "2026-10-01", amount: "120.00", is_refund: false, currency: "USD", category_key: "c1", line_key: null, new_category: null, confidence: 0.9, reasoning: "Venue hire." },
    ],
  }
  const read = (pagesTotal: number) => parseExtraction(answer, { categories: [{ key: "c1", id: "cat-1", name: "Venue" }], lines: [], pagesTotal })
  check("a page 2 receipt fails the document when the file counts as 1 page", read(1), { ok: false, code: "unreadable_answer" })
  check("and is kept with the real count", read((await countPages(three, PDF)) ?? 0).ok, true)

  console.log(`pdf-pages.test.ts: ${passed} passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
