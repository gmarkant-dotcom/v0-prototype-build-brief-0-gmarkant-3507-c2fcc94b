/**
 * VENDOR INVOICES (migration 129), for the end of the delivery stage. By then both vendors have been
 * awarded work on project A, vendor 1 has a pending payment milestone there, and project B is agency B's.
 *
 * Each check leaves nothing waiting, so the next one starts clean. Without 129 the first check proves that
 * every screen's read still answers and that sending is refused in plain words with no file stored; the
 * others are NOT RUN.
 */
import { randomUUID } from "node:crypto"
import { list } from "@vercel/blob"
import { isMissingTableOrFunction } from "../../lib/server/db-missing"
import { expectNothingVisible, fail, notRun, pass, type CheckResult } from "./checks"
import { loadConfig } from "./config"
import type { ActorKey, Check, Ctx } from "./scenario"

type Outcome = Pick<CheckResult, "status" | "detail">
type Seen = { id: string; status: string; invoiceNumber: string; returnReason: string | null; corrected: boolean; correctsNumber: string | null }
type AgencySeen = Seen & { warnings: { kind: string }[]; removedFromBudget: boolean; reading: { state: string; errorCode: string | null } | null }

const NEEDS_129 = "migration 129 is not on this database yet"
const PDF = (text: string) => `%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n% ${text}\ntrailer<</Root 1 0 R>>\n%%EOF\n`

async function has129(c: Ctx): Promise<boolean> {
  const { error } = await c.service.from("vendor_invoices").select("id").limit(1)
  if (!error) return true
  if (isMissingTableOrFunction(error)) return false
  throw new Error(`could not tell whether migration 129 is applied: ${error.code ?? ""} ${error.message}`)
}

/** A check that needs 129. Problems collected by `run` fail it. */
function check(id: string, says: string, run: (c: Ctx, problem: (text: string) => void) => Promise<string | void>): Check {
  return {
    id: `invoice.${id}`,
    says,
    check: async (c): Promise<Outcome> => {
      if (!(await has129(c))) return notRun(NEEDS_129)
      const problems: string[] = []
      const detail = await run(c, (text) => problems.push(text))
      return problems.length ? fail(problems.join("; ")) : pass(detail ?? "")
    },
  }
}

const projectA = (c: Ctx) => c.ids.projectA as string
const agencyUrl = (c: Ctx) => `/api/agency/budget/projects/${projectA(c)}/invoices`
const partnershipOf = (c: Ctx, key: ActorKey) => (key === "vendor1" ? c.ids.partnershipA1 : c.ids.partnershipA2) as string

/** What the form sends. `file` is the text of a tiny PDF, so the same text is the same file. */
function invoiceForm(c: Ctx, key: ActorKey, number: string, over: Record<string, string | null> = {}): FormData {
  const { file, fileName, ...fields } = { file: PDF(`${c.runId} ${number}`), fileName: `invoice-${number}.pdf`, ...over }
  const form = new FormData()
  form.append("file", new Blob([file ?? ""], { type: "application/pdf" }), fileName ?? "invoice.pdf")
  const values: Record<string, string | null> = { projectId: projectA(c), partnershipId: partnershipOf(c, key), amount: "1,250.00", invoiceNumber: number, invoiceDate: "2026-12-01", ...fields }
  for (const [k, v] of Object.entries(values)) if (v !== null) form.append(k, v)
  return form
}

const send = (c: Ctx, key: ActorKey, number: string, over: Record<string, string | null> = {}) => c.attempt(key, "POST", "/api/partner/invoices", invoiceForm(c, key, number, over))

async function sent(c: Ctx, key: ActorKey, number: string, over: Record<string, string | null> = {}): Promise<string> {
  const res = await send(c, key, number, over)
  if (res.status !== 201 || !res.json?.invoiceId) throw new Error(`${key} sending ${number} answered ${res.status}: ${res.text.slice(0, 200)}`)
  return res.json.invoiceId as string
}

const withdraw = (c: Ctx, key: ActorKey, id: string) => c.attempt(key, "POST", `/api/partner/invoices/${id}/withdraw`)
const giveBack = (c: Ctx, key: ActorKey, id: string, reason: string) => c.attempt(key, "POST", `${agencyUrl(c)}/${id}/decision`, { action: "return", reason })
const accept = (c: Ctx, key: ActorKey, id: string, amount = "1250.00") => c.attempt(key, "POST", `${agencyUrl(c)}/${id}/decision`, { action: "accept", categoryId: c.ids.categoryA, budgetLineId: c.ids.lineA ?? null, amount })

async function row(c: Ctx, id: string): Promise<Record<string, any>> {
  const [r] = await c.find("vendor_invoices", { id })
  if (!r) throw new Error(`no invoice ${id}`)
  return r
}
async function entriesOf(c: Ctx, id: string): Promise<Record<string, any>[]> {
  return c.find("ledger_entries", { source_document_id: (await row(c, id)).document_id })
}
async function asVendor(c: Ctx, key: ActorKey, id: string): Promise<Seen | undefined> {
  const res = await c.attempt(key, "GET", `/api/partner/invoices?projectId=${projectA(c)}`)
  return (res.json?.invoices as Seen[] | undefined)?.find((i) => i.id === id)
}
async function asAgency(c: Ctx, id: string): Promise<AgencySeen | undefined> {
  const res = await c.attempt("agencyMember", "GET", agencyUrl(c))
  return (res.json?.invoices as AgencySeen[] | undefined)?.find((i) => i.id === id)
}
/** Everything the budget adds up, as text: any change shows. */
async function budgetText(c: Ctx): Promise<string> {
  const res = await c.attempt("agencyAdmin", "GET", `/api/agency/budget/projects/${projectA(c)}/summary`)
  if (!res.ok) throw new Error(`the budget summary answered ${res.status}`)
  return JSON.stringify(res.json.summary)
}

/** Files stored for project A. Null when no staging Blob store is configured. */
async function filesOfA(c: Ctx): Promise<number | null> {
  const token = loadConfig().blobToken
  if (!token) return null
  return (await list({ token, prefix: `budget/${c.actors.agencyAdmin.orgId}/${projectA(c)}/`, limit: 1000 })).blobs.length
}

/** How often each person was told: in the app by type, and by email by subject. */
async function told(c: Ctx, type: string, subject: RegExp) {
  const keys = Object.keys(c.actors) as ActorKey[]
  const bell = await Promise.all(keys.map(async (k) => [k, (await c.find("notifications", { user_id: c.actors[k].userId, type }, "id")).length] as const))
  const mail = c.emails()
  const count = (k: ActorKey) => mail?.filter((e) => subject.test(e.subject ?? "") && e.recipients.some((r) => r.address === c.actors[k].email)).length ?? null
  return { bell: new Map(bell), mail: new Map(keys.map((k) => [k, count(k)] as const)) }
}
type Told = Awaited<ReturnType<typeof told>>

/** Exactly one more for each of `people`, none for anyone else. `noMail` get it in the app only. */
function expectTold(before: Told, after: Told, people: ActorKey[], problem: (t: string) => void, noMail: ActorKey[] = []) {
  for (const k of after.bell.keys()) {
    const inApp = after.bell.get(k)! - before.bell.get(k)!
    const wanted = people.includes(k) ? 1 : 0
    if (inApp !== wanted) problem(`${k} got ${inApp} notification(s), expected ${wanted}`)
    const now = after.mail.get(k)
    if (now === null || now === undefined) continue
    const mails = now - (before.mail.get(k) ?? 0)
    const wantedMail = wanted && !noMail.includes(k) ? 1 : 0
    if (mails !== wantedMail) problem(`${k} got ${mails} email(s), expected ${wantedMail}`)
  }
}

const SENT = /sent (an|a corrected) invoice for/i
const ACCEPTED = /accepted your invoice for/i
const RETURNED = /returned your invoice for/i

export const INVOICE_CHECKS: Check[] = [
  {
    id: "invoice.before-129",
    says: "Without migration 129 every screen still loads, sending says it is not switched on, and no file is stored",
    check: async (c) => {
      if (await has129(c)) return pass("migration 129 is applied; nothing to check")
      const problems: string[] = []
      const files = await filesOfA(c)
      const [vendor, agency, dash, post] = [
        await c.attempt("vendor1", "GET", "/api/partner/invoices"),
        await c.attempt("agencyAdmin", "GET", agencyUrl(c)),
        await c.attempt("agencyAdmin", "GET", "/api/agency/dashboard"),
        await send(c, "vendor1", "EARLY-1"),
      ]
      if (vendor.status !== 200 || vendor.json?.enabled !== false) problems.push(`the vendor's list answered ${vendor.status}: ${vendor.text.slice(0, 120)}`)
      if (agency.status !== 200 || agency.json?.enabled !== false) problems.push(`the agency's list answered ${agency.status}: ${agency.text.slice(0, 120)}`)
      if (!dash.ok || dash.json?.attention?.invoicesWaiting?.length !== 0) problems.push(`the dashboard answered ${dash.status}`)
      if (post.status !== 503 || !/not switched on yet/i.test(post.text)) problems.push(`sending answered ${post.status}: ${post.text.slice(0, 120)}`)
      if ((await filesOfA(c)) !== files) problems.push("a file was stored")
      return problems.length ? fail(problems.join("; ")) : pass()
    },
  },

  check("submit", "Rules 1, 2, 10: a sent invoice waits, is in no total, and tells every person at the agency once", async (c, problem) => {
    const [before, tellBefore] = [await budgetText(c), await told(c, "invoice_submitted", SENT)]
    const id = await sent(c, "vendor1", "INV-1", { milestoneId: c.ids.milestoneA as string, note: "First invoice (test)." })
    c.ids.invoiceV1 = id
    const r = await row(c, id)
    if (r.status !== "submitted" || Number(r.amount) !== 1250 || r.invoice_number !== "INV-1" || r.submitted_by !== c.actors.vendor1.userId) problem(`saved as ${r.status}, ${r.amount}, ${r.invoice_number}`)
    if ((await entriesOf(c, id)).length) problem("it has a ledger entry")
    if ((await budgetText(c)) !== before) problem("the budget changed")
    const agency = await c.attempt("agencyMember", "GET", agencyUrl(c))
    if (agency.json?.waitingCount !== 1 || agency.json?.waitingCents !== 125000) problem(`the agency sees ${agency.json?.waitingCount} waiting, ${agency.json?.waitingCents} cents`)
    const dash = await c.attempt("agencyAdmin", "GET", "/api/agency/dashboard")
    const waiting = dash.json?.attention?.invoicesWaiting as { projectId: string; count: number }[] | undefined
    if (waiting?.length !== 1 || waiting[0].projectId !== c.ids.projectA || waiting[0].count !== 1) problem(`the dashboard shows ${JSON.stringify(waiting)}`)
    expectTold(tellBefore, await told(c, "invoice_submitted", SENT), ["agencyAdmin", "agencyMember"], problem)
    const events = await c.find("milestone_events", { event_type: "invoice.submit", subject_id: projectA(c) })
    if (events.length !== 1 || JSON.stringify(events[0].payload) !== "{}") problem(`the feed has ${events.length} line(s), payload ${JSON.stringify(events[0]?.payload)}`)
  }),

  check("bad-input", "Rule 2: a file that is not what its name says, or a bad amount, number or date, is refused and nothing is stored", async (c, problem) => {
    const files = await filesOfA(c)
    const tries: [string, Record<string, string | null>][] = [
      ["a text file named .pdf", { file: "hello" }],
      ["an empty file", { file: "" }],
      ["a file type that is not accepted", { fileName: "invoice.svg" }],
      ["an amount of zero", { amount: "0" }],
      ["a negative amount", { amount: "-5" }],
      ["no number", { invoiceNumber: null }],
      ["an impossible date", { invoiceDate: "2026-02-31" }],
    ]
    for (const [what, over] of tries) {
      const res = await send(c, "vendor1", "BAD-1", over)
      if (res.status !== 400) problem(`${what} answered ${res.status}`)
    }
    if ((await c.find("vendor_invoices", { invoice_number: "BAD-1", project_id: projectA(c) })).length) problem("a row was saved")
    if ((await filesOfA(c)) !== files) problem("a file was left behind")
  }),

  check("vendor-side-only", "Rule 7: the vendor's answer names no budget, category, line, reading or warning, and another vendor sees nothing", async (c, problem) => {
    const id = c.ids.invoiceV1 as string
    const mine = await c.attempt("vendor1", "GET", "/api/partner/invoices")
    const text = mine.text.toLowerCase()
    for (const word of ["category", "budget", "reading", "warning", "margin", "ledger", "awarded", "confidence", c.actors.vendor2.orgId, c.f.lineBudgetDigits[0]]) if (text.includes(word.toLowerCase())) problem(`the vendor's list contains "${word}"`)
    if (!mine.text.includes(id)) problem("the vendor does not see its own invoice")
    for (const [who, table, filter] of [
      ["vendor1", "vendor_invoice_readings", { invoice_id: id }],
      ["vendor1", "ledger_entries", { project_id: projectA(c) }],
      ["vendor1", "budget_document_ingests", { project_id: projectA(c) }],
      ["vendor2", "vendor_invoices", { id }],
      ["vendor2", "source_documents", { id: (await row(c, id)).document_id }],
      ["agencyB", "vendor_invoices", { id }],
    ] as [ActorKey, string, Record<string, string>][]) {
      const r = await expectNothingVisible(c.actors[who], table, filter)
      if (r.status === "FAIL") problem(r.detail)
    }
    if (await asVendor(c, "vendor2", id)) problem("vendor 2's page lists it")
  }),

  check("file-is-private", "The file opens for the vendor and for every member of the agency, and for nobody else", async (c, problem) => {
    const id = c.ids.invoiceV1 as string
    const want = PDF(`${c.runId} INV-1`)
    for (const [key, url] of [
      ["vendor1", `/api/partner/invoices/${id}/file`],
      ["agencyAdmin", `${agencyUrl(c)}/${id}/file`],
      ["agencyMember", `${agencyUrl(c)}/${id}/file`],
    ] as const) {
      const res = await c.attempt(key, "GET", url)
      if (res.status !== 200 || res.text !== want) problem(`${key} was answered ${res.status}`)
    }
    for (const [key, url] of [
      ["vendor2", `/api/partner/invoices/${id}/file`],
      ["agencyB", `${agencyUrl(c)}/${id}/file`],
      ["agencyB", `/api/agency/budget/projects/${c.ids.projectB}/invoices/${id}/file`],
      ["vendor1", `${agencyUrl(c)}/${id}/file`],
    ] as const) {
      const res = await c.attempt(key, "GET", url)
      if (res.status < 400) problem(`${key} opened ${url}`)
    }
    const url = `/api/partner/invoices/${id}/file`
    const [real, made] = [await c.attempt("vendor2", "GET", url), await c.attempt("vendor2", "GET", url.replace(id, randomUUID()))]
    if (real.status !== made.status || real.text !== made.text) problem("the answer tells a real invoice from one that does not exist")
  }),

  check("attack-submit", "Rule 8: nobody can invoice another vendor's work, milestone or invoice, or another agency's project; a refused file is removed", async (c, problem) => {
    const files = await filesOfA(c)
    const count = (await c.find("vendor_invoices", {})).length
    const tries: [string, ActorKey, Record<string, string | null>][] = [
      ["vendor 2 on vendor 1's partnership", "vendor2", { partnershipId: c.ids.partnershipA1 as string }],
      ["vendor 2 on vendor 1's milestone", "vendor2", { milestoneId: c.ids.milestoneA as string }],
      ["vendor 2 correcting vendor 1's invoice", "vendor2", { correctsInvoiceId: c.ids.invoiceV1 as string }],
      ["vendor 1 on agency B's project", "vendor1", { projectId: c.ids.projectB as string }],
      ["vendor 1 on a project that does not exist", "vendor1", { projectId: randomUUID() }],
    ]
    const answers: string[] = []
    for (const [what, key, over] of tries) {
      const res = await send(c, key, "ATTACK-1", over)
      answers.push(`${res.status} ${res.text}`)
      if (res.status !== 403) problem(`${what} answered ${res.status}`)
    }
    if (new Set(answers).size !== 1) problem("the refusals differ, so they say what exists")
    const asAgencyPerson = await send(c, "agencyB", "ATTACK-1", { partnershipId: c.ids.partnershipA1 as string })
    if (asAgencyPerson.status !== 403) problem(`agency B answered ${asAgencyPerson.status}`)
    if ((await c.find("vendor_invoices", {})).length !== count) problem("a row was saved")
    const left = await filesOfA(c)
    if (left !== files) problem(`${files} file(s) before, ${left} after`)
    return files === null ? "files not counted: no staging Blob store" : `${tries.length + 1} refusals, ${files} file(s) before and after`
  }),

  check("attack-database", "A vendor cannot write a table, accept its own invoice, change it, or forge the feed from its own session", async (c, problem) => {
    const id = c.ids.invoiceV1 as string
    const before = JSON.stringify(await row(c, id))
    const db = c.actors.vendor1.db
    const doc = (await row(c, id)).document_id as string
    const wrote: [string, PromiseLike<{ data: unknown; error: { code?: string } | null }>][] = [
      ["inserted an invoice", db.from("vendor_invoices").insert({ ...(await row(c, id)), id: randomUUID(), document_id: randomUUID() }).select("id")],
      ["accepted it by update", db.from("vendor_invoices").update({ status: "accepted" }).eq("id", id).select("id")],
      ["changed the amount", db.from("vendor_invoices").update({ amount: 9999 }).eq("id", id).select("id")],
      ["deleted it", db.from("vendor_invoices").delete().eq("id", id).select("id")],
      ["filed a document", db.from("source_documents").insert({ project_id: projectA(c), partnership_id: c.ids.partnershipA1, uploader_side: "vendor", file_name: "x.pdf", kind: "file", blob_path: "x" }).select("id")],
      ["added a ledger entry", db.from("ledger_entries").insert({ project_id: projectA(c), source_document_id: doc, category_id: c.ids.categoryA, original_category_id: c.ids.categoryA, amount: 1 }).select("id")],
      ["wrote a reading", db.from("vendor_invoice_readings").insert({ invoice_id: id }).select("invoice_id")],
      ["accepted it by function", db.rpc("accept_vendor_invoice", { p_invoice_id: id, p_category_id: c.ids.categoryA, p_budget_line_id: null, p_amount: 1250 })],
      ["returned it by function", db.rpc("return_vendor_invoice", { p_invoice_id: id, p_reason: "x" })],
      ["withdrew it as vendor 2", c.actors.vendor2.db.rpc("withdraw_vendor_invoice", { p_invoice_id: id })],
      ["accepted it as agency B", c.actors.agencyB.db.rpc("accept_vendor_invoice", { p_invoice_id: id, p_category_id: c.ids.categoryA, p_budget_line_id: null, p_amount: 1250 })],
      ["filed the agency's own entry on it before accepting", c.actors.agencyAdmin.db.from("ledger_entries").insert({ project_id: projectA(c), source_document_id: doc, category_id: c.ids.categoryA, original_category_id: c.ids.categoryA, amount: 1250 }).select("id")],
    ]
    for (const [what, call] of wrote) {
      const { data, error } = await call
      if (!error && (!Array.isArray(data) || data.length > 0)) problem(`somebody ${what}`)
    }
    if (JSON.stringify(await row(c, id)) !== before) problem("the invoice changed")
    if ((await entriesOf(c, id)).length) problem("a ledger entry appeared")
    // The agency's own feed types cannot be written by a vendor, and no payload survives.
    const event = { org_id: c.actors.agencyAdmin.orgId, vendor_org_id: c.actors.vendor1.orgId, partnership_id: c.ids.partnershipA1, actor_id: c.actors.vendor1.userId, actor_side: "vendor", subject_type: "project", subject_id: projectA(c) }
    const forged = await db.from("milestone_events").insert({ ...event, event_type: "invoice.accept", payload: {} })
    if (forged.error?.code !== "42501") problem(`a forged "accepted" line answered ${forged.error?.code ?? "success"}`)
    const known = new Set((await c.find("milestone_events", { event_type: "invoice.submit", subject_id: projectA(c) }, "id")).map((r) => r.id))
    await db.from("milestone_events").insert({ ...event, event_type: "invoice.submit", payload: { amount: 99999 } })
    const planted = (await c.find("milestone_events", { event_type: "invoice.submit", subject_id: projectA(c) })).filter((r) => !known.has(r.id))
    if (planted.some((r) => JSON.stringify(r.payload) !== "{}")) problem("an amount reached the feed")
    for (const p of planted) await c.service.from("milestone_events").delete().eq("id", p.id)
    if (planted.length) c.repair(`milestone_events: removed ${planted.length} line(s) vendor 1 wrote about its own invoice by hand`)
  }),

  check("withdraw", "Rule 5: the vendor can withdraw until it is reviewed; then nobody can accept it; no email is sent", async (c, problem) => {
    const id = await sent(c, "vendor1", "INV-2")
    const other = await withdraw(c, "vendor2", id)
    if (other.status !== 403) problem(`vendor 2 withdrawing it answered ${other.status}`)
    const mails = c.emails()?.length
    const res = await withdraw(c, "vendor1", id)
    if (!res.ok || (await row(c, id)).status !== "withdrawn") problem(`withdrawing answered ${res.status}`)
    const again = await withdraw(c, "vendor1", id)
    if (!again.ok || again.json?.already !== true) problem(`withdrawing twice answered ${again.status}`)
    const late = await accept(c, "agencyAdmin", id)
    if (late.status !== 409) problem(`accepting it afterwards answered ${late.status}`)
    if ((await entriesOf(c, id)).length) problem("it has a ledger entry")
    if (c.emails()?.length !== mails) problem("an email was sent")
  }),

  check("return-and-correct", "Rules 4, 5: a returned invoice shows its reason to the vendor, makes no entry, and is followed by exactly one linked correction", async (c, problem) => {
    const id = await sent(c, "vendor1", "INV-3")
    const noReason = await giveBack(c, "agencyMember", id, "  ")
    if (noReason.status !== 400) problem(`returning without a reason answered ${noReason.status}`)
    const before = await told(c, "invoice_returned", RETURNED)
    const reason = `The date is missing (test ${c.runId}).`
    const res = await giveBack(c, "agencyMember", id, reason)
    if (!res.ok) problem(`returning answered ${res.status}: ${res.text.slice(0, 160)}`)
    const twice = await giveBack(c, "agencyAdmin", id, "another reason")
    if (!twice.ok || twice.json?.already !== true) problem(`returning twice answered ${twice.status}`)
    expectTold(before, await told(c, "invoice_returned", RETURNED), ["vendor1"], problem)
    const seen = await asVendor(c, "vendor1", id)
    if (seen?.status !== "returned" || seen.returnReason !== reason) problem(`the vendor sees ${seen?.status}, "${seen?.returnReason}"`)
    if ((await entriesOf(c, id)).length) problem("it has a ledger entry")
    const late = await withdraw(c, "vendor1", id)
    if (late.status !== 409) problem(`withdrawing a returned invoice answered ${late.status}`)

    // The same file and number again: a correction is not a duplicate.
    const fixed = await sent(c, "vendor1", "INV-3", { correctsInvoiceId: id })
    const after = await asVendor(c, "vendor1", fixed)
    if (after?.correctsNumber !== "INV-3" || !(await asVendor(c, "vendor1", id))?.corrected) problem("the two are not shown as linked")
    const warned = (await asAgency(c, fixed))?.warnings.map((w) => w.kind) ?? ["not listed"]
    if (warned.length) problem(`the correction is warned about: ${warned.join(", ")}`)
    const second = await send(c, "vendor1", "INV-3b", { correctsInvoiceId: id })
    if (second.status !== 409) problem(`a second correction answered ${second.status}`)
    await withdraw(c, "vendor1", fixed)
  }),

  check("warnings", "Rule 7: the agency is warned about the same file, the same number and passing the award, and can still go on", async (c, problem) => {
    const copy = await sent(c, "vendor1", "INV-1")
    const kinds = (await asAgency(c, copy))?.warnings.map((w) => w.kind) ?? []
    if (!kinds.includes("same_file") || !kinds.includes("same_number")) problem(`a copy was warned about with: ${kinds.join(", ") || "nothing"}`)
    await withdraw(c, "vendor1", copy)
    // Vendor 1 was awarded 78,000.
    const [fits, over] = [await sent(c, "vendor1", "INV-4", { amount: "78,000.00" }), await sent(c, "vendor1", "INV-5", { amount: "78,000.01" })]
    if ((await asAgency(c, fits))?.warnings.length) problem("exactly the award was warned about")
    if (!(await asAgency(c, over))?.warnings.some((w) => w.kind === "over_award")) problem("one cent over the award was not warned about")
    await withdraw(c, "vendor1", fits)
    await withdraw(c, "vendor1", over)
  }),

  check("ai-never-decides", "Rule 3: reading is a click, only for the agency; a bad answer changes nothing and is not an acceptance", async (c, problem) => {
    const id = c.ids.invoiceV1 as string
    if ((await asAgency(c, id))?.reading) problem("something read it before anybody asked")
    const before = JSON.stringify(await row(c, id))
    for (const key of ["vendor1", "agencyB"] as const) {
      const res = await c.attempt(key, "POST", `${agencyUrl(c)}/${id}/read`)
      if (res.status < 400) problem(`${key} could have it read`)
    }
    const res = await c.attempt("agencyAdmin", "POST", `${agencyUrl(c)}/${id}/read`)
    // The stub answers with plain text (or the tiny file has no countable page): a fixed code, never a value.
    const seen = await asAgency(c, id)
    if (res.status !== 422 || seen?.reading?.state !== "failed" || !seen.reading.errorCode) problem(`reading answered ${res.status}: ${res.text.slice(0, 160)}; stored ${JSON.stringify(seen?.reading)}`)
    if (JSON.stringify(await row(c, id)) !== before) problem("the vendor's claim changed")
    if ((await entriesOf(c, id)).length) problem("a ledger entry appeared")
    return `stored code ${seen?.reading?.errorCode}`
  }),

  check("accept-once", "Rules 4, 6, 10: two colleagues at once make one accepted entry, the milestone becomes invoiced, the vendor is told once", async (c, problem) => {
    const id = c.ids.invoiceV1 as string
    const wrong = await accept(c, "agencyAdmin", id, "1250.01")
    if (wrong.status !== 400) problem(`another amount answered ${wrong.status}`)
    const outside = await accept(c, "agencyB", id)
    if (outside.status !== 404) problem(`agency B answered ${outside.status}`)
    const before = await told(c, "invoice_accepted", ACCEPTED)
    const both = await Promise.all([accept(c, "agencyAdmin", id), accept(c, "agencyMember", id)])
    if (!both.every((r) => r.ok)) problem(`the two answers were ${both.map((r) => r.status).join(" and ")}`)
    if (both.filter((r) => r.json?.already === false).length !== 1) problem("not exactly one of the two did it")
    const entries = await entriesOf(c, id)
    const e = entries[0]
    if (entries.length !== 1) problem(`${entries.length} ledger entries`)
    else if (e.review_state !== "accepted" || Number(e.amount) !== 1250 || !e.reviewed_at || ![c.actors.agencyAdmin.userId, c.actors.agencyMember.userId].includes(e.reviewed_by)) problem(`the entry is ${e.review_state}, ${e.amount}, by ${e.reviewed_by}`)
    const [m] = await c.find("payment_milestones", { id: c.ids.milestoneA as string })
    if (m?.status !== "invoiced" || m.paid_at) problem(`the milestone is ${m?.status}`)
    expectTold(before, await told(c, "invoice_accepted", ACCEPTED), ["vendor1"], problem)
    const seen = await asVendor(c, "vendor1", id)
    if (seen?.status !== "accepted") problem(`the vendor sees ${seen?.status}`)
    const late = await withdraw(c, "vendor1", id)
    if (late.status !== 409) problem(`withdrawing it afterwards answered ${late.status}`)
    const hidden = await expectNothingVisible(c.actors.vendor1, "ledger_entries", { project_id: projectA(c) })
    if (hidden.status === "FAIL") problem(hidden.detail)
    const feed = await c.actors.vendor1.db.from("milestone_events").select("payload").eq("event_type", "invoice.accept").eq("subject_id", projectA(c))
    if (feed.data?.length !== 1 || JSON.stringify(feed.data[0].payload) !== "{}") problem(`the vendor's feed has ${feed.data?.length ?? 0} line(s), ${JSON.stringify(feed.data)}`)
  }),

  check("void-afterwards", "Rule 4: voiding the entry takes it out of the budget; the vendor still sees Accepted; accepting again makes no second entry", async (c, problem) => {
    const id = c.ids.invoiceV1 as string
    const [entry] = await entriesOf(c, id)
    const res = await c.attempt("agencyAdmin", "POST", `/api/agency/budget/projects/${projectA(c)}/ledger/${entry?.id}/void`, { reason: "test" })
    if (!res.ok) problem(`voiding answered ${res.status}: ${res.text.slice(0, 160)}`)
    const seen = await asAgency(c, id)
    if (seen?.status !== "accepted" || !seen.removedFromBudget) problem(`the agency sees ${seen?.status}, removed ${seen?.removedFromBudget}`)
    if ((await asVendor(c, "vendor1", id))?.status !== "accepted") problem("the vendor's state changed")
    const again = await accept(c, "agencyAdmin", id)
    if (!again.ok || again.json?.already !== true || (await entriesOf(c, id)).length !== 1) problem(`accepting again answered ${again.status}`)
    const [m] = await c.find("payment_milestones", { id: c.ids.milestoneA as string })
    if (m?.status !== "invoiced") problem(`the milestone went to ${m?.status}`)
  }),

  check("opted-out", "Rule 10: a person who turned emails off gets the in-app notification and no email", async (c, problem) => {
    const { userId } = c.actors.agencyMember
    const [profile] = await c.find("profiles", { id: userId }, "notification_preferences")
    await c.service.from("profiles").update({ notification_preferences: { ...(profile?.notification_preferences ?? {}), email: false } }).eq("id", userId)
    try {
      const before = await told(c, "invoice_submitted", SENT)
      const id = await sent(c, "vendor1", "INV-6")
      expectTold(before, await told(c, "invoice_submitted", SENT), ["agencyAdmin", "agencyMember"], problem, ["agencyMember"])
      await withdraw(c, "vendor1", id)
    } finally {
      await c.service.from("profiles").update({ notification_preferences: profile?.notification_preferences ?? null }).eq("id", userId)
      c.repair("profiles: the agency member's email preference was put back")
    }
  }),

  check("after-the-relationship", "Rules 8, 9: a suspended, ended or removed vendor still sees its invoices, sends one, and both sides are told", async (c, problem) => {
    const set = (status: string) => c.attempt("agencyAdmin", "PATCH", "/api/partnerships", { partnershipId: c.ids.partnershipA2, status })
    for (const status of ["suspended", "terminated", "removed"]) {
      const res = await set(status)
      if (!res.ok) {
        problem(`setting ${status} answered ${res.status}: ${res.text.slice(0, 120)}`)
        continue
      }
      const [subBefore, retBefore] = [await told(c, "invoice_submitted", SENT), await told(c, "invoice_returned", RETURNED)]
      const post = await send(c, "vendor2", `LATE-${status}`)
      if (post.status !== 201) {
        problem(`${status}: sending answered ${post.status}: ${post.text.slice(0, 160)}`)
        continue
      }
      const id = post.json.invoiceId as string
      expectTold(subBefore, await told(c, "invoice_submitted", SENT), ["agencyAdmin", "agencyMember"], (t) => problem(`${status}: ${t}`))
      if (!(await asVendor(c, "vendor2", id))) problem(`${status}: the vendor does not see it`)
      const file = await c.attempt("vendor2", "GET", `/api/partner/invoices/${id}/file`)
      if (file.status !== 200) problem(`${status}: its own file answered ${file.status}`)
      const back = await giveBack(c, "agencyAdmin", id, "Test return.")
      if (!back.ok) problem(`${status}: returning answered ${back.status}`)
      expectTold(retBefore, await told(c, "invoice_returned", RETURNED), ["vendor2"], (t) => problem(`${status}: ${t}`))
    }
    // Back as it was: invited again, and accepted by the vendor.
    const invited = await c.attempt("agencyAdmin", "POST", "/api/partnerships", { partnerEmail: c.actors.vendor2.email })
    const joined = await c.attempt("vendor2", "PATCH", "/api/partnerships", { partnershipId: c.ids.partnershipA2, status: "active" })
    if (!invited.ok || !joined.ok) problem(`putting the relationship back answered ${invited.status} and ${joined.status}`)
  }),

  check("closed-project", "Rule 8: a completed or cancelled project can still be invoiced", async (c, problem) => {
    for (const status of ["completed", "cancelled"]) {
      const res = await c.attempt("agencyAdmin", "PATCH", `/api/projects/${projectA(c)}`, { status })
      if (!res.ok) problem(`setting ${status} answered ${res.status}: ${res.text.slice(0, 120)}`)
      const post = await send(c, "vendor1", `CLOSED-${status}`)
      if (post.status !== 201) problem(`${status}: sending answered ${post.status}`)
      else await withdraw(c, "vendor1", post.json.invoiceId)
    }
    const undo = await c.attempt("agencyAdmin", "PATCH", `/api/projects/${projectA(c)}`, { status: "active" })
    if (!undo.ok) problem(`putting the project back answered ${undo.status}`)
  }),
]
