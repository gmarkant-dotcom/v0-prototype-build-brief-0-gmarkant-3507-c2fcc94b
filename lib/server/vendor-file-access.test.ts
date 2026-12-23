/** Tests for lib/server/vendor-file-access.ts. Run: npx -y tsx lib/server/vendor-file-access.test.ts */
import assert from "node:assert"

process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_teststore_fictional"

import { parseOurBlobUrl } from "./storage-ownership"
import { vendorFileDecision } from "./vendor-file-access"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

type Row = Record<string, any>
type Args = Parameters<typeof vendorFileDecision>
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const PROJECT = id(1)
const MINE = id(2) // my company's assignment
const THEIRS = id(3) // another vendor's assignment on the same project
const ME = id(10)
const COLLEAGUE = id(11)
const STRANGER = id(12)
const MY_ORG = id(20)
const OTHER_ORG = id(21)
const MY_INBOX = id(30)
const OTHER_INBOX = id(31)
const HOST = "https://teststore.private.blob.vercel-storage.com"

/** A small stand-in for the database client: equality and list filters over fixed rows. */
function client(tables: Record<string, Row[]>, awardedProjects: string[] = [], failing: string | null = null) {
  const read = (row: Row, column: string) => column.split(".").reduce<any>((v, k) => v?.[k], row)
  return {
    rpc: async (_name: string, args: { p_project_ids: string[] }) => ({
      data: awardedProjects.filter((p) => args.p_project_ids.includes(p)).map((p) => ({ id: p, org_id: id(99) })),
      error: null,
    }),
    from(table: string) {
      let rows = tables[table] ?? []
      const answer = () => (failing === table ? { data: null, error: { code: "XX000", message: "down" } } : { data: rows, error: null })
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => ((rows = rows.filter((r) => read(r, c) === v)), q),
        in: (c: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(read(r, c)))), q),
        maybeSingle: async () => ({ ...answer(), data: answer().data?.[0] ?? null }),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
      }
      return q
    },
  } as unknown as Args[0]["session"]
}

const assignments = [
  { id: MINE, project_id: PROJECT, partnerships: { vendor_org_id: MY_ORG } },
  { id: THEIRS, project_id: PROJECT, partnerships: { vendor_org_id: OTHER_ORG } },
]
const doc = (folder: string, over: Row = {}): Row => {
  const blob_path = `projects/${PROJECT}/${folder}/1_file.pdf`
  return { project_id: PROJECT, assignment_id: null, uploaded_by: STRANGER, visibility: "all_partners", blob_path, blob_url: `${HOST}/${blob_path}`, ...over }
}

async function decide(path: string, opts: { docs?: Row[]; awarded?: boolean; orgs?: string[]; failing?: string } = {}) {
  const ref = parseOurBlobUrl(`${HOST}/${path}`)
  assert.ok(ref, `the test's own address must parse: ${path}`)
  const session = client(
    {
      project_assignments: assignments,
      partner_rfp_inbox: [
        { id: MY_INBOX, vendor_org_id: MY_ORG },
        { id: OTHER_INBOX, vendor_org_id: OTHER_ORG },
      ],
      org_members: [
        { org_id: MY_ORG, user_id: ME },
        { org_id: MY_ORG, user_id: COLLEAGUE },
        { org_id: OTHER_ORG, user_id: STRANGER },
      ],
    },
    opts.awarded ? [PROJECT] : [],
    opts.failing ?? null
  )
  const service = client(
    {
      project_documents: opts.docs ?? [],
      rfp_magic_tokens: [
        { token: "joined", attached_inbox_id: MY_INBOX },
        { token: "not-joined", attached_inbox_id: null },
        { token: "theirs", attached_inbox_id: OTHER_INBOX },
      ],
    },
    [],
    opts.failing ?? null
  )
  return vendorFileDecision({ session, service, userId: ME, orgIds: (opts.orgs ?? [MY_ORG]) as unknown as Args[0]["orgIds"] }, ref)
}

async function main() {
  const mine = `projects/${PROJECT}/assignments/${MINE}/1_file.pdf`
  const theirs = `projects/${PROJECT}/assignments/${THEIRS}/1_file.pdf`
  const shared = `projects/${PROJECT}/shared/1_file.pdf`
  const onMine = doc(`assignments/${MINE}`, { assignment_id: MINE, visibility: "assignment" })
  const onTheirs = doc(`assignments/${THEIRS}`, { assignment_id: THEIRS, visibility: "assignment" })

  check("a document on my company's assignment", await decide(mine, { docs: [onMine] }), "allowed")
  check("the same, marked for the agency only", await decide(mine, { docs: [{ ...onMine, visibility: "agency_only" }] }), "refused")
  check("a document on another vendor's assignment", await decide(theirs, { docs: [onTheirs], awarded: true }), "refused")
  check("shared with all, my company awarded", await decide(shared, { docs: [doc("shared")], awarded: true }), "allowed")
  check("shared with all, my company not awarded", await decide(shared, { docs: [doc("shared")] }), "refused")
  check("filed as shared, but for the agency only", await decide(shared, { docs: [doc("shared", { visibility: "agency_only" })], awarded: true }), "refused")
  check("a file under the project with no record", await decide(shared, { awarded: true }), "refused")
  check("a document I uploaded", await decide(shared, { docs: [doc("shared", { uploaded_by: ME, visibility: "assignment" })] }), "allowed")
  check(
    "a second record in my favour does not outweigh the agency's own",
    await decide(shared, { docs: [doc("shared", { visibility: "agency_only" }), doc("shared", { uploaded_by: ME })], awarded: true }),
    "refused"
  )
  check("a record of mine naming another vendor's file", await decide(theirs, { docs: [onTheirs, { ...onTheirs, uploaded_by: ME }] }), "refused")
  check("a record whose address names another file", await decide(mine, { docs: [{ ...onMine, blob_url: `${HOST}/${theirs}` }] }), "refused")
  check("no company", await decide(mine, { docs: [onMine], orgs: [] }), "refused")

  check("my own bid attachment", await decide(`partner-rfp-bids/${ME}/${MY_INBOX}/1-bid.pdf`), "allowed")
  check("a colleague's, on our request", await decide(`partner-rfp-bids/${COLLEAGUE}/${MY_INBOX}/1-bid.pdf`), "allowed")
  check("another company's", await decide(`partner-rfp-bids/${STRANGER}/${OTHER_INBOX}/1-bid.pdf`), "refused")
  check("another company's person, our request", await decide(`partner-rfp-bids/${STRANGER}/${MY_INBOX}/1-bid.pdf`), "refused")
  check("a colleague's, on another company's request", await decide(`partner-rfp-bids/${COLLEAGUE}/${OTHER_INBOX}/1-bid.pdf`), "refused")

  check("sent as a guest, now joined to my company's request", await decide("rfp-guest-uploads/joined/a.pdf"), "allowed")
  check("sent as a guest, not joined to a request yet", await decide("rfp-guest-uploads/not-joined/a.pdf"), "refused")
  check("another company's, sent as a guest", await decide("rfp-guest-uploads/theirs/a.pdf"), "refused")
  check("a guest link that does not exist", await decide("rfp-guest-uploads/fictional/a.pdf"), "refused")
  check("my own certificate", await decide(`partner-documents/${ME}/coi/1-a.pdf`), "allowed")
  check("somebody else's certificate", await decide(`partner-documents/${STRANGER}/coi/1-a.pdf`), "refused")

  check("not a kind this route opens: the agency's library", await decide(`agency-library/${ME}/1-a.pdf`), "unknown_kind")
  for (const failing of ["project_documents", "project_assignments"]) {
    await assert.rejects(decide(mine, { docs: [onMine], failing }))
    passed++
  }
  console.log(`vendor-file-access: ${passed} passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
