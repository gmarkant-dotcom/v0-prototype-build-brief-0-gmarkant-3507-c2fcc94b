/** Tests for lib/server/agency-file-access.ts and guest-file-access.ts. Run: npx -y tsx lib/server/agency-file-access.test.ts */
import assert from "node:assert"

process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_teststore_fictional"

import { agencyFileDecision } from "./agency-file-access"
import { guestMayOpen } from "./guest-file-access"
import { parseOurBlobUrl } from "./storage-ownership"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

type Row = Record<string, any>
type Args = Parameters<typeof agencyFileDecision>
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const AGENCY = id(1)
const OTHER_AGENCY = id(2)
const VENDOR_PERSON = id(10) // never equal to the vendor's company id
const INBOX = id(20)
const OTHER_INBOX = id(21)
const BID = id(30)
const PROJECT = id(40)
const OTHER_PROJECT = id(41)
const HOST = "https://teststore.private.blob.vercel-storage.com"

function client(tables: Record<string, Row[]>, failing: string | null) {
  return {
    from(table: string) {
      let rows = tables[table] ?? []
      const answer = () => (failing === table ? { data: null, error: { code: "XX000", message: "down" } } : { data: rows, error: null })
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), q),
        in: (c: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[c]))), q),
        maybeSingle: async () => ({ ...answer(), data: answer().data?.[0] ?? null }),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
      }
      return q
    },
  } as unknown as Args[0]["session"]
}

const at = (path: string) => ({ type: "file", label: "A file", url: `${HOST}/${path}` })
const bidFile = `partner-rfp-bids/${VENDOR_PERSON}/${INBOX}/1-now.pdf`
const olderFile = `partner-rfp-bids/${VENDOR_PERSON}/${INBOX}/1-before.pdf`
const elsewhere = `partner-rfp-bids/${VENDOR_PERSON}/${OTHER_INBOX}/1-other.pdf`
const guestFile = "rfp-guest-uploads/link-one/a.pdf"
const document = `projects/${PROJECT}/shared/1_brief.pdf`

const tables = {
  partner_rfp_responses: [
    { id: BID, inbox_item_id: INBOX, lead_org_id: AGENCY, attachments: [at(bidFile), at(elsewhere)] },
    { id: id(31), inbox_item_id: OTHER_INBOX, lead_org_id: OTHER_AGENCY, attachments: [at(elsewhere)] },
    { id: id(32), inbox_item_id: null, lead_org_id: AGENCY, attachments: [at(guestFile)] },
  ],
  partner_rfp_response_versions: [{ response_id: BID, attachments: [at(olderFile)] }],
  rfp_magic_tokens: [
    { token: "link-one", org_id: AGENCY, response_id: id(32) },
    { token: "link-unanswered", org_id: AGENCY, response_id: null },
    { token: "link-theirs", org_id: OTHER_AGENCY, response_id: id(31) },
  ],
  projects: [
    { id: PROJECT, org_id: AGENCY },
    { id: OTHER_PROJECT, org_id: OTHER_AGENCY },
  ],
  project_documents: [{ project_id: PROJECT, assignment_id: null, blob_path: document, blob_url: `${HOST}/${document}` }],
}

async function decide(path: string, orgs: string[] = [AGENCY], failing: string | null = null) {
  const ref = parseOurBlobUrl(`${HOST}/${path}`)
  assert.ok(ref, `the test's own address must parse: ${path}`)
  return agencyFileDecision({ session: client(tables, failing), orgIds: orgs as unknown as Args[0]["orgIds"] }, ref)
}

async function main() {
  check("an attachment of a bid sent to us, from a vendor of the new kind", await decide(bidFile), "allowed")
  check("one from an earlier version of that bid", await decide(olderFile), "allowed")
  check("one the vendor uploaded and left out", await decide(`partner-rfp-bids/${VENDOR_PERSON}/${INBOX}/1-left-out.pdf`), "refused")
  check("a file on another agency's request, although a bid to us lists it", await decide(elsewhere), "refused")
  check("the same bid, asked by another agency", await decide(bidFile, [OTHER_AGENCY]), "refused")
  check("no company", await decide(bidFile, []), "refused")

  check("a guest's attachment, sent through our link", await decide(guestFile), "allowed")
  check("a guest's file left out of the bid", await decide("rfp-guest-uploads/link-one/b.pdf"), "refused")
  check("a guest's file before any bid", await decide("rfp-guest-uploads/link-unanswered/a.pdf"), "refused")
  check("another agency's guest", await decide("rfp-guest-uploads/link-theirs/a.pdf"), "refused")

  check("a document of our project", await decide(document), "allowed")
  check("a file under our project that no record names", await decide(`projects/${PROJECT}/shared/1_none.pdf`), "refused")
  check("another agency's project", await decide(`projects/${OTHER_PROJECT}/shared/1_brief.pdf`), "refused")
  for (const path of [`agency-library/${id(9)}/1-a.pdf`, `partner-documents/${VENDOR_PERSON}/coi/1-a.pdf`]) {
    check(`not a kind this route opens: ${path}`, await decide(path), "unknown_kind")
  }
  for (const failing of ["partner_rfp_responses", "partner_rfp_response_versions"]) {
    await assert.rejects(decide(olderFile, [AGENCY], failing))
    passed++
  }

  // The holder of a guest link.
  const inOrg = (org: string, name = "1-a.pdf") => `agency-library/org/${org}/${id(9)}/${name}`
  const material = `reference-materials/org/${AGENCY}/${PROJECT}/${id(9)}/1-look.pdf`
  const old = `agency-library/${id(9)}/1-old.pdf`
  const link = {
    token: "link-one",
    org_id: AGENCY,
    reference_materials: { materials: [at(inOrg(AGENCY)), at(inOrg(OTHER_AGENCY)), at(material), at(old)] },
  }
  const may = (path: string, members: string[] = [], on = link) => guestMayOpen(on, parseOurBlobUrl(`${HOST}/${path}`)!, async () => members)
  check("guest: uploaded through this link", await may(guestFile), true)
  check("guest: uploaded through another link", await may("rfp-guest-uploads/link-two/a.pdf"), false)
  check("guest: a client file attached to the request", await may(inOrg(AGENCY)), true)
  check("guest: a reference file attached to the request", await may(material), true)
  check("guest: the agency's file, not attached", await may(inOrg(AGENCY, "2-b.pdf")), false)
  check("guest: another agency's file, although listed", await may(inOrg(OTHER_AGENCY)), false)
  check("guest: an older file of the agency's own person", await may(old, [id(9)]), true)
  check("guest: an older file of somebody else", await may(old, [id(8)]), false)
  check("guest: a list from before the current shape", await may(material, [], { ...link, reference_materials: [at(material)] as never }), true)
  check("guest: a bid file", await may(bidFile), false)
  console.log(`agency-file-access: ${passed} passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
