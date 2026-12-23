/** Tests for lib/upload-rules.ts. Run: npx -y tsx lib/upload-rules.test.ts */
import assert from "node:assert"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { MAX_UPLOAD_BYTES, sendUpload, uploadAccept, uploadHint, uploadMimeType, uploadProblem } from "./upload-rules"
import { validateDocumentUploadFile, validateUploadFile } from "./upload-validation"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}
const file = (name: string, size = 10, type = "") => ({ name, size, type })

check("a small PDF", uploadProblem(file("bid.pdf"), "document"), null)
check("exactly the limit", uploadProblem(file("bid.pdf", MAX_UPLOAD_BYTES), "document"), null)
check("one byte more", uploadProblem(file("bid.pdf", MAX_UPLOAD_BYTES + 1), "document")?.includes("The limit is 4 MB"), true)
check("the size is named", uploadProblem(file("deck.pptx", 7.25 * 1024 * 1024), "document")?.includes('"deck.pptx" is 7.3 MB'), true)
check("empty", uploadProblem(file("bid.pdf", 0), "document")?.includes("is empty"), true)
check("a program", uploadProblem(file("setup.exe"), "document")?.includes("not a type we can take"), true)
check("a page", uploadProblem(file("page.html", 10, "text/html"), "document") !== null, true)
check("no ending", uploadProblem(file("README"), "document") !== null, true)
check("a capital ending", uploadProblem(file("SCAN.PDF"), "document"), null)
check("a document is not a logo", uploadProblem(file("logo.pdf"), "image") !== null, true)
check("slides cannot be read as text", uploadProblem(file("brief.pptx"), "text") !== null, true)
check("the type comes from the name when the browser gives none", uploadMimeType(file("a.docx"), "document"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
check("every ending a field offers is taken", uploadAccept("document").split(",").every((e) => uploadProblem(file(`a${e}`), "document") === null), true)
check("the hint names the limit", uploadHint("text"), "PDF, Word (.docx) or plain text. Up to 4 MB.")

const big = { name: "a.pdf", size: MAX_UPLOAD_BYTES + 1, type: "application/pdf" } as File
check("the routes hold the same limit", [validateUploadFile(big).ok, validateDocumentUploadFile(big).ok], [false, false])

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
