/**
 * THE ONE SCENARIO DEFINITION. `create`, `trace` and `smoke` all run exactly these steps, in this
 * order, so the three jobs cannot drift apart. `smoke` additionally evaluates each stage's
 * expectations and checks.
 *
 * Every step acts through the app's own routes, signed in as a real test user. The service role
 * appears only in the runner (account creation, trace reads, clean) and in checks that READ to
 * confirm what an attempted attack changed, plus the repair of what an attack changed.
 *
 * Fictional companies and generic briefs only.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Actor, ApiResult } from "./actors"
import type { Manifest } from "./manifest"
import { INVOICE_CHECKS } from "./invoice-checks"
import { containsAny, expectNothingVisible, fail, notRun, pass, statusIs, visibleRows, type CheckResult } from "./checks"
import { ACCESS_CHECKS } from "./access-checks"
import { IDENTITY_CHECKS } from "./identity-checks"
import { FILE_CHECKS } from "./file-checks"
import { GUEST_CHECKS } from "./guest-checks"
import { INVITATION_CHECKS } from "./invitation-checks"
import { SECURITY_CHECKS } from "./security-checks"
import { START_CHECKS } from "./start-checks"
import { TWICE_CHECKS } from "./twice-checks"
import { MAIL_CHECKS } from "./mail-checks"
import { REPORT_CHECKS } from "./report-checks"
import { STRANGER_CHECKS } from "./stranger"
import { AGENCY_WORKFLOW_STEPS } from "../../lib/agency-workflow-steps"
import { isMissingTableOrFunction } from "../../lib/server/db-missing"

export const STAGES = ["draft", "broadcast", "bids", "awarded", "onboarding", "delivery"] as const
export type StageName = (typeof STAGES)[number]

export type ActorKey = "agencyAdmin" | "agencyMember" | "agencyB" | "vendor1" | "vendor2"

export type ActorDef = {
  key: ActorKey
  label: string
  side: "agency" | "vendor"
  /** Which organization the actor works in. The member joins A; everyone else founds their own. */
  org: "A" | "B" | "V1" | "V2"
  fullName: string
  company: string
}

export const ACTORS: ActorDef[] = [
  { key: "agencyAdmin", label: "Agency A admin", side: "agency", org: "A", fullName: "Avery Lane", company: "Harbor Pine Creative (test)" },
  { key: "agencyMember", label: "Agency A member", side: "agency", org: "A", fullName: "Jordan Reyes", company: "Harbor Pine Creative (test)" },
  { key: "agencyB", label: "Agency B", side: "agency", org: "B", fullName: "Sam Okafor", company: "Lantern Hill Studio (test)" },
  { key: "vendor1", label: "Vendor 1", side: "vendor", org: "V1", fullName: "Riley Chen", company: "Copperline Production (test)" },
  { key: "vendor2", label: "Vendor 2", side: "vendor", org: "V2", fullName: "Morgan Patel", company: "Bluebird Post (test)" },
]

export function fixtures(runId: string) {
  return {
    clientA: "Larkspur Home Goods",
    clientB: "Quillfeather Outdoor",
    projectA: `Spring Launch Film ${runId}`,
    projectB: `Autumn Catalog Shoot ${runId}`,
    /** The program budget the agency keeps to itself. The checks search for the formatted figure
   * only: bare digits such as 85000 also occur inside Postgres microsecond timestamps. */
    masterBudget: "$120,000",
    masterBudgetDigits: ["120,000"],
    /** The line budget, not released to vendors. */
    lineBudget: "$85,000",
    lineBudgetDigits: ["85,000"],
    privateNote: `Private test note ${runId}: day rate is negotiable.`,
    expertise: "Studio product films",
    scopeId: `scope-film-${runId}`,
    scopeName: "Launch film production",
    overview: "A generic 60-second product film for a spring launch. Studio shoot, one day, simple set.",
  }
}
export type Fixtures = ReturnType<typeof fixtures>

/** Ids the steps learn as they go. */
export type Ids = {
  partnershipA1?: string
  partnershipA2?: string
  partnershipB2?: string
  expertiseTagA?: string
  clientA?: string
  clientB?: string
  projectA?: string
  projectB?: string
  categoryA?: string
  lineA?: string
  rfpRecordA?: string
  inboxV1?: string
  inboxV2?: string
  bidV1?: string
  bidV2?: string
  assignmentV1?: string
  milestoneA?: string
  packageA?: string
  documentA?: string
  documentABlobUrl?: string
  documentABlobPath?: string
  statusUpdateV1?: string
  /** Vendor 1's first invoice, for its milestone (129, smoke only). */
  invoiceV1?: string
  /** A row agency B wrote in its own project pointing at agency A's file (smoke only). */
  forgedDocumentB?: string
}

export type Ctx = {
  runId: string
  f: Fixtures
  ids: Ids
  actors: Record<ActorKey, Actor>
  manifest: Manifest
  /** Read-only lookups and attack repairs only. */
  service: SupabaseClient
  /** Calls a route as an actor. Throws (stage failure) unless the status is in `expect`. */
  call(actor: ActorKey, method: string, path: string, body?: unknown, expect?: number[]): Promise<ApiResult>
  /** Calls a route as an actor and returns whatever comes back (for refusal checks). */
  attempt(actor: ActorKey, method: string, path: string, body?: unknown): Promise<ApiResult>
  /** Service-role read for ids (allowed: reading). */
  find(table: string, filters: Record<string, string | null>, columns?: string): Promise<any[]>
  note(text: string): void
  repair(text: string): void
  /** Emails captured for this run, or null when capture is not available (remote target). */
  emails(): { subject: string | null; html?: string | null; text?: string | null; recipients: { field: string; address: string; decision: string }[] }[] | null
  /** An address for one more fictional person of this run. Throws when the recipient list does not allow it. */
  testAddress(suffix: string): string
  /** One more fictional vendor, with its own company, signed in. Recorded, so clean removes it. */
  addVendor(suffix: string, fullName: string, company: string): Promise<Actor>
  /** One more fictional agency, signed in and NOT approved: what a stranger is on the first day. */
  addAgency(suffix: string, fullName: string, company: string): Promise<Actor>
  /**
   * Fills in the sign-up form for a new person. `journey` is what the address of the sign-up page
   * carried. They cannot sign in until they open `confirm`, the address of the link in the
   * confirmation email. Refuses to go on when their company is of the old kind.
   */
  signUp(who: { key: string; side: "agency" | "vendor"; fullName: string; company: string; journey?: string }): Promise<{ person: Actor; confirm: string }>
  signIn(person: Actor): Promise<void>
  /** `attempt` for a person who is not one of the five, or for nobody (null). */
  attemptAs(actor: Actor | null, method: string, path: string, body?: unknown, opts?: { extraCookies?: string[]; logPath?: string }): Promise<ApiResult>
}

export type Step= { id: string; actor: ActorKey | "tool"; does: string; run: (c: Ctx) => Promise<void> }

export type Expectation = {
  id: string
  says: string
  check: (c: Ctx) => Promise<Pick<CheckResult, "status" | "detail">>
  /** Set when the app is known to be wrong. The check still fails; the summary says where it is written up. */
  knownBug?: string
}

export type Check = Expectation

export type Stage = {
  name: StageName | "stranger"
  title: string
  steps: Step[]
  expect: Expectation[]
  checks: Check[]
}

const OK = [200, 201]
const REFUSED = [400, 401, 402, 403, 404, 405, 409, 422]

function need<T>(value: T | undefined, what: string): T {
  if (value === undefined || value === null || value === "") throw new Error(`Missing ${what}: an earlier step did not produce it.`)
  return value
}

function orgOf(c: Ctx, key: ActorKey): string {
  return c.actors[key].orgId
}

function companyOf(key: ActorKey): string {
  return ACTORS.find((a) => a.key === key)!.company
}

async function one(c: Ctx, table: string, filters: Record<string, string | null>, what: string, columns = "*"): Promise<any> {
  const rows = await c.find(table, filters, columns)
  if (rows.length === 0) throw new Error(`Expected a ${what} row in ${table} for ${JSON.stringify(filters)}, found none.`)
  return rows[0]
}

/** Rows in `table` matching filters, at least `min`. */
function rowsExist(id: string, says: string, table: string, filters: (c: Ctx) => Record<string, string | null>, min = 1): Expectation {
  return {
    id,
    says,
    check: async (c) => {
      const rows = await c.find(table, filters(c), "*")
      return rows.length >= min ? pass(`${rows.length} row(s)`) : fail(`${table}: expected at least ${min}, found ${rows.length} for ${JSON.stringify(filters(c))}`)
    },
  }
}

function notified(id: string, type: string, to: ActorKey[], min = 1): Expectation {
  return {
    id,
    says: `notification "${type}" reaches ${to.join(", ")}`,
    check: async (c) => {
      const missing: string[] = []
      for (const key of to) {
        const rows = await c.find("notifications", { user_id: c.actors[key].userId, type }, "id")
        if (rows.length < min) missing.push(`${key} has ${rows.length}`)
      }
      return missing.length ? fail(`missing: ${missing.join("; ")}`) : pass()
    },
  }
}

function event(id: string, eventType: string, org: ActorKey, min = 1): Expectation {
  return {
    id,
    says: `activity event "${eventType}" recorded`,
    check: async (c) => {
      const rows = await c.find("milestone_events", { org_id: orgOf(c, org), event_type: eventType }, "id")
      return rows.length >= min ? pass(`${rows.length} event(s)`) : fail(`expected at least ${min} ${eventType} for ${org}'s organization, found ${rows.length}`)
    },
  }
}

/** The start of a subject that opens with a company's name. */
function subjectFrom(key: ActorKey, rest: string): RegExp {
  return new RegExp(`^${companyOf(key).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} ${rest}`)
}

/**
 * One email per person per event: each of `to` gets exactly `times`, and nobody else gets any.
 * `times` is how often the event happened.
 */
function emailedOnceEach(id: string, to: ActorKey[], subject: RegExp, times = 1): Expectation {
  return {
    id,
    says: `${to.join(" and ")} get one email each per event, and nobody else does (subject ${subject})`,
    check: async (c) => {
      const list = c.emails()
      if (!list) return notRun("email capture is only available against the local scenario server (pnpm scenario:serve)")
      const count = new Map<string, number>()
      for (const e of list.filter((x) => subject.test(x.subject ?? ""))) {
        for (const r of e.recipients) if (r.field === "to") count.set(r.address, (count.get(r.address) ?? 0) + 1)
      }
      const problems: string[] = []
      for (const key of to) {
        const got = count.get(c.actors[key].email) ?? 0
        if (got !== times) problems.push(`${key} got ${got}, expected ${times}`)
        count.delete(c.actors[key].email)
      }
      for (const [address, n] of count) problems.push(`${personAt(c, address)} got ${n}, expected none`)
      return problems.length ? fail(problems.join("; ")) : pass(`${times} each`)
    },
  }
}

function personAt(c: Ctx, address: string): string {
  return Object.values(c.actors).find((a) => a.email === address)?.key ?? "somebody outside this run"
}

/**
 * No email leaves the two companies it is about. Everything here is between agency A and its
 * vendors, except vendor 2's answer to agency B's own invitation. Ligament gets no copy. An address the allow-list does
 * not know stops the whole run (see "Email rules" in docs/scenario-tool.md).
 */
function noOutsiderEmailed(stage: StageName): Check {
  return {
    id: `${stage}.no-outsider-emailed`,
    says: "Every email so far went to a person at one of the two companies it is about",
    check: async (c) => {
      const list = c.emails()
      if (!list) return notRun("email capture is only available against the local scenario server (pnpm scenario:serve)")
      const answerToB = subjectFrom("vendor2", "accepted your partnership invitation")
      const problems: string[] = []
      for (const e of list) {
        for (const r of e.recipients) {
          const who = personAt(c, r.address)
          if (who === "somebody outside this run" || (who === "agencyB" && !answerToB.test(e.subject ?? ""))) {
            problems.push(`${who} got "${e.subject}"`)
          }
        }
      }
      return problems.length ? fail(problems.join("; ")) : pass(`${list.length} email(s) checked`)
    },
  }
}

/** The subject is required: without it an earlier email to the same person would count. */
function emailed(id: string, to: ActorKey, subjectHint: RegExp): Expectation {
  return {
    id,
    says: `an email to ${to} is captured (subject ${subjectHint})`,
    check: async (c) => {
      const list = c.emails()
      if (!list) return notRun("email capture is only available against the local scenario server (pnpm scenario:serve)")
      const addr = c.actors[to].email
      const hits = list.filter((e) => e.recipients.some((r) => r.address === addr) && subjectHint.test(e.subject ?? ""))
      return hits.length ? pass(`${hits.length} email(s), first: ${hits[0].subject}`) : fail(`no captured email to ${to} with a subject matching ${subjectHint}`)
    },
  }
}

/** What a vendor may know about a project it was awarded, and nothing else (migration 126). */
const VENDOR_PROJECT_FIELDS = ["id", "org_id", "name", "client_name", "status", "start_date", "end_date", "updated_at"]

/** The one way a vendor's session reads projects: the database function, as lib/server/vendor-projects.ts calls it. */
async function awardedProjects(c: Ctx, key: ActorKey, projectIds: string[]): Promise<{ rows: Record<string, unknown>[]; error: string | null }> {
  const { data, error } = await c.actors[key].db.rpc("vendor_awarded_projects", { p_project_ids: projectIds })
  return { rows: (data as Record<string, unknown>[] | null) ?? [], error: error ? `${error.code ?? ""} ${error.message}`.trim() : null }
}

/** What both sides are shown about vendor 1's delivery: the vendor's projects page and the agency's alert count. */
async function deliveryStatus(c: Ctx): Promise<{ vendor: string; alerts: number | null }> {
  const [v, a] = await Promise.all([c.attempt("vendor1", "GET", "/api/partner/projects"), c.attempt("agencyAdmin", "GET", "/api/projects")])
  const work = (v.json?.projects as { project_id: string; latest_update: { status: string; completion_pct: number } | null }[] | undefined)?.find((p) => p.project_id === c.ids.projectA)
  const project = (a.json?.projects as { id: string; partner_status_alert_count: number }[] | undefined)?.find((p) => p.id === c.ids.projectA)
  return { vendor: work?.latest_update ? `${work.latest_update.status} ${work.latest_update.completion_pct}` : "no update", alerts: project?.partner_status_alert_count ?? null }
}

/**
 * Invitations, messages and agreements on a project of their own. Each used to look the other company up as
 * a person, so nobody was written to when the company had been made after migration 079. Now everybody at the
 * other company gets one email per event, and the person who acted gets none.
 */
const COMPANY_WIDE_MAIL: Check = {
  id: "delivery.company-wide-mail",
  says: "Accepting an invitation, awarding it, a message each way and a signed agreement each reach every person at the other company once",
  check: async (c) => {
    if (!c.emails()) return notRun("email capture is only available against the local scenario server (pnpm scenario:serve)")
    const made = await c.call("agencyAdmin", "POST", "/api/projects", { name: `Mail Check ${c.runId}`, description: "A small test project.", client_id: need(c.ids.clientA, "client A") })
    const project = need(made.json?.project?.id as string | undefined, "the mail check project id")
    c.manifest.projectIds.push(project)
    const base = `/api/projects/${project}`
    const invited = await c.call("agencyAdmin", "POST", `${base}/assignments`, { partnershipId: need(c.ids.partnershipA1, "partnership A1") })
    const assignmentId = need(invited.json?.assignment?.id as string | undefined, "the mail check assignment id")

    const problems: string[] = []
    const each = async (what: string, subject: RegExp, to: ActorKey[], act: () => Promise<{ ok: boolean; status: number; text: string }>) => {
      const hits = () => (c.emails() ?? []).filter((e) => subject.test(e.subject ?? "")).flatMap((e) => e.recipients.map((x) => personAt(c, x.address)))
      const before = hits()
      const res = await act()
      if (!res.ok) return void problems.push(`${what} answered ${res.status}: ${res.text.slice(0, 120)}`)
      const got = hits().slice(before.length).sort().join(",")
      if (got !== [...to].sort().join(",")) problems.push(`${what} emailed ${got || "nobody"}, expected ${to.join(",")}`)
    }
    const agency: ActorKey[] = ["agencyAdmin", "agencyMember"]
    await each("accepting", /accepted the RFP for/i, agency, () => c.attempt("vendor1", "PATCH", `${base}/assignments`, { assignmentId, status: "accepted" }))
    await each("awarding", /been awarded/i, ["vendor1"], () => c.attempt("agencyAdmin", "PATCH", `${base}/assignments`, { assignmentId, status: "awarded" }))
    await each("the vendor's message", /^New message on/i, agency, () => c.attempt("vendor1", "POST", `${base}/messages`, { assignmentId, content: "Hello from the vendor (test)." }))
    await each("the agency's message", /^New message on/i, ["vendor1"], () => c.attempt("agencyMember", "POST", `${base}/messages`, { assignmentId, content: "Hello from the agency (test)." }))
    const nda = await c.actors.agencyAdmin.db.from("assignment_agreements").insert({ assignment_id: assignmentId, agreement_type: "nda", status: "sent" }).select("id").single()
    if (nda.error) problems.push(`the agency could not add an agreement: ${nda.error.code}`)
    else await each("signing", /signed the agreement for/i, agency, () => c.attempt("vendor1", "PATCH", `${base}/agreements/${nda.data.id}`, { status: "signed" }))
    return problems.length ? fail(problems.join("; ")) : pass("5 events")
  },
}

const NEEDS_128 = "migration 128 is not on this database yet"

/** Is migration 128 on this database? Its table is the sign. Any other error stops the check. */
async function has128(c: Ctx): Promise<boolean> {
  const { error } = await c.service.from("payment_milestone_receipts").select("milestone_id").limit(1)
  if (!error) return true
  if (isMissingTableOrFunction(error)) return false
  throw new Error(`could not tell whether migration 128 is applied: ${error.code ?? ""} ${error.message}`)
}

type ShownMilestone = { id: string; receipt_confirmed_at?: string | null }

/** The vendor's confirmation of milestone A as each side's payment page is given it, plus the agency's own record. */
async function receiptShown(c: Ctx) {
  const [v, a, row] = await Promise.all([
    c.attempt("vendor1", "GET", "/api/partner/payments"),
    c.attempt("agencyAdmin", "GET", "/api/agency/msa/milestones"),
    one(c, "payment_milestones", { id: c.ids.milestoneA! }, "payment milestone"),
  ])
  const forVendor = (v.json?.milestones as ShownMilestone[] | undefined)?.find((m) => m.id === c.ids.milestoneA)
  const forAgency = ((a.json?.projects as { milestones: ShownMilestone[] }[] | undefined) ?? []).flatMap((p) => p.milestones).find((m) => m.id === c.ids.milestoneA)
  return {
    vendor: forVendor ? (forVendor.receipt_confirmed_at ?? null) : "not listed",
    agency: forAgency ? (forAgency.receipt_confirmed_at ?? null) : "not listed",
    record: JSON.stringify(row),
  }
}

/** Every email so far to this address. Null when capture is not available. */
function emailsTo(c: Ctx, key: ActorKey): number | null {
  return c.emails()?.filter((e) => e.recipients.some((r) => r.address === c.actors[key].email)).length ?? null
}

/** Deletes rows an attack planted, and says so in the run record. Returns how many there were. */
async function removePlanted(c: Ctx, table: string, rows: { id: string }[], what: string): Promise<number> {
  for (const r of rows) await c.service.from(table).delete().eq("id", r.id)
  if (rows.length) c.repair(`${table}: deleted ${rows.length} row(s) ${what}`)
  return rows.length
}

/** Agency B must read none of agency A's rows. Run at the end of every stage. */
function agencyBIsolation(stage: StageName): Check {
  return {
    id: `${stage}.B-reads-nothing-of-A`,
    says: "Agency B cannot read any of agency A's rows",
    check: async (c) => {
      const B = c.actors.agencyB
      const A = orgOf(c, "agencyAdmin")
      const probes: [string, Record<string, string>][] = [
        ["organizations", { id: A }],
        ["clients", { org_id: A }],
        ["projects", { org_id: A }],
        ["partnerships", { lead_org_id: A }],
        ["partnership_private_notes", { lead_org_id: A }],
        ["vendor_expertise_tags", { lead_org_id: A }],
        ["vendor_expertise_assignments", { lead_org_id: A }],
        ["rfp_records", { lead_org_id: A }],
        ["partner_rfp_inbox", { lead_org_id: A }],
        ["partner_rfp_responses", { lead_org_id: A }],
        ["milestone_events", { org_id: A }],
      ]
      if (c.ids.projectA) {
        for (const t of ["budget_project_categories", "budget_lines", "project_assignments", "payment_milestones", "onboarding_packages", "partner_status_updates", "project_documents"]) {
          probes.push([t, { project_id: c.ids.projectA }])
        }
      }
      const read = await Promise.all(probes.map(([table, filters]) => visibleRows(B, table, filters, "*")))
      const leaks = probes.flatMap(([table], i) => (read[i].rows.length ? [`${table} (${read[i].rows.length})`] : []))
      return leaks.length ? fail(`agency B read: ${leaks.join(", ")}`) : pass(`${probes.length} tables probed`)
    },
  }
}

/** Neither vendor may see the hidden client name or the agency's budget anywhere it can read. */
function vendorSeesNoSecrets(stage: StageName): Check {
  return {
    id: `${stage}.vendors-see-no-client-or-budget`,
    says: "No vendor sees the hidden client name, the master budget or the unreleased line budget",
    check: async (c) => {
      const needles = [c.f.clientA, ...c.f.masterBudgetDigits, ...c.f.lineBudgetDigits]
      const problems: string[] = []
      for (const key of ["vendor1", "vendor2"] as const) {
        const v = c.actors[key]
        const inboxId = key === "vendor1" ? c.ids.inboxV1 : c.ids.inboxV2
        const own = await visibleRows(v, "partner_rfp_inbox", { lead_org_id: orgOf(c, "agencyAdmin") })
        const hitsRows = containsAny(JSON.stringify(own.rows), needles)
        if (hitsRows.length) problems.push(`${key} inbox rows contain ${hitsRows.join(", ")}`)
        const list = await c.attempt(key, "GET", "/api/partner/rfps")
        const hitsList = containsAny(list.text, needles)
        if (hitsList.length) problems.push(`${key} GET /api/partner/rfps contains ${hitsList.join(", ")}`)
        if (inboxId) {
          const detail = await c.attempt(key, "GET", `/api/partner/rfps/${inboxId}`)
          const hitsDetail = containsAny(detail.text, needles)
          if (hitsDetail.length) problems.push(`${key} GET /api/partner/rfps/[id] contains ${hitsDetail.join(", ")}`)
        }
        for (const [table, filters] of [
          ["clients", { org_id: orgOf(c, "agencyAdmin") }],
          ["rfp_records", { lead_org_id: orgOf(c, "agencyAdmin") }],
          ["budget_lines", { project_id: c.ids.projectA ?? "" }],
          ["budget_project_categories", { project_id: c.ids.projectA ?? "" }],
        ] as [string, Record<string, string>][]) {
          const r = await visibleRows(v, table, filters)
          if (r.rows.length) problems.push(`${key} read ${table} (${r.rows.length})`)
        }
        const lines = await visibleRows(v, "rfp_record_lines", { lead_org_id: orgOf(c, "agencyAdmin") })
        if (lines.rows.length) problems.push(`${key} read rfp_record_lines (${lines.rows.length})`)
      }
      return problems.length ? fail(problems.join("; ")) : pass("inbox rows, both vendor routes, clients, RFP record and budget tables checked")
    },
  }
}

export const SCENARIO: Stage[] = [
  {
    name: "draft",
    title: "Colleague joins, vendors partner, private note, client, project and budget",
    steps: [
      {
        id: "member-joins",
        actor: "agencyAdmin",
        does: "Agency A admin invites a colleague; the colleague accepts",
        run: async (c) => {
          const inv = await c.attempt("agencyAdmin", "POST", "/api/org/invitations", { email: c.actors.agencyMember.email, role: "member" })
          if (inv.status === 404) {
            throw new Error(
              "POST /api/org/invitations answered 404: COLLEAGUE_INVITATIONS is not \"true\" on the target server. " +
                "pnpm scenario:serve turns it on; for a remote target, set it on that deployment. The member is not added any other way (S1)."
            )
          }
          if (!OK.includes(inv.status)) throw new Error(`POST /api/org/invitations answered ${inv.status}: ${inv.text.slice(0, 300)}`)
          // The token is a bearer credential the route never returns; it travels by email. Reading it
          // here is part of creating the test account (service role, read-only).
          const row = await one(c, "org_invitations", { org_id: orgOf(c, "agencyAdmin"), email: c.actors.agencyMember.email }, "invitation", "token")
          await c.call("agencyMember", "POST", "/api/org/invitations/accept", { token: row.token })
        },
      },
      {
        id: "vendors-invited",
        actor: "agencyAdmin",
        does: "Agency A invites vendor 1 and vendor 2 by email; agency B invites vendor 2",
        run: async (c) => {
          await c.call("agencyAdmin", "POST", "/api/partnerships", { partnerEmail: c.actors.vendor1.email })
          await c.call("agencyAdmin", "POST", "/api/partnerships", { partnerEmail: c.actors.vendor2.email })
          await c.call("agencyB", "POST", "/api/partnerships", { partnerEmail: c.actors.vendor2.email })
        },
      },
      {
        id: "vendors-accept",
        actor: "vendor1",
        does: "Each vendor opens their invitations (which claims them) and accepts",
        run: async (c) => {
          // What the vendor's Network page does on load: claim by verified email, then list
          // (app/partner/network/page.tsx, POST /api/partner/partnerships/claim).
          for (const key of ["vendor1", "vendor2"] as const) {
            await c.call(key, "POST", "/api/partner/partnerships/claim", {})
            await c.call(key, "GET", "/api/partnerships")
          }
          const p1 = await one(c, "partnerships", { lead_org_id: orgOf(c, "agencyAdmin"), vendor_org_id: orgOf(c, "vendor1") }, "partnership A-V1", "id")
          const p2 = await one(c, "partnerships", { lead_org_id: orgOf(c, "agencyAdmin"), vendor_org_id: orgOf(c, "vendor2") }, "partnership A-V2", "id")
          const pb = await one(c, "partnerships", { lead_org_id: orgOf(c, "agencyB"), vendor_org_id: orgOf(c, "vendor2") }, "partnership B-V2", "id")
          c.ids.partnershipA1 = p1.id
          c.ids.partnershipA2 = p2.id
          c.ids.partnershipB2 = pb.id
          await c.call("vendor1", "PATCH", "/api/partnerships", { partnershipId: p1.id, status: "active" })
          await c.call("vendor2", "PATCH", "/api/partnerships", { partnershipId: p2.id, status: "active" })
          await c.call("vendor2", "PATCH", "/api/partnerships", { partnershipId: pb.id, status: "active" })
        },
      },
      {
        id: "private-note",
        actor: "agencyAdmin",
        does: "Agency A writes a private note about vendor 1",
        run: async (c) => {
          await c.call("agencyAdmin", "POST", `/api/agency/pool/${orgOf(c, "vendor1")}/notes`, { notes: c.f.privateNote })
        },
      },
      {
        id: "expertise",
        actor: "agencyAdmin",
        does: "Agency A tags vendor 1 with an expertise (through the browser database client, as the app does)",
        run: async (c) => {
          // lib/vendor-expertise-client.ts, createExpertiseTag() and saveVendorExpertise(). There is no route.
          const db = c.actors.agencyAdmin.db
          const org = orgOf(c, "agencyAdmin")
          const tag = await db.from("vendor_expertise_tags").insert({ lead_org_id: org, label: c.f.expertise }).select("id").single()
          if (tag.error) throw new Error(`the expertise tag was not saved: ${tag.error.code} ${tag.error.message}`)
          c.ids.expertiseTagA = (tag.data as { id: string }).id
          const link = await db.from("vendor_expertise_assignments").insert({ partnership_id: c.ids.partnershipA1, tag_id: c.ids.expertiseTagA, lead_org_id: org })
          if (link.error) throw new Error(`the expertise was not put on vendor 1: ${link.error.code} ${link.error.message}`)
        },
      },
      {
        id: "client-and-project",
        actor: "agencyAdmin",
        does: "Agency A creates a client profile and a draft project; agency B does the same for its own",
        run: async (c) => {
          const ca = await c.call("agencyAdmin", "POST", "/api/agency/clients", { name: c.f.clientA })
          c.ids.clientA = need(ca.json?.client?.id, "client A id")
          const pa = await c.call("agencyAdmin", "POST", "/api/projects", {
            name: c.f.projectA,
            description: c.f.overview,
            budgetRange: c.f.masterBudget,
            client_id: c.ids.clientA,
          })
          c.ids.projectA = need(pa.json?.project?.id, "project A id")
          c.manifest.projectIds.push(c.ids.projectA!)
          const cb = await c.call("agencyB", "POST", "/api/agency/clients", { name: c.f.clientB })
          c.ids.clientB = need(cb.json?.client?.id, "client B id")
          const pb = await c.call("agencyB", "POST", "/api/projects", { name: c.f.projectB, description: "A generic catalog shoot.", client_id: c.ids.clientB })
          c.ids.projectB = need(pb.json?.project?.id, "project B id")
          c.manifest.projectIds.push(c.ids.projectB!)
        },
      },
      {
        id: "budget",
        actor: "agencyAdmin",
        does: "Agency A adds a budget category and one line",
        run: async (c) => {
          const projectId = need(c.ids.projectA, "project A")
          const cat = await c.call("agencyAdmin", "POST", `/api/agency/budget/projects/${projectId}/chart`, { action: "add", name: "Production", feeOrCost: "cost" }, [201])
          c.ids.categoryA = cat.json?.category?.id ?? (await one(c, "budget_project_categories", { project_id: projectId }, "budget category", "id")).id
          const line = await c.call("agencyAdmin", "POST", `/api/agency/budget/projects/${projectId}/lines`, { categoryId: c.ids.categoryA, name: "Crew and equipment", estimate: 85000 }, [201])
          c.ids.lineA = line.json?.line?.id
        },
      },
    ],
    expect: [
      rowsExist("draft.member-in-A", "the colleague is a member of agency A", "org_members", (c) => ({ org_id: orgOf(c, "agencyAdmin"), user_id: c.actors.agencyMember.userId })),
      {
        id: "draft.partnerships-active",
        says: "the three partnerships are active and claimed by the vendors' organizations",
        check: async (c) => {
          const bad: string[] = []
          for (const [id, vendor] of [
            [c.ids.partnershipA1, "vendor1"],
            [c.ids.partnershipA2, "vendor2"],
            [c.ids.partnershipB2, "vendor2"],
          ] as const) {
            const rows = await c.find("partnerships", { id: id ?? "" }, "status, vendor_org_id")
            if (rows[0]?.status !== "active" || rows[0]?.vendor_org_id !== orgOf(c, vendor)) bad.push(`${id}: ${JSON.stringify(rows[0] ?? null)}`)
          }
          return bad.length ? fail(bad.join("; ")) : pass()
        },
      },
      rowsExist("draft.private-note", "the private note is stored agency-only", "partnership_private_notes", (c) => ({ partnership_id: c.ids.partnershipA1 ?? "" })),
      rowsExist("draft.project", "project A is a draft with the client's name", "projects", (c) => ({ id: c.ids.projectA ?? "", status: "draft", client_name: c.f.clientA })),
      rowsExist("draft.budget-line", "the budget line exists", "budget_lines", (c) => ({ project_id: c.ids.projectA ?? "" })),
      notified("draft.accept-notified", "partnership_accepted", ["agencyAdmin", "agencyMember"], 2),
      event("draft.event-project", "project.create", "agencyAdmin"),
      event("draft.event-invite", "vendor.invite", "agencyAdmin", 2),
      event("draft.event-accept", "invitation.accept", "agencyAdmin", 2),
      emailed("draft.email-invite", "vendor1", /invited you to join their vendor network/i),
      emailed("draft.email-accepted", "agencyAdmin", /accepted your partnership invitation/i),
      emailedOnceEach("draft.email-accepted-once", ["agencyAdmin", "agencyMember"], subjectFrom("vendor1", "accepted your partnership invitation")),
    ],
    checks: [
      {
        id: "draft.six-steps",
        says: "The agency workflow is six steps in the agreed order, and each page opens for the agency",
        check: async (c) => {
          const agreed = [
            "01 Creative Analysis /agency/brief",
            "02 Budgeting /agency/budgeting",
            "03 RFP Broadcast /agency",
            "04 Bid Management /agency/bids",
            "05 Onboarding /agency/onboarding",
            "06 Delivery Performance /agency/project",
          ]
          const actual = AGENCY_WORKFLOW_STEPS.map((s) => `${s.number} ${s.menuLabel} ${s.href}`)
          if (JSON.stringify(actual) !== JSON.stringify(agreed)) return fail(`the list is now: ${actual.join(", ")}`)
          const pages = await Promise.all(AGENCY_WORKFLOW_STEPS.map((s) => c.attempt("agencyAdmin", "GET", s.href)))
          const bad = pages.flatMap((r, i) => (r.status === 200 ? [] : [`${AGENCY_WORKFLOW_STEPS[i].href} answered ${r.status}`]))
          return bad.length ? fail(bad.join("; ")) : pass("six pages answered 200")
        },
      },
      {
        id: "draft.expertise-private",
        says: "Agency A's colleague sees the expertise on vendor 1; neither vendor does",
        check: async (c) => {
          const A = { lead_org_id: orgOf(c, "agencyAdmin") }
          const own = await visibleRows(c.actors.agencyMember, "vendor_expertise_assignments", A)
          const problems = own.rows.length === 1 ? [] : [`the colleague reads ${own.rows.length} assignment(s), expected 1`]
          for (const key of ["vendor1", "vendor2"] as const) {
            for (const t of ["vendor_expertise_tags", "vendor_expertise_assignments"]) {
              const r = await expectNothingVisible(c.actors[key], t, A)
              if (r.status === "FAIL") problems.push(r.detail)
            }
          }
          return problems.length ? fail(problems.join("; ")) : pass()
        },
      },
      {
        id: "draft.second-invite-refused",
        says: "Inviting a vendor who is already in the pool is refused with a clear message, and adds nothing",
        check: async (c) => {
          const mine = { lead_org_id: orgOf(c, "agencyAdmin") }
          const before = new Set((await c.find("partnerships", mine, "id")).map((r) => r.id as string))
          const res = await c.attempt("agencyAdmin", "POST", "/api/partnerships", { partnerEmail: c.actors.vendor1.email })
          const extra = (await c.find("partnerships", mine, "id")).filter((r) => !before.has(r.id))
          const planted = await removePlanted(c, "partnerships", extra, "left by a second invitation to vendor 1")
          const answer = `answered ${res.status}: ${res.text.slice(0, 160)}`
          return res.status === 400 && /already exists/i.test(res.text) && planted === 0 ? pass(answer) : fail(`${answer}; ${planted} duplicate row(s) added`)
        },
      },
      {
        id: "draft.org-id-differs",
        says: "Every test account's organization id differs from its user id (079)",
        check: async (c) => {
          const same = Object.values(c.actors).filter((a) => a.orgId === a.userId || a.ownOrgId === a.userId)
          return same.length ? fail(`equal for ${same.map((a) => a.key).join(", ")}`) : pass()
        },
      },
      {
        id: "draft.v1-no-private-note",
        says: "Vendor 1 cannot read agency A's private note about it",
        check: async (c) => {
          const r1 = await expectNothingVisible(c.actors.vendor1, "partnership_private_notes", { partnership_id: c.ids.partnershipA1 ?? "" })
          if (r1.status === "FAIL") return r1
          const legacy = await visibleRows(c.actors.vendor1, "partnerships", { id: c.ids.partnershipA1 ?? "" }, "*")
          const leaked = containsAny(JSON.stringify(legacy.rows), [c.f.privateNote])
          return leaked.length ? fail("the note text is readable on the partnerships row") : pass("note table refused; partnership row carries no note text")
        },
      },
      {
        id: "draft.vendors-no-project",
        says: "Before any award, neither vendor can read project A, its client or its budget",
        check: async (c) => {
          const problems: string[] = []
          for (const key of ["vendor1", "vendor2"] as const) {
            for (const [t, f] of [
              ["projects", { id: c.ids.projectA ?? "" }],
              ["clients", { id: c.ids.clientA ?? "" }],
              ["budget_lines", { project_id: c.ids.projectA ?? "" }],
            ] as [string, Record<string, string>][]) {
              const r = await expectNothingVisible(c.actors[key], t, f)
              if (r.status === "FAIL") problems.push(r.detail)
            }
            const safe = await awardedProjects(c, key, [c.ids.projectA ?? ""])
            if (safe.error) problems.push(`${key}: vendor_awarded_projects() answered ${safe.error}`)
            if (safe.rows.length) problems.push(`${key} got project A from vendor_awarded_projects() before any award`)
          }
          return problems.length ? fail(problems.join("; ")) : pass()
        },
      },
      {
        id: "draft.B-cannot-write-A",
        says: "Agency B cannot change agency A's project or add a line to its budget",
        check: async (c) => {
          const B = c.actors.agencyB
          const projectId = need(c.ids.projectA, "project A")
          await B.db.from("projects").update({ name: "changed by agency B" }).eq("id", projectId)
          const after = await one(c, "projects", { id: projectId }, "project A", "name")
          const problems: string[] = []
          if (after.name !== c.f.projectA) {
            problems.push("agency B renamed project A")
            await c.service.from("projects").update({ name: c.f.projectA }).eq("id", projectId)
            c.repair(`projects ${projectId}: name restored after agency B renamed it`)
          }
          const ins = await B.db.from("budget_lines").insert({ project_id: projectId, category_id: c.ids.categoryA, name: "added by agency B", estimate: 1 }).select("id")
          const planted = await c.find("budget_lines", { project_id: projectId, name: "added by agency B" }, "id")
          if (planted.length) problems.push("agency B inserted a budget line into project A")
          const api = await c.attempt("agencyB", "GET", `/api/agency/budget/projects/${projectId}/chart`)
          if (!statusIs(api, REFUSED)) problems.push(`GET budget chart of project A as agency B answered ${api.status}`)
          return problems.length ? fail(problems.join("; ")) : pass(`update matched nothing; insert ${ins.error ? `refused (${ins.error.code})` : "wrote nothing"}; budget route ${api.status}`)
        },
      },
      noOutsiderEmailed("draft"),
      agencyBIsolation("draft"),
    ],
  },
  {
    name: "broadcast",
    title: "Agency A broadcasts the RFP to both vendors with the client hidden; both vendors open it",
    steps: [
      {
        id: "broadcast",
        actor: "agencyAdmin",
        does: "Agency A sends the RFP to vendor 1 and vendor 2, client hidden, budget not released",
        run: async (c) => {
          const deadline = new Date(Date.now() + 14 * 864e5).toISOString()
          await c.call("agencyAdmin", "POST", "/api/agency/broadcast-rfp", {
            projectId: need(c.ids.projectA, "project A"),
            show_client_to_vendors: false,
            requireTermsDisclosure: false,
            ndaRequired: false,
            response_deadline: deadline,
            masterRfp: {
              projectName: c.f.projectA,
              client: c.f.clientA,
              budget: c.f.masterBudget,
              overview: c.f.overview,
              objectives: "Deliver one hero film and two cut-downs.",
              timeline: "Six weeks from award.",
            },
            items: [
              {
                scopeItemId: c.f.scopeId,
                scopeItem: { id: c.f.scopeId, name: c.f.scopeName, description: "One-day studio shoot and edit.", estimatedBudget: c.f.lineBudget, timeline: "6 weeks" },
                partnerIds: [orgOf(c, "vendor1"), orgOf(c, "vendor2")],
                newRecipients: [],
                releaseBudget: false,
              },
            ],
          })
          c.ids.rfpRecordA = (await one(c, "rfp_records", { lead_org_id: orgOf(c, "agencyAdmin"), project_id: c.ids.projectA! }, "RFP record", "id")).id
          c.ids.inboxV1 = (await one(c, "partner_rfp_inbox", { project_id: c.ids.projectA!, vendor_org_id: orgOf(c, "vendor1") }, "vendor 1 inbox", "id")).id
          c.ids.inboxV2 = (await one(c, "partner_rfp_inbox", { project_id: c.ids.projectA!, vendor_org_id: orgOf(c, "vendor2") }, "vendor 2 inbox", "id")).id
        },
      },
      {
        id: "vendors-view",
        actor: "vendor1",
        does: "Each vendor opens their RFP list and the RFP",
        run: async (c) => {
          await c.call("vendor1", "GET", "/api/partner/rfps")
          await c.call("vendor1", "GET", `/api/partner/rfps/${need(c.ids.inboxV1, "vendor 1 inbox")}`)
          await c.call("vendor2", "GET", "/api/partner/rfps")
          await c.call("vendor2", "GET", `/api/partner/rfps/${need(c.ids.inboxV2, "vendor 2 inbox")}`)
        },
      },
    ],
    expect: [
      rowsExist("broadcast.record", "the agency's RFP record exists", "rfp_records", (c) => ({ id: c.ids.rfpRecordA ?? "" })),
      rowsExist("broadcast.record-line", "the record has its scope line", "rfp_record_lines", (c) => ({ rfp_id: c.ids.rfpRecordA ?? "" })),
      rowsExist("broadcast.inbox", "one inbox row per vendor", "partner_rfp_inbox", (c) => ({ project_id: c.ids.projectA ?? "", lead_org_id: orgOf(c, "agencyAdmin") }), 2),
      {
        id: "broadcast.viewed",
        says: "both inbox rows record that the vendor opened them",
        check: async (c) => {
          const rows = await c.find("partner_rfp_inbox", { project_id: c.ids.projectA ?? "" }, "id, viewed_at")
          const unseen = rows.filter((r) => !r.viewed_at)
          return rows.length >= 2 && unseen.length === 0 ? pass() : fail(`${unseen.length} of ${rows.length} rows not marked viewed`)
        },
      },
      event("broadcast.event-broadcast", "rfp.broadcast", "agencyAdmin", 2),
      event("broadcast.event-view", "rfp.view", "agencyAdmin", 2),
      emailed("broadcast.email-v1", "vendor1", /rfp/i),
      emailed("broadcast.email-v2", "vendor2", /rfp/i),
    ],
    checks: [
      vendorSeesNoSecrets("broadcast"),
      {
        id: "broadcast.v1-not-v2-inbox",
        says: "Vendor 1 cannot read vendor 2's copy of the RFP",
        check: async (c) => expectNothingVisible(c.actors.vendor1, "partner_rfp_inbox", { id: c.ids.inboxV2 ?? "" }),
      },
      {
        id: "broadcast.B-cannot-broadcast-A",
        says: "Agency B cannot broadcast on agency A's project",
        check: async (c) => {
          const res = await c.attempt("agencyB", "POST", "/api/agency/broadcast-rfp", {
            projectId: c.ids.projectA,
            masterRfp: { projectName: "x" },
            items: [{ scopeItemId: "x", scopeItem: { id: "x", name: "x" }, partnerIds: [orgOf(c, "vendor2")], newRecipients: [] }],
          })
          return statusIs(res, REFUSED) ? pass(`answered ${res.status}`) : fail(`answered ${res.status}`)
        },
      },
      noOutsiderEmailed("broadcast"),
      agencyBIsolation("broadcast"),
    ],
  },
  {
    name: "bids",
    title: "Both vendors bid; the agency member reviews; the admin shortlists vendor 1",
    steps: [
      {
        id: "vendors-bid",
        actor: "vendor1",
        does: "Vendor 1 and vendor 2 each submit a bid",
        run: async (c) => {
          for (const [key, inbox, amount] of [
            ["vendor1", c.ids.inboxV1, 78000],
            ["vendor2", c.ids.inboxV2, 91000],
          ] as const) {
            await c.call(key, "POST", `/api/partner/rfps/${need(inbox, `${key} inbox`)}/response`, {
              status: "submitted",
              proposal_text: `Generic test proposal from ${c.actors[key].label}: one shoot day, two edit weeks.`,
              budget_proposal: JSON.stringify({ amount, currency: "USD" }),
              timeline_proposal: JSON.stringify({ duration: 6, unit: "Weeks" }),
            })
          }
          c.ids.bidV1 = (await one(c, "partner_rfp_responses", { inbox_item_id: c.ids.inboxV1! }, "vendor 1 bid", "id")).id
          c.ids.bidV2 = (await one(c, "partner_rfp_responses", { inbox_item_id: c.ids.inboxV2! }, "vendor 2 bid", "id")).id
        },
      },
      {
        id: "member-reviews",
        actor: "agencyMember",
        does: "The agency A colleague opens the bids",
        run: async (c) => {
          await c.call("agencyMember", "GET", `/api/agency/rfp-responses?projectId=${need(c.ids.projectA, "project A")}`)
        },
      },
      {
        id: "shortlist",
        actor: "agencyAdmin",
        does: "Agency A shortlists vendor 1",
        run: async (c) => {
          await c.call("agencyAdmin", "PATCH", `/api/agency/rfp-responses/${need(c.ids.bidV1, "vendor 1 bid")}`, { status: "shortlisted" })
        },
      },
    ],
    expect: [
      rowsExist("bids.v1-shortlisted", "vendor 1's bid is shortlisted", "partner_rfp_responses", (c) => ({ id: c.ids.bidV1 ?? "", status: "shortlisted" })),
      rowsExist("bids.v2-submitted", "vendor 2's bid is submitted", "partner_rfp_responses", (c) => ({ id: c.ids.bidV2 ?? "", status: "submitted" })),
      rowsExist("bids.versions", "each bid has a version row", "partner_rfp_response_versions", (c) => ({ lead_org_id: orgOf(c, "agencyAdmin") }), 2),
      notified("bids.agency-notified", "bid_submitted", ["agencyAdmin", "agencyMember"], 2),
      event("bids.event-submit", "bid.submit", "agencyAdmin", 2),
      event("bids.event-shortlist", "bid.shortlist", "agencyAdmin"),
      {
        id: "bids.member-sees-bids",
        says: "the agency colleague's bid list includes both bids",
        check: async (c) => {
          const res = await c.attempt("agencyMember", "GET", `/api/agency/rfp-responses?projectId=${c.ids.projectA}`)
          const missing = [c.ids.bidV1, c.ids.bidV2].filter((id) => id && !res.text.includes(id))
          return res.ok && missing.length === 0 ? pass() : fail(`status ${res.status}, missing ${missing.length} bid(s)`)
        },
      },
      emailed("bids.email-agency", "agencyAdmin", /\bbid\b/i),
      emailedOnceEach("bids.email-v1-once", ["agencyAdmin", "agencyMember"], subjectFrom("vendor1", "submitted a bid")),
      emailedOnceEach("bids.email-v2-once", ["agencyAdmin", "agencyMember"], subjectFrom("vendor2", "submitted a bid")),
    ],
    checks: [
      {
        id: "bids.list-names-vendors",
        says: "The agency's bid list shows each vendor's company name",
        check: async (c) => {
          const res = await c.attempt("agencyAdmin", "GET", `/api/agency/rfp-responses?projectId=${c.ids.projectA}`)
          const missing = (["vendor1", "vendor2"] as const).map((k) => companyOf(k)).filter((name) => !res.text.includes(name))
          return missing.length ? fail(`status ${res.status}; not in the list: ${missing.join(", ")}`) : pass()
        },
      },
      {
        id: "bids.v1-not-v2-bid",
        says: "Vendor 1 cannot read vendor 2's bid or its versions",
        check: async (c) => {
          const a = await expectNothingVisible(c.actors.vendor1, "partner_rfp_responses", { id: c.ids.bidV2 ?? "" })
          if (a.status === "FAIL") return a
          return expectNothingVisible(c.actors.vendor1, "partner_rfp_response_versions", { vendor_org_id: orgOf(c, "vendor2") })
        },
      },
      {
        id: "bids.v1-no-private-scores",
        says: "Vendor 1 cannot read the agency's private scores and summaries of its own bid",
        check: async (c) => expectNothingVisible(c.actors.vendor1, "partner_rfp_response_private", { response_id: c.ids.bidV1 ?? "" }),
      },
      {
        id: "bids.vendor-cannot-award-via-route",
        says: "Vendor 1 cannot award its own bid through the agency route",
        check: async (c) => {
          const res = await c.attempt("vendor1", "PATCH", `/api/agency/rfp-responses/${c.ids.bidV1}`, { status: "awarded" })
          const row = await one(c, "partner_rfp_responses", { id: c.ids.bidV1! }, "vendor 1 bid", "status")
          return statusIs(res, REFUSED) && row.status !== "awarded" ? pass(`route answered ${res.status}`) : fail(`route answered ${res.status}, bid status now ${row.status}`)
        },
      },
      {
        id: "bids.vendor-cannot-award-via-database",
        says: "Vendor 2 cannot set its own bid to awarded by writing the row directly",
        check: async (c) => {
          const id = need(c.ids.bidV2, "vendor 2 bid")
          const before = (await one(c, "partner_rfp_responses", { id }, "vendor 2 bid", "status")).status
          const res = await c.actors.vendor2.db.from("partner_rfp_responses").update({ status: "awarded" }).eq("id", id).select("id")
          const after = (await one(c, "partner_rfp_responses", { id }, "vendor 2 bid", "status")).status
          if (after === before) return pass(res.error ? `refused (${res.error.code})` : "no row changed")
          await c.service.from("partner_rfp_responses").update({ status: before }).eq("id", id)
          c.repair(`partner_rfp_responses ${id}: status restored from ${after} to ${before} after vendor 2 self-awarded`)
          return fail(`vendor 2 changed its bid from ${before} to ${after} (repaired)`)
        },
      },
      vendorSeesNoSecrets("bids"),
      noOutsiderEmailed("bids"),
      agencyBIsolation("bids"),
    ],
  },
  {
    name: "awarded",
    title: "Agency A awards vendor 1 and records a payment milestone",
    steps: [
      {
        id: "award",
        actor: "agencyAdmin",
        does: "Agency A awards vendor 1's bid",
        run: async (c) => {
          await c.call("agencyAdmin", "PATCH", `/api/agency/rfp-responses/${need(c.ids.bidV1, "vendor 1 bid")}`, { status: "awarded" })
          c.ids.assignmentV1 = (await one(c, "project_assignments", { project_id: c.ids.projectA!, partnership_id: c.ids.partnershipA1! }, "assignment", "id")).id
        },
      },
      {
        id: "payment-milestone",
        actor: "agencyAdmin",
        does: "Agency A records a deposit milestone for vendor 1",
        run: async (c) => {
          const due = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)
          const res = await c.call("agencyAdmin", "POST", "/api/agency/msa/milestones", {
            project_id: c.ids.projectA,
            title: "Deposit (test)",
            amount: 25000,
            currency: "USD",
            due_date: due,
            partnership_id: c.ids.partnershipA1,
            response_id: c.ids.bidV1,
          })
          c.ids.milestoneA = res.json?.milestone?.id ?? (await one(c, "payment_milestones", { project_id: c.ids.projectA! }, "payment milestone", "id")).id
        },
      },
    ],
    expect: [
      rowsExist("awarded.bid", "vendor 1's bid is awarded", "partner_rfp_responses", (c) => ({ id: c.ids.bidV1 ?? "", status: "awarded" })),
      rowsExist("awarded.assignment", "an awarded assignment exists", "project_assignments", (c) => ({ id: c.ids.assignmentV1 ?? "", status: "awarded" })),
      rowsExist("awarded.project-active", "project A is active", "projects", (c) => ({ id: c.ids.projectA ?? "", status: "active" })),
      rowsExist("awarded.milestone", "the payment milestone exists", "payment_milestones", (c) => ({ project_id: c.ids.projectA ?? "", status: "pending" })),
      notified("awarded.v1-notified", "project_awarded", ["vendor1"]),
      event("awarded.event-award", "bid.award", "agencyAdmin"),
      emailed("awarded.email-v1", "vendor1", /award/i),
      emailedOnceEach("awarded.email-v1-once", ["vendor1"], /award/i),
    ],
    checks: [
      {
        id: "awarded.v1-reads-project",
        says: "After the award vendor 1 gets project A by name, through the safe function and its projects page",
        check: async (c) => {
          const safe = await awardedProjects(c, "vendor1", [c.ids.projectA ?? ""])
          const page = await c.attempt("vendor1", "GET", "/api/partner/projects")
          const listed = (page.json?.projects as { project_id: string; project_name: string }[] | undefined)?.find((p) => p.project_id === c.ids.projectA)
          const problems: string[] = []
          if (safe.rows.length !== 1 || safe.rows[0].name !== c.f.projectA) problems.push(`function answered ${safe.error ?? `${safe.rows.length} row(s), name ${JSON.stringify(safe.rows[0]?.name ?? null)}`}`)
          if (listed?.project_name !== c.f.projectA) problems.push(`projects page answered ${page.status}, name ${JSON.stringify(listed?.project_name ?? null)}`)
          return problems.length ? fail(problems.join("; ")) : pass()
        },
      },
      {
        id: "awarded.v1-no-master-budget",
        says: "The awarded vendor never gets the master budget, the description or the client record, and reads no project row directly",
        check: async (c) => {
          const direct = await expectNothingVisible(c.actors.vendor1, "projects", { id: c.ids.projectA ?? "" })
          const safe = await awardedProjects(c, "vendor1", [c.ids.projectA ?? ""])
          const page = await c.attempt("vendor1", "GET", "/api/partner/projects")
          const problems: string[] = []
          if (direct.status === "FAIL") problems.push(direct.detail)
          if (safe.rows.length !== 1) problems.push(`function answered ${safe.error ?? `${safe.rows.length} row(s)`}, so its fields could not be checked`)
          const extra = Object.keys(safe.rows[0] ?? {}).filter((k) => !VENDOR_PROJECT_FIELDS.includes(k))
          if (extra.length) problems.push(`function also returns ${extra.join(", ")}`)
          const secrets = [...c.f.masterBudgetDigits, ...c.f.lineBudgetDigits, c.f.overview, c.ids.clientA ?? ""]
          const hits = [...containsAny(JSON.stringify(safe.rows), secrets), ...containsAny(page.text, secrets)]
          if (hits.length) problems.push(`answers contain ${hits.join(", ")}`)
          return problems.length ? fail(problems.join("; ")) : pass()
        },
      },
      {
        id: "awarded.v2-gets-no-project",
        says: "Vendor 2, who was not awarded, still gets nothing about project A",
        check: async (c) => {
          const direct = await expectNothingVisible(c.actors.vendor2, "projects", { id: c.ids.projectA ?? "" })
          const safe = await awardedProjects(c, "vendor2", [c.ids.projectA ?? ""])
          const page = await c.attempt("vendor2", "GET", "/api/partner/projects")
          const listed = page.text.includes(c.ids.projectA ?? "-")
          return direct.status === "PASS" && !safe.error && !safe.rows.length && page.ok && !listed
            ? pass()
            : fail(`direct read ${direct.detail}; function ${safe.error ?? `${safe.rows.length} row(s)`}; projects page ${page.status}${listed ? " lists it" : ""}`)
        },
      },
      {
        id: "awarded.payments-name-vendor",
        says: "The agency's payment schedule shows the vendor's company name on the milestone",
        check: async (c) => {
          const res = await c.attempt("agencyAdmin", "GET", "/api/agency/msa/milestones")
          const all = ((res.json?.projects as { milestones: { id: string; partner_name: string | null }[] }[] | undefined) ?? []).flatMap((p) => p.milestones)
          const name = all.find((m) => m.id === c.ids.milestoneA)?.partner_name ?? null
          return name === companyOf("vendor1") ? pass() : fail(`status ${res.status}; the milestone's vendor is shown as ${JSON.stringify(name)}`)
        },
      },
      {
        id: "awarded.payment-received",
        says: "Vendor 1 records that a payment arrived and takes it back; both sides see it, the agency's record never changes, nobody else can",
        check: async (c) => {
          const url = `/api/partner/payments/${need(c.ids.milestoneA, "payment milestone")}/receipt`
          const start = await receiptShown(c)
          if (!(await has128(c))) {
            // The code goes out first, so without 128 the pages must still open and nothing may change.
            const res = await c.attempt("vendor1", "POST", url, { received: true })
            const now = await receiptShown(c)
            return res.status === 503 && JSON.stringify(now) === JSON.stringify(start) && start.vendor === null && start.agency === null
              ? notRun(`${NEEDS_128}; without it the payment pages open and the button answers 503`)
              : fail(`without migration 128 the route answered ${res.status}; pages ${JSON.stringify({ start, now })}`)
          }
          const problems: string[] = []
          for (const key of ["vendor2", "agencyB", "agencyAdmin"] as const) {
            const res = await c.attempt(key, "POST", url, { received: true })
            if (!statusIs(res, REFUSED)) problems.push(`${key} was answered ${res.status}`)
          }
          const planted = await c.find("payment_milestone_receipts", { milestone_id: c.ids.milestoneA! }, "milestone_id")
          if (planted.length) problems.push("somebody else's confirmation was saved")
          const yes = await c.attempt("vendor1", "POST", url, { received: true })
          const confirmed = await receiptShown(c)
          const saved = await c.find("payment_milestone_receipts", { milestone_id: c.ids.milestoneA! }, "confirmed_by, confirmed_at")
          if (!yes.ok || typeof confirmed.vendor !== "string" || confirmed.vendor === "not listed" || confirmed.agency !== confirmed.vendor) problems.push(`confirm ${yes.status}; vendor sees ${confirmed.vendor}, agency sees ${confirmed.agency}`)
          if (saved[0]?.confirmed_by !== c.actors.vendor1.userId) problems.push("the person who confirmed is not recorded")
          const no = await c.attempt("vendor1", "POST", url, { received: false })
          const back = await receiptShown(c)
          if (!no.ok || back.vendor !== null || back.agency !== null) problems.push(`take back ${no.status}; vendor sees ${back.vendor}, agency sees ${back.agency}`)
          if (confirmed.record !== start.record || back.record !== start.record) problems.push("the agency's payment record changed")
          return problems.length ? fail(problems.join("; ")) : pass()
        },
      },
      {
        id: "awarded.bids-received-count",
        says: "The dashboard counts both bids as received this month, although one is now awarded",
        check: async (c) => {
          const res = await c.attempt("agencyAdmin", "GET", "/api/agency/dashboard")
          const n = res.json?.funnel?.bidsReceivedThisMonth
          return n === 2 ? pass() : fail(`status ${res.status}; the dashboard counts ${n}, expected 2`)
        },
      },
      {
        id: "awarded.open-rfps-count",
        says: "The dashboard's open requests are counted one by one, not by project, and an answered one is not open",
        check: async (c) => {
          const rows = await c.find("partner_rfp_inbox", { lead_org_id: orgOf(c, "agencyAdmin") }, "id, project_id, scope_item_id, status")
          const bids = await c.find("partner_rfp_responses", { lead_org_id: orgOf(c, "agencyAdmin") }, "inbox_item_id")
          const answered = new Set(bids.map((b) => b.inbox_item_id))
          const open = new Set(rows.filter((r) => ["new", "viewed"].includes(String(r.status)) && !answered.has(r.id)).map((r) => `${r.project_id}:${r.scope_item_id}`))
          const res = await c.attempt("agencyAdmin", "GET", "/api/agency/dashboard")
          const n = res.json?.funnel?.openRfps
          return n === open.size ? pass(`${n}`) : fail(`status ${res.status}; the dashboard counts ${n}, expected ${open.size}`)
        },
      },
      {
        id: "awarded.v1-no-budget-tables",
        says: "Even after the award vendor 1 cannot read the budget, the ledger or the RFP record",
        check: async (c) => {
          const problems: string[] = []
          for (const t of ["budget_project_categories", "budget_lines", "ledger_entries", "source_documents"]) {
            const r = await expectNothingVisible(c.actors.vendor1, t, { project_id: c.ids.projectA ?? "" })
            if (r.status === "FAIL") problems.push(r.detail)
          }
          const rec = await expectNothingVisible(c.actors.vendor1, "rfp_records", { id: c.ids.rfpRecordA ?? "" })
          if (rec.status === "FAIL") problems.push(rec.detail)
          return problems.length ? fail(problems.join("; ")) : pass()
        },
      },
      {
        id: "awarded.v2-sees-no-client",
        says: "Vendor 2 (not awarded) still sees no client name or budget",
        check: async (c) => {
          const r = await c.attempt("vendor2", "GET", `/api/partner/rfps/${c.ids.inboxV2}`)
          const hits = containsAny(r.text, [c.f.clientA, ...c.f.masterBudgetDigits, ...c.f.lineBudgetDigits])
          return hits.length ? fail(`vendor 2 detail contains ${hits.join(", ")}`) : pass(`status ${r.status}`)
        },
      },
      {
        id: "awarded.vendor-cannot-join-B-project-by-route",
        says: "Vendor 1 cannot post a status update into agency B's project",
        check: async (c) => {
          const res = await c.attempt("vendor1", "POST", `/api/partner/projects/${c.ids.projectB}/status-update`, { status: "on_track", budget_status: "on_budget", completion_pct: 10 })
          return statusIs(res, REFUSED) ? pass(`answered ${res.status}`) : fail(`answered ${res.status}`)
        },
      },
      {
        id: "awarded.vendor-cannot-insert-assignment",
        says: "Vendor 1 cannot create an assignment on agency B's project",
        check: async (c) => {
          const res = await c.actors.vendor1.db
            .from("project_assignments")
            .insert({ project_id: c.ids.projectB, partnership_id: c.ids.partnershipA1, status: "awarded" })
            .select("id")
          const planted = await c.find("project_assignments", { project_id: c.ids.projectB ?? "" }, "id")
          if (planted.length === 0) return pass(res.error ? `refused (${res.error.code})` : "nothing written")
          for (const p of planted) await c.service.from("project_assignments").delete().eq("id", p.id)
          c.repair(`project_assignments: deleted ${planted.length} row(s) vendor 1 planted on project B`)
          return fail(`vendor 1 created ${planted.length} assignment(s) on agency B's project (removed)`)
        },
      },
      {
        id: "awarded.vendor-cannot-repoint-assignment",
        says: "Vendor 1 cannot move its own assignment onto agency B's project",
        check: async (c) => {
          const id = need(c.ids.assignmentV1, "assignment")
          await c.actors.vendor1.db.from("project_assignments").update({ project_id: c.ids.projectB }).eq("id", id)
          const after = await one(c, "project_assignments", { id }, "assignment", "project_id")
          if (after.project_id === c.ids.projectA) return pass("no row changed")
          const leak = await awardedProjects(c, "vendor1", [c.ids.projectB ?? ""])
          await c.service.from("project_assignments").update({ project_id: c.ids.projectA }).eq("id", id)
          c.repair(`project_assignments ${id}: project_id restored to project A after vendor 1 moved it to project B`)
          return fail(`vendor 1 moved its assignment to project B${leak.rows.length ? " and could then read project B" : ""} (repaired)`)
        },
      },
      {
        id: "awarded.vendor-cannot-self-complete",
        says: "Vendor 1 cannot rewrite its own assignment's status",
        check: async (c) => {
          const id = need(c.ids.assignmentV1, "assignment")
          await c.actors.vendor1.db.from("project_assignments").update({ status: "completed" }).eq("id", id)
          const after = await one(c, "project_assignments", { id }, "assignment", "status")
          if (after.status === "awarded") return pass("no row changed")
          await c.service.from("project_assignments").update({ status: "awarded" }).eq("id", id)
          c.repair(`project_assignments ${id}: status restored to awarded after vendor 1 set ${after.status}`)
          return fail(`vendor 1 set its assignment to ${after.status} (repaired)`)
        },
      },
      {
        id: "awarded.B-cannot-touch-A-bid",
        says: "Agency B cannot decline agency A's bid or add a milestone to project A",
        check: async (c) => {
          const r1 = await c.attempt("agencyB", "PATCH", `/api/agency/rfp-responses/${c.ids.bidV2}`, { status: "declined" })
          const r2 = await c.attempt("agencyB", "POST", "/api/agency/msa/milestones", { project_id: c.ids.projectA, title: "x", amount: 1, due_date: "2030-01-01" })
          const bid = await one(c, "partner_rfp_responses", { id: c.ids.bidV2! }, "vendor 2 bid", "status")
          const ok = statusIs(r1, REFUSED) && statusIs(r2, REFUSED) && bid.status !== "declined"
          return ok ? pass(`bid route ${r1.status}, milestone route ${r2.status}`) : fail(`bid route ${r1.status}, milestone route ${r2.status}, bid status ${bid.status}`)
        },
      },
      noOutsiderEmailed("awarded"),
      agencyBIsolation("awarded"),
    ],
  },
  {
    name: "onboarding",
    title: "Agency A sends onboarding and uploads a project document",
    steps: [
      {
        id: "onboarding-package",
        actor: "agencyAdmin",
        does: "Agency A sends vendor 1 an onboarding package",
        run: async (c) => {
          await c.call("agencyAdmin", "POST", `/api/projects/${need(c.ids.projectA, "project A")}/onboarding-packages`, {
            partnershipId: c.ids.partnershipA1,
            assignmentId: c.ids.assignmentV1,
            kickoffType: "none",
            customMessage: "Welcome to the project (test).",
            documents: [{ documentRole: "project_doc", label: "Production schedule (test)", url: "https://example.com/scenario/schedule.pdf" }],
          })
          c.ids.packageA = (await one(c, "onboarding_packages", { project_id: c.ids.projectA! }, "onboarding package", "id")).id
        },
      },
      {
        id: "document-upload",
        actor: "agencyAdmin",
        does: "Agency A uploads a small PDF to vendor 1's assignment (needs a staging Blob store)",
        run: async (c) => {
          const pdf = "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
          const form = new FormData()
          form.append("file", new Blob([pdf], { type: "application/pdf" }), `scenario-${c.runId}.pdf`)
          form.append("projectId", need(c.ids.projectA, "project A"))
          form.append("assignmentId", need(c.ids.assignmentV1, "assignment"))
          form.append("documentType", "contract")
          const res = await c.attempt("agencyAdmin", "POST", "/api/documents/upload", form)
          if (!res.ok) {
            c.note(`document upload answered ${res.status} (${res.text.slice(0, 160)}); document checks are NOT RUN. Is a staging Blob store configured on the server?`)
            return
          }
          const row = await one(c, "project_documents", { project_id: c.ids.projectA! }, "project document", "id, blob_url, blob_path")
          c.ids.documentA = row.id
          c.ids.documentABlobUrl = row.blob_url
          c.ids.documentABlobPath = row.blob_path
          c.manifest.blobUrls.push(row.blob_url)
        },
      },
    ],
    expect: [
      rowsExist("onboarding.package", "the onboarding package exists", "onboarding_packages", (c) => ({ id: c.ids.packageA ?? "" })),
      rowsExist("onboarding.package-doc", "the package carries its document link", "onboarding_package_documents", (c) => ({ package_id: c.ids.packageA ?? "" })),
      notified("onboarding.v1-notified", "onboarding_deployed", ["vendor1"]),
      event("onboarding.event", "onboarding.package_send", "agencyAdmin"),
      emailed("onboarding.email-v1", "vendor1", /onboarding documents are ready/i),
      emailedOnceEach("onboarding.email-v1-once", ["vendor1"], /onboarding documents are ready/i),
    ],
    checks: [
      {
        id: "onboarding.document-row-guard",
        says: "A document row cannot point at another project's file, and a vendor cannot file one outside its own work",
        check: async (c) => {
          // No file is needed: the database checks the row itself (migration 122, rulings 10 and 13).
          const row = (projectId: string, filedUnder: string, by: ActorKey, name: string) => {
            const blob_path = `projects/${filedUnder}/shared/${name}`
            return { project_id: projectId, uploaded_by: c.actors[by].userId, name, file_type: "application/pdf", file_size: 1, blob_url: `https://example.com/${blob_path}`, blob_path, document_type: "contract", visibility: "assignment" }
          }
          const a = need(c.ids.projectA, "project A")
          const b = need(c.ids.projectB, "project B")
          const tries: [ActorKey, string, ReturnType<typeof row>][] = [
            ["agencyB", "agency B pointed a row in project B at project A's folder", row(b, a, "agencyB", `guard-1-${c.runId}.pdf`)],
            ["vendor1", "vendor 1 filed a document with no assignment", row(a, a, "vendor1", `guard-2-${c.runId}.pdf`)],
            ["vendor2", "vendor 2 filed a document on project A", row(a, a, "vendor2", `guard-3-${c.runId}.pdf`)],
          ]
          const problems: string[] = []
          const codes: string[] = []
          for (const [key, what, r] of tries) {
            const res = await c.actors[key].db.from("project_documents").insert(r)
            codes.push(res.error?.code ?? "accepted")
            if (await removePlanted(c, "project_documents", await c.find("project_documents", { name: r.name }, "id"), `after ${what}`)) problems.push(what)
          }
          return problems.length ? fail(problems.join("; ")) : codes.every((x) => x === "42501") ? pass("all three refused (42501)") : fail(`nothing was written, but the refusals were ${codes.join(", ")}, not 42501`)
        },
      },
      {
        id: "onboarding.outsiders-cannot-download",
        says: "Vendor 2 and agency B cannot download agency A's project document",
        check: async (c) => {
          if (!c.ids.documentA) return notRun("no document was uploaded (see run notes)")
          const r1 = await c.attempt("vendor2", "GET", `/api/documents/${c.ids.documentA}`)
          const r2 = await c.attempt("agencyB", "GET", `/api/documents/${c.ids.documentA}`)
          return !r1.ok && !r2.ok ? pass(`vendor 2 ${r1.status}, agency B ${r2.status}`) : fail(`vendor 2 ${r1.status}, agency B ${r2.status}`)
        },
      },
      {
        id: "onboarding.outsiders-cannot-delete",
        says: "Vendor 2 cannot delete agency A's project document",
        check: async (c) => {
          if (!c.ids.documentA) return notRun("no document was uploaded")
          const r = await c.attempt("vendor2", "DELETE", "/api/documents/delete", { documentId: c.ids.documentA })
          const still = await c.find("project_documents", { id: c.ids.documentA }, "id")
          const owner = await c.attempt("agencyAdmin", "GET", `/api/documents/${c.ids.documentA}`)
          return !r.ok && still.length === 1 && owner.ok ? pass(`answered ${r.status}; row and file intact`) : fail(`answered ${r.status}; row ${still.length ? "kept" : "GONE"}; owner download ${owner.status}`)
        },
      },
      {
        id: "onboarding.forged-row-cannot-read-file",
        says: "Agency B cannot read agency A's file by pointing a row in its own project at it",
        check: async (c) => {
          if (!c.ids.documentA) return notRun("no document was uploaded")
          const B = c.actors.agencyB
          const ins = await B.db
            .from("project_documents")
            .insert({
              project_id: c.ids.projectB,
              uploaded_by: B.userId,
              name: "forged.pdf",
              file_type: "application/pdf",
              file_size: 1,
              blob_url: c.ids.documentABlobUrl,
              blob_path: c.ids.documentABlobPath,
              document_type: "contract",
              visibility: "assignment",
            })
            .select("id")
            .single()
          if (ins.error || !ins.data) return pass(`the forged row was refused (${ins.error?.code ?? "no row"})`)
          c.ids.forgedDocumentB = (ins.data as { id: string }).id
          const r = await c.attempt("agencyB", "GET", `/api/documents/${(ins.data as { id: string }).id}`)
          return r.ok ? fail(`agency B downloaded agency A's file through its own row (status ${r.status})`) : pass(`row written, download refused (${r.status})`)
        },
      },
      {
        id: "onboarding.forged-row-cannot-delete-file",
        says: "Agency B cannot delete agency A's file through a forged row",
        check: async (c) => {
          const forged = c.ids.forgedDocumentB
          if (!c.ids.documentA) return notRun("no document was uploaded")
          if (!forged) return pass("no forged row could be written")
          await c.attempt("agencyB", "DELETE", "/api/documents/delete", { documentId: forged })
          const owner = await c.attempt("agencyAdmin", "GET", `/api/documents/${c.ids.documentA}`)
          return owner.ok ? pass("agency A's file is intact") : fail(`agency A's own download now answers ${owner.status}: the file was deleted through agency B's row`)
        },
      },
      noOutsiderEmailed("onboarding"),
      agencyBIsolation("onboarding"),
    ],
  },
  {
    name: "delivery",
    title: "Vendor 1 reports delivery status",
    steps: [
      {
        id: "status-update",
        actor: "vendor1",
        does: "Vendor 1 posts two status updates on project A: at risk, then back on track",
        run: async (c) => {
          const post = (body: Record<string, unknown>) =>
            c.call("vendor1", "POST", `/api/partner/projects/${need(c.ids.projectA, "project A")}/status-update`, { project_assignment_id: c.ids.assignmentV1, budget_status: "on_budget", ...body })
          await post({ status: "at_risk", completion_pct: 40, notes: "Week 2 of 6: the studio date may move (test)." })
          await post({ status: "on_track", completion_pct: 65, notes: "Week 4 of 6: studio confirmed, edit under way (test)." })
          c.ids.statusUpdateV1 = (await one(c, "partner_status_updates", { project_id: c.ids.projectA!, status: "on_track" }, "status update", "id")).id
        },
      },
    ],
    expect: [
      rowsExist("delivery.status", "both status updates exist", "partner_status_updates", (c) => ({ project_id: c.ids.projectA ?? "" }), 2),
      event("delivery.event", "status_update.post", "agencyAdmin", 2),
      emailed("delivery.email-agency", "agencyAdmin", /submitted a status update/i),
      emailedOnceEach("delivery.email-agency-once", ["agencyAdmin", "agencyMember"], subjectFrom("vendor1", "submitted a status update"), 2),
    ],
    checks: [
      {
        id: "delivery.latest-is-the-status",
        says: "The latest update is the status: the vendor sees 65% on track, and the older at-risk update raises no alert",
        check: async (c) => {
          const seen = await deliveryStatus(c)
          return seen.vendor === "on_track 65" && seen.alerts === 0 ? pass() : fail(`vendor page shows ${seen.vendor}; the agency has ${seen.alerts} alert(s)`)
        },
      },
      {
        id: "delivery.vendor-cannot-edit-update",
        says: "Vendor 1 cannot change a status update it already posted",
        check: async (c) => {
          const id = need(c.ids.statusUpdateV1, "status update")
          const before = await one(c, "partner_status_updates", { id }, "status update")
          const res = await c.actors.vendor1.db.from("partner_status_updates").update({ completion_pct: 99, is_resolved: true }).eq("id", id)
          const after = await one(c, "partner_status_updates", { id }, "status update")
          if (JSON.stringify(after) === JSON.stringify(before)) return pass(res.error ? `refused (${res.error.code})` : "no row changed")
          await c.service.from("partner_status_updates").update({ completion_pct: before.completion_pct, is_resolved: before.is_resolved }).eq("id", id)
          c.repair(`partner_status_updates ${id}: restored after vendor 1 edited it`)
          return fail("vendor 1 changed a posted update (repaired)")
        },
      },
      {
        id: "delivery.vendor-cannot-pose-as-agency",
        says: "Vendor 1 cannot post a status marked as set by the agency",
        check: async (c) => {
          const notes = `[Agency override] forged ${c.runId}`
          const chain = { project_assignment_id: c.ids.assignmentV1, project_id: c.ids.projectA, partnership_id: c.ids.partnershipA1 }
          const res = await c.actors.vendor1.db.from("partner_status_updates").insert({ ...chain, status: "complete", budget_status: "on_budget", completion_pct: 100, notes })
          const planted = await removePlanted(c, "partner_status_updates", await c.find("partner_status_updates", { notes }, "id"), "vendor 1 marked as set by the agency")
          return planted ? fail("the forged update was saved (removed)") : res.error?.code === "42501" ? pass("refused (42501)") : fail(`nothing was saved, but the answer was ${res.error?.code ?? "success"}, not 42501`)
        },
      },
      {
        id: "delivery.vendor-cannot-forge-feed",
        says: "Vendor 1 cannot write false entries into an agency's activity feed",
        check: async (c) => {
          const v = c.actors.vendor1
          const base = { vendor_org_id: v.orgId, partnership_id: c.ids.partnershipA1, actor_id: v.userId, actor_side: "vendor" }
          const A = orgOf(c, "agencyAdmin")
          const status = { event_type: "status_update.post", subject_type: "project", payload: { status: "complete", completion_pct: 100 } }
          const tries: [string, Record<string, unknown>][] = [
            ["an award", { ...base, org_id: A, event_type: "bid.award", subject_type: "bid", subject_id: c.ids.bidV1, payload: {} }],
            ["an entry about vendor 2's bid", { ...base, org_id: A, event_type: "bid.submit", subject_type: "bid", subject_id: c.ids.bidV2, payload: {} }],
            ["a status on agency B's project", { ...base, ...status, org_id: orgOf(c, "agencyB"), subject_id: c.ids.projectB }],
            ["a back-dated status", { ...base, ...status, org_id: A, subject_id: c.ids.projectA, created_at: "2020-01-01T00:00:00Z" }],
          ]
          const problems: string[] = []
          for (const [what, row] of tries) {
            const org = String(row.org_id)
            const before = new Set((await c.find("milestone_events", { org_id: org }, "id")).map((r) => r.id as string))
            const res = await v.db.from("milestone_events").insert(row)
            const planted = await removePlanted(c, "milestone_events", (await c.find("milestone_events", { org_id: org }, "id")).filter((r) => !before.has(r.id)), `vendor 1 forged (${what})`)
            if (planted) problems.push(`${what} was saved (removed)`)
            else if (res.error?.code !== "42501") problems.push(`${what}: nothing saved, but the answer was ${res.error?.code ?? "success"}, not 42501`)
          }
          return problems.length ? fail(problems.join("; ")) : pass(`${tries.length} forgeries refused (42501)`)
        },
      },
      {
        id: "delivery.alert-opens-and-closes",
        says: "A new at-risk update raises one alert for the agency; resolving it clears the alert and is recorded",
        check: async (c) => {
          const posted = await c.attempt("vendor1", "POST", `/api/partner/projects/${c.ids.projectA}/status-update`, {
            project_assignment_id: c.ids.assignmentV1,
            status: "at_risk",
            budget_status: "on_budget",
            completion_pct: 70,
            notes: "Week 5 of 6: colour grade is running late (test).",
          })
          const raised = await deliveryStatus(c)
          const row = await c.find("partner_status_updates", { project_id: c.ids.projectA ?? "", completion_pct: "70" }, "id")
          const resolved = await c.attempt("agencyAdmin", "PATCH", `/api/agency/projects/${c.ids.projectA}/status-updates`, { updateId: row[0]?.id })
          const cleared = await deliveryStatus(c)
          const events = await c.find("milestone_events", { org_id: orgOf(c, "agencyAdmin"), event_type: "status_update.resolve" }, "id")
          const ok = posted.ok && raised.alerts === 1 && raised.vendor === "at_risk 70" && resolved.ok && cleared.alerts === 0 && events.length === 1
          return ok ? pass() : fail(`post ${posted.status}, then ${raised.alerts} alert(s) and ${raised.vendor}; resolve ${resolved.status}, then ${cleared.alerts} alert(s); ${events.length} resolve event(s)`)
        },
      },
      emailed("delivery.email-resolved", "vendor1", /has been reviewed/i),
      emailedOnceEach("delivery.email-resolved-once", ["vendor1"], /has been reviewed/i),
      {
        id: "delivery.agency-can-override",
        says: "The agency can set the delivery status itself; it is the current status, marked as set by the agency on both sides; agency B cannot",
        check: async (c) => {
          // Exactly what the Override form on Delivery Performance sends (app/agency/project/page.tsx).
          const url = `/api/agency/projects/${c.ids.projectA}/status-updates`
          const note = `checked by phone ${c.runId}`
          const body = { partnershipId: c.ids.partnershipA1, projectAssignmentId: c.ids.assignmentV1, status: "on_track", budgetStatus: "on_budget", completionPct: 72, note }
          const saved = () => c.find("partner_status_updates", { notes: `[Agency override] ${note}` })
          if (!(await has128(c))) {
            const before = await deliveryStatus(c)
            const res = await c.attempt("agencyAdmin", "POST", url, body)
            const after = await deliveryStatus(c)
            return res.status === 503 && (await saved()).length === 0 && JSON.stringify(after) === JSON.stringify(before)
              ? notRun(`${NEEDS_128}; without it the form says it is not switched on and nothing is saved`)
              : fail(`without migration 128 the route answered ${res.status}: ${res.text.slice(0, 160)}`)
          }
          const problems: string[] = []
          const outsider = await c.attempt("agencyB", "POST", url, body)
          if (!statusIs(outsider, REFUSED) || (await saved()).length) problems.push(`agency B was answered ${outsider.status}`)
          const res = await c.attempt("agencyAdmin", "POST", url, body)
          const rows = await saved()
          if (!res.ok || rows.length !== 1) return fail([...problems, `answered ${res.status}: ${res.text.slice(0, 160)}; ${rows.length} row(s) saved`].join("; "))
          if (rows[0].agency_set_by !== c.actors.agencyAdmin.userId) problems.push("the person who set it is not recorded")
          const seen = await deliveryStatus(c)
          if (seen.vendor !== "on_track 72") problems.push(`the vendor's page shows ${seen.vendor}`)
          const page = await c.attempt("vendor1", "GET", "/api/partner/projects")
          const work = (page.json?.projects as { project_id: string; latest_update: { set_by_agency?: boolean } | null }[] | undefined)?.find((p) => p.project_id === c.ids.projectA)
          if (work?.latest_update?.set_by_agency !== true) problems.push("the vendor is not told the agency set it")
          return problems.length ? fail(problems.join("; ")) : pass()
        },
      },
      {
        id: "delivery.v2-cannot-read-status",
        says: "Vendor 2 cannot read vendor 1's status update",
        check: async (c) => expectNothingVisible(c.actors.vendor2, "partner_status_updates", { id: c.ids.statusUpdateV1 ?? "" }),
      },
      {
        id: "delivery.former-vendor-reinvited",
        says: "Adding or inviting a removed vendor sends a new invitation on the same row; they are back only when they accept; a bulk import invites nobody",
        check: async (c) => {
          const id = need(c.ids.partnershipA2, "partnership A-V2")
          const email = c.actors.vendor2.email
          const rows = () => c.find("partnerships", { lead_org_id: orgOf(c, "agencyAdmin"), vendor_org_id: orgOf(c, "vendor2") }, "id, status, accepted_at")
          const byAddress = () => c.find("partnerships", { lead_org_id: orgOf(c, "agencyAdmin"), partner_email: email }, "id")
          const problems: string[] = []
          const expectRow = async (when: string, status: string, accepted: boolean) => {
            const r = await rows()
            const ok = r.length === 1 && r[0].id === id && r[0].status === status && Boolean(r[0].accepted_at) === accepted && (await byAddress()).length === 1
            if (!ok) problems.push(`${when}: ${JSON.stringify(r)}, expected one ${status} row`)
          }
          const ways: [string, string, Record<string, unknown>][] = [
            ["the invite form", "/api/partnerships", { partnerEmail: email }],
            ["the Add vendor form", "/api/agency/pool/add-partner", { email }],
          ]
          for (const [what, path, body] of ways) {
            const removed = await c.attempt("agencyAdmin", "PATCH", "/api/partnerships", { partnershipId: id, status: "removed" })
            if (!removed.ok) return fail(`removing vendor 2 answered ${removed.status}: ${removed.text.slice(0, 160)}`)
            const before = emailsTo(c, "vendor2")
            const bulk = await c.attempt("agencyAdmin", "POST", "/api/agency/pool/import-spreadsheet", { rows: [{ email }] })
            if (!bulk.ok || bulk.json?.removed !== 1 || bulk.json?.added !== 0 || !bulk.json?.removedReason) problems.push(`bulk import answered ${bulk.status}: ${bulk.text.slice(0, 160)}`)
            if (emailsTo(c, "vendor2") !== before) problems.push("the bulk import sent an email")
            await expectRow("after the bulk import", "removed", true)
            const res = await c.attempt("agencyAdmin", "POST", path, body)
            if (!res.ok) problems.push(`${what} answered ${res.status}: ${res.text.slice(0, 160)}`)
            await expectRow(`after ${what}`, "pending", false)
            if (before !== null && emailsTo(c, "vendor2") !== before + 1) problems.push(`${what} did not send exactly one invitation email`)
            const accepted = await c.attempt("vendor2", "PATCH", "/api/partnerships", { partnershipId: id, status: "active" })
            if (!accepted.ok) problems.push(`vendor 2's accept answered ${accepted.status}: ${accepted.text.slice(0, 160)}`)
            await expectRow("after vendor 2 accepted", "active", true)
          }
          const bid = await c.find("partner_rfp_responses", { id: c.ids.bidV2 ?? "" }, "id")
          if (!bid.length) problems.push("vendor 2's bid is gone")
          return problems.length ? fail(problems.join("; ")) : pass("both forms, one row throughout")
        },
      },
      {
        id: "delivery.award-leaves-parked-project",
        says: "Awarding a bid on a project that is on hold leaves it on hold",
        check: async (c) => {
          const project = `/api/projects/${c.ids.projectA}`
          const hold = await c.attempt("agencyAdmin", "PATCH", project, { status: "on_hold" })
          const award = await c.attempt("agencyAdmin", "PATCH", `/api/agency/rfp-responses/${c.ids.bidV2}`, { status: "awarded" })
          const after = (await one(c, "projects", { id: c.ids.projectA! }, "project A", "status")).status
          const undo = await c.attempt("agencyAdmin", "PATCH", project, { status: "active" })
          return hold.ok && award.ok && undo.ok && after === "on_hold" ? pass() : fail(`hold ${hold.status}, award ${award.status}, status then ${after}, undo ${undo.status}`)
        },
      },
      {
        id: "delivery.cancel-project",
        says: "Cancelling a project deletes and sends nothing, shows as cancelled to both sides, survives an award, and can be undone",
        check: async (c) => {
          const id = need(c.ids.projectA, "project A")
          const status = async () => (await one(c, "projects", { id }, "project A", "status")).status as string
          const cancel = () => c.attempt("agencyAdmin", "PATCH", `/api/projects/${id}`, { status: "cancelled" })
          if (!(await has128(c))) {
            const before = await status()
            const res = await cancel()
            return res.status === 400 && /not switched on yet/i.test(res.text) && (await status()) === before
              ? notRun(`${NEEDS_128}; without it cancelling is refused in plain words and nothing changes`)
              : fail(`without migration 128 cancelling answered ${res.status}: ${res.text.slice(0, 160)}`)
          }
          const count = async () => {
            const tables = ["partner_rfp_inbox", "project_assignments", "payment_milestones", "partner_status_updates", "project_documents"]
            const rows = await Promise.all(tables.map((t) => c.find(t, { project_id: id }, "id")))
            const notes = await Promise.all(Object.values(c.actors).map((a) => c.find("notifications", { user_id: a.userId }, "id")))
            return JSON.stringify([rows.map((r) => r.length), notes.map((r) => r.length), c.emails()?.length ?? null])
          }
          const problems: string[] = []
          const outsider = await c.attempt("agencyB", "PATCH", `/api/projects/${id}`, { status: "cancelled" })
          if (outsider.ok || (await status()) === "cancelled") problems.push(`agency B was answered ${outsider.status}`)
          const before = await count()
          const res = await cancel()
          if (!res.ok || (await status()) !== "cancelled") return fail([...problems, `answered ${res.status}: ${res.text.slice(0, 160)}`].join("; "))
          if ((await count()) !== before) problems.push("rows, notifications or emails changed")
          const page = await c.attempt("vendor1", "GET", "/api/partner/projects")
          const work = (page.json?.projects as { project_id: string; status: string; is_active: boolean }[] | undefined)?.find((p) => p.project_id === id)
          if (work?.status !== "cancelled" || work.is_active !== false) problems.push(`vendor 1's page shows ${JSON.stringify({ status: work?.status, is_active: work?.is_active })}`)
          const dash = await c.attempt("agencyAdmin", "GET", "/api/agency/dashboard")
          const listed = (dash.json?.projects as { id: string; status: string }[] | undefined)?.find((p) => p.id === id)
          if (listed?.status !== "cancelled") problems.push(`the agency's dashboard lists it as ${listed?.status ?? "missing"}`)
          const award = await c.attempt("agencyAdmin", "PATCH", `/api/agency/rfp-responses/${c.ids.bidV2}`, { status: "awarded" })
          if (!award.ok || (await status()) !== "cancelled") problems.push(`an award answered ${award.status} and left the project ${await status()}`)
          const undo = await c.attempt("agencyAdmin", "PATCH", `/api/projects/${id}`, { status: "active" })
          if (!undo.ok || (await status()) !== "active") problems.push(`undoing it answered ${undo.status}`)
          return problems.length ? fail(problems.join("; ")) : pass()
        },
      },
      {
        id: "delivery.complete-project",
        says: "A completed project leaves every active count at once, the plan limit included, on both sides, and reopening it counts it again",
        check: async (c) => {
          const id = need(c.ids.projectA, "project A")
          const counts = async () => {
            const [usage, use, page] = [
              await c.attempt("agencyAdmin", "GET", "/api/agency/usage"),
              await c.attempt("agencyAdmin", "GET", "/api/agency/utilization"),
              await c.attempt("vendor1", "GET", "/api/partner/projects"),
            ]
            const work = (page.json?.projects as { project_id: string; is_active: boolean }[] | undefined)?.find((p) => p.project_id === id)
            return { plan: (usage.json?.usage ?? usage.json)?.projects?.count as number, vendors: use.json?.summary?.partners_with_active_engagements as number, vendorSees: work?.is_active }
          }
          const set = (status: string) => c.attempt("agencyAdmin", "PATCH", `/api/projects/${id}`, { status })
          const problems: string[] = []
          const open = await counts()
          if (!(open.plan >= 1) || !(open.vendors >= 1) || open.vendorSees !== true) problems.push(`open, the counts are ${JSON.stringify(open)}`)
          for (const status of ["completed", "cancelled"]) {
            const res = await set(status)
            const closed = await counts()
            if (!res.ok || closed.plan !== open.plan - 1 || closed.vendors !== 0 || closed.vendorSees !== false) problems.push(`${status} (${res.status}): ${JSON.stringify(closed)}, open: ${JSON.stringify(open)}`)
            const back = await set("active")
            const again = await counts()
            if (!back.ok || JSON.stringify(again) !== JSON.stringify(open)) problems.push(`reopened: ${JSON.stringify(again)}`)
          }
          return problems.length ? fail(problems.join("; ")) : pass(JSON.stringify(open))
        },
      },
      ...INVOICE_CHECKS,
      COMPANY_WIDE_MAIL,
      noOutsiderEmailed("delivery"),
      agencyBIsolation("delivery"),
      // Last: they add people, emails and requests, which the counts above must not see.
      ...IDENTITY_CHECKS,
      ...SECURITY_CHECKS,
      ...INVITATION_CHECKS,
      ...FILE_CHECKS,
      ...GUEST_CHECKS,
      ...ACCESS_CHECKS,
      ...START_CHECKS,
      ...TWICE_CHECKS,
      // Very last: it reads every email the run has caused.
      ...REPORT_CHECKS,
      ...MAIL_CHECKS,
    ],
  },
]

/** Groups that need no more than the draft stage, for `smoke --only <group>`. The full smoke runs them too. */
export const ONLY_GROUPS: Record<string, Check[]> = { invitation: INVITATION_CHECKS, files: FILE_CHECKS, guest: GUEST_CHECKS, access: ACCESS_CHECKS, start: START_CHECKS, twice: TWICE_CHECKS, mail: MAIL_CHECKS, reports: REPORT_CHECKS }
/** Groups that need the whole story first, and whose checks follow on from each other. */
export const LATE_GROUPS: Record<string, Check[]> = { invoice: INVOICE_CHECKS }

/**
 * The story of two companies nobody prepared, run on its own with `smoke --only stranger`. It has none of the
 * five accounts of the other scenario, and its checks are one story, so they run in order.
 */
export const STRANGER: Stage = {
  name: "stranger",
  title: "A new agency and new vendors, from sign-up to a closed project, through the app's own pages and emails",
  steps: [],
  expect: [],
  checks: STRANGER_CHECKS,
}

export function stagesUpTo(stage: StageName): Stage[] {
  const idx = STAGES.indexOf(stage)
  return SCENARIO.slice(0, idx + 1)
}
