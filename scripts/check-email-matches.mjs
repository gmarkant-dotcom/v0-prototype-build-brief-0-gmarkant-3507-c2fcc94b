#!/usr/bin/env node
/**
 * Every match by email address goes through lib/email-match.ts.
 *
 * WHY THIS EXISTS
 * ---------------
 * ilike reads its value as a pattern: an underscore stands for any one character, a percent sign or
 * an asterisk for any run. An address is text, not a pattern, so it has to be escaped first, and
 * whatever comes back has to be compared exactly before it is used. This check covers the first half
 * and fails the build when a new match skips it.
 *
 * WHAT FAILS
 * ----------
 *   PATTERN  .ilike() / .like() and their relatives, .filter() and .not() with one of those
 *            operators, on an email column (or on a column whose name is not written out), when the
 *            value is not exactEmailIlike(...) or a template whose every ${...} is
 *            escapeLikePattern(...).
 *   TEXT     a filter written as text (.or("...")) that names a pattern operator on an email column,
 *            or on any column when the value is filled in. There is no accepted form: use two queries.
 *   QUOTING  a filter written as text that puts a filled-in value next to an email column without
 *            quotedFilterValue.
 *
 * WHAT IT CANNOT SEE. It reads source text. It does not follow a pattern through a variable (a
 * variable in the value position fails, so the helper has to be called in place), it does not check
 * that sameEmail() is called on the rows that came back, and it does not read SQL.
 *
 *   node scripts/check-email-matches.mjs              exits 1 when anything is flagged
 *   node scripts/check-email-matches.mjs --root DIR   scans another checkout
 */
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative, resolve } from "node:path"

const argv = process.argv.slice(2)
const rootFlag = argv.indexOf("--root")
const ROOT = resolve(rootFlag >= 0 ? argv[rootFlag + 1] : ".")
const SCAN = ["app", "components", "contexts", "hooks", "lib", "middleware.ts"]

const OPERATOR = "(?:i?like(?:AnyOf|AllOf)?|i?match|regexI?Match)"
const CALL = new RegExp(`\\.(${OPERATOR}|filter|not)\\s*(?:<[^>()]*>)?\\(`, "g")
const PATTERN_OPERATOR_TEXT = /^["'`](?:not\.)?i?(?:like|match)(?:\((?:any|all)\))?["'`]$/
const isComment = (line) => /^\s*(?:\/\/|\*|\/\*)/.test(line)

/** The top-level arguments of the call whose opening bracket is at `open`. */
function callArguments(source, open) {
  const args = []
  let depth = 0
  let quote = null
  let start = open + 1
  for (let i = open; i < source.length; i++) {
    const c = source[i]
    if (quote) {
      if (c === "\\") i++
      else if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'" || c === "`") quote = c
    else if (c === "(" || c === "[" || c === "{") depth++
    else if (c === ")" || c === "]" || c === "}") {
      depth--
      if (depth === 0) {
        args.push(source.slice(start, i).trim())
        return args.filter((a) => a !== "")
      }
    } else if (c === "," && depth === 1) {
      args.push(source.slice(start, i).trim())
      start = i + 1
    }
  }
  return args
}

const literalText = (arg) => /^(["'`])([^"'`$]*)\1$/.exec(arg ?? "")?.[2] ?? null

/** Is `arg` one call of `name`, and nothing after it? */
function isOneCallOf(arg, name) {
  if (!arg.startsWith(`${name}(`)) return false
  let depth = 0
  for (let i = name.length; i < arg.length; i++) {
    if (arg[i] === "(") depth++
    else if (arg[i] === ")" && --depth === 0) return i === arg.length - 1
  }
  return false
}

function isSafePattern(arg) {
  if (literalText(arg) !== null) return true
  if (isOneCallOf(arg, "exactEmailIlike")) return true
  if (!/^`[\s\S]*`$/.test(arg)) return false
  const filled = [...arg.matchAll(/\$\{([^{}]*)\}/g)].map((m) => m[1].trim())
  const openings = (arg.match(/\$\{/g) ?? []).length
  return filled.length > 0 && filled.length === openings && filled.every((f) => isOneCallOf(f, "escapeLikePattern"))
}

function findings(source) {
  const out = []
  const lines = source.split("\n")
  const lineOf = (index) => source.slice(0, index).split("\n").length

  for (const m of source.matchAll(CALL)) {
    const line = lineOf(m.index)
    if (isComment(lines[line - 1])) continue
    const args = callArguments(source, m.index + m[0].length - 1)
    let value = args[1]
    if (m[1] === "filter" || m[1] === "not") {
      if (args.length !== 3 || !PATTERN_OPERATOR_TEXT.test(args[1])) continue
      value = args[2]
    } else if (args.length < 2) continue // String.prototype.match and the like
    const column = literalText(args[0])
    if (column !== null && !/email/i.test(column)) continue
    if (!isSafePattern(value)) out.push({ line, kind: "PATTERN", text: lines[line - 1].trim() })
  }

  lines.forEach((text, i) => {
    if (isComment(text) || !/["'`]/.test(text)) return
    const operator = "(?:not\\.)?i?(?:like|match)(?:\\((?:any|all)\\))?\\."
    if (new RegExp(`email[a-z_]*\\.${operator}`, "i").test(text) || new RegExp(`[\\w}]\\.${operator}[^\\s"'\`]*\\$\\{`, "i").test(text)) {
      out.push({ line: i + 1, kind: "TEXT", text: text.trim() })
    } else if (/email[a-z_]*\.(?:not\.)?(?:eq|neq|in)\.[^\s"'`]*\$\{/i.test(text) && !text.includes("quotedFilterValue")) {
      out.push({ line: i + 1, kind: "QUOTING", text: text.trim() })
    }
  })
  return out
}

// The check proves itself on every run: each of these must be flagged, and none of the others.
const MUST_FLAG = [
  '.ilike("vendor_email", vendorEmail)',
  ".ilike('partner_email', profile.email.trim())",
  '.like("email", `${email}`)',
  '.ilike("email", `%@${domain}`)',
  '.ilike("email", exactEmailIlike(a) + b)',
  '.ilike("email", `%${escapeLikePattern(a)}${b}`)',
  ".ilike(column, value)",
  '.filter("email", "ilike", email)',
  '.not("email", "ilike", email)',
  '.ilikeAnyOf("email", list)',
  'parts.push(`partner_email.ilike.${email}`)',
  '.or("email.ilike." + email)',
  '.or(`${column}.ilike.${value}`)',
  '.or(`partner_email.in.(${emails.join(",")})`)',
  '.or(`partner_email.eq.${email}`)',
  '.ilike(\n  "email",\n  email\n)',
]
const MUST_PASS = [
  '.ilike("vendor_email", exactEmailIlike(vendorEmail))',
  '.ilike("email", exactEmailIlike(String(partnerEmail)))',
  '.ilike("email", `%@${escapeLikePattern(domain)}`)',
  '.ilike("name", name)',
  'text.match(/a(b)c/)',
  "rows.filter((r) => r.email)",
  '.not("response_id", "is", null)',
  '.or(`partner_email.in.(${emails.map(quotedFilterValue).join(",")})`)',
  '// .ilike("email", email)',
  '.eq("vendor_email", vendorEmail)',
]
const broken = [
  ...MUST_FLAG.filter((s) => findings(s).length === 0).map((s) => `not flagged: ${s}`),
  ...MUST_PASS.filter((s) => findings(s).length > 0).map((s) => `wrongly flagged: ${s}`),
]
if (broken.length > 0) {
  console.error("check-email-matches: the check itself is broken")
  for (const b of broken) console.error(`  ${b}`)
  process.exit(2)
}

function* sourceFiles(path) {
  let stat
  try {
    stat = statSync(path)
  } catch {
    return
  }
  if (stat.isFile()) {
    if (/\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path)) yield path
    return
  }
  for (const name of readdirSync(path)) {
    if (name !== "node_modules" && !name.startsWith(".")) yield* sourceFiles(join(path, name))
  }
}

let files = 0
let flagged = 0
for (const entry of SCAN) {
  for (const file of sourceFiles(join(ROOT, entry))) {
    files++
    for (const f of findings(readFileSync(file, "utf8"))) {
      flagged++
      console.error(`${f.kind}  ${relative(ROOT, file)}:${f.line}  ${f.text}`)
    }
  }
}
if (files === 0) {
  console.error("check-email-matches: no source file found, nothing was checked")
  process.exit(2)
}
if (flagged > 0) {
  console.error(`\n${flagged} email match(es) do not go through lib/email-match.ts.`)
  process.exit(1)
}
console.log(`check-email-matches: ${files} files, every email match goes through lib/email-match.ts`)
