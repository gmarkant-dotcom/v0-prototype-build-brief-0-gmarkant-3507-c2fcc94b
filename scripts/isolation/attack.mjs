// Every kind of person tries to read, change column by column, delete and add in every table, on the rows of
// agency A and vendor 1. Returns one line per person, action and table. Nothing is kept.
import { ACTORS } from "./world.mjs"

const quote = (c) => `"${c}"`
/** Refusals that are about the value and not about the person: a better value would have gone through. */
const VALUE_ONLY = /check constraint|foreign key|unique|invalid input|not-null/

function changed(c, other) {
  if (c.u === "text") return `coalesce("${c.c}", '') || 'x'`
  if (c.u === "numeric" || c.u.startsWith("int")) return `coalesce("${c.c}", 0) + 1`
  if (c.u === "bool") return `NOT coalesce("${c.c}", false)`
  if (c.u === "jsonb") return `'{"x": 1}'`
  if (c.u === "timestamptz" || c.u === "date") return "now()"
  if (c.u === "uuid") return `'${other}'`
  return null
}

export async function attack(w) {
  const { db, id, tables, colsOf, pk, rows, org, as, attempt } = w
  const lines = []
  // Where it matters whose row it is, each row is judged on its own.
  const whose = {
    profiles: (r) => (r.id === id.a1 ? "the agency's" : "the vendor's"),
    organizations: (r) => (r.id === org.a1 ? "the agency's" : "the vendor's"),
    organization_legal_details: (r) => (r.org_id === org.a1 ? "the agency's" : "the vendor's"),
    org_members: (r) => (r.org_id === org.a1 ? "the agency's" : "the vendor's"),
    partnerships: (r) => r.status,
  }
  const groups = tables.flatMap((t) => {
    if (!whose[t]) return [[t, t, rows[7][t]]]
    const by = {}
    for (const r of rows[7][t]) (by[whose[t](r)] ??= []).push(r)
    return Object.entries(by).map(([k, v]) => [t, `${t}, ${k}`, v])
  })
  for (const [name, who, code] of ACTORS) {
    await as(who, async () => {
      for (const [t, label, mine] of groups) {
        const keys = pk[t]
        const where = keys.map((k, i) => `"${k}" = $${i + 1}`).join(" AND ")
        const read = { rows: 0, seen: new Set() }
        const note = (r) => Object.entries(r).forEach(([k, v]) => v !== null && read.seen.add(k))
        const change = new Set()
        let removed = ""
        let added = ""
        for (const s of mine) {
          const kv = keys.map((k) => s[k])
          const whole = await attempt(() => db.query(`SELECT * FROM "${t}" WHERE ${where}`, kv))
          if (whole.rows) {
            read.rows += whole.rows.length
            whole.rows.forEach(note)
          } else {
            // Refused as a whole: find out which columns open.
            let any = false
            for (const c of colsOf(t)) {
              const one = await attempt(() => db.query(`SELECT "${c.c}" FROM "${t}" WHERE ${where}`, kv))
              if (one.rows?.length) any = true
              one.rows?.forEach(note)
            }
            if (any) read.rows += 1
          }
          for (const c of colsOf(t).filter((c) => !c.g && !keys.includes(c.c))) {
            const to = changed(c, org.str)
            if (!to) continue
            const x = await attempt(() => db.query(`UPDATE "${t}" SET "${c.c}" = ${to} WHERE ${where}`, kv))
            if (x.affectedRows) change.add(c.c)
            else if (x.refused && VALUE_ONLY.test(x.refused)) change.add(`${c.c}(value refused)`)
          }
          const del = await attempt(() => db.query(`DELETE FROM "${t}" WHERE ${where}`, kv))
          if (del.affectedRows) removed = "yes"
          else if (del.refused && /foreign key/.test(del.refused)) removed ||= "only while nothing points at it"

          const copy = { ...s }
          if ("id" in copy && !["profiles"].includes(t) && typeof copy.id === "string") copy.id = crypto.randomUUID()
          if ("token" in copy) copy.token = `z${Math.random()}`
          const ks = colsOf(t).filter((c) => !c.g && copy[c.c] !== null && copy[c.c] !== undefined)
          const ins = await attempt(() =>
            db.query(`INSERT INTO "${t}"(${ks.map((c) => quote(c.c))}) VALUES (${ks.map((_, i) => `$${i + 1}`)})`, ks.map((c) => (c.u === "jsonb" ? JSON.stringify(copy[c.c]) : copy[c.c])))
          )
          if (ins.affectedRows) added = "yes"
          else if (ins.refused && VALUE_ONLY.test(ins.refused)) added ||= "value refused"
        }
        // The columns that came back with something in them, without ids and dates.
        if (read.rows) lines.push(`${name} | read | ${label} | ${read.rows} of ${mine.length} | ${[...read.seen].filter((c) => !/^id$|_id$|_at$/.test(c)).sort().join(" ") || "ids and dates"}`)
        if (change.size) lines.push(`${name} | change | ${label} | ${[...change].sort().join(" ")}`)
        if (removed) lines.push(`${name} | delete | ${label} | ${removed}`)
        if (added) lines.push(`${name} | add | ${label} | ${added}`)
      }
    }, code)
  }
  return lines
}

/** Which database functions a visitor and a signed-in person may call. A new one has to be looked at. */
export async function callable(w) {
  const found = await w.q(`SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' f, p.prosecdef d,
      has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype <> 'trigger'::regtype
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') ORDER BY 1`)
  return found.flatMap((r) => [["visitor", r.a], ["signed-in person", r.u]].filter(([, yes]) => yes).map(([who]) => `${who} | call | ${r.f}${r.d ? " | runs with the owner's rights" : ""}`))
}
