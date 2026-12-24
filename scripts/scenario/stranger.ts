/**
 * THE STRANGER. An agency nobody prepared finds Ligament, is let in, and works with three vendors who
 * are strangers too, from sign-up to a closed project. `pnpm scenario:stranger`.
 *
 * THE RULES OF THIS FILE
 *   - Everybody signs up. Every company is of the new kind (its id is not a person's id), and the run
 *     stops at once if one is not (runner.ts, mustBeNewKind).
 *   - Everything happens through the app's own routes and the buttons in the captured emails. The
 *     database is read to compare, never written to get somewhere. Three exceptions, each because the
 *     app has no way to do it, each written into the run record: the confirmation link comes from the
 *     authentication service instead of its email, the administrator's flag is set, and for a link that
 *     is a day or a month old a date is moved, because time cannot be.
 *   - Every step ends with `after`: who was emailed, exactly, and that nobody else can see anything.
 *
 * The checks are one story and run in order. When a step cannot be done, the ones after it that need it
 * say NOT RUN instead of failing for a reason that is not theirs.
 */
import { attachmentHref } from "../../lib/bid-shared"
import { sayError } from "../../lib/say-error"
import { uploadLimitBytes } from "../../lib/upload-rules"
import { addAdministrator } from "./access-checks"
import type { Actor, ApiResult } from "./actors"
import type { Check, Ctx } from "./scenario"
import { containsAny, fail, info, notRun, pass } from "./checks"
import { followEmailLink } from "./email-link"
import { guestBidBody } from "./guest-checks"
import { buttonOf, open, words } from "./invitation-checks"
import { mailProblems } from "./mail-checks"

const AGENCY = "Fernwood Row Studio (test)"
const OTHER_AGENCY = "Saltmarsh and Lane (test)"
const BY_EMAIL = "Kestrel Set Builders (test)"
const BY_LINK = "Nell Harrow"
const HAS_ACCOUNT = "Bramble Hill Sound (test)"
const SCOPE = "Exhibition stand"
const HOUR = 60 * 60 * 1000
const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"

/** What the agency keeps to itself. */
const CLIENT = "Oriole Tea (test)"
const PRIVATE_FIGURES = ["143,750", "143750", "61,250", "61250"]
const BIDS = {
  byEmail: { words: "Birch frames, built in our own workshop (test).", amount: 48210, digits: "48210" },
  byLink: { words: "Reused aluminium, two people on site (test).", amount: 39470, digits: "39470" },
  hasAccount: { words: "Printed fabric walls, packed flat (test).", amount: 52930, digits: "52930" },
}
const INVOICE = { number: "KSB-7713", amount: 12345.67, digits: "12,345.67", note: "First third of the stand (test)." }

/** Everything the story has made so far. */
type Story = {
  agency: Actor
  other: Actor
  desk: Actor
  byEmail: Actor
  hasAccount: Actor
  guest: { email: string; token: string }
  client: string
  project: string
  projectName: string
  second: string
  inbox: { byEmail: string; hasAccount: string }
  bid: { byEmail: string; byLink: string; hasAccount: string }
  partnership: string
  assignment: string
  milestone: string
}
let story: Partial<Story> = {}
let seen = 0
let guestAddress = ""

class NotThereYet extends Error {}

/** A thing an earlier step made. */
function had<K extends keyof Story>(key: K): Story[K] {
  const value = story[key]
  if (value === undefined) throw new NotThereYet(`an earlier step did not get as far as "${key}"`)
  return value as Story[K]
}

/** One step of the story. `run` returns what is wrong, or throws when the step could not be done. */
function step(id: string, says: string, run: (c: Ctx, problems: string[]) => Promise<string | void>): Check {
  return {
    id: `stranger.${id}`,
    says,
    check: async (c) => {
      if (!c.emails()) return notRun("the stranger needs the captured emails, so it runs against the local scenario server only (pnpm scenario:serve)")
      const problems: string[] = []
      try {
        const detail = await run(c, problems)
        return problems.length ? fail(problems.join("; ")) : pass(detail ?? "")
      } catch (e) {
        if (e instanceof NotThereYet) return notRun(e.message)
        if (e instanceof Error && e.constructor !== Error) throw e
        return fail([...problems, e instanceof Error ? e.message : String(e)].join("; "))
      }
    },
  }
}

// ---- small tools --------------------------------------------------------------------------------

const hide = (path: string) => path.replace(/\/(invitation|join|guest|respond)\/[\w-]{8,}/g, "/$1/[token]").replace(/([?&](?:token|token_hash|invite|next|url)=)[^&]+/g, "$1[...]")
const go = (c: Ctx, who: Actor | null, method: string, path: string, body?: unknown) => c.attemptAs(who, method, path, body, { logPath: hide(path) })

/** The request must work, or the step stops here with what the person was told. */
async function must(c: Ctx, what: string, who: Actor | null, method: string, path: string, body?: unknown): Promise<ApiResult> {
  const res = await go(c, who, method, path, body)
  if (!res.ok) throw new Error(`${what} answered ${res.status}: ${res.json?.error ?? res.text.slice(0, 120)}`)
  return res
}

/** What the screen shows for this refusal. */
const says = (res: ApiResult) => (res.json?.error ? sayError(res.json.error, "Failed to do this") : "")
/** A refusal a person can read: a sentence, not a code. */
const inWords = (res: ApiResult) => / .+/.test(says(res)) && !/_|\bnull\b|undefined|[{}]/.test(says(res))

/** Follows the link in the confirmation email in a browser that never saw the site, and says where it lands. */
async function confirm(c: Ctx, link: string): Promise<string> {
  const res = await followEmailLink(c, link)
  const at = new URL(res.location ?? "/nowhere", "http://site.invalid")
  return at.pathname + at.search
}

/** The button of the newest email to this address: it must be there, or the person has nowhere to go. */
function button(c: Ctx, address: string, subject?: RegExp): string {
  const path = buttonOf(c, address, subject)
  if (!path) throw new Error(`no email with a button reached ${labelOf(address)}`)
  return path
}

async function upload(c: Ctx, who: Actor | null, path: string, name: string, fields: Record<string, string>): Promise<string> {
  const form = new FormData()
  form.append("file", new Blob([PDF], { type: "application/pdf" }), `${name}-${c.runId}.pdf`)
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  const res = await go(c, who, "POST", path, form)
  if (!res.ok || !res.json?.url) throw new Error(`the upload of ${name} answered ${res.status}: ${says(res)}`)
  c.manifest.blobUrls.push(res.json.url)
  return res.json.url as string
}
const opensFile = async (c: Ctx, who: Actor | null, path: string) => {
  const res = await go(c, who, "GET", path)
  return res.status === 200 && res.text.startsWith("%PDF")
}

/** Moves one date of this run back, because nothing in the app can make time pass. */
async function letTimePass(c: Ctx, what: string, table: string, id: { column: string; value: string }, change: Record<string, string>): Promise<void> {
  const { data, error } = await c.service.from(table).update(change).eq(id.column, id.value).select(id.column)
  if (error || data?.length !== 1) throw new Error(`could not let time pass for ${what} (${error?.code ?? `${data?.length} rows`})`)
  c.repair(`${table}: a date of this run was moved, so that ${what}`)
}

const portalAnswer = (amount: number, text: string, attachments: unknown[] = []) => ({
  status: "submitted",
  proposal_text: text,
  budget_proposal: JSON.stringify({ amount, currency: "USD" }),
  timeline_proposal: JSON.stringify({ duration: 5, unit: "Weeks" }),
  attachments,
})

/** The agency's list of bids, as its page loads it. */
type Row = { id: string; response_id: string | null; inbox_item_id: string | null; status: string; proposal_text: string; attachments: { url: string }[]; partner_display_name: string | null; inbox?: { recipient_email?: string | null } | null }
const bidsOf = async (c: Ctx, who: Actor): Promise<Row[]> => (await must(c, "the list of bids", who, "GET", "/api/agency/rfp-responses")).json?.responses ?? []

async function ask(c: Ctx, from: Actor, project: string, scope: string, emails: string[], more: Record<string, unknown> = {}): Promise<Record<string, string>> {
  const id = `scope-${scope.replace(/\W+/g, "-").toLowerCase()}-${c.runId}`
  await must(c, "sending the request", from, "POST", "/api/agency/broadcast-rfp", {
    projectId: project,
    show_client_to_vendors: false,
    requireTermsDisclosure: false,
    ndaRequired: false,
    response_deadline: new Date(Date.now() + 14 * 24 * HOUR).toISOString(),
    masterRfp: { projectName: scope, client: CLIENT, budget: PRIVATE_FIGURES[0], overview: "A stand for a trade fair (test)." },
    items: [{ scopeItemId: id, scopeItem: { id, name: scope, description: "Design and build (test).", estimatedBudget: PRIVATE_FIGURES[2], timeline: "5 weeks" }, partnerIds: [], newRecipients: emails.map((email) => ({ email })), releaseBudget: false }],
    ...more,
  })
  const rows = await c.find("partner_rfp_inbox", { project_id: project, scope_item_name: scope }, "id, recipient_email")
  return Object.fromEntries(rows.map((r) => [r.recipient_email as string, r.id as string]))
}

async function askByLink(c: Ctx, from: Actor, project: string, scope: string, email: string, more: Record<string, unknown> = {}): Promise<string> {
  const res = await must(c, "sending the guest link", from, "POST", "/api/agency/rfp/magic-link", {
    project_id: project, vendor_email: email, vendor_name: BY_LINK, scope_item_name: scope, scope_item_description: "Design and build (test).", require_terms_disclosure: false, ...more,
  })
  return res.json.token as string
}

// ---- after every step ---------------------------------------------------------------------------

function labelOf(address: string): string {
  const known = (["agency", "other", "desk", "byEmail", "hasAccount"] as const).find((k) => story[k]?.email === address)
  return known ? `the ${{ agency: "agency", other: "other agency", desk: "administrator", byEmail: "vendor asked by email", hasAccount: "vendor with an account" }[known]}` : address === guestAddress ? "the vendor asked by guest link" : address.replace(/^.*-(?=[^-]*@)/, "").replace(/@.*/, "")
}

/** Every email since the last step, against the ones there should be. Also reads each as its receiver would. */
function emailed(c: Ctx, problems: string[], expected: [to: string, subject: RegExp][]): void {
  const all = c.emails() ?? []
  const fresh = all.slice(seen)
  seen = all.length
  const left = [...expected]
  for (const mail of fresh) {
    for (const p of mailProblems(mail)) problems.push(`"${mail.subject}": ${p}`)
    for (const { address } of mail.recipients) {
      const i = left.findIndex(([to, subject]) => to === address && subject.test(mail.subject ?? ""))
      if (i >= 0) left.splice(i, 1)
      else problems.push(`${labelOf(address)} was also emailed "${mail.subject}"`)
    }
  }
  for (const [to, subject] of left) problems.push(`${labelOf(to)} was not emailed ${subject}`)
}

const VENDOR_SIDE = ["/api/partner/rfps", "/api/partner/rfps/bids", "/api/partner/projects", "/api/partner/payments", "/api/partner/invoices", "/api/partner/onboarding-packages", "/api/notifications"]
const AGENCY_SIDE = ["/api/projects", "/api/agency/rfp-responses", "/api/agency/msa/milestones", "/api/agency/dashboard", "/api/agency/clients", "/api/notifications"]

/** Reads everything each person's pages are given and looks for what is not theirs. */
async function nobodyElseSees(c: Ctx, problems: string[]): Promise<void> {
  const look = async (who: Actor, paths: string[], secrets: string[]) => {
    const answers = await Promise.all(paths.map((p) => go(c, who, "GET", p)))
    answers.forEach((res, i) => {
      if (!res.ok) return void problems.push(`${labelOf(who.email)}: ${paths[i]} answered ${res.status}`)
      const hits = containsAny(res.text, secrets)
      if (hits.length) problems.push(`${labelOf(who.email)} is given ${hits.join(", ")} by ${paths[i]}`)
    })
  }
  const agencyOnly = [CLIENT, ...PRIVATE_FIGURES]
  const guest = [guestAddress, BIDS.byLink.words, BIDS.byLink.digits]
  const jobs: Promise<void>[] = []
  // The vendor who has the work learns whose it is: the rule of migration 126, not of the request.
  if (story.byEmail) jobs.push(look(story.byEmail, VENDOR_SIDE, [...(story.assignment ? PRIVATE_FIGURES : agencyOnly), ...guest, HAS_ACCOUNT, BIDS.hasAccount.words, BIDS.hasAccount.digits, STAND_COSTS]))
  if (story.hasAccount) jobs.push(look(story.hasAccount, VENDOR_SIDE, [...agencyOnly, ...guest, BY_EMAIL, BIDS.byEmail.words, BIDS.byEmail.digits, INVOICE.number, INVOICE.note]))
  // The other agency is approved, so its pages answer; it shares nothing with the first one yet.
  if (story.other && story.project) jobs.push(look(story.other, AGENCY_SIDE, [CLIENT, story.projectName!, story.project, ...Object.values(BIDS).map((b) => b.words), HAS_ACCOUNT, BY_EMAIL, INVOICE.number]))
  await Promise.all(jobs)
}

const after = async (c: Ctx, problems: string[], expected: [string, RegExp][]) => {
  emailed(c, problems, expected)
  await nobodyElseSees(c, problems)
}

// ---- the main path ------------------------------------------------------------------------------

const signsUp = step("agency-signs-up", "A stranger signs up as an agency, cannot get in before opening the confirmation link, and is told what happens next", async (c, problems) => {
  story = {}
  seen = 0
  guestAddress = c.testAddress("by-link")
  const first = await c.signUp({ key: "agency", side: "agency", fullName: "Marlo Quist", company: AGENCY })
  if (await c.signIn(first.person).then(() => true, () => false)) problems.push("they can sign in before confirming the address")
  const at = await confirm(c, first.confirm)
  if (!at.startsWith("/auth/confirmed") || !/role=agency/.test(at)) problems.push(`the confirmation link opens ${hide(at)}`)
  const page = words(await open(c, null, at))
  if (!/confirm/i.test(page) || !/sign in/i.test(page)) problems.push("the page does not say that the address is confirmed and to sign in")
  await c.signIn(first.person)
  story.agency = first.person

  // Two more who came on their own: another agency, and a vendor who will turn out to be asked.
  const other = await c.signUp({ key: "other-agency", side: "agency", fullName: "Petra Vaughn", company: OTHER_AGENCY })
  await confirm(c, other.confirm)
  await c.signIn(other.person)
  story.other = other.person
  const vendor = await c.signUp({ key: "has-account", side: "vendor", fullName: "Odell Pryce", company: HAS_ACCOUNT })
  const there = await confirm(c, vendor.confirm)
  if (!/role=partner/.test(there)) problems.push(`a vendor's confirmation link opens ${hide(there)}`)
  await c.signIn(vendor.person)
  if ((await go(c, vendor.person, "GET", "/partner")).status !== 200) problems.push("a new vendor's first page does not open")
  story.hasAccount = vendor.person
  await after(c, problems, [])
})

/** One request for each thing an agency pays for: what the page would send, or close to it. */
const PAID: [name: string, method: string, path: string, body?: unknown][] = [
  ["the projects", "POST", "/api/projects", { name: "Too early (test)" }],
  ["the clients", "GET", "/api/agency/clients"],
  ["a client", "POST", "/api/agency/clients", { name: "Too early (test)" }],
  ["a request", "POST", "/api/agency/broadcast-rfp", { projectId: null, masterRfp: { projectName: "x" }, items: [] }],
  ["a guest link", "POST", "/api/agency/rfp/magic-link", { vendor_email: "nobody@example.com", scope_item_name: "x" }],
  ["an invitation", "POST", "/api/partnerships", { partnerEmail: "nobody@example.com" }],
  ["a spreadsheet of vendors", "POST", "/api/agency/pool/import-spreadsheet", { rows: [{ email: "nobody@example.com" }] }],
  ["the bids", "GET", "/api/agency/rfp-responses"],
  ["a decision", "PATCH", "/api/agency/rfp-responses/00000000-0000-4000-8000-000000000000", { status: "awarded" }],
  ["the comparison", "POST", "/api/agency/bids/compare", { response_ids: [] }],
  ["a brief", "POST", "/api/brief/save", { brief_text: "x", brief_title: "x", analyses_requested: [] }],
  ["reading a file", "POST", "/api/documents/extract-text", {}],
  ["writing a request", "POST", "/api/ai/master-brief", { brief: "x" }],
  ["the payments", "GET", "/api/agency/msa/milestones"],
  ["a payment", "POST", "/api/agency/msa/milestones", { title: "x", amount: 1, due_date: "2030-01-01" }],
  ["the documents", "GET", "/api/agency/library-documents"],
  ["a document", "POST", "/api/agency/library-documents", { label: "x" }],
  ["the scoring", "GET", "/api/agency/scoring/criteria"],
]

const meetsTheWall = step("agency-meets-the-wall", "Before approval every paid page says so kindly, every paid request is refused in words, and nothing is saved", async (c, problems) => {
  const agency = had("agency")
  const page = await open(c, agency, "/agency/dashboard")
  // Its words are filled in by the browser; the browser project "tour" photographs them.
  if (page.status !== 200) problems.push(`the page a waiting agency meets answered ${page.status}`)
  for (const [name, method, path, body] of PAID) {
    const res = await go(c, agency, method, path, body)
    if (res.status !== 402) problems.push(`${name} answered ${res.status} (${says(res).slice(0, 60)})`)
    else if (!/review/i.test(says(res))) problems.push(`${name} is refused with "${says(res)}"`)
  }
  const made = [await c.find("projects", { org_id: agency.orgId }, "id"), await c.find("clients", { org_id: agency.orgId }, "id"), await c.find("partnerships", { lead_org_id: agency.orgId }, "id")]
  if (made.some((rows) => rows.length)) problems.push("something was saved all the same")
  await after(c, problems, [])
  return `${PAID.length} paid requests refused`
})

const isApproved = step("agency-is-approved", "A person at Ligament approves both agencies on a plan; each is emailed once and the button opens their first page", async (c, problems) => {
  const [agency, other] = [had("agency"), had("other")]
  story.desk = await addAdministrator(c, "desk")
  await must(c, "approving", story.desk, "PATCH", `/api/admin/users/${agency.userId}/flags`, { is_paid: true, plan: "starter" })
  await must(c, "approving the other", story.desk, "PATCH", `/api/admin/users/${other.userId}/flags`, { is_paid: true, plan: "starter" })
  const at = await open(c, agency, button(c, agency.email))
  if (at.status !== 200 || !at.path.startsWith("/agency")) problems.push(`the button opens ${hide(at.path)} (${at.status})`)
  const cold = await open(c, null, button(c, agency.email))
  if (!cold.path.startsWith("/auth/login")) problems.push(`signed out, the button opens ${hide(cold.path)}`)
  await after(c, problems, [[agency.email, /can start on Ligament/], [other.email, /can start on Ligament/]])
})

const preparesTheProject = step("client-project-brief-budget", "The agency adds a client and a project, uploads a brief and has it read, and sets a budget; its first page ticks the project", async (c, problems) => {
  const agency = had("agency")
  const client = await must(c, "adding a client", agency, "POST", "/api/agency/clients", { name: CLIENT })
  story.client = client.json.client.id as string
  const projectName = `Spring fair ${c.runId}`
  const made = await must(c, "adding a project", agency, "POST", "/api/projects", { name: projectName, description: "A stand for a trade fair (test).", budgetRange: PRIVATE_FIGURES[0], client_id: client.json.client.id })
  story.project = made.json.project.id as string
  story.projectName = projectName
  c.manifest.projectIds.push(story.project)

  const form = new FormData()
  form.append("file", new Blob(["The stand must fit a corner of six by four metres and be built in one night (test)."], { type: "text/plain" }), "brief.txt")
  const read = await must(c, "reading the brief", agency, "POST", "/api/documents/extract-text", form)
  if (!/six by four metres/.test(read.json?.text ?? "")) problems.push("the brief was not read")
  await must(c, "saving the brief", agency, "POST", "/api/brief/save", { brief_text: read.json?.text, brief_title: "Spring fair brief", analyses_requested: ["budget"], project_id: story.project })

  const budget = `/api/agency/budget/projects/${story.project}`
  const category = await must(c, "adding a budget category", agency, "POST", `${budget}/chart`, { action: "add", name: "Build", feeOrCost: "cost" })
  const categoryId = category.json?.category?.id ?? (await c.find("budget_project_categories", { project_id: story.project }, "id"))[0]?.id
  await must(c, "adding a budget line", agency, "POST", `${budget}/lines`, { categoryId, name: SCOPE, estimate: 61250 })

  const list = (await must(c, "the first page", agency, "GET", "/api/agency/dashboard")).json?.checklist ?? {}
  if (list.project !== true || list.budget !== true && list.budgeting !== true) problems.push(`the first page does not tick the project and the budget (${Object.keys(list).filter((k) => list[k]).join(", ") || "nothing"} ticked)`)
  await after(c, problems, [])
})

const sendsTheRequest = step("request-to-three", "The request goes to a new address, to an address that has an account, and by guest link; the agency is not told which is which", async (c, problems) => {
  const [agency, project, known] = [had("agency"), had("project"), had("hasAccount")]
  const unknown = c.testAddress("by-email")
  const inbox = await ask(c, agency, project, SCOPE, [unknown, known.email])
  if (!inbox[unknown] || !inbox[known.email]) throw new Error("the two requests were not both saved")
  story.inbox = { byEmail: inbox[unknown], hasAccount: inbox[known.email] }
  story.guest = { email: guestAddress, token: await askByLink(c, agency, project, SCOPE, guestAddress) }
  const rows = (await bidsOf(c, agency)).filter((r) => Object.values(inbox).includes(r.inbox_item_id ?? ""))
  if (rows.length !== 2 || rows.some((r) => r.status !== "awaiting_response")) problems.push("the agency does not see two requests waiting for an answer")
  const told = rows.map((r) => r.partner_display_name).sort().join()
  if (told !== [unknown, known.email].sort().join()) problems.push(`the agency's list tells an account from none (${told.replaceAll(c.runId, "")})`)
  emailed(c, problems, [[unknown, /Fernwood Row/], [known.email, /Fernwood Row/], [guestAddress, /Fernwood Row/]])
  await nobodyElseSees(c, problems)
})

const theyOpenIt = step("three-open-it", "Each of the three gets from the button in their email to the request, whatever they have or lack", async (c, problems) => {
  const { email, token } = had("guest")
  const inbox = had("inbox")
  // New by email: the button, sign-up with the address filled in, the confirmation link, the request.
  const unknown = c.testAddress("by-email")
  const door = button(c, unknown)
  const form = new URL((await open(c, null, door)).path, "http://site.invalid")
  if (form.pathname !== "/auth/sign-up" || form.searchParams.get("email") !== unknown) problems.push(`the new address lands on ${form.pathname}`)
  const joined = await c.signUp({ key: "by-email", side: "vendor", fullName: "Tamsin Okoro", company: BY_EMAIL, journey: form.search.slice(1) })
  const next = await confirm(c, joined.confirm)
  await c.signIn(joined.person)
  story.byEmail = joined.person
  const landed = await open(c, joined.person, next)
  if (landed.path.split("?")[0] !== `/partner/rfps/${inbox.byEmail}` || landed.status !== 200) problems.push(`after confirming, the new vendor lands on ${hide(landed.path)}`)

  // Has an account: sign-in, then the request.
  const known = had("hasAccount")
  const login = await open(c, null, button(c, known.email))
  if (!login.path.startsWith("/auth/login")) problems.push(`the vendor with an account lands on ${hide(login.path)}`)
  const warm = await open(c, known, button(c, known.email))
  if (warm.path.split("?")[0] !== `/partner/rfps/${inbox.hasAccount}`) problems.push(`signed in, they land on ${hide(warm.path)}`)

  for (const [who, id] of [[joined.person, inbox.byEmail], [known, inbox.hasAccount]] as const) {
    const read = await go(c, who, "GET", `/api/partner/rfps/${id}`)
    if (read.json?.inbox?.scope_item_name !== SCOPE || !read.text.includes(AGENCY)) problems.push(`${labelOf(who.email)} does not read what is asked and by whom (${read.status})`)
    if (containsAny(read.text, [CLIENT, ...PRIVATE_FIGURES]).length) problems.push(`${labelOf(who.email)} reads what the agency keeps to itself`)
    const foreign = await go(c, who, "GET", `/api/partner/rfps/${id === inbox.byEmail ? inbox.hasAccount : inbox.byEmail}`)
    if (foreign.status !== 404) problems.push(`${labelOf(who.email)} opening the other's request answered ${foreign.status}`)
  }

  // Guest link: straight to the request, no account.
  const page = await open(c, null, button(c, email))
  if (!page.path.startsWith("/rfp/respond/") || page.status !== 200) problems.push(`the guest lands on ${hide(page.path)}`)
  const brief = await go(c, null, "GET", `/api/rfp/guest/${token}`)
  if (brief.json?.agency?.company_name !== AGENCY || !brief.text.includes(SCOPE)) problems.push("the guest does not read what is asked and by whom")
  if (containsAny(brief.text, [CLIENT, ...PRIVATE_FIGURES]).length) problems.push("the guest reads what the agency keeps to itself")
  await after(c, problems, [])
})

const theyBid = step("three-bid", "All three send a bid with a file, ask nothing, and the agency is told of each once", async (c, problems) => {
  const [agency, inbox, guest] = [had("agency"), had("inbox"), had("guest")]
  for (const [who, id, bid] of [[had("byEmail"), inbox.byEmail, BIDS.byEmail], [had("hasAccount"), inbox.hasAccount, BIDS.hasAccount]] as const) {
    const url = await upload(c, who, "/api/partner/rfp-bid/upload", "drawing", { inboxId: id })
    await must(c, `the bid of ${labelOf(who.email)}`, who, "POST", `/api/partner/rfps/${id}/response`, portalAnswer(bid.amount, bid.words, [{ type: "work_example", label: "Drawing (test)", url }]))
    const mine = await go(c, who, "GET", "/api/partner/rfps/bids")
    if (!mine.text.includes(id) || !mine.text.includes(bid.digits)) problems.push(`${labelOf(who.email)} does not find the bid among theirs`)
  }
  const url = await upload(c, null, "/api/rfp/guest/upload", "drawing", { token: guest.token })
  await must(c, "the guest's bid", null, "POST", `/api/rfp/guest/${guest.token}`, guestBidBody(guest.token, BIDS.byLink.words, { budget_proposal: { amount: BIDS.byLink.amount, currency: "USD" }, timeline_proposal: "Five weeks", attachments: [{ type: "file", label: "Drawing (test)", url }] }))
  const again = await go(c, null, "GET", `/api/rfp/guest/${guest.token}`)
  if (again.json?.status !== "submitted" || !again.text.includes(BIDS.byLink.words)) problems.push("opened again, the guest's link does not show the bid")
  await after(c, problems, [
    [agency.email, new RegExp(`Kestrel.*bid`, "i")],
    [agency.email, new RegExp(`Bramble.*bid`, "i")],
    [agency.email, new RegExp(`${BY_LINK}.*bid`, "i")], [guest.email, /bid/i], [agency.email, new RegExp(`${BY_LINK} was added to your vendor pool`)],
  ])
})

const theAgencyReads = step("agency-reads-and-compares", "The agency reads all three by name, opens every file, and compares them side by side; nobody else opens a file", async (c, problems) => {
  const agency = had("agency")
  had("byEmail")
  const rows = await bidsOf(c, agency)
  const of = (text: string) => {
    const row = rows.find((r) => r.proposal_text === text)
    if (!row?.response_id && !row?.id) throw new Error(`the agency's list lacks the bid "${text}"`)
    return row!
  }
  const all = { byEmail: of(BIDS.byEmail.words), byLink: of(BIDS.byLink.words), hasAccount: of(BIDS.hasAccount.words) }
  story.bid = { byEmail: all.byEmail.id, byLink: all.byLink.id, hasAccount: all.hasAccount.id }
  for (const [row, name] of [[all.byEmail, BY_EMAIL], [all.byLink, BY_LINK], [all.hasAccount, HAS_ACCOUNT]] as const) {
    if (row.partner_display_name !== name) problems.push(`a bid is shown under "${row.partner_display_name}" instead of "${name}"`)
    const link = attachmentHref(row.attachments?.[0]?.url ?? "")
    if (!link) problems.push(`the bid of ${name} has no file`)
    else if (!(await opensFile(c, agency, link))) problems.push(`the agency cannot open the file of ${name}`)
    else if ((await opensFile(c, had("other"), link)) || (await opensFile(c, null, link))) problems.push(`somebody else opens the file of ${name}`)
  }
  for (const id of Object.values(story.bid)) {
    const parts = await go(c, agency, "POST", `/api/agency/bids/${id}/decompose`, {})
    if (parts.status >= 500 && !inWords(parts)) problems.push(`taking a bid apart answered ${parts.status}: ${says(parts)}`)
  }
  const compared = await go(c, agency, "POST", "/api/agency/bids/compare", { response_ids: Object.values(story.bid), force: true })
  if (!compared.ok && !inWords(compared)) problems.push(`comparing answered ${compared.status}: ${says(compared)}`)
  if ((await go(c, agency, "GET", "/agency/bids")).status !== 200) problems.push("the page of bids does not open")
  await after(c, problems, [])
  return `the written comparison answered ${compared.status} with AI turned off`
})

const theAgencyDecides = step("award-one-decline-two", "One is awarded and two are declined; each hears once, and every button opens for the person it was sent to", async (c, problems) => {
  const [agency, bid, guest, winner, loser] = [had("agency"), had("bid"), had("guest"), had("byEmail"), had("hasAccount")]
  await must(c, "the award", agency, "PATCH", `/api/agency/rfp-responses/${bid.byEmail}`, { status: "awarded" })
  await must(c, "declining the vendor with an account", agency, "PATCH", `/api/agency/rfp-responses/${bid.hasAccount}`, { status: "declined" })
  await must(c, "declining the guest", agency, "PATCH", `/api/agency/rfp-responses/${bid.byLink}`, { status: "declined" })
  for (const who of [winner, loser]) {
    const at = await open(c, who, button(c, who.email))
    if (at.status !== 200 || !at.path.startsWith("/partner")) problems.push(`the button sent to ${labelOf(who.email)} opens ${hide(at.path)} (${at.status})`)
  }
  const at = await open(c, null, button(c, guest.email))
  if (at.status !== 200 || !at.path.startsWith("/rfp/respond/")) problems.push(`the button sent to the guest opens ${hide(at.path)}`)
  const status = async (who: Actor) => ((await go(c, who, "GET", "/api/partner/rfps/bids")).json?.bids as { status: string }[] | undefined)?.map((b) => b.status).join()
  if ((await status(winner)) !== "awarded") problems.push(`the winner's bid is shown as ${await status(winner)}`)
  if ((await status(loser)) !== "declined") problems.push(`the other's bid is shown as ${await status(loser)}`)
  const work = await go(c, winner, "GET", "/api/partner/projects")
  if (!work.text.includes(had("projectName"))) problems.push("the winner's projects do not list the job by name")
  if ((await go(c, loser, "GET", "/api/partner/projects")).text.includes(had("project"))) problems.push("the declined vendor's projects list the job")

  const link = (await c.find("partnerships", { lead_org_id: agency.orgId, vendor_org_id: winner.orgId }, "id, status"))[0]
  story.partnership = link?.id
  story.assignment = (await c.find("project_assignments", { project_id: had("project"), partnership_id: link?.id ?? "" }, "id"))[0]?.id
  if (!story.partnership || !story.assignment) problems.push("the award left no job behind")
  await after(c, problems, [
    [winner.email, /award/i],
    [loser.email, /update on your bid/i],
    [guest.email, /update on your bid/i],
  ])
})

const onboarding = step("onboarding-documents", "The agency sends a document; the winner is emailed, opens it, says it is read, and the agency sees that", async (c, problems) => {
  const [agency, winner, project] = [had("agency"), had("byEmail"), had("project")]
  const url = await upload(c, agency, "/api/upload", "site-rules", { folder: "onboarding-project" })
  await must(c, "sending the documents", agency, "POST", `/api/projects/${project}/onboarding-packages`, {
    partnershipId: had("partnership"), assignmentId: had("assignment"), kickoffType: "none", customMessage: "Welcome (test).",
    documents: [{ documentRole: "project_doc", label: "Site rules (test)", url }],
  })
  const at = await open(c, winner, button(c, winner.email, /onboarding/i))
  if (at.status !== 200 || !at.path.startsWith("/partner")) problems.push(`the button opens ${hide(at.path)}`)
  const list = (await go(c, winner, "GET", "/api/partner/onboarding-packages")).json?.packages as { id: string; documents?: { id: string; label: string }[] }[] | undefined
  const pack = list?.[0]
  const doc = pack?.documents?.[0]
  if (!pack || !doc) throw new Error("the winner's page does not list the document")
  const file = `/api/partner/onboarding/file?documentId=${doc.id}`
  if (!(await opensFile(c, winner, file))) problems.push("the winner cannot open the document")
  if (await opensFile(c, had("hasAccount"), file)) problems.push("the declined vendor opens the document")
  await must(c, "saying it is read", winner, "PATCH", `/api/partner/onboarding-packages/${pack.id}`, { action: "mark_reviewed" })
  const told = await go(c, agency, "GET", `/api/projects/${project}/onboarding-packages`)
  if (told.ok ? !/reviewed/.test(told.text) : (await c.find("onboarding_packages", { id: pack.id }, "status"))[0]?.status !== "reviewed") problems.push("the agency cannot tell that it was read")
  await after(c, problems, [[winner.email, /onboarding/i]])
})

const delivery = step("delivery-updates", "The winner reports a problem and then the end of the work; the agency hears of both and answers", async (c, problems) => {
  const [agency, winner, project] = [had("agency"), had("byEmail"), had("project")]
  const report = (body: Record<string, unknown>) => must(c, "the status update", winner, "POST", `/api/partner/projects/${project}/status-update`, { project_assignment_id: had("assignment"), budget_status: "on_budget", ...body })
  await report({ status: "at_risk", completion_pct: 40, notes: "The timber is late (test)." })
  const alerts = async () => ((await go(c, agency, "GET", "/api/projects")).json?.projects as { id: string; partner_status_alert_count: number }[] | undefined)?.find((p) => p.id === project)?.partner_status_alert_count
  if ((await alerts()) !== 1) problems.push("the agency's project does not show the problem")
  const updates = await must(c, "the agency's list of updates", agency, "GET", `/api/agency/projects/${project}/status-updates`)
  if (!updates.text.includes("The timber is late")) problems.push("the agency does not read what the winner wrote")
  const id = (await c.find("partner_status_updates", { project_id: project, status: "at_risk" }, "id"))[0]?.id
  await must(c, "marking it as dealt with", agency, "PATCH", `/api/agency/projects/${project}/status-updates`, { updateId: id })
  if ((await alerts()) !== 0) problems.push("the problem is still shown after it was dealt with")
  await report({ status: "complete", completion_pct: 100, notes: "Built and handed over (test)." })
  const mine = ((await go(c, winner, "GET", "/api/partner/projects")).json?.projects as { project_id: string; latest_update: { status: string } | null }[] | undefined)?.find((p) => p.project_id === project)
  if (mine?.latest_update?.status !== "complete") problems.push("the winner's page does not show the work as finished")
  const at = await open(c, agency, button(c, agency.email, /status update/i))
  if (at.status !== 200 || !at.path.startsWith("/agency")) problems.push(`the agency's button opens ${hide(at.path)}`)
  await after(c, problems, [[agency.email, /status update/i], [winner.email, /has been reviewed/i], [agency.email, /status update/i]])
})

/** Where the agency files the invoice. The vendor is never told. */
const STAND_COSTS = "Stand costs (test)"

const invoice = step("invoice-and-acceptance", "The winner finds where to send an invoice and sends it; the agency gets from its email to the file, accepts it once, and the budget has it; the winner hears", async (c, problems) => {
  const [agency, winner, loser, project] = [had("agency"), had("byEmail"), had("hasAccount"), had("project")]
  if ((await go(c, winner, "GET", "/partner/payments")).status !== 200) problems.push("the invoices page does not open")
  type Mine = { projects: { projectId: string; partnershipId: string; projectName: string; agencyName: string }[]; invoices: { id: string; status: string }[] }
  const mine = async (who: Actor) => (await must(c, "the list of invoices", who, "GET", "/api/partner/invoices")).json as Mine
  const work = (await mine(winner)).projects
  if (work.length !== 1 || work[0].projectId !== project || work[0].agencyName !== AGENCY) problems.push(`the winner may invoice ${work.map((w) => `${w.projectName} for ${w.agencyName}`).join() || "nothing"}`)
  if ((await mine(loser)).projects.length) problems.push("the declined vendor may invoice something")

  const sendId = crypto.randomUUID()
  const send = () => {
    const form = new FormData()
    form.append("file", new Blob([PDF.replace("Catalog", "Catalog/Lang(en)")], { type: "application/pdf" }), `invoice-${c.runId}.pdf`)
    const fields = { sendId, projectId: project, partnershipId: had("partnership"), amount: INVOICE.digits, invoiceNumber: INVOICE.number, invoiceDate: new Date().toISOString().slice(0, 10), note: INVOICE.note }
    for (const [k, v] of Object.entries(fields)) form.append(k, v)
    return go(c, winner, "POST", "/api/partner/invoices", form)
  }
  const both = await Promise.all([send(), send()])
  const id = both[0].json?.invoiceId as string | undefined
  if (!id || both.some((r) => !r.ok || r.json?.invoiceId !== id)) throw new Error(`two clicks on send answered ${both.map((r) => `${r.status} ${says(r)}`).join(" and ")}`)

  const at = await open(c, agency, button(c, agency.email, /sent an invoice for/i))
  if (at.status !== 200 || !at.path.startsWith(`/agency/budgeting/${project}`)) problems.push(`the agency's button opens ${hide(at.path)} (${at.status})`)
  const list = `/api/agency/budget/projects/${project}/invoices`
  const waiting = await must(c, "the agency's list of invoices", agency, "GET", list)
  if (waiting.json?.waitingCount !== 1 || !waiting.text.includes(BY_EMAIL)) problems.push("the agency does not see one invoice waiting, by name")
  if (!(await opensFile(c, agency, `${list}/${id}/file`))) problems.push("the agency cannot open the file")
  if (!(await opensFile(c, winner, `/api/partner/invoices/${id}/file`))) problems.push("the winner cannot open their own file")
  if (await opensFile(c, loser, `/api/partner/invoices/${id}/file`)) problems.push("the declined vendor opens the file")
  if (await opensFile(c, had("other"), `${list}/${id}/file`)) problems.push("another agency opens the file")

  const category = await must(c, "a budget category", agency, "POST", `/api/agency/budget/projects/${project}/chart`, { action: "add", name: STAND_COSTS, feeOrCost: "cost" })
  const categoryId = category.json?.category?.id ?? (await c.find("budget_project_categories", { project_id: project, name: STAND_COSTS }, "id"))[0]?.id
  const accept = () => go(c, agency, "POST", `${list}/${id}/decision`, { action: "accept", categoryId, budgetLineId: null, amount: String(INVOICE.amount) })
  const accepted = await Promise.all([accept(), accept()])
  if (accepted.some((r) => !r.ok)) problems.push(`accepting it twice at once answered ${accepted.map((r) => `${r.status} ${says(r)}`).join(" and ")}`)
  const entries = await c.find("ledger_entries", { project_id: project }, "amount, review_state")
  if (entries.length !== 1 || Number(entries[0].amount) !== INVOICE.amount || entries[0].review_state !== "accepted") problems.push(`the budget has ${entries.length} entries`)
  if ((await mine(winner)).invoices.map((i) => i.status).join() !== "accepted") problems.push("the winner does not see it as accepted")
  const back = await open(c, winner, button(c, winner.email, /accepted your invoice/i))
  if (back.status !== 200 || !back.path.startsWith(`/partner/projects/${project}`)) problems.push(`the winner's button opens ${hide(back.path)} (${back.status})`)
  await after(c, problems, [[agency.email, /sent an invoice for/i], [winner.email, /accepted your invoice/i]])
})

const payment = step("payment-and-receipt", "The agency records a payment and marks it paid; the winner sees it by project and amount, confirms it, and the agency sees the confirmation", async (c, problems) => {
  const [agency, winner, project, bid] = [had("agency"), had("byEmail"), had("project"), had("bid")]
  await must(c, "recording the payment", agency, "POST", "/api/agency/msa/milestones", { project_id: project, title: "Final payment (test)", amount: BIDS.byEmail.amount, currency: "USD", due_date: new Date(Date.now() + 30 * 24 * HOUR).toISOString().slice(0, 10), notes: null, partnership_id: had("partnership"), response_id: bid.byEmail })
  type Shown = { id: string; title: string; status: string; amount: number; partner_name?: string | null; receipt_confirmed_at?: string | null }
  const forAgency = async () => ((await go(c, agency, "GET", "/api/agency/msa/milestones")).json?.projects as { milestones: Shown[] }[] | undefined)?.flatMap((p) => p.milestones)[0]
  const forWinner = async () => ((await go(c, winner, "GET", "/api/partner/payments")).json?.milestones as Shown[] | undefined)?.[0]
  const made = await forAgency()
  if (!made) throw new Error("the agency's payment page does not list the payment")
  story.milestone = made.id
  if (made.partner_name !== BY_EMAIL) problems.push(`the agency sees the payment under "${made.partner_name}"`)
  await must(c, "marking it paid", agency, "PATCH", "/api/agency/msa/milestones", { id: made.id, status: "paid" })
  const mine = await forWinner()
  if (mine?.status !== "paid" || Number(mine.amount) !== BIDS.byEmail.amount) problems.push(`the winner sees ${mine ? `${mine.status} ${mine.amount}` : "no payment"}`)
  const receipt = `/api/partner/payments/${made.id}/receipt`
  if ((await go(c, had("hasAccount"), "POST", receipt, { received: true })).ok) problems.push("the declined vendor could confirm it")
  await must(c, "confirming the payment", winner, "POST", receipt, { received: true })
  if (!(await forAgency())?.receipt_confirmed_at) problems.push("the agency does not see the confirmation")
  await after(c, problems, [])
})

const closes = step("project-closes", "The agency closes the project; both still read it, nothing is lost, and the first page of each still opens", async (c, problems) => {
  const [agency, winner, project] = [had("agency"), had("byEmail"), had("project")]
  await must(c, "closing the project", agency, "PATCH", `/api/projects/${project}`, { status: "completed" })
  const mine = (await go(c, agency, "GET", "/api/projects")).json?.projects as { id: string; status: string }[] | undefined
  if (mine?.find((p) => p.id === project)?.status !== "completed") problems.push("the agency's list does not show it as completed")
  if (!(await go(c, winner, "GET", "/api/partner/projects")).text.includes(had("projectName"))) problems.push("the winner lost the project")
  if (!(await go(c, winner, "GET", "/api/partner/payments")).text.includes(had("milestone"))) problems.push("the winner lost the payment")
  if ((await bidsOf(c, agency)).filter((r) => Object.values(had("bid")).includes(r.id)).length !== 3) problems.push("the agency lost a bid")
  for (const [who, page] of [[agency, "/agency/dashboard"], [agency, "/agency/project"], [winner, "/partner"], [winner, "/partner/projects"]] as const) {
    if ((await go(c, who, "GET", page)).status !== 200) problems.push(`${page} does not open`)
  }
  await after(c, problems, [])
})

// ---- the side paths, in a second project of the same agency ----------------------------------------

/** The second project. Made by the first side path that needs it. */
async function second(c: Ctx): Promise<string> {
  if (!story.second) {
    const made = await must(c, "adding a second project", had("agency"), "POST", "/api/projects", { name: `Side paths ${c.runId}`, description: "Small jobs (test).", client_id: had("client") })
    story.second = made.json.project.id as string
    c.manifest.projectIds.push(story.second)
  }
  return story.second
}

const otherAddress = step("side.other-address", "Opened by somebody signed in with another address, the link names both addresses, gives nothing away and is not used up", async (c, problems) => {
  const invited = c.testAddress("side-invited")
  const id = (await ask(c, had("agency"), await second(c), "Banner print", [invited]))[invited]
  const door = button(c, invited)
  const wrong = had("hasAccount")
  const page = words(await open(c, wrong, door))
  if (!page.includes(invited) || !page.includes(wrong.email)) problems.push("the page does not name both addresses")
  if ((await go(c, wrong, "GET", `/api/partner/rfps/${id}`)).status !== 404) problems.push("the other person reads the request")
  if (new URL((await open(c, null, door)).path, "http://site.invalid").pathname !== "/auth/sign-up") problems.push("the link no longer works for the right person")

  // Signed up with another address than the one invited: the request stays with the invited one.
  const guest = c.testAddress("side-guest")
  const token = await askByLink(c, had("agency"), await second(c), "Banner hanging", guest)
  const taken = await go(c, wrong, "POST", `/api/rfp/guest/${token}/attach-existing-account`)
  if (taken.ok) problems.push("a guest link can be taken into another person's account")
  await after(c, problems, [[invited, /Fernwood/], [guest, /Fernwood/]])
})

const secondBrowser = step("side.second-browser-and-twice", "Links opened again, in another browser, or used twice still lead somewhere sensible", async (c, problems) => {
  const winner = had("byEmail")
  const door = button(c, winner.email, /RFP|request|bid/i)
  const cold = await open(c, null, door)
  if (!cold.path.startsWith("/auth/login")) problems.push(`in another browser, the winner's button opens ${hide(cold.path)}`)

  // The confirmation link, twice, by a person of its own.
  const late = await c.signUp({ key: "side-twice", side: "vendor", fullName: "Ines Calder", company: "Calder Print (test)" })
  const once = await confirm(c, late.confirm)
  const twice = await confirm(c, late.confirm)
  if (!once.startsWith("/auth/confirmed")) problems.push(`the confirmation link opens ${hide(once)}`)
  const page = await open(c, null, twice)
  if (page.status !== 200 || !/sign in/i.test(words(page))) problems.push(`used twice, it opens ${hide(twice)} without a way to sign in`)
  await c.signIn(late.person)

  // The guest's link in another browser, after the decision.
  const guest = had("guest")
  const again = await open(c, null, `/rfp/respond/${guest.token}`)
  if (again.status !== 200) problems.push(`the guest's link in another browser answers ${again.status}`)
  await after(c, problems, [])
})

const expired = step("side.expired-link", "A link that ran out says so, names the agency, and a new one from the agency works", async (c, problems) => {
  const invited = c.testAddress("side-late")
  const id = (await ask(c, had("agency"), await second(c), "Lighting plan", [invited]))[invited]
  const door = button(c, invited)
  await letTimePass(c, "an invitation of a month ago has run out", "partner_rfp_inbox", { column: "id", value: id }, { invite_token_expires_at: new Date(Date.now() - HOUR).toISOString() })
  const page = words(await open(c, null, door))
  if (!/expired/i.test(page) || !page.includes(AGENCY)) problems.push("the page does not say that it expired and whom to ask")
  await must(c, "sending it again", had("agency"), "POST", "/api/agency/broadcast-rfp/resend-invite", { inboxItemId: id })
  if (!(await open(c, null, button(c, invited))).path.startsWith("/auth/sign-up")) problems.push("the new email does not work")

  const guest = c.testAddress("side-late-guest")
  const token = await askByLink(c, had("agency"), await second(c), "Lighting hire", guest)
  await letTimePass(c, "a guest link of three days ago has run out", "rfp_magic_tokens", { column: "token", value: token }, { expires_at: new Date(Date.now() - HOUR).toISOString() })
  const read = await go(c, null, "GET", `/api/rfp/guest/${token}`)
  if (read.status !== 410 || read.json?.agencyName !== AGENCY) problems.push(`the guest's page is told ${read.status}, and "${read.json?.agencyName}" as the agency`)
  const bid = await go(c, null, "POST", `/api/rfp/guest/${token}`, guestBidBody(token, "Too late (test)."))
  if (bid.ok || !inWords(bid)) problems.push(`a bid on it answered ${bid.status}: ${says(bid)}`)
  // The agency's list of guest links offers to send it again: a new link, and the old one stays dead.
  const renewed = await must(c, "sending the expired guest link again", had("agency"), "POST", "/api/agency/rfp/magic-link", { project_id: await second(c), vendor_email: guest, vendor_name: BY_LINK, resend: true })
  if (!renewed.json?.token || renewed.json.token === token) problems.push("an expired guest link was not replaced")
  else if ((await go(c, null, "GET", `/api/rfp/guest/${renewed.json.token}`)).json?.status !== "active") problems.push("the new guest link does not work")
  await after(c, problems, [[invited, /Fernwood/], [invited, /Fernwood/], [guest, /Fernwood/], [guest, /Fernwood/]])
})

const withdrawn = step("side.withdrawn-and-closed", "A request taken back or closed before the bid says so, takes no bid, and tells whoever was asked", async (c, problems) => {
  const agency = had("agency")
  const known = had("hasAccount")
  const invited = c.testAddress("side-withdrawn")
  const ids = await ask(c, agency, await second(c), "Flooring", [invited, known.email])
  await open(c, known, button(c, known.email))
  seen = (c.emails() ?? []).length
  // Taken back from one of the two.
  await must(c, "taking it back", agency, "POST", "/api/agency/rfp-closure", { inbox_item_id: ids[invited], unit: "vendor" })
  // The first email's button and the one in the email that takes it back: this person never had an account.
  for (const [name, door] of [["the first link", button(c, invited, /asking for your bid/)], ["the last email's button", button(c, invited)]] as const) {
    const at = await open(c, null, door)
    if (!/has closed/i.test(words(at))) problems.push(`${name} does not say that it closed (it opens ${hide(at.path)})`)
  }
  const still = await go(c, known, "GET", `/api/partner/rfps/${ids[known.email]}`)
  if (!still.ok || /closed|not_selected/.test(String(still.json?.inbox?.status))) problems.push("taking it back from one closed it for the other")
  // Closed for everybody, before the other one answers.
  await must(c, "closing it", agency, "POST", "/api/agency/rfp-closure", { inbox_item_id: ids[known.email], unit: "rfp" })
  const late = await go(c, known, "POST", `/api/partner/rfps/${ids[known.email]}/response`, portalAnswer(1200, "Too late (test)."))
  if (late.ok || !inWords(late)) problems.push(`a bid on a closed request answered ${late.status}: ${says(late)}`)
  if ((await c.find("partner_rfp_responses", { inbox_item_id: ids[known.email] }, "id")).length) problems.push("the late bid was saved")
  await after(c, problems, [[invited, /Flooring/], [known.email, /Flooring/]])
})

const neverOpened = step("side.never-opened", "Whoever never opened a request is told, once, that it went to another vendor; whoever opened it is left alone", async (c, problems) => {
  const agency = had("agency")
  // The winner is the vendor who has this agency's work already, and so may know whose work it is.
  had("assignment")
  const known = had("byEmail")
  const project = await second(c)
  const openCount = async () => (await must(c, "the first page", agency, "GET", "/api/agency/dashboard")).json?.funnel?.openRfps as number
  const before = await openCount()
  const [away, looked, slow] = ["side-away", "side-looked", "side-slow"].map((k) => c.testAddress(k))
  const ids = await ask(c, agency, project, "Rigging", [known.email, away, looked])
  const other = await ask(c, agency, project, "Signwriting", [slow])
  // Two open requests on one project are two.
  if ((await openCount()) !== before + 2) problems.push(`two new requests moved "Open RFPs" from ${before} to ${await openCount()}`)
  await open(c, known, button(c, known.email, /Fernwood/))
  await must(c, "opening it", known, "GET", `/api/partner/rfps/${ids[known.email]}`)
  await must(c, "the bid", known, "POST", `/api/partner/rfps/${ids[known.email]}/response`, portalAnswer(2100, "Four points (test)."))
  // Somebody opened it and has not answered: they may be writing a bid.
  await letTimePass(c, "an invitation was opened an hour ago", "partner_rfp_inbox", { column: "id", value: ids[looked] }, { viewed_at: new Date(Date.now() - HOUR).toISOString() })
  const bid = (await c.find("partner_rfp_responses", { inbox_item_id: ids[known.email] }, "id"))[0]?.id as string | undefined
  if (!bid) throw new Error("the bid was not saved")
  const award = () => go(c, agency, "PATCH", `/api/agency/rfp-responses/${bid}`, { status: "awarded" })
  if (!(await award()).ok) problems.push("the award did not go through")
  await award()
  const state = async (id: string) => String((await c.find("partner_rfp_inbox", { id }, "status"))[0]?.status)
  if ((await state(ids[away])) !== "not_selected") problems.push(`the unopened request is "${await state(ids[away])}"`)
  if ((await state(ids[looked])) !== "new") problems.push(`the opened request became "${await state(ids[looked])}"`)
  if ((await state(other[slow])) !== "new") problems.push("a request for another part was closed too")
  const told = (c.emails() ?? []).filter((e) => e.recipients.some((r) => r.address === away) && /gone to another vendor/.test(e.html ?? ""))
  if (told.length !== 1) problems.push(`they were told ${told.length} times`)
  else if (!/has closed/i.test(words(await open(c, null, button(c, away))))) problems.push("the button of that email does not open a page that says it has closed")
  await after(c, problems, [
    [known.email, /Fernwood/], [away, /Fernwood/], [looked, /Fernwood/], [slow, /Fernwood/],
    [agency.email, /bid/i], [known.email, /Rigging/], [away, /Update on Rigging/],
  ])
})

const sentAgain = step("side.sent-again", "A guest link can be sent again at once and keeps its address; an emailed request once a day", async (c, problems) => {
  const agency = had("agency")
  const project = await second(c)
  const guest = c.testAddress("side-again-guest")
  const token = await askByLink(c, agency, project, "Signs", guest)
  const again = await must(c, "sending the guest link again", agency, "POST", "/api/agency/rfp/magic-link", { project_id: project, vendor_email: guest, vendor_name: BY_LINK, resend: true })
  if (again.json?.token !== token) problems.push("the second email has another link")
  if ((await go(c, null, "GET", `/api/rfp/guest/${token}`)).json?.status !== "active") problems.push("the first email's link stopped working")
  const invited = c.testAddress("side-again")
  const id = (await ask(c, agency, project, "Carpet", [invited]))[invited]
  const first = button(c, invited)
  const resend = () => go(c, agency, "POST", "/api/agency/broadcast-rfp/resend-invite", { inboxItemId: id })
  const soon = await resend()
  if (soon.status !== 429 || !inWords(soon)) problems.push(`the same day it answers ${soon.status}: ${says(soon)}`)
  await letTimePass(c, "an invitation was sent a day ago", "partner_rfp_inbox", { column: "id", value: id }, { invite_token_expires_at: new Date(Date.now() + 29 * 24 * HOUR - HOUR).toISOString() })
  if (!(await resend()).ok) problems.push("a day later it cannot be sent again")
  if (button(c, invited) !== first) problems.push("the second email has another link")
  // Somebody who has only the email must know by when to answer.
  for (const address of [guest, invited]) {
    const silent = (c.emails() ?? []).filter((e) => e.recipients.some((r) => r.address === address) && !/Bids are due by \w+ \d+, \d{4}\./.test(e.html ?? ""))
    if (silent.length) problems.push(`${silent.length} email(s) to ${labelOf(address)} do not say by when to answer`)
  }
  await after(c, problems, [[guest, /Fernwood/], [guest, /Fernwood/], [invited, /Fernwood/], [invited, /Fernwood/]])
})

const twoAgencies = step("side.two-agencies", "Asked by two agencies, a vendor finds both requests in one account, and neither agency learns of the other", async (c, problems) => {
  const [agency, other, vendor] = [had("agency"), had("other"), had("hasAccount")]
  const client = await must(c, "the other agency's client", other, "POST", "/api/agency/clients", { name: "Lantern Mill (test)" })
  const made = await must(c, "the other agency's project", other, "POST", "/api/projects", { name: `Harvest ${c.runId}`, description: "Another client's job (test).", client_id: client.json.client.id })
  c.manifest.projectIds.push(made.json.project.id)
  const theirs = (await ask(c, other, made.json.project.id, "Stage sound", [vendor.email]))[vendor.email]
  await open(c, vendor, button(c, vendor.email, /Saltmarsh/))
  const mine = (await go(c, vendor, "GET", "/api/partner/rfps")).json?.rfps as { id: string }[] | undefined
  if (![theirs, had("inbox").hasAccount].every((id) => mine?.some((r) => r.id === id))) problems.push("the vendor does not find both requests")
  for (const path of [...AGENCY_SIDE, `/api/agency/pool/${vendor.orgId}`]) {
    const [a, b] = await Promise.all([go(c, agency, "GET", path), go(c, other, "GET", path)])
    if (a.text.includes(OTHER_AGENCY) || a.text.includes("Stage sound")) problems.push(`the first agency learns of the other from ${path}`)
    if (b.text.includes(AGENCY) || b.text.includes(SCOPE) || b.text.includes(BIDS.hasAccount.words)) problems.push(`the other agency learns of the first from ${path}`)
  }
  emailed(c, problems, [[vendor.email, /Saltmarsh/]])
})

const tooLargeAndTwice = step("side.too-large-and-two-clicks", "A file that is too large is refused in words before it is sent, and two clicks on send make one bid and one email", async (c, problems) => {
  const agency = had("agency")
  const guest = c.testAddress("side-large")
  const token = await askByLink(c, agency, await second(c), "Counter", guest)
  const big = await go(c, null, "POST", "/api/uploads/permission", { to: "/api/rfp/guest/upload", fields: { token }, name: "film.pdf", size: uploadLimitBytes("document") + 1, type: "application/pdf" })
  if (big.ok || !/MB/.test(says(big)) || !inWords(big)) problems.push(`too large a file answered ${big.status}: ${says(big)}`)
  const body = guestBidBody(token, "One counter (test).")
  const both = await Promise.all([1, 2].map(() => go(c, null, "POST", `/api/rfp/guest/${token}`, body)))
  if (both.filter((r) => r.ok).length !== 1 || both.some((r) => !r.ok && !inWords(r))) problems.push(`two clicks answered ${both.map((r) => r.status).join(" and ")}`)
  if ((await c.find("partner_rfp_responses", { lead_org_id: agency.orgId, proposal_text: "One counter (test)." }, "id")).length !== 1) problems.push("two clicks made more than one bid")
  await after(c, problems, [[guest, /Fernwood/], [agency.email, /bid/i], [guest, /has been submitted/i], [agency.email, /added to your vendor pool/]])
})

/** The switch is on for this server only (serve.ts). What it finds decides whether to turn it on for real. */
const colleague: Check = {
  id: "stranger.side.colleague",
  says: "A second person is invited to the agency, joins from the email, and both work in one company",
  check: async (c) => {
    if (!story.agency || !story.project) return notRun("the agency did not get as far as a project")
    const agency = story.agency
    const problems: string[] = []
    const found: string[] = []
    const email = c.testAddress("colleague")
    const asked = await go(c, agency, "POST", "/api/org/invitations", { email, role: "member" })
    if (asked.status === 404) return notRun("colleague invitations are switched off on this server")
    if (!asked.ok) return fail(`inviting a colleague answered ${asked.status}: ${says(asked)}`)
    const door = button(c, email)
    const mail = (c.emails() ?? []).filter((e) => e.recipients.some((r) => r.address === email)).at(-1)
    if (!mail?.subject?.includes(AGENCY)) problems.push("the email does not name the agency")
    // A newcomer goes to sign-up, with the invitation as the way back.
    const form = new URL((await open(c, null, door)).path, "http://site.invalid")
    if (form.pathname !== "/auth/sign-up") problems.push(`the button opens ${hide(form.pathname)}`)
    const joined = await c.signUp({ key: "colleague", side: "agency", fullName: "Lena Farrow", company: "Lena Farrow (test)", journey: form.search.slice(1) })
    const back = await confirm(c, joined.confirm)
    const token = /^\/join\/([^/?]+)/.exec(back)?.[1]
    if (!token) return fail([...problems, `after confirming they land on ${hide(back)}, not on the invitation`].join("; "))
    const person = joined.person
    await c.signIn(person)
    if ((await go(c, person, "GET", back)).status !== 200) problems.push("the invitation's page does not open")
    const accepted = await go(c, person, "POST", "/api/org/invitations/accept", { token })
    if (!accepted.ok) return fail([...problems, `joining answered ${accepted.status}: ${says(accepted)}`].join("; "))
    if ((await go(c, person, "POST", "/api/org/invitations/accept", { token })).status >= 500) problems.push("joining twice breaks")

    const list = await go(c, person, "GET", "/api/projects")
    if (!list.text.includes(story.project)) problems.push(`the colleague does not see the agency's project (${list.status})`)
    const made = await go(c, person, "POST", "/api/agency/clients", { name: "Added by a colleague (test)" })
    if (!made.ok) problems.push(`the colleague cannot add a client (${made.status}: ${says(made)})`)
    else if (!(await go(c, agency, "GET", "/api/agency/clients")).text.includes("Added by a colleague")) problems.push("the client was not added to the agency")
    if ((await go(c, person, "GET", "/api/agency/rfp-responses")).status !== 200) problems.push("the colleague cannot read the bids")

    // What a "member" may do that one would expect only of an owner.
    const invite = await go(c, person, "POST", "/api/org/invitations", { email: c.testAddress("third"), role: "owner" })
    found.push(`invite a colleague ${invite.ok ? "yes" : "no"}`)
    if (invite.ok) problems.push("a member may invite an owner")
    const reopen = await go(c, person, "PATCH", `/api/projects/${story.project}`, { status: "active" })
    found.push(`reopen a closed project ${reopen.ok ? "yes" : "no"}`)
    if (story.milestone) found.push(`change a payment ${(await go(c, person, "PATCH", "/api/agency/msa/milestones", { id: story.milestone, status: "invoiced" })).ok ? "yes" : "no"}`)
    if (story.milestone) await go(c, agency, "PATCH", "/api/agency/msa/milestones", { id: story.milestone, status: "paid" })
    await go(c, agency, "PATCH", `/api/projects/${story.project}`, { status: "completed" })
    const companies = (await c.find("org_members", { user_id: person.userId }, "org_id")).length
    found.push(`companies they belong to: ${companies}`)
    emailed(c, problems, [[email, /Fernwood/]])
    return problems.length ? fail(`${problems.join("; ")} (a member may: ${found.join(", ")})`) : info(`a member may: ${found.join(", ")}`)
  },
}

export const STRANGER_CHECKS: Check[] = [
  signsUp,
  meetsTheWall,
  isApproved,
  preparesTheProject,
  sendsTheRequest,
  theyOpenIt,
  theyBid,
  theAgencyReads,
  theAgencyDecides,
  onboarding,
  delivery,
  invoice,
  payment,
  closes,
  otherAddress,
  secondBrowser,
  expired,
  withdrawn,
  neverOpened,
  sentAgain,
  twoAgencies,
  tooLargeAndTwice,
  colleague,
]
