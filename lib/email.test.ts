/**
 * Plain assertion test for sendTransactionalEmail (lib/email.ts) and lib/email-outcome-copy.ts.
 * No test framework, no network, no email. Run from the repository root with:
 *   npx -y tsx lib/email.test.ts
 */
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildAgencyBidNotificationEmail,
  buildBrandedEmailHtml,
  buildBrandedEmailText,
  buildRequestInvitationEmail,
  buildVendorInvitationEmail,
  deadlineSentence,
  emailTextFromHtml,
  sendTransactionalEmail,
  type EmailClient,
} from "./email"
import {
  BROADCAST_NOT_EMAILED,
  broadcastHeading,
  lightningNotEmailed,
  NDA_NOTIFY_NOT_EMAILED,
  POOL_INVITE_NOT_EMAILED,
  POOL_RESEND_NOT_EMAILED,
  readNotEmailed,
  RFP_INVITE_RESEND_NOT_EMAILED,
} from "./email-outcome-copy"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

const MAIL = {
  to: " vendor@studio-north.example ",
  subject: "Secret subject",
  html: "<p>Secret body</p>",
  cc: "copy@studio-north.example",
}
// Everything a log line must never carry, including the address a provider message quotes back.
const PRIVATE = /studio-north|vendor@|copy@|Secret|quoted back|test-key/

type SendResult = Awaited<ReturnType<EmailClient["emails"]["send"]>>

/** Runs one send with a fake client and captures every console line. */
async function run(send: (payload: unknown) => Promise<SendResult>) {
  const payloads: unknown[] = []
  const { sent, logs } = await captured(() =>
    sendTransactionalEmail(MAIL, () => ({
      emails: {
        send: (payload) => {
          payloads.push(payload)
          return send(payload)
        },
      },
    }))
  )
  return { sent, logs, payloads }
}

async function captured(fn: () => Promise<boolean>) {
  const original = { log: console.log, warn: console.warn, error: console.error }
  const lines: string[] = []
  const record = (...args: unknown[]) =>
    void lines.push(args.map((a) => (a instanceof Error ? `${a.name} ${a.message}` : JSON.stringify(a))).join(" "))
  console.log = console.warn = console.error = record
  try {
    return { sent: await fn(), logs: lines.join("\n") }
  } finally {
    Object.assign(console, original)
  }
}

async function main() {
  process.env.RESEND_API_KEY = "test-key"

  // Accepted
  const accepted = await run(async () => ({ data: { id: "email_1" }, error: null }))
  check("accepted is true", accepted.sent, true)
  check("accepted logs nothing", accepted.logs, "")
  check("payload: default sender, trimmed address, a text part, a reply address, no absent keys", accepted.payloads, [
    {
      from: "Ligament <notifications@withligament.com>",
      to: "vendor@studio-north.example",
      subject: "Secret subject",
      html: "<p>Secret body</p>",
      text: "Secret body",
      replyTo: "hello@withligament.com",
      cc: "copy@studio-north.example",
    },
  ])

  // The text made from our own shell says everything the picture says, and keeps where the button leads.
  const shell = { title: "Q&A", recipientName: "Ada", body: "One.\n\nTwo & <three>.\nFour.", ctaText: "Open", ctaUrl: "https://x.example/a?b=1&c=2" }
  const words = emailTextFromHtml(buildBrandedEmailHtml(shell))
  for (const part of ["Hi Ada,", "Q&A", "One.", "Two & <three>.\nFour.", "Open: https://x.example/a?b=1&c=2", "The Ligament Team"]) {
    check(`text part has: ${part}`, words.includes(part), true)
  }
  check("text part has no markup and no head", /<\/|style=|DOCTYPE|charset/.test(words), false)
  // An address is not a name.
  for (const nobody of ["ada@north.example", "", "  "]) {
    const mail = { ...shell, recipientName: nobody }
    check(`"${nobody}" is greeted as there`, [buildBrandedEmailHtml(mail).includes("Hi there,"), buildBrandedEmailText(mail).startsWith("Hi there,")], [true, true])
  }

  // Refused: the library resolves with an error and does not throw
  const refused = await run(async () => ({
    data: null,
    error: { name: "validation_error", message: "vendor@studio-north.example quoted back", statusCode: 403 },
  }))
  check("refused is false", refused.sent, false)
  check("refused logs the provider's code", refused.logs.includes('"code":"validation_error"'), true)
  check("refused logs the status", refused.logs.includes('"status":403'), true)
  check("refused logs nothing private", PRIVATE.test(refused.logs), false)
  check("refused is not retried", refused.payloads.length, 1)

  // Thrown
  const thrown = await run(async () => {
    throw new TypeError("vendor@studio-north.example quoted back")
  })
  check("thrown is false, not rethrown", thrown.sent, false)
  check("thrown logs the error name", thrown.logs.includes('"code":"TypeError"'), true)
  check("thrown logs nothing private", PRIVATE.test(thrown.logs), false)

  // Missing key: no client is even built
  delete process.env.RESEND_API_KEY
  let built = 0
  const missing = await captured(() =>
    sendTransactionalEmail(MAIL, () => {
      built++
      throw new Error("must not be built")
    })
  )
  check("missing key is false", missing.sent, false)
  check("missing key builds no client", built, 0)
  check("missing key is logged", missing.logs.includes("missing_api_key_env"), true)
  check("missing key logs nothing private", PRIVATE.test(missing.logs), false)

  // The real library against a stubbed fetch: this is the shape the bug depended on.
  process.env.RESEND_API_KEY = "test-key"
  const realFetch = globalThis.fetch
  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ statusCode: 429, name: "rate_limit_exceeded", message: "quoted back" }), { status: 429 })
    const real = await captured(() => sendTransactionalEmail(MAIL))
    check("real library, refused, is false", real.sent, false)
    check("real library, refused, logs the code", real.logs.includes('"code":"rate_limit_exceeded","status":429'), true)
    globalThis.fetch = async () => new Response(JSON.stringify({ id: "email_2" }), { status: 200 })
    check("real library, accepted, is true", (await captured(() => sendTransactionalEmail(MAIL))).sent, true)
    globalThis.fetch = async () => {
      throw new Error("offline")
    }
    check("real library, network down, is false", (await captured(() => sendTransactionalEmail(MAIL))).sent, false)
  } finally {
    globalThis.fetch = realFetch
    delete process.env.RESEND_API_KEY
  }

  // Resend is used in one place only, so no route can skip the check above again.
  const importers = ["app", "components", "contexts", "hooks", "lib"].flatMap((dir) =>
    (readdirSync(dir, { recursive: true }) as string[])
      .map((f) => join(dir, f))
      .filter((f) => /\.tsx?$/.test(f) && f !== join("lib", "email.test.ts"))
      .filter((f) => /from ["']resend["']|import\(["']resend["']\)|api\.resend\.com/.test(readFileSync(f, "utf8")))
  )
  check("only lib/email.ts uses Resend", importers, [join("lib", "email.ts")])

  // Screen copy
  check("no list means nobody", readNotEmailed({ ok: true }), [])
  check("null body means nobody", readNotEmailed(null), [])
  check("only strings are read", readNotEmailed({ not_emailed: ["Studio North", 4, null] }), ["Studio North"])
  check("heading: all sent", broadcastHeading(false, false), "Your requests are sent")
  check("heading: email missing", broadcastHeading(false, true), "Requests saved, but some emails did not go out")
  check("heading: a failure outranks it", broadcastHeading(true, true), "Sent, but some guest links did not go out")
  for (const message of [
    BROADCAST_NOT_EMAILED,
    lightningNotEmailed(true),
    lightningNotEmailed(false),
    lightningNotEmailed(false, "2027-01-07T12:00:00Z"),
    NDA_NOTIFY_NOT_EMAILED,
    POOL_INVITE_NOT_EMAILED,
    POOL_RESEND_NOT_EMAILED,
    RFP_INVITE_RESEND_NOT_EMAILED,
  ]) {
    check(`says the email did not go out: ${message}`, message.includes("did not go out"), true)
    check(`no em dash: ${message}`, message.includes("\u2014"), false)
  }

  // --- the day a bid is due, whatever the sender's time zone ------------------------------------
  check("end of 6 January in New York", deadlineSentence("2099-01-07T04:59:59.000Z"), "Bids are due by January 6, 2099.")
  check("end of 6 January in Honolulu", deadlineSentence("2099-01-07T09:59:59.000Z"), "Bids are due by January 6, 2099.")
  check("end of 6 January in London", deadlineSentence("2099-01-06T23:59:59.000Z"), "Bids are due by January 6, 2099.")
  check("end of 6 January in Sydney", deadlineSentence("2099-01-06T12:59:59.000Z"), "Bids are due by January 6, 2099.")
  check("no date, no sentence", [deadlineSentence(null), deadlineSentence(""), deadlineSentence("soon")], ["", "", ""])
  check("a date that has passed is not named", deadlineSentence("2020-01-07T04:59:59.000Z"), "")
  const due = "2099-01-07T04:59:59.000Z"
  const guest = { agencyName: "Studio North", projectName: "Fair", scopeSummary: "A stand.", token: "t" }
  check("a guest link says by when", buildVendorInvitationEmail({ ...guest, deadline: due }).text!.includes("Bids are due by January 6, 2099."), true)
  check("and how long the link works", buildVendorInvitationEmail({ ...guest, deadline: new Date(Date.now() + 14 * 86_400_000).toISOString() }).text!.includes("works until the bids are due, on "), true)
  check("a far date is capped", buildVendorInvitationEmail({ ...guest, deadline: due }).text!.includes("works for 90 days."), true)
  check("without a date it is 72 hours", buildVendorInvitationEmail(guest).text!.includes("works for 72 hours."), true)
  check("and nothing when there is no date", buildVendorInvitationEmail(guest).text!.includes("due by"), false)
  const sent = { agencyName: "Studio North", requests: [{ name: "Stand", requiresNda: false }], token: "t" }
  check("so does an invitation by address", buildRequestInvitationEmail({ ...sent, deadline: due }).text!.includes("Bids are due by January 6, 2099."), true)

  // --- one name for the project and its only part is said once ----------------------------------
  const bid = { agencyRecipientName: "Marlo", vendorNameOrEmail: "Nell", proposalText: "Yes", budgetSummary: "1", timelineSummary: "1" }
  check("not X on X", buildAgencyBidNotificationEmail({ ...bid, projectName: "Fair", scopeItemName: "fair" }).text!.includes("submitted a bid for Fair."), true)
  check("two names stay two", buildAgencyBidNotificationEmail({ ...bid, projectName: "Fair", scopeItemName: "Stand" }).text!.includes("a bid for Stand on Fair."), true)

  console.log(`${passed} assertions passed`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
