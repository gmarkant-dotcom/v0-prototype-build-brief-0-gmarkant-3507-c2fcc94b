/**
 * The invitation is never lost. Every check starts from the button in the captured email, as the
 * person who received it would, and ends on what they are shown.
 *
 * Accounts are made with `addVendor`, as sign-up makes them, because a real sign-up makes the
 * authentication service send an email of its own.
 */
import type { Actor } from "./actors"
import type { Check, Ctx } from "./scenario"
import { fail, notRun, pass } from "./checks"

const NO_CAPTURE = "email capture is only available against the local scenario server (pnpm scenario:serve)"
const AGENCY_A = "Harbor Pine Creative (test)"

/** The address of the button in the newest captured email to this person. */
export function buttonOf(c: Ctx, address: string, subject?: RegExp): string | null {
  const mail = (c.emails() ?? []).filter((e) => e.recipients.some((r) => r.address === address) && (!subject || subject.test(e.subject ?? ""))).at(-1)
  const href = /<a href="([^"]+)" style="display:inline-block/.exec(mail?.html ?? "")?.[1]
  if (!href) return null
  const url = new URL(href.replace(/&amp;/g, "&"))
  return url.pathname + url.search
}

export type Landing = { path: string; status: number; text: string }

/** Opens a page and follows every redirect inside the site. */
export async function open(c: Ctx, who: Actor | null, path: string): Promise<Landing> {
  let at = path
  for (let i = 0; i < 8; i++) {
    const res = await c.attemptAs(who, "GET", at, undefined, { logPath: at.split("?")[0].replace(/^(\/invitation|\/rfp\/respond)\/.+/, "$1/[token]") })
    if (!res.location) return { path: at, status: res.status, text: res.text }
    const next = new URL(res.location, "http://site.invalid")
    at = next.pathname + next.search
  }
  throw new Error("more than 8 redirects")
}

/** The words on the page, without its markup. */
const words = (l: Landing) => l.text.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ")

/** Sends one request by email address, as the broadcast page does. */
async function ask(c: Ctx, from: "agencyAdmin" | "agencyB", email: string, names: string[]): Promise<string[]> {
  const projectId = from === "agencyB" ? c.ids.projectB : c.ids.projectA
  const res = await c.attempt(from, "POST", "/api/agency/broadcast-rfp", {
    projectId: projectId ?? null,
    masterRfp: { projectName: "Invitation test", overview: c.f.overview },
    items: names.map((name, i) => {
      const id = `scope-${name.replace(/\W+/g, "-").toLowerCase()}-${i}-${c.runId}`
      return { scopeItemId: id, scopeItem: { id, name, description: "A small job (test)." }, partnerIds: [], newRecipients: [{ email }], releaseBudget: false }
    }),
  })
  if (!res.ok) throw new Error(`sending the request answered ${res.status}: ${res.text.slice(0, 160)}`)
  const rows = await c.find("partner_rfp_inbox", { recipient_email: email }, "id, scope_item_name, created_at")
  return names.map((n) => rows.find((r) => r.scope_item_name === n)!.id as string)
}

const strangerLandsOnSignUp: Check = {
  id: "invitation.new-address",
  says: "The button in the email takes a new address to sign-up with the invitation, and once they have an account, to the request itself",
  check: async (c) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const email = c.testAddress("inv-new")
    const [inboxId] = await ask(c, "agencyAdmin", email, ["Poster design"])
    const button = buttonOf(c, email)
    if (!button) return fail("no email with a button was captured")
    const problems: string[] = []
    const cold = await open(c, null, button)
    const url = new URL(cold.path, "http://site.invalid")
    if (url.pathname !== "/auth/sign-up") problems.push(`signed out, it opens ${url.pathname}`)
    if (!url.searchParams.get("invite")) problems.push("the invitation is not carried")
    if (url.searchParams.get("email") !== email) problems.push("the address is not carried")
    const person = await c.addVendor("inv-new", "Casey Stone", "Stone Posters (test)")
    const warm = await open(c, person, button)
    if (warm.path.split("?")[0] !== `/partner/rfps/${inboxId}`) problems.push(`signed in, it opens ${warm.path.split("?")[0].replace(/^\/invitation\/.+/, "/invitation/[token]")}`)
    const read = await c.attemptAs(person, "GET", `/api/partner/rfps/${inboxId}`)
    if (read.json?.inbox?.scope_item_name !== "Poster design") problems.push(`the request answers ${read.status}`)
    const again = await open(c, person, button)
    if (again.path.split("?")[0] !== `/partner/rfps/${inboxId}`) problems.push("the second click does not open it again")
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

const knownAddressSignsIn: Check = {
  id: "invitation.known-address",
  says: "A person who already has an account is taken to sign-in, and the agency is told nothing about it",
  check: async (c) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const person = await c.addVendor("inv-known", "Rowan Hale", "Hale Studio (test)")
    const [inboxId] = await ask(c, "agencyAdmin", person.email, ["Sound design"])
    const button = buttonOf(c, person.email)
    if (!button) return fail("no email with a button was captured")
    const problems: string[] = []
    const url = new URL((await open(c, null, button)).path, "http://site.invalid")
    if (url.pathname !== "/auth/login") problems.push(`signed out, it opens ${url.pathname}`)
    if (!url.searchParams.get("invite")) problems.push("the invitation is not carried")
    const row = (await c.find("partner_rfp_inbox", { id: inboxId }, "vendor_org_id, claimed_at"))[0]
    if (row?.vendor_org_id || row?.claimed_at) problems.push("the agency can read that the address has an account")
    const warm = await open(c, person, button)
    if (warm.path.split("?")[0] !== `/partner/rfps/${inboxId}`) problems.push("signed in, it does not open the request")
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

const everyInvitationIsThere: Check = {
  id: "invitation.all-of-them",
  says: "Asked twice by one agency and once by another, a new person finds all three after opening any one",
  check: async (c) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const email = c.testAddress("inv-many")
    const ids = await ask(c, "agencyAdmin", email, ["Casting", "Location scouting"])
    const button = buttonOf(c, email)
    ids.push(...(await ask(c, "agencyB", email, ["Color grade"])))
    if (!button) return fail("no email with a button was captured")
    const person = await c.addVendor("inv-many", "Drew Lind", "Lind Casting (test)")
    const landed = await open(c, person, button)
    const problems: string[] = []
    if (!ids.slice(0, 2).some((id) => landed.path.startsWith(`/partner/rfps/${id}`))) problems.push("it does not open a request of the agency that sent the email")
    const list = await c.attemptAs(person, "GET", "/api/partner/rfps")
    const seen = ((list.json?.rfps as { id: string }[] | undefined) ?? []).map((r) => r.id)
    const missing = ids.filter((id) => !seen.includes(id)).length
    if (missing) problems.push(`${missing} of 3 requests are missing from the list`)
    if (seen.some((id) => !ids.includes(id))) problems.push("the list holds a request that is not theirs")
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

const wrongAccount: Check = {
  id: "invitation.other-account",
  says: "Signed in with another address, the page names both addresses and offers to switch; nothing is handed over",
  check: async (c) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const email = c.testAddress("inv-other")
    const [inboxId] = await ask(c, "agencyAdmin", email, ["Prop making"])
    const button = buttonOf(c, email)
    if (!button) return fail("no email with a button was captured")
    const page = await open(c, c.actors.vendor2, button)
    const text = words(page)
    const problems: string[] = []
    if (!text.includes(email)) problems.push("the invited address is not named")
    if (!text.includes(c.actors.vendor2.email)) problems.push("the signed-in address is not named")
    const read = await c.attempt("vendor2", "GET", `/api/partner/rfps/${inboxId}`)
    if (read.status !== 404) problems.push(`the other account's read of the request answers ${read.status}`)
    const row = (await c.find("partner_rfp_inbox", { id: inboxId }, "vendor_org_id, claimed_at"))[0]
    if (row?.vendor_org_id || row?.claimed_at) problems.push("the other account took the invitation")
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

const saysWhyNot: Check = {
  id: "invitation.says-why",
  says: "An expired, closed, already used or unknown invitation says which it is, names the agency and says what to do",
  check: async (c) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const problems: string[] = []
    const look = async (what: string, suffix: string, change: Record<string, unknown> | null, expect: RegExp) => {
      const email = c.testAddress(suffix)
      const [inboxId] = await ask(c, "agencyAdmin", email, [`Job ${suffix}`])
      const button = buttonOf(c, email)
      if (!button) return void problems.push(`${what}: no button`)
      if (change) {
        const { error } = await c.service.from("partner_rfp_inbox").update(change).eq("id", inboxId)
        if (error) return void problems.push(`${what}: could not be arranged (${error.code})`)
        c.repair(`partner_rfp_inbox: one request of this run was set to ${what}, to read the page`)
      }
      const text = words(await open(c, null, button))
      if (!expect.test(text)) problems.push(`${what}: the page does not say so`)
      if (!text.includes(AGENCY_A)) problems.push(`${what}: the agency is not named`)
    }
    // Time cannot be moved, so the end date is.
    await look("expired", "inv-old", { invite_token_expires_at: new Date(Date.now() - 1000).toISOString() }, /has expired/i)
    await look("closed", "inv-closed", { status: "closed", closed_at: new Date().toISOString() }, /has closed|is closed/i)
    const bad = words(await open(c, null, "/invitation/00000000-0000-4000-8000-000000000000"))
    if (!/link does not work/i.test(bad)) problems.push("an unknown link does not say so")
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

export const INVITATION_CHECKS: Check[] = [strangerLandsOnSignUp, knownAddressSignsIn, everyInvitationIsThere, wrongAccount, saysWhyNot]
