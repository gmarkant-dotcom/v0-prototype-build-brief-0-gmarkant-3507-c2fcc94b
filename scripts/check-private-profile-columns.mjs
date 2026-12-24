#!/usr/bin/env node
/**
 * Since migration 131 a signed-in person's session cannot read these profile columns from the table, not even
 * its own: one closed column in a select makes the WHOLE read fail. This finds such a read before a user does.
 *
 *   own values           readOwnProfile()          lib/own-profile.ts
 *   someone else's       readCommercialTerms()     lib/own-profile.ts
 *   legal details        lib/legal-details.ts
 *
 * The server's own key is not affected: a client whose name contains "service" or "admin" is skipped.
 */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const CLOSED = ["rate_info", "payment_terms", "payment_terms_custom", "credentials", "default_terms", "notification_preferences", "is_admin", "demo_access",
  "legal_entity_name", "legal_entity_type", "legal_ein", "legal_address", "legal_state_of_incorporation"]
const names = new RegExp(`(^|[^\\w])(${CLOSED.join("|")})(?![\\w])`)

// Read with the server's key under another name, or the fallback for a database without 131. One reason each.
const ALLOWED = {
  "app/api/admin/notify-new-user/route.ts": "`supabase` is the service client there",
  "lib/email.ts": "the server's key. Without one the read is refused, and nobody is written to who may have opted out",
  "app/api/admin/users/[userId]/flags/route.ts": "a comment, and the server's key",
  "lib/own-profile.ts": "the fallback for a database without 131",
}

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== "node_modules" && !e.name.startsWith(".")) yield* files(p) }
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) yield p
  }
}

/** The text of the call chain that starts at `i`: up to the first place where a new statement begins. */
export function chainAt(text, i) {
  let depth = 0
  let quote = ""
  for (let k = i; k < text.length; k++) {
    const ch = text[k]
    if (quote) { if (ch === "\\") k++; else if (ch === quote) quote = "" }
    else if (`"'\``.includes(ch)) quote = ch
    else if ("([{".includes(ch)) depth++
    else if (")]}".includes(ch)) { if (--depth < 0) return text.slice(i, k) }
    else if (depth === 0 && (ch === ";" || ch === ",")) return text.slice(i, k)
    else if (depth === 0 && ch === "\n" && !/^\s*(\.|\/\/)/.test(text.slice(k + 1))) return text.slice(i, k)
  }
  return text.slice(i)
}

export function findings(text) {
  const out = []
  const at = (i) => text.slice(0, i).split("\n").length
  for (const m of text.matchAll(/([\w.()!]+)\s*\.from\(\s*["'`]profiles["'`]\s*\)/g)) {
    if (/service|admin/i.test(m[1])) continue
    const chain = chainAt(text, m.index + m[0].length)
    if (/\.select\(\s*\)/.test(chain)) out.push([at(m.index), "select() reads closed columns"])
    const select = chain.match(/\.select\(\s*("[^"]*"|'[^']*'|`[^`]*`|[A-Za-z_$][\w$.]*)/)
    if (select) {
      let list = select[1]
      if (/^[A-Za-z_$]/.test(list)) list = text.match(new RegExp(`const ${list.replace(/[$.]/g, "\\$&")}\\b[^=]*=\\s*([\\s\\S]{0,900}?)(\\n\\n|\\nconst |\\nexport |$)`))?.[1] ?? "unknown name"
      if (list === "unknown name") out.push([at(m.index), `cannot tell which columns ${select[1]} names`])
      else if (/["'`]\s*\*/.test(list)) out.push([at(m.index), "select(*) reads closed columns"])
      else if (names.test(list)) out.push([at(m.index), `reads ${list.match(names)[2]}`])
    }
    const filter = chain.match(new RegExp(`\\.(eq|neq|in|is|not|order|or|filter)\\(\\s*["'\`](${CLOSED.join("|")})`))
    if (filter) out.push([at(m.index), `filters on ${filter[2]}`])
  }
  // profiles:some_id(company_name, rate_info) inside another table's select
  for (const m of text.matchAll(/profiles(?:![\w]+)?\s*\(([^()"'`]*)\)/g)) if (names.test(m[1])) out.push([at(m.index), `an embedded read names ${m[1].match(names)[2]}`])
  return out
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let bad = 0
  let seen = 0
  for (const dir of ["app", "lib", "components", "contexts", "hooks"].map((d) => path.join(root, d)).filter((d) => fs.existsSync(d)))
    for (const f of files(dir)) report(f)
  report(path.join(root, "middleware.ts"))
  function report(f) {
    const rel = path.relative(root, f)
    seen++
    if (ALLOWED[rel]) return
    for (const [line, what] of findings(fs.readFileSync(f, "utf8"))) { bad++; console.error(`${rel}:${line}  ${what}`) }
  }
  if (bad) { console.error(`\nFAIL. ${bad} read(s) of a closed profile column with a person's session.`); process.exit(1) }
  console.log(`PASS. ${seen} files, no session reads a closed profile column from the table.`)
}
