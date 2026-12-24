/**
 * `pnpm scenario:clean [--run <id>]`. Removes what one run created and nothing else.
 *
 * Identification is by the run record (.scenario/runs/<id>/manifest.json): the organization ids,
 * user ids and project ids the run recorded as it created them. Every table is read scoped to
 * those ids (the same scoping the trace uses) and the rows found are deleted by their own key.
 * Nothing is ever matched by name, email pattern or date.
 *
 * Order: the trace's table list in reverse, children first. Budget lines, source documents and
 * ledger entries point at projects with NO ACTION (103:494, 104:422, 104:504), so they go before
 * the project; organizations go next to last (their members cascade, 079:252); the auth users go
 * last (profiles cascade, scripts/001_create_profiles.sql:3).
 *
 * PROOF. A census of the whole database is taken before the first delete and after the last one
 * (census.ts). Clean succeeds only if every row that went away belonged to this run, every other row
 * is still there unchanged, and nothing that is left mentions the run. Do not run clean while
 * another scenario command is writing: its new rows would show up as a difference.
 *
 * The service role is used here and only here for deletes (use #3: cleaning). The run must
 * belong to the Supabase project the target gate admits, or nothing is touched.
 */
import { createClient } from "@supabase/supabase-js"
import { del, list } from "@vercel/blob"
import { censusTotal, proveClean, takeCensus } from "./census"
import { loadConfig } from "./config"
import { loadManifest, saveManifest } from "./manifest"
import { preflight } from "./runner"
import { blobStoreIdFromToken } from "./safety"
import { readAll, TABLES } from "./trace"

/** Deleted through their parents, never directly. */
const NOT_DIRECTLY = new Set(["organizations", "org_members", "profiles"])

export async function clean(runId?: string): Promise<boolean> {
  const cfg = loadConfig()
  const pre = preflight(cfg, { forClean: true })
  const m = loadManifest(runId)
  if (m.supabaseRef !== pre.ref) {
    throw new Error(`Run ${m.runId} was made against project ${m.supabaseRef}; the configured project is ${pre.ref}. Nothing deleted.`)
  }
  if (m.cleanedAt) console.log(`run ${m.runId} was cleaned at ${m.cleanedAt}; checking again`)
  const service = createClient(cfg.supabaseUrl!, cfg.serviceRoleKey!, { auth: { persistSession: false, autoRefreshToken: false } })
  let ok = true

  const before = await takeCensus(service, cfg)
  console.log(`before: ${censusTotal(before)} rows in the whole database`)

  const reading = await readAll(service, { orgIds: m.orgIds, userIds: m.userIds, projectIds: m.projectIds })

  // Files first, while the rows that name them still exist. Only URLs in the run's own store.
  const storeId = blobStoreIdFromToken(cfg.blobToken)?.toLowerCase()
  const docUrls = [...(reading.get("project_documents")?.rows.values() ?? [])].map((r) => String(r.blob_url ?? "")).filter(Boolean)
  for (const url of new Set([...m.blobUrls, ...docUrls])) {
    let host = ""
    try {
      host = new URL(url).hostname.toLowerCase()
    } catch {
      /* not a URL */
    }
    if (!storeId || !host.startsWith(`${storeId}.`)) {
      console.log(`  file kept (not in the configured staging Blob store): ${url}`)
      continue
    }
    try {
      await del(url, { token: cfg.blobToken })
      console.log(`  file deleted: ${url}`)
    } catch (e) {
      ok = false
      console.log(`  file NOT deleted: ${url}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // Budget files and vendor invoices live under budget/<organization>/ (ruling 8). The folder is listed, not
  // the rows, so a file no row names is found too. Only this run's own organizations.
  for (const org of cfg.blobToken ? m.orgIds : []) {
    try {
      const { blobs } = await list({ token: cfg.blobToken, prefix: `budget/${org}/`, limit: 1000 })
      if (blobs.length) await del(blobs.map((b) => b.url), { token: cfg.blobToken })
      if (blobs.length) console.log(`  budget files deleted: ${blobs.length}`)
    } catch (e) {
      ok = false
      console.log(`  budget files NOT deleted: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  for (const spec of [...TABLES].reverse()) {
    if (NOT_DIRECTLY.has(spec.table) || Array.isArray(spec.key)) continue
    const t = reading.get(spec.table)
    if (t?.error) {
      console.log(`  ${spec.table}: not read (${t.error}); skipped`)
      continue
    }
    const keys = [...(t?.rows.keys() ?? [])]
    if (!keys.length) continue
    for (let i = 0; i < keys.length; i += 200) {
      const batch = keys.slice(i, i + 200)
      const { error } = await service.from(spec.table).delete().in(spec.key as string, batch)
      if (error) {
        ok = false
        console.log(`  ${spec.table}: delete refused (${error.code ?? ""} ${error.message})`)
        break
      }
    }
    console.log(`  ${spec.table}: ${keys.length} row(s) deleted`)
  }

  const { error: orgErr } = await service.from("organizations").delete().in("id", m.orgIds)
  if (orgErr) {
    ok = false
    console.log(`  organizations: delete refused (${orgErr.code ?? ""} ${orgErr.message})`)
  } else {
    console.log(`  organizations: ${m.orgIds.length} deleted (members cascade)`)
  }

  const gone = await Promise.all(m.userIds.map(async (id) => ({ id, error: (await service.auth.admin.deleteUser(id)).error })))
  for (const { id, error } of gone) {
    if (error && !/not found/i.test(error.message)) {
      ok = false
      console.log(`  user ${id}: not deleted (${error.message})`)
    }
  }
  console.log(`  users: ${m.userIds.length} processed (profiles cascade)`)

  const after = await takeCensus(service, cfg)
  const ids = [m.runId, ...m.orgIds, ...m.userIds, ...m.projectIds]
  for (const keys of Object.values(m.rows)) ids.push(...keys.flatMap((k) => k.split("|")))
  for (const t of reading.values()) ids.push(...[...t.rows.keys()].flatMap((k) => k.split("|")))
  const proof = proveClean(before, after, [...new Set(ids)])
  console.log(`after: ${censusTotal(after)} rows in the whole database`)
  for (const r of proof.removed) console.log(`  ${r.table}: ${r.before} -> ${r.after} (${r.removed} removed)`)
  if (proof.problems.length) {
    ok = false
    console.log("PROOF FAILED:")
    for (const p of proof.problems) console.log(`  ${p}`)
  } else {
    console.log(`PROOF: every removed row belonged to run ${m.runId}; ${proof.untouched} other row(s) are unchanged; nothing left mentions the run`)
  }
  if (!cfg.blobToken) console.log("  files are not part of the proof: no staging Blob store is configured")

  if (ok) m.cleanedAt = new Date().toISOString()
  m.notes.push(`clean ${ok ? "completed" : "incomplete"} at ${new Date().toISOString()}`)
  saveManifest(m, { setLatest: false })
  console.log(ok ? `run ${m.runId} cleaned` : `run ${m.runId} only partly cleaned; fix the refusals above and run clean again`)
  return ok
}
