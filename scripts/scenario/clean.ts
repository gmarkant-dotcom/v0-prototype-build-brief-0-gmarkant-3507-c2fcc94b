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
 * The service role is used here and only here for deletes (use #3: cleaning). The run must
 * belong to the Supabase project the target gate admits, or nothing is touched.
 */
import { createClient } from "@supabase/supabase-js"
import { del } from "@vercel/blob"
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

  for (const id of m.userIds) {
    const { error } = await service.auth.admin.deleteUser(id)
    if (error && !/not found/i.test(error.message)) {
      ok = false
      console.log(`  user ${id}: not deleted (${error.message})`)
    }
  }
  console.log(`  users: ${m.userIds.length} processed (profiles cascade)`)

  if (ok) m.cleanedAt = new Date().toISOString()
  m.notes.push(`clean ${ok ? "completed" : "incomplete"} at ${new Date().toISOString()}`)
  saveManifest(m, { setLatest: false })
  console.log(ok ? `run ${m.runId} cleaned` : `run ${m.runId} only partly cleaned; fix the refusals above and run clean again`)
  return ok
}
