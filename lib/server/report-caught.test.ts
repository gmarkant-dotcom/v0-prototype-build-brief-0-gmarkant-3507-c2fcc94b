/** Tests for lib/server/report-caught.ts. Run: npx -y tsx lib/server/report-caught.test.ts */
import assert from "node:assert"
import { readdirSync, readFileSync } from "node:fs"
import { failureOf, reportCaughtErrors, type Failure } from "./report-caught"

let passed = 0
const check = (label: string, got: unknown, want: unknown) => {
  assert.deepStrictEqual(got, want, label)
  passed++
}
const PRIVATE = ["ada@example.com", "Fern and Co", "42,000", "tok_9f8e7d6c5b4a", "https://example.com/file.pdf", "7d3c1f0a-1111-4222-8333-944445555666"]

check("a database refusal", failureOf(["[api] failure", { route: "/api/projects", method: "POST", code: "23505", message: PRIVATE[0] }]), { label: "api", route: "/api/projects", method: "POST", code: "23505" })
check("an error object", failureOf(["[ai/master-brief] failed", new TypeError(PRIVATE[1])]), { label: "ai/master-brief", code: "TypeError" })
check("an error inside", failureOf(["[partner/invoices]", { error: Object.assign(new Error(PRIVATE[2]), { code: "ECONNRESET" }) }]), { label: "partner/invoices", code: "ECONNRESET" })
check("an id in a route is not an id any more", failureOf(["[api] x", { route: `/api/projects/${PRIVATE[5]}/messages` }]), { label: "api", route: "/api/projects/[id]/messages" })
check("a company's name is not a code", failureOf(["[api] x", { name: "Fernco" }]), { label: "api" })
check("a guest token neither", failureOf(["[api] x", { route: "/api/rfp/guest/AbCdEfGh1234?x=1" }])?.route, "/api/rfp/guest/[id]")
for (const other of [["no label", 1], [new Error("x")], ["[email] not sent", { code: "x" }], ["[" + PRIVATE[0] + "] x"]]) check(`not reported: ${String(other[0]).slice(0, 20)}`, failureOf(other), null)

const sent: Failure[] = []
const lines: unknown[][] = []
const real = console.error
console.error = (...a: unknown[]) => void lines.push(a)
let clock = 0
const send = (f: Failure) => {
  if (f.label === "down") throw new Error("the collector is down")
  sent.push(f)
}
reportCaughtErrors(send, () => clock)
reportCaughtErrors(send, () => clock)
for (const secret of PRIVATE) console.error(`[partner/documents/upload] ${secret}`, { code: secret, name: secret, message: secret, email: secret, route: `/api/${secret}` })
console.error("[api] failure", { code: 500 })
console.error("[api] failure", { code: 500 })
clock = 60_000
console.error("[api] failure", { code: 500 })
console.error("[down] and the line is still written")
console.error = real
check("the log keeps every line", lines.length, PRIVATE.length + 4)
check("the same failure twice in a minute is one report", sent.filter((f) => f.code === "500").length, 2)
const said = JSON.stringify(sent)
// A bare word such as a token can look like a code. The routes never log one as "code": it is checked below.
for (const secret of [PRIVATE[0], PRIVATE[1], PRIVATE[2], PRIVATE[4]]) check(`never sent: ${secret}`, said.includes(secret), false)

// Every line the server logs as an error carries a label, or nobody is told.
const files = ["app/api", "lib"].flatMap((dir) => (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `${dir}/${f}`))
const unlabelled: string[] = []
const odd: string[] = []
for (const file of files) {
  const text = readFileSync(file, "utf8")
  for (const m of text.matchAll(/console\.error\(\s*(["'`])([^\n]{0,90})/g)) {
    if (!/^\[|^\$\{logPrefix\}/.test(m[2])) unlabelled.push(`${file}: ${m[2].slice(0, 50)}`)
    else if (/^\[[^\]]*\$\{/.test(m[2])) odd.push(`${file}: ${m[2].slice(0, 50)}`)
    passed++
  }
  assert(!/console\.error\([^)]*\bcode:\s*(token|email|url|name)\b/.test(text), `${file} logs something private as a code`)
}
check("lines without a label", unlabelled, [])
check("labels that are not fixed", odd, [])
console.log(`report-caught: ${passed} passed`)
