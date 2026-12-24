/**
 * Who opened which private file. No network.
 * Run with: npx -y tsx lib/server/file-opens.test.ts
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import type { SupabaseClient } from "@supabase/supabase-js"
import { recordFileOpen, recordStoredFileOpen } from "./file-opens"
import type { StoredBlobRef } from "./storage-ownership"

const AGENCY = "00000000-0000-4000-8000-0000000000a1"
const VENDOR = "00000000-0000-4000-8000-0000000000b1"
const PROJECT = "00000000-0000-4000-8000-0000000000c1"
const INBOX = "00000000-0000-4000-8000-0000000000d1"
const PERSON = "00000000-0000-4000-8000-0000000000e1"

function fake(rows: Record<string, unknown>, error: { code: string } | null = null) {
  const sent: Record<string, unknown>[] = []
  const client = {
    from(table: string) {
      const chain: Record<string, unknown> = { maybeSingle: async () => ({ data: rows[table] ?? null }) }
      for (const n of ["select", "eq", "limit"]) chain[n] = () => chain
      return chain
    },
    rpc: async (name: string, args: Record<string, unknown>) => (sent.push({ name, ...args }), { error }),
  }
  return { client: client as unknown as SupabaseClient, sent }
}
const ref = (pathname: string) =>
  ({ pathname, segments: pathname.split("/"), target: `https://store.example.test/${pathname}`, access: "private" }) as unknown as StoredBlobRef

async function main() {
  const errors: unknown[][] = []
  console.error = (...a: unknown[]) => void errors.push(a)

  // An agency opens a bid file: its own record. A vendor opens the same file: the vendor's record.
  const inbox = { partner_rfp_inbox: { project_id: PROJECT, lead_org_id: AGENCY, vendor_org_id: VENDOR } }
  const path = `partner-rfp-bids/${PERSON}/${INBOX}/123-budget.pdf`
  const a = fake(inbox)
  await recordStoredFileOpen(ref(path), "agency", { id: PERSON, orgIds: ["other", AGENCY] }, a.client)
  assert.deepEqual(
    [a.sent[0].name, a.sent[0].p_org_id, a.sent[0].p_person_org_id, a.sent[0].p_project_id, a.sent[0].p_file_name, a.sent[0].p_kind],
    ["record_file_open", AGENCY, AGENCY, PROJECT, "budget.pdf", "bid_attachment"])
  const v = fake(inbox)
  await recordStoredFileOpen(ref(path), "vendor", { id: PERSON, orgIds: [VENDOR] }, v.client)
  assert.equal(v.sent[0].p_org_id, VENDOR)

  // A project document a vendor opens is in the agency's record, with the vendor's company beside it.
  const d = fake({ projects: { org_id: AGENCY }, project_documents: { id: INBOX, name: "Plan.pdf" } })
  await recordStoredFileOpen(ref(`projects/${PROJECT}/shared/1-x.pdf`), "vendor", { id: PERSON, orgIds: [VENDOR] }, d.client)
  assert.deepEqual([d.sent[0].p_org_id, d.sent[0].p_person_org_id, d.sent[0].p_file_name], [AGENCY, VENDOR, "Plan.pdf"])

  // A guest's token is in the file's address and never in the record.
  const g = fake({ rfp_magic_tokens: { org_id: AGENCY, project_id: PROJECT } })
  await recordStoredFileOpen(ref("rfp-guest-uploads/secret-token/9-bid.pdf"), "agency", { id: PERSON, orgIds: [AGENCY] }, g.client)
  assert.equal(JSON.stringify(g.sent).includes("secret-token"), false)
  assert.equal(JSON.stringify(g.sent).includes("http"), false)
  assert.equal(errors.length, 0)

  // Nothing here ever throws. Before 131 nothing is reported; a real failure is.
  const open = { orgId: AGENCY, kind: "vendor_invoice", fileName: "x", personId: PERSON, personOrgIds: [AGENCY], action: "opened" } as const
  await recordFileOpen(open, fake({}, { code: "PGRST202" }).client)
  assert.equal(errors.length, 0)
  await recordFileOpen(open, fake({}, { code: "57014" }).client)
  await recordFileOpen(open, null)
  await recordFileOpen(open, { rpc: async () => { throw new Error("down") } } as unknown as SupabaseClient)
  assert.equal(errors.length, 3)

  // Every route that reads private storage records it, or is listed here with its reason.
  const NOT_A_PERSON_OPENING: Record<string, string> = {
    "app/api/agency/budget/projects/[projectId]/feeder/[documentId]/extract/route.ts": "the file is read for the AI reader; nobody is handed it",
    "app/api/uploads/finish/route.ts": "checks the first bytes of a file that was just sent",
  }
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "app", "lib"], { encoding: "utf8" }).split("\n").filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts"))
  const readers = files.filter((f) => /import \{[^}]*\bget\b[^}]*\} from ['"]@vercel\/blob['"]/.test(readFileSync(f, "utf8")))
  assert.ok(readers.length >= 9, `only ${readers.length} files read storage`)
  for (const f of readers) {
    if (f in NOT_A_PERSON_OPENING) continue
    assert.match(readFileSync(f, "utf8"), /await record(Stored)?FileOpen\(/, `${f} hands out a private file and does not record it`)
  }
  console.log(`file-opens: all passed (${readers.length} readers of private storage)`)
}
void main().catch((e) => {
  console.log(e)
  process.exit(1)
})
