/**
 * Plain assertion test for lib/email-match.ts and the two places that link work to a vendor by
 * address. No test framework, no network, run with:
 *   npx -y tsx lib/email-match.test.ts
 */
import assert from "node:assert/strict"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { OrgId } from "./entitlements"
import { exactEmailIlike, escapeLikePattern, normalizeEmail, quotedFilterValue, sameEmail } from "./email-match"
import { resolvePartnershipForAward } from "./award-partnership-resolution"
import { attachMagicTokenToPartnerInbox, type MagicTokenForAttach } from "./magic-token-attach"
import { claimAwardedGhostPartnershipsByEmail } from "./partnership-award-claim"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

/** What PostgREST and Postgres do with an ilike value: every asterisk becomes a percent sign, then
 *  LIKE rules apply, with the backslash as the escape character. */
function databaseIlike(stored: string, value: string): boolean {
  const pattern = value.replace(/\*/g, "%")
  let source = ""
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === "\\") {
      i++
      source += (pattern[i] ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    } else if (c === "%") source += "[\\s\\S]*"
    else if (c === "_") source += "[\\s\\S]"
    else source += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  }
  return new RegExp(`^${source}$`, "i").test(stored)
}

// --- the stand-in itself behaves like the database ------------------------------------------------
check("stand-in: a bare underscore matches any character", databaseIlike("annaxlee@example.test", "anna_lee@example.test"), true)
check("stand-in: a bare asterisk matches a run", databaseIlike("anna.lee@example.test", "a*@example.test"), true)

// --- the pattern -----------------------------------------------------------------------------------
check("underscore escaped", escapeLikePattern("a_b"), "a\\_b")
check("percent escaped", escapeLikePattern("a%b"), "a\\%b")
check("backslash escaped", escapeLikePattern("a\\b"), "a\\\\b")
check("asterisk escaped", escapeLikePattern("a*b"), "a\\*b")
check("outer spaces dropped", exactEmailIlike("  a@b.test "), "a@b.test")

const OTHERS = ["annaxlee@example.test", "anna.lee@example.test", "annalee@example.test", "anna__lee@example.test", "xanna_lee@example.test"]
for (const own of ["anna_lee@example.test", "anna%lee@example.test", "anna\\lee@example.test", "anna*lee@example.test"]) {
  for (const other of OTHERS) check(`${own} does not find ${other}`, databaseIlike(other, exactEmailIlike(own)), false)
}
check("an underscore address finds itself", databaseIlike("anna_lee@example.test", exactEmailIlike("anna_lee@example.test")), true)
check("a percent address finds itself", databaseIlike("anna%lee@example.test", exactEmailIlike("anna%lee@example.test")), true)
check("a backslash address finds itself", databaseIlike("anna\\lee@example.test", exactEmailIlike("anna\\lee@example.test")), true)
check("capital letters still match", databaseIlike("Anna_Lee@Example.test", exactEmailIlike("anna_lee@example.test")), true)

// --- the comparison -------------------------------------------------------------------------------
check("same ignoring case and outer spaces", sameEmail(" Anna_Lee@Example.test ", "anna_lee@example.TEST"), true)
check("one character apart", sameEmail("annaxlee@example.test", "anna_lee@example.test"), false)
check("two empty addresses are not the same", sameEmail("", " "), false)
check("two missing addresses are not the same", sameEmail(null, undefined), false)
check("an inner space counts", sameEmail("anna lee@example.test", "annalee@example.test"), false)
check("normalize a non-text value", normalizeEmail(undefined), "")

// --- a small in-memory database --------------------------------------------------------------------
type Row = Record<string, unknown>
function fakeDatabase(tables: Record<string, Row[]>) {
  const log: string[] = []
  const from = (table: string) => {
    let rows = tables[table] ?? []
    let patch: Row | null = null
    let single = false
    const q: Record<string, unknown> = {}
    const chain = (fn: (...a: never[]) => void) => (...a: never[]) => { fn(...a); return q }
    q.select = chain(() => { log.push(`select ${table}`) })
    q.update = chain((p: Row) => { patch = p; log.push(`update ${table}`) })
    q.insert = chain((p: Row) => {
      log.push(`insert ${table}`)
      const made = { id: `${table}-${(tables[table] ?? []).length + 1}`, ...p }
      tables[table] = [...(tables[table] ?? []), made]
      rows = [made]
    })
    q.delete = chain(() => { log.push(`delete ${table}`) })
    q.eq = chain((c: string, v: unknown) => { rows = rows.filter((r) => r[c] === v) })
    q.is = chain((c: string, v: unknown) => { rows = rows.filter((r) => (r[c] ?? null) === v) })
    q.in = chain((c: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[c])) })
    q.ilike = chain((c: string, v: string) => { rows = rows.filter((r) => databaseIlike(String(r[c] ?? ""), v)) })
    q.limit = chain(() => {})
    q.order = chain(() => {})
    q.maybeSingle = chain(() => { single = true })
    q.single = chain(() => { single = true })
    q.then = (resolve: (v: unknown) => void) => {
      if (patch) for (const r of rows) Object.assign(r, patch)
      resolve({ data: single ? rows[0] ?? null : rows, error: null })
    }
    return q
  }
  return { client: { from } as unknown as SupabaseClient, tables, log }
}

const VENDOR = "vendor-org" as unknown as OrgId
const tokenFor = (email: string): MagicTokenForAttach => ({
  token: "fictional-token",
  org_id: "agency-org",
  project_id: null,
  vendor_email: email,
  scope_item_id: null,
  scope_item_name: "Edit",
  scope_item_description: null,
  business_criteria_required: null,
  expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  attached_inbox_id: null,
})

async function main() {
  // --- the attach step refuses by itself, before touching the database ----------------------------
  for (const [label, own] of [
    ["one character apart", "anna_lee@example.test"],
    ["no account address", null],
    ["an empty account address", ""],
  ] as const) {
    const db = fakeDatabase({})
    const result = await attachMagicTokenToPartnerInbox(db.client, { tokenRow: tokenFor("annaxlee@example.test"), partnerId: VENDOR, vendorEmail: own })
    check(`attach refused: ${label}`, result.attached, false)
    check(`attach refused: ${label}, nothing read or written`, db.log, [])
  }
  check("attach refused: neither has an address", (await attachMagicTokenToPartnerInbox(fakeDatabase({}).client, { tokenRow: tokenFor(""), partnerId: VENDOR, vendorEmail: "" })).attached, false)

  // --- the vendor's own invitation still attaches when the capital letters differ -----------------
  {
    const token = tokenFor("Anna_Lee@Example.test ")
    const db = fakeDatabase({ rfp_magic_tokens: [token as unknown as Row] })
    const result = await attachMagicTokenToPartnerInbox(db.client, { tokenRow: token, partnerId: VENDOR, vendorEmail: "anna_lee@example.test" })
    check("own invitation attaches", result.attached, true)
    check("own invitation is linked to the vendor", db.tables.partner_rfp_inbox?.[0]?.vendor_org_id, VENDOR)
  }

  // --- awarded work is claimed only for the exact address -----------------------------------------
  {
    const db = fakeDatabase({
      partnerships: [
        { id: "own", partner_email: "Anna_Lee@example.test", vendor_org_id: null, status: "pending" },
        { id: "other", partner_email: "annaxlee@example.test", vendor_org_id: null, status: "pending" },
      ],
      project_assignments: [{ partnership_id: "own" }, { partnership_id: "other" }],
    })
    await claimAwardedGhostPartnershipsByEmail(db.client, { partnerId: VENDOR, vendorEmail: "anna_lee@example.test" })
    const byId = Object.fromEntries(db.tables.partnerships.map((r) => [r.id, r.vendor_org_id]))
    check("own award claimed, the other person's left alone", byId, { own: VENDOR, other: null })
  }

  // --- an award finds the vendor's own partnership row, by exact address -------------------------
  {
    const AGENCY = "agency-org" as unknown as OrgId
    const db = fakeDatabase({
      partnerships: [
        { id: "other", lead_org_id: AGENCY, partner_email: "annaxlee@example.test", vendor_org_id: null, status: "terminated" },
        { id: "own", lead_org_id: AGENCY, partner_email: "Anna_Lee@example.test", vendor_org_id: null, status: "terminated" },
      ],
    })
    const params = { agencyId: AGENCY, partnerIdForResolution: null, vendorEmail: "anna_lee@example.test", vendorDisplayName: "Anna" }
    check("award resolves to the exact address", await resolvePartnershipForAward(db.client, params), { partnershipId: "own" })
  }
  check("filter value quoted", quotedFilterValue('a"b\\c,d)@example.test'), '"a\\"b\\\\c,d)@example.test"')

  console.log(`email-match: ${passed} assertions passed`)
}

void main()
