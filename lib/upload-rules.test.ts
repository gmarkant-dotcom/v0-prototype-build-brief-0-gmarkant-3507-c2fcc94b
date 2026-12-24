/** Tests for lib/upload-rules.ts. Run: npx -y tsx lib/upload-rules.test.ts */
import assert from "node:assert"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { looksLike } from "./file-signature"
import { checkUploadFile, MAX_REQUEST_FILE_BYTES, sendUpload, uploadAccept, uploadHint, uploadLimitBytes, uploadMimeType, uploadProblem } from "./upload-rules"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}
const file = (name: string, size = 10, type = "") => ({ name, size, type })

check("a small PDF", uploadProblem(file("bid.pdf"), "document"), null)
check("exactly the limit", uploadProblem(file("bid.pdf", uploadLimitBytes("document")), "document"), null)
check("one byte more", uploadProblem(file("bid.pdf", uploadLimitBytes("document") + 1), "document")?.includes("The limit is 25 MB"), true)
check("a logo is small", uploadProblem(file("logo.png", MAX_REQUEST_FILE_BYTES + 1), "image")?.includes("The limit is 4 MB"), true)
check("the size is named", uploadProblem(file("deck.pptx", 27.25 * 1024 * 1024), "document")?.includes('"deck.pptx" is 27.3 MB'), true)
check("empty", uploadProblem(file("bid.pdf", 0), "document")?.includes("is empty"), true)
check("a program", uploadProblem(file("setup.exe"), "document")?.includes("not a type we can take"), true)
check("a page", uploadProblem(file("page.html", 10, "text/html"), "document") !== null, true)
check("no ending", uploadProblem(file("README"), "document") !== null, true)
check("a capital ending", uploadProblem(file("SCAN.PDF"), "document"), null)
check("an invoice is small, and is told so without speaking of a link", uploadProblem(file("invoice.pdf", MAX_REQUEST_FILE_BYTES + 1), "invoice")?.replace(/^.* The limit/, "The limit"), "The limit is 4 MB. Save it as a smaller PDF, then choose it again.")
check("an invoice is not a Word file", uploadProblem(file("invoice.docx"), "invoice") !== null, true)
check("a document is not a logo", uploadProblem(file("logo.pdf"), "image") !== null, true)
check("slides cannot be read as text", uploadProblem(file("brief.pptx"), "text") !== null, true)
check("the type comes from the name when the browser gives none", uploadMimeType(file("a.docx"), "document"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
check("every ending a field offers is taken", uploadAccept("document").split(",").every((e) => uploadProblem(file(`a${e}`), "document") === null), true)
check("the hint names the limit", uploadHint("text"), "PDF, Word (.docx) or plain text. Up to 25 MB.")

// The look at the file itself.
const bytes = (...b: (number | string)[]) => new Uint8Array(b.flatMap((x) => (typeof x === "string" ? [...x].map((c) => c.charCodeAt(0)) : [x])))
const word = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
check("a PDF", looksLike(bytes("%PDF-1.7"), "application/pdf"), true)
check("a PDF after a few stray bytes", looksLike(bytes(0xef, 0xbb, 0xbf, "%PDF-1.7"), "application/pdf"), true)
check("a program named .pdf", looksLike(bytes("MZ", 0x90, 0), "application/pdf"), false)
check("a page named .pdf", looksLike(bytes("<html>"), "application/pdf"), false)
check("a Word file", looksLike(bytes("PK", 3, 4), word), true)
check("an empty one", looksLike(new Uint8Array(), word), false)
check("text", looksLike(bytes("Scope: a film"), "text/plain"), true)
check("something else named .txt", looksLike(bytes("ab", 0, "c"), "text/plain"), false)
check("a type we do not take", looksLike(bytes("<html>"), "text/html"), false)

/** The type is what the file is. Its name and the browser's word are claims. */
async function theFileItself() {
  const jpeg = bytes(0xff, 0xd8, 0xff, 0xe0, "photo")
  const taken = async (name: string, type: string, content: Uint8Array, kind: "document" | "image" | "text" = "document") => {
    const got = await checkUploadFile(new File([content as BlobPart], name, { type }), kind)
    return got.ok ? [got.type, got.name] : got.message.replace(/^"[^"]*" /, "").split(" ").slice(0, 6).join(" ")
  }
  check("a photograph called .png", await taken("set.png", "image/png", jpeg), ["image/jpeg", "set.png.jpg"])
  check("the same as a logo", await taken("logo.png", "image/png", jpeg, "image"), ["image/jpeg", "logo.png.jpg"])
  check("a PDF with no ending", await taken("Quote", "", bytes("%PDF-1.7")), ["application/pdf", "Quote.pdf"])
  check("a PDF called .txt is read as a PDF", await taken("brief.txt", "text/plain", bytes("%PDF-1.7"), "text"), ["application/pdf", "brief.txt.pdf"])
  check("a Word file with no ending, named by the browser", await taken("Scope", word, bytes("PK", 3, 4)), [word, "Scope.docx"])
  check("a Word file nobody names", await taken("Scope", "", bytes("PK", 3, 4)), "is not a type we can")
  check("a plain one keeps its name", await taken("Bid.PDF", "application/pdf", bytes("%PDF-1.7")), ["application/pdf", "Bid.PDF"])
  check("a .jpeg keeps its ending", await taken("a.jpeg", "image/jpeg", jpeg), ["image/jpeg", "a.jpeg"])
  check("a program called .pdf", await taken("bid.pdf", "application/pdf", bytes("MZ", 0x90, 0)), "is not what its name says")
  check("a page called .pdf", await taken("bid.pdf", "application/pdf", bytes("<html>")), "is not what its name says")
  check("a photograph is not a brief", await taken("brief.txt", "text/plain", bytes(0xff, 0xd8, 0xff, 0), "text"), "is not what its name says")
  check("text with two bytes a letter", await taken("brief.txt", "text/plain", bytes(0xff, 0xfe, "a", 0, "b", 0), "text"), ["text/plain", "brief.txt"])
  check("rich text called .doc", await taken("cv.doc", "application/msword", bytes("{\\rtf1")), ["application/msword", "cv.doc"])
  check("a Word file with a password", await taken("cv.docx", word, bytes(0xd0, 0xcf, 0x11, 0xe0)), [word, "cv.docx"])
  const gone = Object.assign(new File(["%PDF-1.7"], "a.pdf"), { slice: () => ({ arrayBuffer: () => Promise.reject(new Error("NotReadableError")) }) })
  const answer = await checkUploadFile(gone as unknown as File, "document")
  check("a file that went away", !answer.ok && answer.message.includes("could not be opened"), true)
}

async function answers() {
  const real = globalThis.fetch
  const pdf = new File(["%PDF-1.7"], "a.pdf", { type: "application/pdf" })
  const answer = async (reply: () => Promise<Response>) => {
    globalThis.fetch = reply as typeof fetch
    const got = await sendUpload("/api/upload", pdf, "document")
    return got.ok ? got.data : got.message
  }
  check("sent", await answer(async () => Response.json({ url: "u" })), { url: "u" })
  check("a lost connection", String(await answer(async () => { throw new TypeError("Failed to fetch") })).startsWith("The connection was lost"), true)
  check("refused before our code (413, not JSON)", String(await answer(async () => new Response("Request Entity Too Large", { status: 413 }))).includes("The limit is 4 MB"), true)
  check("the route's own words", await answer(async () => Response.json({ error: "Bidding has closed." }, { status: 409 })), "Bidding has closed.")
  check("a fault of ours shows none of its text", String(await answer(async () => Response.json({ error: "duplicate key value" }, { status: 500 }))).includes("duplicate"), false)
  check("signed out", String(await answer(async () => Response.json({ error: "Unauthorized" }, { status: 401 }))).includes("Sign in again"), true)
  let sent = false
  globalThis.fetch = (async () => { sent = true; return Response.json({}) }) as typeof fetch
  await sendUpload("/api/upload", new File([], "a.pdf"), "document")
  check("a file that cannot be taken is never sent", sent, false)

  const large = new File(["%PDF-1.7", new Uint8Array(MAX_REQUEST_FILE_BYTES + 1)], "a.pdf", { type: "application/pdf" })
  // Refused from its first bytes, so nobody waits for a large upload to learn it.
  sent = false
  await sendUpload("/api/upload", new File([new Uint8Array(MAX_REQUEST_FILE_BYTES + 1)], "a.pdf", { type: "application/pdf" }), "document")
  check("a large file that is not what its name says is never sent", sent, false)
  let body = ""
  globalThis.fetch = (async (_url: string, init: { body: string }) => { body = init.body; return Response.json({ error: "no" }, { status: 400 }) }) as unknown as typeof fetch
  await sendUpload("/api/upload", new File([new Uint8Array([0xff, 0xd8, 0xff]), new Uint8Array(MAX_REQUEST_FILE_BYTES)], "set.png", { type: "image/png" }), "document")
  check("permission is asked for what the file is", JSON.parse(body).type, "image/jpeg")
  const asked: string[] = []
  globalThis.fetch = (async (url: string) => { asked.push(url); return Response.json({ error: "Vendors only" }, { status: 403 }) }) as typeof fetch
  check("a larger file asks first, and a refusal ends it", await sendUpload("/api/partner/rfp-bid/upload", large, "document"), { ok: false, message: "Vendors only" })
  check("nothing else was called", asked, ["/api/uploads/permission"])
  globalThis.fetch = real
}

/** No screen types an upload size of its own. The two spreadsheet imports are read in the browser and have their own limit. */
function noTypedSizes() {
  const own = new Set(["components/spreadsheet-import-panel.tsx", "components/budgeting/import-sheet.tsx"])
  const found: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (name.endsWith(".tsx") && !own.has(p) && /(?:max|up to|maximum[^"]{0,12}) ?\d+ ?MB|maxSize(?:MB)?=\{/i.test(readFileSync(p, "utf8"))) found.push(p)
    }
  }
  walk("app")
  walk("components")
  check("screens that type a size", found, [])
}

/** The bucket of migration 131 takes every photo the screens take, and nothing that can run in a browser. */
function thePhotoBucket() {
  const sql = readFileSync("supabase/migrations/131_confidentiality.sql", "utf8")
  const set = /UPDATE storage\.buckets SET file_size_limit = (\d+), allowed_mime_types = ARRAY\[([^\]]+)\] WHERE id = 'avatars'/.exec(sql)
  const types = [...(set?.[2] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1])
  const screens = [...new Set(uploadAccept("image").split(",").map((e) => uploadMimeType(file(`a${e}`), "image")))]
  check("the bucket takes the types the screens take", [...types].sort(), [...screens].sort())
  check("and every size they take", Number(set?.[1]) >= uploadLimitBytes("image"), true)
  check("at most 5 MB", Number(set?.[1]), 5 * 1024 * 1024)
  // Only one place writes to it, and that place looks at the file itself first.
  const writers: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.tsx?$/.test(name) && !name.endsWith(".test.ts") && /\.storage\b/.test(readFileSync(p, "utf8"))) writers.push(p)
    }
  }
  for (const dir of ["app", "components", "lib"]) walk(dir)
  check("one place writes photos", writers, ["lib/server/keep-upload.ts"])
}

theFileItself().then(answers).then(() => {
  noTypedSizes()
  thePhotoBucket()
  console.log(`upload-rules: ${passed} passed`)
})
