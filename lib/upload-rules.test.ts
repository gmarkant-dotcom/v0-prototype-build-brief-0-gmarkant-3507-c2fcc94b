/** Tests for lib/upload-rules.ts. Run: npx -y tsx lib/upload-rules.test.ts */
import assert from "node:assert"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { looksLike } from "./file-signature"
import { MAX_REQUEST_FILE_BYTES, sendUpload, uploadAccept, uploadHint, uploadLimitBytes, uploadMimeType, uploadProblem } from "./upload-rules"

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

async function answers() {
  const real = globalThis.fetch
  const pdf = new File(["%PDF"], "a.pdf", { type: "application/pdf" })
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

  const large = new File([new Uint8Array(MAX_REQUEST_FILE_BYTES + 1)], "a.pdf", { type: "application/pdf" })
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

answers().then(() => {
  noTypedSizes()
  console.log(`upload-rules: ${passed} passed`)
})
