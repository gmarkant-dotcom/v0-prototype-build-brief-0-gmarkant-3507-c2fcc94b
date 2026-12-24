#!/usr/bin/env node
/**
 * A screen never shows the database's or a program's own words.
 *
 * WHAT FAILS
 *   ANSWER   in app/api: an `error`, `detail`, `details` or `hint` in a JSON answer that is a caught
 *            error's or a database error's own text (`error: error.message`, `error: String(e)`).
 *            Text a route wrote itself for people (a decision's or a validation's `.message`) is
 *            listed in WRITTEN_FOR_PEOPLE by variable name.
 *   SCREEN   in every .tsx file: `x instanceof Error ? x.message : "..."` outside a log line, an
 *            `(HTTP 500)` in a sentence, or a browser alert(). Use sayError() from lib/say-error.ts.
 *
 * WHAT IT CANNOT SEE. It reads source text and does not follow a message through another variable.
 *
 *   node scripts/check-raw-errors.mjs [--root DIR]     exits 1 when anything is flagged
 */
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative, resolve } from "node:path"

const rootFlag = process.argv.indexOf("--root")
const ROOT = resolve(rootFlag >= 0 ? process.argv[rootFlag + 1] : ".")
const WRITTEN_FOR_PEOPLE = /^(decision|checked|validation|failure|verdict|refusal)$/

const RAW_ANSWER = /\b(?:error|detail|details|hint):\s*(?:([A-Za-z_]\w*)\??\.(?:message|details|hint)|String\((?:e|err|error)\)|(\w+) instanceof Error \? \2\.message)/g
const RAW_SCREEN = /(\w+) instanceof Error \? \1\.message : ["'][^"']{3,}["']|\(HTTP \$\{|(?<![\w.])alert\(/g

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* files(path)
    else if (/\.tsx?$/.test(name) && !/\.test\.ts$/.test(name)) yield path
  }
}

/** Blanks console calls: what is logged is not shown. */
function withoutLogs(source) {
  return source.replace(/console\.\w+\((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*\)/g, (call) => call.replace(/[^\n]/g, " "))
}

const found = []
const flag = (path, source, index, kind, text) =>
  found.push(`${relative(ROOT, path)}:${source.slice(0, index).split("\n").length}  ${kind}  ${text.trim()}`)

for (const top of ["app", "components"]) {
  for (const path of files(join(ROOT, top))) {
    const source = withoutLogs(readFileSync(path, "utf8"))
    if (/[\\/]app[\\/]api[\\/]/.test(path)) {
      for (const m of source.matchAll(RAW_ANSWER)) {
        if (m[1] && WRITTEN_FOR_PEOPLE.test(m[1])) continue
        flag(path, source, m.index, "ANSWER", m[0])
      }
    } else if (path.endsWith(".tsx")) {
      for (const m of source.matchAll(RAW_SCREEN)) flag(path, source, m.index, "SCREEN", m[0])
    }
  }
}

if (found.length) {
  console.error(found.join("\n"))
  console.error(`\n${found.length} raw error(s) would reach a screen. See the note at the top of scripts/check-raw-errors.mjs.`)
  process.exit(1)
}
console.log("check-raw-errors: no raw error text reaches a screen")
