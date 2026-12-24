/**
 * A double click never does something twice. Every check sends the same request twice at the same
 * moment, as two fast clicks on a slow connection do, and counts what each side got.
 */
import type { ApiResult, Actor } from "./actors"
import type { Check, Ctx } from "./scenario"
import { fail, notRun, pass } from "./checks"

const NO_CAPTURE = "email capture is only available against the local scenario server (pnpm scenario:serve)"

const twice = (go: () => Promise<ApiResult>) => Promise.all([go(), go()])

/** How many emails with this subject this address got. */
const mails = (c: Ctx, address: string, subject: RegExp) =>
  (c.emails() ?? []).filter((e) => e.recipients.some((r) => r.address === address) && subject.test(e.subject ?? "")).length

/** One click must work, and every refusal must be a sentence that says nothing was done twice. */
function answers(what: string, results: ApiResult[]): string[] {
  const problems: string[] = []
  if (!results.some((r) => r.ok)) problems.push(`${what}: both clicks were refused (${results.map((r) => r.status).join(", ")}: ${results[0].json?.error ?? ""})`)
  for (const r of results.filter((r) => !r.ok)) {
    if (r.status !== 409 && r.status !== 400) problems.push(`${what}: the second click answered ${r.status}`)
    if (!/ .+\./.test(r.json?.error ?? "")) problems.push(`${what}: the second click said "${r.json?.error}"`)
  }
  return problems
}

const twoClicks: Check = {
  id: "twice.invite-to-documents",
  says: "Two clicks at the same moment on invite, accept, submit bid, award, decline and send documents do each of them once and send one email",
  check: async (c) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const problems: string[] = []
    const agency = c.actors.agencyAdmin.email
    const people: { person: Actor; name: string; partnershipId: string; inboxId: string; bidId: string }[] = []

    for (const [suffix, person, company] of [["twice-one", "Robin Vale", "Vale Lighting (test)"], ["twice-two", "Jo Marsh", "Marsh Rigging (test)"]] as const) {
      const vendor = await c.addVendor(suffix, person, company)
      const invited = await twice(() => c.attempt("agencyAdmin", "POST", "/api/partnerships", { partnerEmail: vendor.email }))
      problems.push(...answers("invite", invited))
      const rows = await c.find("partnerships", { partner_email: vendor.email }, "id, status, vendor_org_id")
      if (rows.length !== 1) return fail(`two clicks on invite made ${rows.length} vendor rows (${rows.map((r) => `${r.status}, ${r.vendor_org_id ? "linked" : "by address"}`).join("; ")})`)
      const sent = mails(c, vendor.email, /invit/i)
      if (sent !== 1) problems.push(`two clicks on invite sent ${sent} emails`)

      // What the vendor's Agency Network page does when it opens.
      await c.attemptAs(vendor, "POST", "/api/partner/partnerships/claim", {})
      const accepted = await twice(() => c.attemptAs(vendor, "PATCH", "/api/partnerships", { partnershipId: rows[0].id, status: "active" }))
      problems.push(...answers("accept", accepted))
      people.push({ person: vendor, name: company, partnershipId: rows[0].id, inboxId: "", bidId: "" })
    }
    for (const p of people) {
      const told = (c.emails() ?? []).filter((e) => e.recipients.some((r) => r.address === agency) && /accepted/i.test(e.subject ?? "") && (e.subject ?? "").includes(p.name)).length
      if (told !== 1) problems.push(`two clicks on accept told the agency ${told} times`)
    }

    const id = `scope-twice-${c.runId}`
    const asked = await c.attempt("agencyAdmin", "POST", "/api/agency/broadcast-rfp", {
      projectId: c.ids.projectA, requireTermsDisclosure: false,
      masterRfp: { projectName: "Two clicks test", overview: c.f.overview },
      items: [{ scopeItemId: id, scopeItem: { id, name: "Stage lights", description: "A small job (test)." }, partnerIds: people.map((p) => p.person.orgId), newRecipients: [], releaseBudget: false }],
    })
    if (!asked.ok) return fail([...problems, `sending the request answered ${asked.status}: ${asked.json?.error ?? ""}`].join("; "))

    for (const p of people) {
      p.inboxId = (await c.find("partner_rfp_inbox", { vendor_org_id: p.person.orgId, project_id: c.ids.projectA! }, "id"))[0]?.id
      const body = {
        status: "submitted",
        proposal_text: "Two days with a small crew (test).",
        budget_proposal: JSON.stringify({ amount: 5000, currency: "USD" }),
        timeline_proposal: JSON.stringify({ duration: 2, unit: "Weeks" }),
      }
      problems.push(...answers("submit bid", await twice(() => c.attemptAs(p.person, "POST", `/api/partner/rfps/${p.inboxId}/response`, body))))
      const bids = await c.find("partner_rfp_responses", { inbox_item_id: p.inboxId }, "id")
      if (bids.length !== 1) return fail([...problems, `two clicks on submit made ${bids.length} bids`].join("; "))
      p.bidId = bids[0].id
      const versions = await c.find("partner_rfp_response_versions", { response_id: p.bidId }, "id")
      if (versions.length !== 1) problems.push(`two clicks on submit made ${versions.length} versions`)
      const told = (c.emails() ?? []).filter((e) => e.recipients.some((r) => r.address === agency) && /bid/i.test(e.subject ?? "") && (e.subject ?? "").includes(p.name)).length
      if (told !== 1) problems.push(`two clicks on submit told the agency ${told} times`)
    }

    const [won, lost] = people
    const before = [mails(c, won.person.email, /./), mails(c, lost.person.email, /./)]
    problems.push(...answers("award", await twice(() => c.attempt("agencyAdmin", "PATCH", `/api/agency/rfp-responses/${won.bidId}`, { status: "awarded" }))))
    problems.push(...answers("decline", await twice(() => c.attempt("agencyAdmin", "PATCH", `/api/agency/rfp-responses/${lost.bidId}`, { status: "declined" }))))
    const after = [mails(c, won.person.email, /./), mails(c, lost.person.email, /./)]
    if (after[0] - before[0] !== 1) problems.push(`two clicks on award sent the winner ${after[0] - before[0]} emails`)
    if (after[1] - before[1] !== 1) problems.push(`two clicks on decline sent the other vendor ${after[1] - before[1]} emails`)

    const send = () =>
      c.attempt("agencyAdmin", "POST", `/api/projects/${c.ids.projectA}/onboarding-packages`, {
        partnershipId: won.partnershipId,
        kickoffType: "none",
        documents: [{ documentRole: "project_doc", label: "Schedule (test)", url: "https://example.com/scenario/schedule.pdf" }],
      })
    problems.push(...answers("send documents", await twice(send)))
    const packages = await c.find("onboarding_packages", { partnership_id: won.partnershipId }, "id")
    if (packages.length !== 1) problems.push(`two clicks on send documents made ${packages.length} packages`)
    const documents = mails(c, won.person.email, /onboarding/i)
    if (documents !== 1) problems.push(`two clicks on send documents sent ${documents} emails`)

    // The winner's page for this job names the scope and carries the price that was bid.
    const job = await c.attemptAs(won.person, "GET", `/api/partner/projects/${c.ids.projectA}/active-engagement`)
    const shown = job.json?.engagements?.[0]
    if (shown?.scopeItemName !== "Stage lights") problems.push(`the winner's job page names the scope "${shown?.scopeItemName ?? ""}"`)
    if (!String(shown?.budgetProposal ?? "").includes("5000")) problems.push("the winner's job page does not show the price that was bid")
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

export const TWICE_CHECKS: Check[] = [twoClicks]
