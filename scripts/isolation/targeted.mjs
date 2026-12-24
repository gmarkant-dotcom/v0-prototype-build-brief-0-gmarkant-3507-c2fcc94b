// Targeted attacks: the ones that need a story and not only a row. One line per attack, with what happened.
import { uid } from "./world.mjs"

export async function targeted(w) {
  const { db, q, id, org, tables, cols, colsOf, pk, rows, as, attempt, quietly, has } = w
  const lines = []
  const say = (name, result) => lines.push(`attack | ${name} | ${result}`)
  /** Runs one statement as a person: "refused", "nothing" or "WORKED". */
  const word = (x) => (x.refused ? "refused" : (x.affectedRows || x.rows?.length) ? "WORKED" : "nothing")
  const once = (who, f, code) => as(who, () => attempt(f), code)
  const insert = (t, o) => {
    const ks = colsOf(t).filter((c) => !c.g && o[c.c] !== null && o[c.c] !== undefined)
    return db.query(`INSERT INTO "${t}"(${ks.map((c) => `"${c.c}"`)}) VALUES (${ks.map((_, i) => `$${i + 1}`)})`, ks.map((c) => (c.u === "jsonb" ? JSON.stringify(o[c.c]) : o[c.c])))
  }

  // 1. A company nobody knows makes itself a relationship, to be allowed to read the other's profile.
  for (const [who, status] of [["free", "pending"], ["free", "active"], ["str", "pending"]])
    say(`${who === "free" ? "unpaid agency" : "vendor"} creates a ${status} relationship`, word(await once(who, () => insert("partnerships", { lead_org_id: org[who], vendor_org_id: org.v1, partner_email: "v1@example.test", status }))))

  // 2. A company that has not paid uses paid features directly in the database.
  for (const t of ["projects", "clients", "agency_library_documents", "rfp_magic_tokens", "partner_rfp_inbox", "rfp_records", "payment_milestones", "source_documents", "ledger_entries", "budget_lines"]) {
    const o = { ...rows[7][t][0], id: crypto.randomUUID() }
    for (const c of colsOf(t).filter((c) => c.u === "uuid" && c.c !== "id")) o[c.c] = ["org_id", "lead_org_id"].includes(c.c) ? org.free : ["created_by", "user_id"].includes(c.c) ? id.free : null
    if ("token" in o) o.token = "q"
    say(`unpaid agency adds ${t}`, word(await once("free", () => insert(t, o))))
  }
  // Its access ended: what it has stays readable, and closed for writing.
  await db.exec("BEGIN")
  await db.query("UPDATE organizations SET is_paid = false WHERE id = $1", [org.a1])
  await db.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id.a1, role: "authenticated", email: "a1@example.test", aal: "aal1" })])
  await db.exec("SET LOCAL ROLE authenticated")
  for (const [t, c] of [["projects", "name"], ["clients", "name"], ["agency_library_documents", "label"], ["rfp_magic_tokens", "status"]]) {
    if (!has(t, c)) continue
    const at = rows[7][t][0].id
    const read = await attempt(() => db.query(`SELECT 1 FROM "${t}" WHERE id = $1`, [at]))
    const write = await attempt(() => db.query(`UPDATE "${t}" SET "${c}" = "${c}" WHERE id = $1`, [at]))
    const del = await attempt(() => db.query(`DELETE FROM "${t}" WHERE id = $1`, [at]))
    say(`agency whose access ended, own ${t}`, `read ${word(read)}, change ${word(write)}, delete ${del.refused && /foreign key/.test(del.refused) ? "ALLOWED" : word(del)}`)
  }
  await db.exec("ROLLBACK")

  // 3. A payment the vendor confirmed is changed afterwards.
  const M = rows[7].payment_milestones[0].id
  const change = {
    amount: () => db.query("UPDATE payment_milestones SET amount = 99999 WHERE id = $1", [M]),
    currency: () => db.query("UPDATE payment_milestones SET currency = 'EUR' WHERE id = $1", [M]),
    vendor: () => db.query("UPDATE payment_milestones SET partnership_id = $2 WHERE id = $1", [M, uid(7, 901)]),
    title: () => db.query("UPDATE payment_milestones SET title = 'x' WHERE id = $1", [M]),
    deletion: () => db.query("DELETE FROM payment_milestones WHERE id = $1", [M]),
  }
  for (const [what, f] of Object.entries(change)) if (what !== "currency" || has("payment_milestones", "currency")) say(`confirmed payment, agency ${what === "deletion" ? "deletes it" : `changes its ${what}`}`, word(await once("a1", f)))

  // 4. An accepted cost is changed. Does anything remember it?
  await quietly(() => db.query("UPDATE ledger_entries SET review_state = 'accepted', reviewed_at = now(), reviewed_by = $1 WHERE id = $2", [id.a1, rows[7].ledger_entries[0].id]))
  say("accepted ledger entry, agency changes its amount", await as("a1", async () => {
    const count = async () => (has("money_history", "org_id") ? (await db.query("SELECT count(*)::int n FROM money_history WHERE org_id = $1", [org.a1])).rows[0].n : 0)
    const before = await count()
    const x = await attempt2(() => db.query("UPDATE ledger_entries SET amount = 77 WHERE id = $1", [rows[7].ledger_entries[0].id]))
    return `${word(x)}, ${(await count()) - before} history rows`
  }))
  async function attempt2(f) {
    try { return await f() } catch (e) { return { refused: e.message } }
  }

  // 5. A message in the other side's bell.
  const kind = rows[7].notifications[0].type
  for (const [name, who] of [["stranger vendor", "str"], ["unpaid agency", "free"], ["other vendor", "v2"], ["vendor whose relationship ended", "vx"], ["VENDOR", "v1"]])
    say(`${name} writes a notification to the agency`, word(await once(who, () => db.query("INSERT INTO notifications(user_id, type, title, message, link) VALUES ($1, $2, 't', 'm', 'https://example.test/x')", [id.a1, kind]))))

  // 6. A sign-up that says it is an administrator, has paid, and belongs to agency A.
  await db.query("INSERT INTO auth.users(id, email, email_confirmed_at, raw_user_meta_data) VALUES ($1, 'claims@example.test', now(), $2)", [
    uid(1, 77), JSON.stringify({ role: "agency", is_admin: true, is_paid: true, is_lead_agency: true, company_name: "E", active_org_id: org.a1, org_id: org.a1 }),
  ])
  const c = (await q("SELECT p.is_admin, p.is_paid, o.is_paid opaid, o.is_lead_agency lead, m.org_id = $1 AS inside FROM profiles p JOIN org_members m ON m.user_id = p.id JOIN organizations o ON o.id = m.org_id WHERE p.id = $2", [org.a1, uid(1, 77)]))[0]
  say("sign-up that claims rights", `administrator ${!!c.is_admin}, paid ${!!c.is_paid || !!c.opaid}, lead agency ${!!c.lead}, inside agency A ${!!c.inside}`)

  // 7. A person who was removed from the company.
  await db.exec("BEGIN")
  await db.exec("SET LOCAL session_replication_role = replica")
  await db.query("DELETE FROM org_members WHERE user_id = $1", [id.a2])
  await db.exec("SET LOCAL session_replication_role = origin")
  await db.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id.a2, role: "authenticated", email: "a2@example.test", aal: "aal1" })])
  await db.exec("SET LOCAL ROLE authenticated")
  for (const t of tables) {
    const x = await attempt(() => db.query(`SELECT 1 FROM "${t}"`))
    if (x.rows?.length) say(`person removed from the company still reads ${t}`, `${x.rows.length} rows`)
  }
  await db.exec("ROLLBACK")

  // 8. The right password, the second code not entered: the functions that run with the owner's rights.
  for (const [name, sql] of [
    ["switches company", `SELECT set_active_org('${org.a1}')`],
    ["reads the companies it belongs to", "SELECT * FROM current_user_org_ids()"],
    ["reads the public vendor list", "SELECT * FROM discoverable_profiles()"],
    ["reads its own profile", has("money_history", "org_id") ? "SELECT * FROM my_profile()" : "SELECT * FROM profiles WHERE id = auth.uid()"],
    ["reads its colleagues' profiles", `SELECT id FROM profiles WHERE id = '${id.a1}'`],
  ])
    for (const [code, said] of [["aal1", "code not entered"], ["aal2", "code entered"]]) say(`person with two-step sign-in, ${said}, ${name}`, word(await once("a3", () => db.query(sql), code)))

  // 9. Company B points its own rows at company A's.
  for (const who of ["b1", "v2"])
    for (const t of tables) {
      const s = rows[8][t]?.[0]
      if (!s) continue
      for (const c of cols.filter((c) => c.t === t && c.u === "uuid" && c.c !== "id" && s[c.c])) {
        const v = String(s[c.c])
        const to = v.startsWith("8") ? `7${v.slice(1)}` : { [org.b1]: org.a1, [org.v2]: org.v1, [id.b1]: id.a1, [id.v2]: id.v1 }[v]
        if (!to) continue
        const where = pk[t].map((k) => `"${k}" = '${s[k]}'`).join(" AND ")
        const upd = await once(who, () => db.query(`UPDATE "${t}" SET "${c.c}" = '${to}' WHERE ${where}`))
        const o = { ...s, [c.c]: to }
        if ("id" in o) o.id = crypto.randomUUID()
        if ("token" in o) o.token = `q${Math.random()}`
        const ins = await once(who, () => insert(t, o))
        const did = [upd.affectedRows && "change", (ins.affectedRows || /unique/.test(ins.refused ?? "")) && "add"].filter(Boolean)
        if (did.length) say(`${who === "b1" ? "other agency" : "other vendor"} points ${t}.${c.c} at agency A or vendor 1`, did.join(" and "))
      }
    }

  // 10. Photos. The limits themselves are enforced by the file storage service, from these values.
  if ((await q("SELECT to_regclass('storage.buckets') t"))[0].t) {
    const b = (await q("SELECT file_size_limit::int s, allowed_mime_types m FROM storage.buckets WHERE id = 'avatars'"))[0]
    say("photo storage limits", `${b.s ?? "no size limit"}, ${b.m?.join(" ") ?? "any type"}`)
    await db.query("INSERT INTO storage.objects(bucket_id, name) VALUES ('avatars', $1), ('avatars', $2)", [`${id.a1}/1.png`, `${id.v1}/1.png`])
    for (const [name, who] of [["visitor", null], ["stranger vendor", "str"], ["VENDOR", "v1"]])
      say(`${name} lists the photo storage`, `${(await once(who, () => db.query("SELECT name FROM storage.objects"))).rows?.length ?? "refused"} files`)
  }
  return lines
}
