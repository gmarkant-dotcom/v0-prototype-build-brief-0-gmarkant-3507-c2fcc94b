/**
 * Checks for the security review of December 2026. They run at the end of the last stage, when vendor
 * 1 and vendor 2 both have work on project A.
 */
import type { Actor, ApiResult } from "./actors"
import { fail, notRun, pass, visibleRows } from "./checks"
import type { Check, Ctx } from "./scenario"

/** The page a redirect goes to, or why it is not a page of this site. */
function landsOn(c: Ctx, res: ApiResult): { path: string; query: URLSearchParams } | { outside: string } {
  if (!res.location) return { outside: `no redirect (answered ${res.status})` }
  const base = new URL(c.manifest.appBaseUrl)
  const to = new URL(res.location, base)
  if (to.host !== base.host || to.username || to.password) return { outside: `a page on ${to.host}` }
  return { path: to.pathname, query: to.searchParams }
}

const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"

/**
 * Two people whose addresses differ in one character, one of them with an underscore. Each is invited
 * by guest link and bids before having an account; then both sign up and open their portal. The second
 * person is kept for the return-address check, which signs them out.
 */
let lookalike: Actor | null = null

const addressesAreText: Check = {
  id: "security.lookalike-addresses",
  says: "Two vendors whose addresses differ at one character, one with an underscore, each see only their own request and bid",
  check: async (c) => {
    lookalike = null
    const people = [
      { suffix: "u_x", name: "Quinn Harper", company: "Driftwood Sets (test)", scope: `Set build, first ${c.runId}`, proposal: `Proposal from the first ${c.runId}` },
      { suffix: "uax", name: "Devon Brooks", company: "Millrace Props (test)", scope: `Set build, second ${c.runId}`, proposal: `Proposal from the second ${c.runId}` },
    ]
    for (const p of people) {
      const sent = await c.attempt("agencyB", "POST", "/api/agency/rfp/magic-link", {
        project_id: c.ids.projectB,
        vendor_email: c.testAddress(p.suffix),
        vendor_name: p.name,
        scope_item_name: p.scope,
        scope_item_description: "A simple studio set (test).",
        require_terms_disclosure: false,
      })
      if (!sent.ok || !sent.json?.token) return fail(`the invitation to ${p.suffix} answered ${sent.status}: ${sent.json?.error ?? "no link"}`)
      const bid = await c.attemptAs(null, "POST", "/api/rfp/guest/bid", {
        token: sent.json.token,
        proposal_text: p.proposal,
        budget_proposal: { amount: 9000, currency: "USD" },
        timeline_proposal: "Two weeks",
      })
      if (!bid.ok) return fail(`the guest bid of ${p.suffix} answered ${bid.status}: ${bid.text.slice(0, 160)}`)
    }

    // The underscore first: its address, read as a pattern, fits both.
    const actors: Actor[] = []
    for (const p of people) actors.push(await c.addVendor(p.suffix, p.name, p.company))
    const problems: string[] = []
    const look = async (round: string) => {
      for (const [i, actor] of actors.entries()) {
        const mine = people[i]
        const other = people[1 - i]
        const requests = await c.attemptAs(actor, "GET", "/api/partner/rfps")
        const bids = await c.attemptAs(actor, "GET", "/api/partner/rfps/bids")
        for (const [what, res] of [["requests", requests], ["bids", bids]] as const) {
          if (!res.ok) problems.push(`${round}: ${mine.suffix}'s ${what} answered ${res.status}`)
          else if (!res.text.includes(mine.scope)) problems.push(`${round}: ${mine.suffix} does not see its own ${what}`)
          if (res.text.includes(other.scope)) problems.push(`${round}: ${mine.suffix} sees ${other.suffix}'s ${what}`)
        }
        const org = { lead_org_id: c.actors.agencyB.orgId }
        const rows = [
          ...(await visibleRows(actor, "partner_rfp_inbox", org)).rows,
          ...(await visibleRows(actor, "partner_rfp_responses", org)).rows,
        ]
        const text = JSON.stringify(rows)
        if (text.includes(other.scope) || text.includes(other.proposal)) problems.push(`${round}: ${mine.suffix} reads ${other.suffix}'s rows in the database`)
        if (!text.includes(mine.proposal)) problems.push(`${round}: ${mine.suffix} cannot read its own bid in the database`)
      }
    }
    await look("first visit")
    await look("second visit")
    for (const [i, actor] of actors.entries()) {
      const rows = await c.find("partner_rfp_inbox", { recipient_email: actor.email }, "vendor_org_id")
      if (rows.length !== 1 || rows[0].vendor_org_id !== actor.orgId) problems.push(`the request sent to ${people[i].suffix} is held by ${rows.length} row(s), not by its own company alone`)
    }
    lookalike = actors[1]
    return problems.length ? fail(problems.join("; ")) : pass("requests, bids and database rows, two visits each")
  },
}

const mailboxBelongsToTheSession: Check = {
  id: "security.mailbox-connection",
  says: "A mailbox connection is accepted only from the person and browser that started it, and only returns inside this site",
  check: async (c) => {
    const problems: string[] = []
    const notes: string[] = []
    const { agencyAdmin: A, agencyB: B } = c.actors
    for (const path of ["/api/auth/google-email", "/api/auth/microsoft-email"]) {
      const refused = async (what: string, actor: Actor | null, state: string, extraCookies: string[] = []) => {
        const query = new URLSearchParams({ code: "fictional", state })
        const res = await c.attemptAs(actor, "GET", `${path}/callback?${query}`, undefined, { extraCookies, logPath: `${path}/callback` })
        const to = landsOn(c, res)
        if ("outside" in to) problems.push(`${path}, ${what}: went to ${to.outside}`)
        else if (to.path !== "/agency/pool" || to.query.get("email_error") !== "not_matched") problems.push(`${path}, ${what}: went to ${to.path} with ${to.query.get("email_error") ?? "no message"}`)
      }
      const named = Buffer.from(JSON.stringify({ userId: A.userId, returnUrl: "https://example.com/", nonce: "n".repeat(43) })).toString("base64url")
      await refused("a link naming another person", B, named)
      await refused("a link naming the person, with no start", A, named)
      await refused("nobody signed in", null, named)

      const start = await c.attemptAs(A, "GET", `${path}?${new URLSearchParams({ returnUrl: "https://example.com/" })}`)
      const to = start.location ? new URL(start.location, c.manifest.appBaseUrl) : null
      const state = to?.searchParams.get("state")
      if (!to || !state) {
        const own = landsOn(c, start)
        if ("outside" in own || own.query.get("email_error") !== "connection_failed") problems.push(`${path}: starting answered ${start.status} and gave no link`)
        else notes.push(`${path} has no client id on this server, so only the return was checked`)
        continue
      }
      const carried = JSON.parse(Buffer.from(state, "base64url").toString("utf8")) as Record<string, unknown>
      if (JSON.stringify(Object.keys(carried).sort()) !== '["nonce","returnUrl"]') problems.push(`${path}: the link carries ${Object.keys(carried).join(", ")}`)
      if (carried.returnUrl !== "/agency/pool") problems.push(`${path}: the link returns outside this site`)
      const cookie = start.setCookies.find((s) => s.toLowerCase().includes(`path=${path}`))
      if (!cookie || !/httponly/i.test(cookie) || !/samesite=lax/i.test(cookie)) problems.push(`${path}: no protected cookie was set`)
      await refused("another person finishing this start", B, state, cookie ? [cookie.split(";")[0]] : [])
      await refused("this person in another browser", A, state)
    }
    const saved = await c.service.from("email_connections").select("user_id").in("user_id", c.manifest.userIds)
    if (saved.error) problems.push(`the saved connections could not be read: ${saved.error.code}`)
    else if (saved.data.length) problems.push(`${saved.data.length} connection(s) were saved`)
    return problems.length ? fail(problems.join("; ")) : pass(["nothing saved", ...notes].join("; "))
  },
}

const returnAddressesStayInside: Check = {
  id: "security.return-address",
  says: "After confirming an address, a person is only ever sent to a page of this site",
  check: async (c) => {
    const person = lookalike
    if (!person) return notRun("the two extra vendors could not be made")
    const problems: string[] = []
    const visit = async (next: string) => {
      // A confirmation link as the sign-up email carries it. Making one sends no email.
      const link = await c.service.auth.admin.generateLink({ type: "magiclink", email: person.email })
      const hash = link.data?.properties?.hashed_token
      if (!hash) throw new Error(`no confirmation link: ${link.error?.message ?? "empty"}`)
      const query = new URLSearchParams({ token_hash: hash, type: "email", next })
      return landsOn(c, await c.attemptAs(null, "GET", `/auth/callback?${query}`, undefined, { logPath: "/auth/callback" }))
    }
    const good = await visit("/partner/rfps")
    if ("outside" in good || good.path !== "/partner/rfps") problems.push(`a page of this site was not kept: ${JSON.stringify(good)}`)
    const refused = ["https://example.com/", "//example.com/", "/\\example.com/", "@example.com/", ".example.com/", "/%2F%2Fexample.com/", "%2F%2Fexample.com/"]
    for (const next of refused) {
      const to = await visit(next)
      if ("outside" in to) problems.push(`${next}: ${to.outside}`)
      else if (to.path !== "/auth/confirmed") problems.push(`${next}: went to ${to.path}`)
    }
    return problems.length ? fail(problems.join("; ")) : pass(`1 page kept, ${refused.length} other addresses ignored`)
  },
}

const filesNeedToBeShared: Check = {
  id: "security.vendor-files",
  says: "On a project both vendors work on, each opens only what was shared with its company or what it uploaded",
  check: async (c) => {
    if (!c.ids.documentABlobUrl) return notRun("no document was uploaded (see run notes)")
    const works = await c.find("project_assignments", { project_id: c.ids.projectA ?? "", partnership_id: c.ids.partnershipA2 ?? "" }, "id")
    if (!works.length) return fail("vendor 2 has no work on project A, so this would prove nothing")

    const upload = async (visibility: string) => {
      const form = new FormData()
      form.append("file", new Blob([PDF], { type: "application/pdf" }), `${visibility}-${c.runId}.pdf`)
      form.append("projectId", c.ids.projectA!)
      form.append("documentType", "brief")
      form.append("visibility", visibility)
      const res = await c.attempt("agencyAdmin", "POST", "/api/documents/upload", form)
      if (!res.ok) throw new Error(`uploading a document (${visibility}) answered ${res.status}: ${res.text.slice(0, 160)}`)
      const url = (await c.find("project_documents", { id: res.json.document.id }, "blob_url"))[0].blob_url as string
      c.manifest.blobUrls.push(url)
      return url
    }
    const shared = await upload("all_partners")
    const agencyOnly = await upload("agency_only")

    const form = new FormData()
    form.append("file", new Blob([PDF], { type: "application/pdf" }), `bid-${c.runId}.pdf`)
    form.append("inboxId", c.ids.inboxV1 ?? "")
    const own = await c.attempt("vendor1", "POST", "/api/partner/rfp-bid/upload", form)
    if (!own.ok) return fail(`vendor 1's own upload answered ${own.status}: ${own.text.slice(0, 160)}`)
    c.manifest.blobUrls.push(own.json.url)

    const problems: string[] = []
    const expected: ["vendor1" | "vendor2", string, string, number][] = [
      ["vendor1", "the document on its own assignment", c.ids.documentABlobUrl, 200],
      ["vendor2", "the document on vendor 1's assignment", c.ids.documentABlobUrl, 404],
      ["vendor1", "a document shared with all vendors", shared, 200],
      ["vendor2", "a document shared with all vendors", shared, 200],
      ["vendor1", "a document for the agency only", agencyOnly, 404],
      ["vendor2", "a document for the agency only", agencyOnly, 404],
      ["vendor1", "its own bid attachment", own.json.url, 200],
      ["vendor2", "vendor 1's bid attachment", own.json.url, 404],
    ]
    for (const [key, what, url, status] of expected) {
      const res = await c.attempt(key, "GET", `/api/partner/blob-download?url=${encodeURIComponent(url)}`)
      if (res.status !== status) problems.push(`${key}, ${what}: answered ${res.status}, expected ${status}`)
    }
    return problems.length ? fail(problems.join("; ")) : pass(`${expected.length} downloads as expected`)
  },
}

/**
 * Migration 130. The tool cannot ask the database which migrations it has, so a database without 130
 * answers NOT RUN. Once 130 is there, set SCENARIO_EXPECT_130=yes and the same answer is a FAIL.
 */
const partnershipsNeedAPaidLead: Check = {
  id: "security.partnership-needs-paid-lead",
  says: "A company that has not paid cannot create a partnership directly in the database",
  check: async (c) => {
    const { vendor1, vendor2 } = c.actors
    const org = (await c.find("organizations", { id: vendor1.orgId }, "is_paid"))[0]
    if (!org || org.is_paid) return fail("vendor 1's company is not an unpaid one, so this would prove nothing")
    const between = { lead_org_id: vendor1.orgId, vendor_org_id: vendor2.orgId }
    if ((await c.find("partnerships", between, "id")).length) return fail("this partnership exists already, so this would prove nothing")

    const res = await vendor1.db.from("partnerships").insert({ ...between, partner_email: vendor2.email, status: "pending" })
    const planted = await c.find("partnerships", between, "id")
    if (!planted.length) return res.error?.code === "42501" ? pass("refused (42501)") : fail(`nothing was saved, but the answer was ${res.error?.code ?? "a success"}`)

    const removed = await c.service.from("partnerships").delete().in("id", planted.map((p) => p.id))
    if (removed.error) return fail(`a partnership was created and could not be removed (${removed.error.code})`)
    c.repair(`partnerships: deleted ${planted.length} row(s) vendor 1's unpaid company created`)
    return process.env.SCENARIO_EXPECT_130 === "yes"
      ? fail("a partnership was created (removed again), although migration 130 is said to be here")
      : notRun("migration 130 is not on this database yet: a partnership was created, and removed again. With 130 this says PASS")
  },
}

export const SECURITY_CHECKS: Check[] = [
  addressesAreText,
  mailboxBelongsToTheSession,
  returnAddressesStayInside,
  filesNeedToBeShared,
  partnershipsNeedAPaidLead,
]
