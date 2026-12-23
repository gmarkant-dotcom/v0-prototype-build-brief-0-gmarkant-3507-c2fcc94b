/**
 * A company is not a person. Every account here belongs to a company of the new kind, whose id differs
 * from its founder's, so any screen or email that looks a company up as a person comes out empty.
 * These run at the end of the last stage, after the "nobody else was emailed" check: one of them
 * invites a guest.
 */
import type { ActorKey, Check, Ctx } from "./scenario"
import { fail, notRun, pass } from "./checks"

const logoOf = (c: Ctx, key: ActorKey) => `https://example.com/${c.runId}-${key}.png`

/** What the profile page saves. Written on the person's own session. */
async function setProfile(c: Ctx, key: ActorKey, values: Record<string, unknown>): Promise<void> {
  const { error } = await c.actors[key].db.from("profiles").update(values).eq("id", c.actors[key].userId)
  if (error) throw new Error(`${key} could not save its profile: ${error.code}`)
}

/** Which of the wanted texts are missing. */
function missing(text: string, wanted: Record<string, string>): string[] {
  return Object.entries(wanted).flatMap(([what, value]) => (text.includes(value) ? [] : [`no ${what}`]))
}

const NAMES: Partial<Record<ActorKey, string>> = {
  agencyAdmin: "Harbor Pine Creative (test)",
  agencyB: "Lantern Hill Studio (test)",
  vendor1: "Copperline Production (test)",
  vendor2: "Bluebird Post (test)",
}

const companyPages: Check = {
  id: "identity.company-pages",
  says: "Each side opens the other's company page and sees its real name, logo and contact address",
  check: async (c) => {
    await setProfile(c, "vendor1", { company_logo_url: logoOf(c, "vendor1"), bio: `About vendor 1 ${c.runId}` })
    await setProfile(c, "agencyAdmin", { company_logo_url: logoOf(c, "agencyAdmin") })
    const problems: string[] = []
    const asAgency = await c.attempt("agencyMember", "GET", `/api/agency/pool/${c.actors.vendor1.orgId}`)
    if (!asAgency.ok) problems.push(`the vendor's page answered ${asAgency.status}: ${asAgency.json?.error ?? ""}`)
    else problems.push(...missing(asAgency.text, { "vendor name": NAMES.vendor1!, "vendor logo": logoOf(c, "vendor1"), "vendor address": c.actors.vendor1.email, "vendor text": `About vendor 1 ${c.runId}` }))
    const asVendor = await c.attempt("vendor1", "GET", `/api/partner/network/${c.actors.agencyAdmin.orgId}`)
    if (!asVendor.ok) problems.push(`the agency's page answered ${asVendor.status}: ${asVendor.json?.error ?? ""}`)
    else problems.push(...missing(asVendor.text, { "agency name": NAMES.agencyAdmin!, "agency logo": logoOf(c, "agencyAdmin"), "agency address": c.actors.agencyAdmin.email }))
    const pool = await c.attempt("agencyAdmin", "GET", "/api/partnerships")
    problems.push(...missing(pool.text, { "logo in the vendor list": logoOf(c, "vendor1"), "contact person in the vendor list": c.actors.vendor1.userId }))
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

const waitingVendorIsNamed: Check = {
  id: "identity.waiting-vendor-named",
  says: "A vendor who was asked and has not bid yet is listed by its company name, not by an address or \"Vendor\"",
  check: async (c) => {
    const scope = { id: `scope-wait-${c.runId}`, name: "Titles and graphics", description: "Opening titles (test)." }
    const sent = await c.attempt("agencyAdmin", "POST", "/api/agency/broadcast-rfp", {
      projectId: c.ids.projectA,
      show_client_to_vendors: false,
      masterRfp: { projectName: c.f.projectA, overview: c.f.overview },
      items: [{ scopeItemId: scope.id, scopeItem: scope, partnerIds: [c.actors.vendor1.orgId], newRecipients: [], releaseBudget: false }],
    })
    if (!sent.ok) return fail(`sending the request answered ${sent.status}: ${sent.text.slice(0, 160)}`)
    const list = await c.attempt("agencyAdmin", "GET", `/api/agency/rfp-responses?projectId=${c.ids.projectA}`)
    const row = (list.json?.responses as { response_exists: boolean; partner_display_name: string; inbox?: { scope_item_name?: string } }[] | undefined)?.find(
      (r) => !r.response_exists && r.inbox?.scope_item_name === scope.name
    )
    if (!row) return fail(`status ${list.status}; the waiting request is not in the list`)
    return row.partner_display_name === NAMES.vendor1 ? pass() : fail(`it is called "${row.partner_display_name === c.actors.vendor1.email ? "(its address)" : row.partner_display_name}"`)
  },
}

const guestSeesWhoAsks: Check = {
  id: "identity.guest-sees-agency",
  says: "Someone with a guest link and no account sees the agency's real name and logo, also after the link has expired",
  check: async (c) => {
    const email = c.testAddress("guest-id")
    const sent = await c.attempt("agencyAdmin", "POST", "/api/agency/rfp/magic-link", {
      project_id: c.ids.projectA,
      vendor_email: email,
      vendor_name: "Casey Morgan",
      scope_item_name: "Sound mix",
      scope_item_description: "A simple mix (test).",
      require_terms_disclosure: false,
    })
    const token = sent.json?.token as string | undefined
    if (!sent.ok || !token) return fail(`the invitation answered ${sent.status}: ${sent.json?.error ?? "no link"}`)
    const open = () => c.attemptAs(null, "GET", `/api/rfp/guest/${token}`, undefined, { logPath: "/api/rfp/guest/[token]" })
    const problems: string[] = []
    const live = await open()
    if (live.json?.agency?.company_name !== NAMES.agencyAdmin) problems.push(`the open request names "${live.json?.agency?.company_name ?? ""}"`)
    if (live.json?.agency?.company_logo_url !== logoOf(c, "agencyAdmin")) problems.push("the open request has no logo")
    if (live.text.includes(c.actors.agencyAdmin.userId) || live.text.includes(c.actors.agencyAdmin.orgId)) problems.push("the open request carries an id")
    // Time cannot be moved, so the link's end is. Nothing else about it changes.
    const { error } = await c.service.from("rfp_magic_tokens").update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq("token", token)
    if (error) return fail(`the link could not be expired: ${error.code}`)
    c.repair("rfp_magic_tokens: one guest link of this run was set to expired, to read the expired page")
    const gone = await open()
    if (gone.status !== 410 || gone.json?.agencyName !== NAMES.agencyAdmin) problems.push(`the expired page answered ${gone.status} and names "${gone.json?.agencyName ?? ""}"`)
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

const messagesReachTheCompany: Check = {
  id: "identity.message-emails",
  says: "A project message emails the other company's people, once each, and never the sender",
  check: async (c) => {
    if (!c.emails()) return notRun("email capture is only available against the local scenario server (pnpm scenario:serve)")
    const about = /^New message on /
    const count = () => {
      const out: Record<string, number> = {}
      for (const e of c.emails() ?? []) if (about.test(e.subject ?? "")) for (const r of e.recipients) out[r.address] = (out[r.address] ?? 0) + 1
      return out
    }
    const problems: string[] = []
    const send = async (from: ActorKey, to: ActorKey[]) => {
      const before = count()
      const res = await c.attempt(from, "POST", `/api/projects/${c.ids.projectA}/messages`, { assignmentId: c.ids.assignmentV1, content: `A message from ${from} ${c.runId}` })
      if (!res.ok) return void problems.push(`${from}'s message answered ${res.status}`)
      const after = count()
      for (const key of Object.keys(c.actors) as ActorKey[]) {
        const got = (after[c.actors[key].email] ?? 0) - (before[c.actors[key].email] ?? 0)
        const want = to.includes(key) ? 1 : 0
        if (got !== want) problems.push(`${from} wrote: ${key} got ${got}, expected ${want}`)
      }
    }
    await send("agencyAdmin", ["vendor1"])
    await send("vendor1", ["agencyAdmin", "agencyMember"])
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

const accessRequestReachesTheCompany: Check = {
  id: "identity.access-request",
  says: "A vendor's request to join reaches an agency that listed itself, and each side sees that it is waiting",
  check: async (c) => {
    await setProfile(c, "agencyB", { is_discoverable: true, company_logo_url: logoOf(c, "agencyB") })
    try {
      const list = await c.attempt("vendor1", "GET", "/api/marketplace/discoverable?role=agency")
      const row = (list.json?.profiles as { id: string; org_id?: string | null; company_name: string }[] | undefined)?.find((p) => p.id === c.actors.agencyB.userId)
      if (!row) return fail(`status ${list.status}; agency B is not listed`)
      const problems: string[] = []
      if (row.company_name !== NAMES.agencyB) problems.push(`it is called "${row.company_name}"`)
      // What the page's "Request access" button writes (app/partner/network/page.tsx).
      const saved = await c.actors.vendor1.db.from("partner_access_requests").insert({ vendor_org_id: c.actors.vendor1.orgId, lead_org_id: row.org_id ?? row.id, status: "pending" })
      if (saved.error) problems.push(`the request was refused (${saved.error.code})`)
      else {
        const seen = await c.actors.agencyB.db.from("partner_access_requests").select("id").eq("lead_org_id", c.actors.agencyB.orgId)
        if (seen.data?.length !== 1) problems.push(`agency B sees ${seen.data?.length ?? 0} request(s)`)
      }
      return problems.length ? fail(problems.join("; ")) : pass()
    } finally {
      await setProfile(c, "agencyB", { is_discoverable: false })
    }
  },
}

export const IDENTITY_CHECKS: Check[] = [companyPages, waitingVendorIsNamed, guestSeesWhoAsks, messagesReachTheCompany, accessRequestReachesTheCompany]
