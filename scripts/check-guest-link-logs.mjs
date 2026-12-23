#!/usr/bin/env node
/**
 * A guest link's token, or a file address that contains it, is never written to the logs.
 *
 * The token is all a visitor needs to open an invitation, and it is a folder name in file storage
 * (`rfp-guest-uploads/{token}/...`).
 *
 * WHAT FAILS, inside the arguments of a console call (text in quotes is ignored):
 *   TOKEN    a `token` value: `token`, `row.token`, `token: ...`, in every file of app and lib.
 *   ADDRESS  `pathname`, `blobUrl`, `blob.url` or `raw`, in the routes that handle guest files.
 *   ERROR    a whole caught error, or a database error's `details`, in the routes that handle guest
 *            links: both can quote the address or the row. Use logSafeError().
 *
 * WHAT IT CANNOT SEE. It reads source text and does not follow a value through a variable with
 * another name.
 *
 *   node scripts/check-guest-link-logs.mjs [--root DIR]     exits 1 when anything is flagged
 */
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative, resolve } from "node:path"

const rootFlag = process.argv.indexOf("--root")
const ROOT = resolve(rootFlag >= 0 ? process.argv[rootFlag + 1] : ".")
const GUEST_FILES = /^app\/api\/(?:rfp\/guest\/|agency\/blob-download\/)/

/** The text of the call from its opening bracket, with quoted text blanked and ${...} kept. */
function callCode(source, open) {
  let out = ""
  let depth = 0
  const stack = []
  for (let i = open; i < source.length; i++) {
    const c = source[i]
    const quote = stack[stack.length - 1]
    if (quote && quote !== "${") {
      if (c === "\\") i++
      else if (c === quote) stack.pop()
      else if (quote === "`" && c === "$" && source[i + 1] === "{") {
        stack.push("${")
        out += " "
        i++
      }
      continue
    }
    if (quote === "${" && c === "}") {
      stack.pop()
      out += " "
      continue
    }
    if (c === '"' || c === "'" || c === "`") {
      stack.push(c)
      out += " "
      continue
    }
    if (c === "(") depth++
    if (c === ")" && --depth === 0) return out + c
    out += c
  }
  return out
}

function findings(source, guestFile) {
  const out = []
  for (const m of source.matchAll(/console\.(?:log|error|warn|info|debug)\s*\(/g)) {
    const line = source.slice(0, m.index).split("\n").length
    const code = callCode(source, m.index + m[0].length - 1)
    const add = (kind) => out.push({ line, kind })
    if (/(?<![\w$])token(?![\w$])/.test(code)) add("TOKEN")
    if (!guestFile) continue
    if (/(?<![\w$])(?:pathname|blobUrl|raw)(?![\w$])|\bblob\.url\b/.test(code)) add("ADDRESS")
    if (/,\s*(?:e|err|error|\w+(?:Err|Error))\s*,?\s*\)$/.test(code) || /\.details\b/.test(code)) add("ERROR")
  }
  return out
}

const CASES = [
  ['console.log("a", { route, token, x: 1 })', false, 1],
  ['console.error("a", {\n  token: row.token,\n})', false, 1],
  ["console.log(`a ${row.token}`)", false, 1],
  ['console.log("a", { pathname: blob.pathname })', true, 1],
  ['console.error("a", e)', true, 1],
  ['console.error("a", { details: dbErr.details })', true, 1],
  ['console.error("token lookup failed", { message: tokenErr.message })', true, 0],
  ['console.log("a", { responseId: tokenRow.response_id })', true, 0],
  ['console.error("a", logSafeError(e))', true, 0],
  ['console.error("a", e)', false, 0],
]
for (const [text, guestFile, expected] of CASES) {
  if (Math.min(findings(text, guestFile).length, 1) !== expected) {
    console.error(`check-guest-link-logs: the check itself is broken on: ${text}`)
    process.exit(2)
  }
}

function* sourceFiles(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* sourceFiles(path)
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) yield path
  }
}

let files = 0
let flagged = 0
for (const dir of ["app", "lib"]) {
  for (const path of sourceFiles(join(ROOT, dir))) {
    files++
    const file = relative(ROOT, path)
    for (const f of findings(readFileSync(path, "utf8"), GUEST_FILES.test(file))) {
      flagged++
      console.error(`${f.kind}  ${file}:${f.line}`)
    }
  }
}
if (flagged > 0) {
  console.error(`\n${flagged} log line(s) can carry a guest link's token.`)
  process.exit(1)
}
console.log(`check-guest-link-logs: ${files} files, no log line carries a guest link's token`)
