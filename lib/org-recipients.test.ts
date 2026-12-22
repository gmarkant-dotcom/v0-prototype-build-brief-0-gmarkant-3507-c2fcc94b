/**
 * Plain assertion test for who an organization email goes to (lib/email.ts). No network, no email.
 * Run from the repository root with:
 *   npx -y tsx lib/org-recipients.test.ts
 */
import assert from "node:assert/strict"
import type { OrgId } from "./entitlements"
import {
  lookupOrgNotificationRecipients,
  readOrgContactAsCaller,
  resolveOrgNotificationRecipients,
  sendToOrgRecipients,
  type OrgRecipient,
  type RecipientLookupClient,
} from "./email"
import { resolveRelationshipAudience } from "./relationship-notifications"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

type Row = Record<string, unknown>
type Tables = Record<string, Row[]>

/** The two filters the lookup uses. `visible` is row level security: rows it hides never come back. */
function fakeClient(
  tables: Tables,
  opts: { visible?: (table: string, row: Row) => boolean; failOn?: string } = {}
): RecipientLookupClient {
  const visible = opts.visible ?? (() => true)
  return {
    from: (table: string) => {
      let rows = (tables[table] ?? []).filter((r) => visible(table, r))
      const result = () =>
        opts.failOn === table ? { data: null, error: { code: "XX000" } } : { data: rows, error: null }
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          rows = rows.filter((r) => r[column] === value)
          return query
        },
        in: (column: string, values: unknown[]) => {
          rows = rows.filter((r) => values.includes(r[column]))
          return query
        },
        maybeSingle: async () => ({ data: result().data?.[0] ?? null, error: result().error }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      }
      return query
    },
  }
}

const NORTH = "org-north" as OrgId
// A company created before migration 079: its id is its founder's.
const OLD = "user-old" as OrgId
const EMPTY = "org-empty" as OrgId

const TABLES: Tables = {
  organizations: [{ id: "org-lead", name: "Lead Agency" }],
  org_members: [
    { org_id: NORTH, user_id: "user-ada" },
    { org_id: NORTH, user_id: "user-ben" },
    { org_id: NORTH, user_id: "user-cat" },
    { org_id: OLD, user_id: "user-old" },
    { org_id: "org-quiet", user_id: "user-quiet" },
  ],
  profiles: [
    { id: "user-ada", email: "ada@north.example", full_name: "Ada", company_name: "North", notification_preferences: null },
    { id: "user-ben", email: " ben@north.example ", full_name: "Ben", company_name: null, notification_preferences: { sms: false } },
    { id: "user-cat", email: "cat@north.example", full_name: "Cat", company_name: null, notification_preferences: { email: false } },
    { id: "user-old", email: "old@old.example", full_name: "Old", company_name: "Old", notification_preferences: {} },
    { id: "user-quiet", email: "quiet@quiet.example", notification_preferences: { email: false } },
    // Holds the id of a company it does not belong to.
    { id: "org-empty", email: "left@empty.example", notification_preferences: null },
  ],
}

const service = fakeClient(TABLES)
/** What the signed-in person of another company sees: no membership row and no profile here. */
const stranger = fakeClient(TABLES, { visible: () => false })
/** What they see of an older company they already work with: its founder's profile, no members. */
const partnerOfOld = fakeClient(TABLES, { visible: (t, r) => t === "profiles" && r.id === "user-old" })

const emails = (rows: OrgRecipient[]) => rows.map((r) => r.email)

async function quietly<T>(fn: () => Promise<T>): Promise<{ value: T; logs: string }> {
  const original = { warn: console.warn, error: console.error }
  const lines: string[] = []
  console.warn = console.error = (...args: unknown[]) => void lines.push(JSON.stringify(args))
  try {
    return { value: await fn(), logs: lines.join("\n") }
  } finally {
    Object.assign(console, original)
  }
}

async function main() {
  const find = (orgId: OrgId | null, options: Parameters<typeof lookupOrgNotificationRecipients>[2] = {}, client = stranger) =>
    quietly(() => lookupOrgNotificationRecipients(orgId, client, { serviceClient: service, ...options }))

  // The bug: a stranger's own access finds nobody at the other company. The service role does.
  const north = await find(NORTH)
  check("every member who did not opt out", emails(north.value.recipients), ["ada@north.example", "ben@north.example"])
  check("found", north.value.outcome, "found")
  check("and nothing is logged", north.logs, "")

  // The person who acted
  check("the actor is left out by id", emails((await find(NORTH, { excludeUserId: "user-ada" })).value.recipients), ["ben@north.example"])
  check("the actor is left out by address", emails((await find(NORTH, { excludeEmail: "BEN@north.example" })).value.recipients), ["ada@north.example"])

  // An older company
  check("older company: one email", emails((await find(OLD, {}, partnerOfOld)).value.recipients), ["old@old.example"])

  // Withheld is not unresolved
  const quiet = await find("org-quiet" as OrgId)
  check("all opted out", quiet.value, { recipients: [], outcome: "withheld" })
  check("only the actor", (await find(OLD, { excludeUserId: "user-old" })).value.outcome, "withheld")
  check("no members, and never the person with the same id", (await find(EMPTY)).value, { recipients: [], outcome: "unresolved" })
  check("no organization", (await find(null)).value.outcome, "unresolved")
  assert.ok(!/@/.test(quiet.logs), "no address is logged")

  // One email per person
  const shared = fakeClient({
    org_members: [{ org_id: NORTH, user_id: "a" }, { org_id: NORTH, user_id: "a" }, { org_id: NORTH, user_id: "b" }],
    profiles: [{ id: "a", email: "Same@north.example" }, { id: "b", email: "same@north.example" }],
  })
  check("two accounts, one address, one email", (await find(NORTH, { serviceClient: shared })).value.recipients.length, 1)

  // Degraded: no key, or the service read fails. The old answer, never a throw.
  check("no key: older company still works", emails((await find(OLD, { serviceClient: null }, partnerOfOld)).value.recipients), ["old@old.example"])
  check("no key: another company is unresolved", (await find(NORTH, { serviceClient: null })).value.outcome, "unresolved")
  for (const failOn of ["org_members", "profiles"]) {
    const broken = fakeClient(TABLES, { failOn })
    check(`${failOn} read fails: older company still works`, emails((await find(OLD, { serviceClient: broken }, partnerOfOld)).value.recipients), ["old@old.example"])
  }
  const throwing: RecipientLookupClient = { from: () => { throw new Error("quoted ada@north.example") } }
  const threw = await find(NORTH, { serviceClient: throwing })
  check("a throw is unresolved", threw.value.outcome, "unresolved")
  assert.ok(!/@/.test(threw.logs), "a thrown message is not logged")
  check("the short form", emails((await quietly(() => resolveOrgNotificationRecipients(NORTH, stranger, { serviceClient: service }))).value).length, 2)

  // Identity lookup: the caller's own access only
  check("a stranger learns no address", (await quietly(() => readOrgContactAsCaller(NORTH, stranger))).value, null)
  check("an existing counterparty is still read", (await quietly(() => readOrgContactAsCaller(OLD, partnerOfOld))).value?.email, "old@old.example")

  // Sending
  const two = north.value.recipients
  type Sent = { to: string; cc?: string | string[]; subject: string }
  const sendAll = async (answers: Array<boolean | "throw">) => {
    const sent: Sent[] = []
    const { value, logs } = await quietly(() =>
      sendToOrgRecipients(two, (name) => ({ subject: `Hi ${name}`, html: "" }), { cc: "copy@ligament.example" }, async (mail) => {
        sent.push({ to: mail.to, ...(mail.cc ? { cc: mail.cc } : {}), subject: mail.subject })
        const answer = answers[sent.length - 1]
        if (answer === "throw") throw new Error("ada@north.example")
        return answer
      })
    )
    return { accepted: value, sent, logs }
  }
  const ok = await sendAll([true, true])
  check("one separate email each, the copy once", ok.sent, [
    { to: "ada@north.example", cc: "copy@ligament.example", subject: "Hi North" },
    { to: "ben@north.example", subject: "Hi Ben" },
  ])
  check("both accepted", ok.accepted, 2)
  const refused = await sendAll([false, true])
  check("one refusal does not stop the next, which carries the copy", [refused.accepted, refused.sent[1].cc], [1, "copy@ligament.example"])
  const threwSend = await sendAll(["throw", true])
  check("nor does a throw", threwSend.accepted, 1)
  assert.ok(!/@/.test(refused.logs + threwSend.logs), "no address is logged")

  // Ending a relationship: partner_email is used only when nobody could be found.
  // No service key in this process, so the caller's client answers.
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
  const audience = (vendorOrgId: string, client: RecipientLookupClient) =>
    quietly(() =>
      resolveRelationshipAudience(client as never, {
        leadOrgId: "org-lead",
        vendorOrgId,
        partnerEmail: "typed@vendor.example",
        actorUserId: "user-lead",
        route: "test",
      })
    )
  check("opted out: the typed address is not used", (await audience("org-quiet", service)).value.recipients, [])
  check("nobody found: the typed address is used", (await audience(NORTH, stranger)).value.recipients, [
    { email: "typed@vendor.example", name: "there" },
  ])

  console.log(`org-recipients: ${passed} checks passed`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
