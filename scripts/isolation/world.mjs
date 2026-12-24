// The people and rows the attack test uses: two paid agencies, vendors in every state, one row in every table
// for each of two separate worlds (agency A with vendor 1, agency B with vendor 2). All fictional.
import { open } from "./open.mjs"

export const uid = (w, k) => `${w}0000000-0000-4000-8000-${String(k).padStart(12, "0")}`

/** Who tries. `code` says whether that session has entered the second sign-in code. */
export const ACTORS = [
  ["visitor", null],
  ["stranger vendor", "str"],
  ["unpaid agency", "free"],
  ["other vendor", "v2"],
  ["other agency", "b1"],
  ["invited vendor, not accepted", "vp"],
  ["vendor whose relationship ended", "vx"],
  ["VENDOR", "v1"],
  ["VENDOR colleague", "v1b"],
  ["AGENCY colleague", "a2"],
  ["AGENCY colleague, code not entered", "a3", "aal1"],
  ["AGENCY colleague, code entered", "a3", "aal2"],
  ["AGENCY", "a1"],
]

const PEOPLE = { a1: "agency", a2: "agency", b1: "agency", v1: "partner", v2: "partner", vp: "partner", free: "agency", str: "partner", vx: "partner", v1b: "partner", a3: "agency" }

// Foreign keys over two columns are not found by the one-column search below.
const POINTS_AT = {
  "budget_category_merges.from_category_id": "budget_project_categories",
  "budget_document_ingests.document_id": "source_documents",
  "budget_document_ingests.project_id": "projects",
  "budget_lines.category_id": "budget_project_categories",
  "ledger_entries.source_document_id": "source_documents",
  "ledger_entries.category_id": "budget_project_categories",
  "ledger_entries.original_category_id": "budget_project_categories",
  "ledger_entries.budget_line_id": "budget_lines",
  "vendor_expertise_assignments.tag_id": "vendor_expertise_tags",
  "vendor_expertise_assignments.partnership_id": "partnerships",
  "vendor_invoices.document_id": "source_documents",
  "vendor_invoice_readings.category_id": "budget_project_categories",
  "vendor_invoice_readings.budget_line_id": "budget_lines",
}

// The state a real row would be in. `null` leaves the column empty.
const FIXED = {
  projects: { status: "active" },
  partnerships: { status: "active" },
  project_assignments: { status: "awarded", awarded_at: new Date(), agency_set_by: null },
  partner_rfp_responses: { status: "submitted" },
  project_documents: { visibility: "agency_only" },
  onboarding_packages: { status: "sent" },
  source_documents: { uploader_side: "agency", kind: "file", visible_to_vendor: false },
  rfp_magic_tokens: { status: "pending" },
  ledger_entries: { amount: 5 },
  budget_lines: { unit_label: "day" },
  vendor_invoices: { status: "submitted", content_type: "application/pdf", decided_at: null, decided_by: null, return_reason: null, withdrawn_at: null, milestone_id: null, invoice_number: "F-1", invoice_date: "2026-01-02" },
  vendor_invoice_readings: { state: "read", error_code: null, currency: "USD", amount: 1, invoice_number: "F-1", confidence: 0.5, attempts: 1 },
  payment_milestone_receipts: { confirmed_currency: "USD" },
  money_history: { record_id: uid(9, 2), actor_side: "agency" },
  file_opens: { kind: "project_document", file_name: "SECRET.pdf" },
}

// Old homes of private values: migrations 106, 108, 110 and 131 moved them to tables of their own.
const MOVED = {
  partnerships: ["partnership_notes", "reliability_summary", "reliability_summary_generated_at"],
  partner_rfp_responses: ["composite_score", "ai_summary_short", "ai_summary_detailed", "ai_summary_generated_at"],
  payment_milestones: ["notes"],
  project_assignments: ["notes"],
}

export async function world({ upTo, storage } = {}) {
  const db = await open({ upTo, storage })
  const q = async (s, p) => (await db.query(s, p)).rows
  /** For set-up that a person could not do, with the triggers of the tables switched off. */
  const quietly = async (f) => {
    await db.exec("SET session_replication_role = replica")
    try {
      return await f()
    } finally {
      await db.exec("SET session_replication_role = origin")
    }
  }

  // People come in through the real sign-up trigger.
  const id = {}
  const org = {}
  let n = 1
  for (const [k, role] of Object.entries(PEOPLE)) {
    id[k] = uid(1, n++)
    await db.query("INSERT INTO auth.users(id, email, email_confirmed_at, raw_user_meta_data) VALUES ($1, $2, now(), $3)", [
      id[k], `${k}@example.test`, JSON.stringify({ role, full_name: k, company_name: `Co ${k}` }),
    ])
    org[k] = (await q("SELECT org_id FROM org_members WHERE user_id = $1", [id[k]]))[0].org_id
  }

  await db.exec("SET session_replication_role = replica")
  for (const [k, boss] of [["a2", "a1"], ["a3", "a1"], ["v1b", "v1"]]) {
    await db.query("UPDATE org_members SET org_id = $1, role = 'member' WHERE user_id = $2", [org[boss], id[k]])
    await db.query("UPDATE profiles SET active_org_id = $1 WHERE id = $2", [org[boss], id[k]])
    org[k] = org[boss]
  }
  await db.query("UPDATE organizations SET is_paid = true, is_lead_agency = true WHERE id = ANY ($1)", [[org.a1, org.b1]])
  await db.query("UPDATE profiles SET is_paid = true WHERE id = ANY ($1)", [[id.a1, id.a2, id.a3, id.b1]])
  await db.query("INSERT INTO auth.mfa_factors VALUES ($1, $2, 'phone', 'totp', 'verified', now(), now())", [uid(1, 90), id.a3])

  const cols = await q(`SELECT c.table_name t, c.column_name c, c.udt_name u, c.is_nullable = 'NO' nn, c.column_default d, (c.is_generated = 'ALWAYS' OR c.identity_generation = 'ALWAYS') g
    FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND b.table_type = 'BASE TABLE' ORDER BY c.table_name, c.ordinal_position`)
  const strip = (rows) => rows.map((r) => ({ ...r, t: r.t.replace(/^public\.|"/g, "") }))
  const checks = strip(await q("SELECT conrelid::regclass::text t, pg_get_constraintdef(oid) d FROM pg_constraint WHERE contype = 'c' AND connamespace = 'public'::regnamespace"))
  const fks = strip(await q(`SELECT conrelid::regclass::text t, (SELECT attname FROM pg_attribute WHERE attrelid = conrelid AND attnum = conkey[1]) c, confrelid::regclass::text r
    FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace AND array_length(conkey, 1) = 1`)).map((f) => ({ ...f, r: f.r.replace(/"/g, "") }))
  const pk = {}
  for (const r of strip(await q(`SELECT i.indrelid::regclass::text t, a.attname c FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
    JOIN pg_class k ON k.oid = i.indrelid WHERE i.indisprimary AND k.relnamespace = 'public'::regnamespace ORDER BY a.attnum`))) (pk[r.t] ??= []).push(r.c)

  const tables = [...new Set(cols.map((c) => c.t))]
  const colsOf = (t) => cols.filter((c) => c.t === t)
  // Numbered by name, so that a new table does not renumber the others in the same run.
  const rowId = (w, t) => uid(w, 100 + tables.indexOf(t))
  const sides = {
    7: { lead: org.a1, ven: org.v1, leadUser: id.a1, venUser: id.v1, mail: "v1@example.test" },
    8: { lead: org.b1, ven: org.v2, leadUser: id.b1, venUser: id.v2, mail: "v2@example.test" },
  }
  const problems = []

  async function valueFor(w, t, c) {
    const x = sides[w]
    const name = `${t}.${c.c}`
    const fk = fks.find((f) => f.t === t && f.c === c.c)
    const list = checks.filter((k) => k.t === t).map((k) => k.d).find((d) => new RegExp(`\\(\\(?"?${c.c}"? = ANY`).test(d))
    if (FIXED[t] && c.c in FIXED[t]) return FIXED[t][c.c] ?? undefined
    if (POINTS_AT[name]) return rowId(w, POINTS_AT[name])
    if (t === "bid_evaluation_scores" && c.c.startsWith("rfp_")) return undefined
    if (name === "budget_category_merges.into_category_id") return uid(w, 950)
    if (c.c === "content_sha256") return "a".repeat(64)
    if (c.c === "id" && c.u === "uuid") return rowId(w, t)
    if (c.c === "vendor_org_id") return x.ven
    if (["lead_org_id", "org_id", "owner_org_id", "actor_org_id"].includes(c.c)) return x.lead
    if (["partner_email", "recipient_email", "vendor_email"].includes(c.c)) return x.mail
    if (name === "partnership_profile_context.user_id") return x.venUser
    if (fk && (fk.r === "profiles" || fk.r.endsWith("users"))) return x.leadUser
    if (c.u === "uuid" && /user_id|_by$|sender_id|actor_id/.test(c.c)) return x.leadUser
    if (fk && fk.r === t) return undefined
    if (fk) return rowId(w, fk.r)
    if (list) return list.match(/'([^']+)'/)[1]
    if (/_archived|archived_at|voided_at|declined_at|closed_at|void_reason|error_code/.test(c.c)) return undefined
    if (c.d !== null && c.u !== "text" && c.u !== "jsonb") return undefined
    if (c.u === "text") return `SECRET-${w}-${name}`
    if (c.u === "jsonb") return c.c === "response_ids" ? "[]" : JSON.stringify(c.d?.startsWith("'[") ? [{ s: `SECRET-${w}` }] : { s: `SECRET-${w}` })
    if (["numeric", "int4", "int8"].includes(c.u)) return 1
    if (["timestamptz", "date"].includes(c.u)) return new Date(Date.now() + 864e5)
    if (c.u === "bool") return true
    if (c.u.startsWith("onboarding")) return (await q("SELECT enumlabel e FROM pg_enum JOIN pg_type y ON y.oid = enumtypid WHERE typname = $1 ORDER BY enumsortorder LIMIT 1", [c.u]))[0].e
    return undefined
  }

  const rows = { 7: {}, 8: {} }
  for (const w of [7, 8])
    for (const t of tables) {
      if (["profiles", "organizations", "org_members"].includes(t)) continue
      const row = {}
      for (const c of colsOf(t)) {
        if (c.g) continue
        const v = await valueFor(w, t, c)
        if (v !== undefined) row[c.c] = v
      }
      const k = Object.keys(row)
      try {
        const made = await db.query(`INSERT INTO public."${t}"(${k.map((z) => `"${z}"`)}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING *`, k.map((z) => row[z]))
        rows[w][t] = made.rows
      } catch (e) {
        problems.push(`${w} ${t}: ${e.message}`)
        rows[w][t] = []
      }
    }
  for (const [k, status, i] of [["vp", "pending", 901], ["vx", "terminated", 902]]) {
    rows[7].partnerships.push(...(await q("INSERT INTO partnerships(id, lead_org_id, vendor_org_id, partner_email, status) VALUES ($1, $2, $3, $4, $5) RETURNING *", [uid(7, i), org.a1, org[k], `${k}@example.test`, status])))
  }

  // Every private profile column holds something, so that an empty answer means "refused" and not "nothing there".
  const has = (t, c) => cols.some((x) => x.t === t && x.c === c)
  const legalInProfile = upTo !== undefined && upTo < 131
  await db.exec(`UPDATE profiles SET rate_info = '{"by_partnership_id": {"${rowId(7, "partnerships")}": {"hourly_rate": "999"}, "${uid(9, 1)}": {"hourly_rate": "FOR ANOTHER AGENCY"}}}', payment_terms = 'net_45', payment_terms_custom = 'TERMS',
    default_terms = '{"s": "DEFAULT TERMS"}', credentials = '[{"s": "CREDENTIAL"}]', notification_preferences = '{"s": true}'
    ${legalInProfile ? ", legal_ein = 'EIN-' || email, legal_address = 'ADDRESS'" : ""}`)
  if (has("organization_legal_details", "org_id")) {
    await db.exec("DELETE FROM organization_legal_details")
    await db.exec("INSERT INTO organization_legal_details(org_id, legal_ein, legal_address) SELECT id, 'EIN-' || name, 'ADDRESS' FROM organizations")
    rows[7].organization_legal_details = await q("SELECT * FROM organization_legal_details WHERE org_id = ANY ($1)", [[org.a1, org.v1]])
  }
  rows[7].profiles = await q("SELECT * FROM profiles WHERE id = ANY ($1) ORDER BY id", [[id.a1, id.v1]])
  rows[7].organizations = await q("SELECT * FROM organizations WHERE id = ANY ($1) ORDER BY id", [[org.a1, org.v1]])
  rows[7].org_members = await q("SELECT * FROM org_members WHERE org_id = ANY ($1)", [[org.a1, org.v1]])
  await db.exec("SET session_replication_role = origin")

  // The rows above were made with the triggers off. The old homes of private values are emptied, and filled again with
  // the triggers on and the server's own key: what the database refuses stays empty, as it would for real.
  for (const [t, moved] of Object.entries(MOVED))
    for (const w of [7, 8]) {
      const row = rows[w][t]?.[0]
      if (!row) continue
      await quietly(() => db.query(`UPDATE "${t}" SET ${moved.map((c) => `"${c}" = NULL`)} WHERE id = $1`, [row.id]))
      for (const c of moved) {
        const type = cols.find((x) => x.t === t && x.c === c).u
        const value = type === "jsonb" ? JSON.stringify(row[c]) : row[c]
        const kept = await db.query(`UPDATE "${t}" SET "${c}" = $2 WHERE id = $1`, [row.id, value]).then(() => true, () => false)
        if (!kept) row[c] = null
      }
    }

  /** Runs `f` as that person, in one transaction that is always undone. */
  const as = async (who, f, code = "aal1") => {
    await db.exec("BEGIN")
    try {
      const claims = who ? { sub: id[who], role: "authenticated", email: `${who}@example.test`, aal: code } : { role: "anon" }
      await db.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)])
      await db.exec(`SET LOCAL ROLE ${who ? "authenticated" : "anon"}`)
      return await f()
    } finally {
      await db.exec("ROLLBACK")
    }
  }
  /** One try inside `as`: undone afterwards, and a refusal does not end the transaction. */
  const attempt = async (f) => {
    await db.exec("SAVEPOINT s")
    try {
      return await f()
    } catch (e) {
      return { refused: e.message, code: e.code }
    } finally {
      await db.exec("ROLLBACK TO SAVEPOINT s; RELEASE SAVEPOINT s")
    }
  }
  return { db, q, id, org, tables, cols, colsOf, pk, rows, rowId, sides, problems, as, attempt, quietly, has }
}
