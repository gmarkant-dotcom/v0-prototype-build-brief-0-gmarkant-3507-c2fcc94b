/**
 * A vendor who answers from a link, with no account: what they are told, and what the agency is told about them.
 */
import type { Check, Ctx } from "./scenario"
import { fail, notRun, pass } from "./checks"
import { buttonOf, open } from "./invitation-checks"

const NO_CAPTURE = "email capture is only available against the local scenario server (pnpm scenario:serve)"
const AGENCY_A = "Harbor Pine Creative (test)"
const HOUR = 60 * 60 * 1000

export async function guestLink(c: Ctx, suffix: string, scope: string) {
  const email = c.testAddress(suffix)
  const res = await c.attempt("agencyAdmin", "POST", "/api/agency/rfp/magic-link", {
    project_id: c.ids.projectA,
    vendor_email: email,
    vendor_name: "Alex Reed",
    scope_item_name: scope,
    scope_item_description: "A small job (test).",
    require_terms_disclosure: false,
  })
  if (!res.ok || !res.json?.token) throw new Error(`the guest link answered ${res.status}: ${res.json?.error ?? "no link"}`)
  return { email, token: res.json.token as string }
}

export const guestBidBody = (token: string, words: string, more: Record<string, unknown> = {}) => ({
  token,
  proposal_text: words,
  budget_proposal: { amount: 4000, currency: "USD" },
  timeline_proposal: "Two weeks",
  attachments: [],
  ...more,
})
const LOG = { logPath: "/api/rfp/guest/[token]" }
const send = (c: Ctx, token: string, words: string, more?: Record<string, unknown>) =>
  c.attemptAs(null, "POST", `/api/rfp/guest/${token}`, guestBidBody(token, words, more), LOG)
const mails = (c: Ctx, address: string, subject: RegExp) =>
  (c.emails() ?? []).filter((e) => e.recipients.some((r) => r.address === address) && subject.test(e.subject ?? ""))

const whoIsAsking: Check = {
  id: "guest.who-is-asking",
  says: "The page a guest opens is given the agency's name, the deadline and the hour the link stops, and nothing the agency keeps to itself",
  check: async (c) => {
    const { token } = await guestLink(c, "guest-who", "Colour chart")
    const res = await c.attemptAs(null, "GET", `/api/rfp/guest/${token}`, undefined, LOG)
    const problems: string[] = []
    if (res.json?.agency?.company_name !== AGENCY_A) problems.push("the agency is not named")
    if (!("company_logo_url" in (res.json?.agency ?? {}))) problems.push("the logo is not given")
    if (!res.json?.token?.response_deadline) problems.push("there is no deadline")
    if (!res.json?.token?.expires_at) problems.push("the hour the link stops is not given")
    if (/evaluation_criteria|org_id|output_template/.test(res.text)) problems.push("it is given something the agency keeps to itself")
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

const DAY = 24 * HOUR
const linkTime: Check = {
  id: "guest.link-time",
  says: "A guest link works until the bid date, for at least 72 hours and at most 90 days; a later date moves the link already sent; the email and the page say the same",
  check: async (c) => {
    const problems: string[] = []
    const at = (ms: number) => new Date(Date.now() + ms).toISOString()
    const near = (a: string | undefined, wanted: string) => Math.abs(new Date(a ?? 0).getTime() - new Date(wanted).getTime()) < 5 * 60_000
    const ask = async (email: string, more: Record<string, unknown>) =>
      c.attempt("agencyAdmin", "POST", "/api/agency/rfp/magic-link", { project_id: c.ids.projectA, vendor_email: email, vendor_name: "Alex Reed", scope_item_name: "Lighting plan", require_terms_disclosure: false, ...more })
    const expiry = async (token: string) => (await c.find("rfp_magic_tokens", { token }, "expires_at"))[0]?.expires_at as string | undefined
    const said = (email: string) => mails(c, email, /invited you to bid/).at(-1)?.html?.replace(/<[^>]+>/g, " ") ?? ""
    const cases: [string, string, string, RegExp][] = [
      ["time-soon", at(DAY), at(3 * DAY), /works for 72 hours/],
      ["time-weeks", at(20 * DAY), at(20 * DAY), /works until the bids are due, on /],
      ["time-far", at(200 * DAY), at(90 * DAY), /works for 90 days/],
    ]
    for (const [suffix, deadline, wanted, words] of cases) {
      const email = c.testAddress(suffix)
      const res = await ask(email, { response_deadline: deadline })
      const saved = await expiry(res.json?.token)
      if (!near(saved, wanted)) problems.push(`${suffix}: it works until ${saved}, not ${wanted}`)
      if (!near(res.json?.expires_at, saved ?? "")) problems.push(`${suffix}: the agency is told ${res.json?.expires_at}`)
      const page = await c.attemptAs(null, "GET", `/api/rfp/guest/${res.json?.token}`, undefined, LOG)
      if (!near(page.json?.token?.expires_at, saved ?? "")) problems.push(`${suffix}: the page is told another time`)
      if (c.emails() && !words.test(said(email))) problems.push(`${suffix}: the email does not say ${words}`)
    }
    // The bid date moves later: sent again with it, the link in the first email is the one that lives longer.
    const email = c.testAddress("time-moved")
    const first = await ask(email, { response_deadline: at(5 * DAY) })
    const moved = await ask(email, { response_deadline: at(30 * DAY) })
    if (moved.json?.token !== first.json?.token) problems.push("moving the date replaced a link that still worked")
    if (!near(await expiry(first.json?.token), at(30 * DAY))) problems.push("the link already sent did not follow the date")
    const again = await ask(email, { resend: true })
    if (again.json?.token !== first.json?.token || !near(await expiry(first.json?.token), at(30 * DAY))) problems.push("Resend did not follow the same rule")
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

const oneEditEmailAnHour: Check = {
  id: "guest.edit-emails",
  says: "The agency is emailed about a guest's first bid, then about changes at most once an hour, and two clicks send one bid",
  check: async (c) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const scope = "Model making"
    const { token } = await guestLink(c, "guest-edit", scope)
    const admin = c.actors.agencyAdmin.email
    const first = () => mails(c, admin, new RegExp(`submitted a bid on ${scope}`)).length
    const edits = () => mails(c, admin, new RegExp(`updated their bid on ${scope}`)).length
    const problems: string[] = []

    const answers = (await Promise.all([send(c, token, "One model (test)."), send(c, token, "One model (test).")])).map((r) => r.status).sort()
    if (answers.join() !== "200,409") problems.push(`two clicks at once answered ${answers.join(" and ")}`)
    const link = (await c.find("rfp_magic_tokens", { token }, "response_id, status"))[0]
    const bids = (await c.find("partner_rfp_responses", { lead_org_id: c.actors.agencyAdmin.orgId, partner_display_name: "Alex Reed", proposal_text: "One model (test)." }, "id")).length
    if (bids !== 1) problems.push(`${bids} bids were saved instead of 1`)
    if (first() !== 1) problems.push(`the first bid sent ${first()} emails`)

    for (const words of ["Two models (test).", "Three models (test).", "Four models (test)."]) {
      const res = await send(c, token, words, { is_edit: true })
      if (!res.ok) problems.push(`a change answered ${res.status}`)
    }
    if (edits() !== 1) problems.push(`three changes in a row sent ${edits()} emails instead of 1`)

    // Time cannot be moved, so the record of that email is.
    const { error } = await c.service
      .from("notifications")
      .update({ created_at: new Date(Date.now() - HOUR - 60_000).toISOString() })
      .contains("data", { responseId: link?.response_id })
    if (error) throw new Error(`could not age the notifications (${error.code})`)
    c.repair("notifications: the ones about one bid of this run were aged by an hour, to change the bid again")
    await send(c, token, "Five models (test).", { is_edit: true })
    if (edits() !== 2) problems.push(`an hour later a change sent ${edits() - 1} emails instead of 1`)
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

const guestHearsBack: Check = {
  id: "guest.hears-back",
  says: "Feedback, an award and a decline are each emailed to a guest, and every button opens for somebody without an account",
  check: async (c) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const problems: string[] = []
    const decide = async (suffix: string, scope: string, change: Record<string, unknown>, subject: RegExp, opens: RegExp) => {
      const { email, token } = await guestLink(c, suffix, scope)
      const sent = await send(c, token, `${scope} (test).`)
      if (!sent.ok) return void problems.push(`${suffix}: the bid answered ${sent.status}`)
      const id = (await c.find("rfp_magic_tokens", { token }, "response_id"))[0]?.response_id
      const res = await c.attempt("agencyAdmin", "PATCH", `/api/agency/rfp-responses/${id}`, change)
      if (!res.ok) return void problems.push(`${suffix}: deciding answered ${res.status}`)
      const got = mails(c, email, subject)
      if (got.length !== 1) return void problems.push(`${suffix}: the guest got ${got.length} emails`)
      if (!got[0].html?.includes(AGENCY_A)) problems.push(`${suffix}: the agency is not named`)
      const button = buttonOf(c, email, subject)
      const landed = button ? await open(c, null, button) : null
      if (!landed || !opens.test(landed.path) || landed.status !== 200) {
        problems.push(`${suffix}: the button opens ${landed ? landed.path.replace(token, "[token]").split("?")[0] : "nothing"}`)
      }
    }
    await decide("guest-feedback", "Paint finish", { agency_feedback: "Could you add a second coat? (test)" }, /^Feedback received/, /^\/rfp\/respond\//)
    await decide("guest-decline", "Rigging", { status: "declined" }, /^Update on your bid/, /^\/rfp\/respond\//)
    await decide("guest-award", "Neon sign", { status: "awarded" }, /awarded|selected/i, /^\/auth\/sign-up\?.*email=/)
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

export const GUEST_CHECKS: Check[] = [whoIsAsking, linkTime, oneEditEmailAnHour, guestHearsBack]
