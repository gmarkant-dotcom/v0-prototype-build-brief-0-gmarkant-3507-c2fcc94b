import * as Sentry from "@sentry/nextjs"
import { guestLinkLasts } from "@/lib/guest-link-time"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { Resend } from "resend"
import { invitationPath } from "@/lib/auth-journey"
import { formatDateTime } from "@/lib/utils"
import type { OrgId } from "@/lib/entitlements"

const defaultFrom = "Ligament <notifications@withligament.com>"
/** Nobody reads the sending address. A reply goes here, which a person does read. */
const replyAddress = "hello@withligament.com"

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** Who an email greets. An address is not a name, so it is never used as one. */
function greeting(name: string | null | undefined): string {
  const trimmed = (name || "").trim()
  return !trimmed || trimmed.includes("@") ? "there" : trimmed
}

/**
 * The plain words of an email built with buildBrandedEmailHtml, for a sender that gave no text of its own.
 * Links keep their address. Not a general HTML converter: it only has to read our own shell.
 */
export function emailTextFromHtml(html: string): string {
  return html
    .replace(/<head[\s\S]*?<\/head>/i, "")
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, "$2: $1")
    .replace(/\s*\n\s*/g, " ")
    .replace(/<br\s*\/?>\s*/gi, "\n")
    .replace(/<\/(p|div|h1|h2|li)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/**
 * Ligament branded transactional email shell (dark card, lime CTA).
 * Pass plain-text `body`; it is split on blank lines into paragraphs and HTML-escaped.
 */
export function buildBrandedEmailHtml(opts: {
  title: string
  recipientName: string
  body: string
  ctaText?: string
  ctaUrl?: string
  /** Small muted line (may contain a trusted <a> link) rendered above the signoff, e.g. a low-emphasis secondary link. */
  footerNote?: string
}): string {
  const base = siteBaseUrl()
  const safeRecipient = escapeHtml(greeting(opts.recipientName))
  const safeTitle = escapeHtml(opts.title.trim())
  const paragraphs = opts.body
    .split(/\n\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        `<p style="color:#9BB8B8;font-size:16px;line-height:1.7;margin:0 0 16px 0;">${escapeHtml(p).replace(/\n/g, "<br/>")}</p>`
    )
    .join("")
  const ctaBlock =
    opts.ctaText && opts.ctaUrl
      ? `<p style="margin:8px 0 0 0;"><a href="${escapeHtml(opts.ctaUrl)}" style="display:inline-block;background:#C8F53C;color:#0C3535;text-decoration:none;padding:16px 32px;border-radius:10px;font-weight:700;font-size:14px;text-transform:uppercase;letter-spacing:0.05em;">${escapeHtml(opts.ctaText)}</a></p>`
      : ""
  const footerNoteBlock = opts.footerNote
    ? `<p style="color:#6E8A8A;font-size:12px;margin:16px 0 0 0;line-height:1.6;">${opts.footerNote}</p>`
    : ""
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#081F1F;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:600px;margin:0 auto;padding:40px 20px;">
    <div style="background:#0C3535;border-radius:16px;padding:32px;border:1px solid rgba(255,255,255,0.12);">
      <div style="font-family:'IBM Plex Mono',monospace;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#C8F53C;margin:0 0 16px 0;">Ligament</div>
      <p style="color:#E8E8E8;font-size:16px;line-height:1.6;margin:0 0 16px 0;">Hi ${safeRecipient},</p>
      <p style="color:#FFFFFF;font-size:20px;line-height:1.4;margin:0 0 20px 0;font-weight:700;">${safeTitle}</p>
      ${paragraphs}
      ${ctaBlock}
      ${footerNoteBlock}
      <p style="color:#9BB8B8;font-size:13px;margin:28px 0 0 0;line-height:1.6;">
        The Ligament Team<br />
        <a href="${escapeHtml(base)}" style="color:#C8F53C;text-decoration:none;">withligament.com</a>
      </p>
    </div>
  </div>
</body>
</html>`
}

/** Plain-text counterpart to buildBrandedEmailHtml, for Resend's `text` fallback. */
export function buildBrandedEmailText(opts: {
  title: string
  recipientName: string
  body: string
  ctaText?: string
  ctaUrl?: string
  footerNoteText?: string
}): string {
  const recipient = greeting(opts.recipientName)
  const lines = [`Hi ${recipient},`, "", opts.title.trim(), "", opts.body.trim()]
  if (opts.ctaText && opts.ctaUrl) {
    lines.push("", `${opts.ctaText}: ${opts.ctaUrl}`)
  }
  if (opts.footerNoteText) {
    lines.push("", opts.footerNoteText)
  }
  lines.push("", "The Ligament Team", siteBaseUrl())
  return lines.join("\n")
}

/** The one Resend method used here, so a test can pass a fake client. */
export type EmailClient = { emails: Pick<Resend["emails"], "send"> }

/**
 * An email that did not go out, told to the error collector: the provider's code and the route, nothing
 * about the email. It waits for the report to leave, because the server may stop once it has answered.
 */
async function reportNotSent(code: string, status: number | null): Promise<void> {
  try {
    Sentry.captureMessage(`An email did not go out: ${code}`, {
      level: "error",
      tags: { subsystem: "email", code, ...(status ? { status } : {}) },
    })
    await Sentry.flush(1500)
  } catch {
    // The report must never be the reason an action fails.
  }
}

/**
 * Sends one email. Resolves true only when Resend ACCEPTED it, and never throws.
 *
 * Resend does not throw when it refuses a message: it resolves with `{ data: null, error }`. The
 * error must be read or a refusal looks like a success. Accepted is not delivered: a later bounce
 * is not visible here.
 *
 * LOGS CARRY THE ERROR CODE ONLY. Never the recipient, the subject, the body, or the provider's
 * error message, which can quote an address back.
 */
export async function sendTransactionalEmail(
  opts: {
    to: string
    subject: string
    html: string
    text?: string
    from?: string
    cc?: string | string[]
    bcc?: string | string[]
    /** Omitted: an address at Ligament that a person reads. */
    replyTo?: string
  },
  createClient: (key: string) => EmailClient = (key) => new Resend(key)
): Promise<boolean> {
  const key = process.env.RESEND_API_KEY
  if (!key) {
    console.error("[email] not sent", { code: "missing_api_key_env" })
    await reportNotSent("missing_api_key_env", null)
    return false
  }
  try {
    const { error } = await createClient(key).emails.send({
      from: opts.from || defaultFrom,
      to: opts.to.trim(),
      subject: opts.subject,
      html: opts.html,
      text: opts.text || emailTextFromHtml(opts.html),
      replyTo: opts.replyTo?.trim() || replyAddress,
      ...(opts.cc ? { cc: opts.cc } : {}),
      ...(opts.bcc ? { bcc: opts.bcc } : {}),
    })
    if (error) {
      // statusCode is on the wire but not in the library's type.
      const status = (error as { statusCode?: unknown }).statusCode
      console.error("[email] not sent: refused by Resend", {
        code: error.name,
        status: typeof status === "number" ? status : null,
      })
      await reportNotSent(error.name, typeof status === "number" ? status : null)
      return false
    }
    return true
  } catch (e) {
    console.error("[email] not sent: send threw", { code: e instanceof Error ? e.name : "unknown" })
    await reportNotSent(e instanceof Error ? e.name : "unknown", null)
    return false
  }
}

export function siteBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || "https://www.withligament.com"
  if (raw === "https://withligament.com") return "https://www.withligament.com"
  if (raw.startsWith("https://withligament.com/")) {
    return raw.replace("https://withligament.com/", "https://www.withligament.com/")
  }
  return raw
}

// ── RFP magic-link guest flow email templates ──────────────────────────────

type EmailPayload = { subject: string; html: string; text: string }

/**
 * Resolves a greeting name from a free-text vendor_name field. Vendor name is typed by the
 * agency at invite time (not the vendor), so it can hold anything - a stray number, an
 * abbreviation, an empty string. Only greet by name when the value actually contains a
 * letter; otherwise fall back to "there" rather than greet "Hi 65,". Never derives a name
 * from the email address - an absent/invalid name always falls back to "there", not a
 * guess based on the local part of the vendor's email.
 */
function resolveGreetingName(rawName: string | null | undefined): string {
  const trimmed = (rawName || "").trim()
  if (!trimmed || !/[a-zA-Z]/.test(trimmed)) return "there"
  return trimmed
}

/**
 * The day a bid is due, for an email. A deadline is stored as the END of the agency's day, so in the
 * Americas it is already tomorrow in UTC, and a server that printed it would name the wrong day.
 * Eleven hours back is the same calendar day for every sender from UTC-11 to UTC+12.
 * A date that has passed is not mentioned: whether late bids are taken is said on the request page.
 */
export function deadlineSentence(deadline: string | null | undefined): string {
  if (!deadline) return ""
  const at = new Date(deadline)
  if (!Number.isFinite(at.getTime()) || at.getTime() < Date.now()) return ""
  return `Bids are due by ${deadlineDay(at)}.`
}

const deadlineDay = (at: Date) =>
  new Date(at.getTime() - 11 * 60 * 60 * 1000).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })

export function buildVendorInvitationEmail(opts: {
  agencyName: string
  vendorName?: string
  projectName: string
  scopeSummary: string
  token: string
  /** partner_rfp_inbox / rfp_magic_tokens response_deadline. Left out of the email when unknown. */
  deadline?: string | null
}): EmailPayload {
  const recipientName = resolveGreetingName(opts.vendorName)
  const subject = `${opts.agencyName} invited you to bid on ${opts.projectName}`
  const ctaUrl = `${siteBaseUrl()}/rfp/respond/${opts.token}`
  const ctaText = "View Brief & Submit Bid"
  const due = deadlineSentence(opts.deadline)
  const body = `${opts.scopeSummary}${due ? `\n\n${due}` : ""}\n\nYou can read the request and send your bid from the button below. You do not need an account.\n\nThe link is for you and works ${guestLinkLasts(opts.deadline, opts.deadline ? deadlineDay(new Date(opts.deadline)) : "")}. If it has stopped working, ask ${opts.agencyName} to send it again.`
  return {
    subject,
    html: buildBrandedEmailHtml({ title: subject, recipientName, body, ctaText, ctaUrl }),
    text: buildBrandedEmailText({ title: subject, recipientName, body, ctaText, ctaUrl }),
  }
}

/**
 * A request sent to somebody by address (broadcast, and the same invitation sent again).
 *
 * ONE TEXT FOR EVERYBODY. The sender must not learn whether the address has an account, and the button
 * leads to a page that finds out when it is opened (app/invitation/[token]), so nothing here depends
 * on it. All requests of one email open from the one link: opening any of them links the rest.
 */
export function buildRequestInvitationEmail(opts: {
  agencyName: string
  recipientName?: string | null
  requests: { name: string; requiresNda: boolean }[]
  token: string
  /** The same invitation, sent again. */
  again?: boolean
  /** One date for every request in this email, or nothing. */
  deadline?: string | null
}): EmailPayload {
  const { agencyName, requests } = opts
  const one = requests.length === 1
  const anyNda = requests.some((r) => r.requiresNda)
  const what = one ? `a request for proposal (RFP): ${requests[0].name}` : `${requests.length} requests for proposal (RFPs)`
  const subject = `${opts.again ? "Reminder: " : ""}${agencyName} is asking for your bid${one ? `: ${requests[0].name}` : ` on ${requests.length} requests`}`
  const list = one ? "" : `\n\n${requests.map((r) => `- ${r.name}${r.requiresNda ? " (needs a signed non-disclosure agreement)" : ""}`).join("\n")}`
  const nda = anyNda
    ? `\n\n${one ? "It is confidential: you will be asked for" : "Confidential requests need"} a signed non-disclosure agreement (NDA) before the brief opens.`
    : ""
  const due = deadlineSentence(opts.deadline)
  const body = `${agencyName} has sent you ${what} on Ligament, where agencies and their vendors work together.${list}${due ? `\n\n${due}` : ""}${nda}\n\nOpen it to read the brief and send your bid. You can sign in or create a free vendor account on the way.\n\nThis invitation is for you and works for 30 days.`
  const mail = {
    title: one ? "You are invited to bid" : `You are invited to bid on ${requests.length} requests`,
    recipientName: resolveGreetingName(opts.recipientName),
    body,
    ctaText: one ? "Open the request" : "Open the requests",
    ctaUrl: `${siteBaseUrl()}${invitationPath(opts.token)}`,
  }
  return { subject, html: buildBrandedEmailHtml(mail), text: buildBrandedEmailText(mail) }
}

/**
 * COLLEAGUE invitation - somebody being invited into their own company's Ligament account.
 *
 * NOT buildVendorInvitationEmail() above, which invites another COMPANY to bid on a brief
 * and points at /rfp/respond/<token>. These two are one word apart and nothing else apart,
 * so the distinction is stated here rather than left to the reader.
 *
 * TWO CALL-TO-ACTION SHAPES, chosen by the caller from hasLigamentAccount(), exactly as
 * app/api/partnerships/route.ts:590-591 already does for the vendor path:
 *
 *   HAS AN ACCOUNT      -> /join/<token>. Middleware bounces them to
 *                          /auth/login?next=/join/<token> if the session has lapsed, and
 *                          `next` is in the passthrough list, so they land back here.
 *   HAS NO ACCOUNT      -> /auth/sign-up carrying email and next=/join/<token>, so the
 *                          address is pre-filled and the invitation is waiting after signup.
 *
 * The token is NOT rendered as text anywhere in the body. It is a bearer credential and it
 * belongs in the href and nowhere else - the same rule the magic-link route states at :439.
 */
export function buildColleagueInvitationEmail(opts: {
  /** The company doing the inviting. */
  orgName: string
  /** Who sent it, for the body. May be absent - never guessed from an email address. */
  inviterName?: string | null
  /** The invitee's address, used only to prefill signup. */
  inviteeEmail: string
  /** Role label as the invitee will hold it: "Owner", "Admin", "Member". */
  roleLabel: string
  token: string
  /** True when this address already has a Ligament login. Picks the call to action. */
  hasAccount: boolean
  /** How many days the invitation is good for. Stated in the body, never assumed. */
  expiresInDays: number
}): EmailPayload {
  const base = siteBaseUrl()
  const landing = `${base}/join/${encodeURIComponent(opts.token)}`
  const ctaUrl = opts.hasAccount
    ? landing
    : `${base}/auth/sign-up?email=${encodeURIComponent(opts.inviteeEmail)}&next=${encodeURIComponent(`/join/${opts.token}`)}`
  const ctaText = opts.hasAccount ? "View Invitation" : "Create Your Account"

  const inviter = resolveGreetingName(opts.inviterName)
  const subject = `You have been invited to join ${opts.orgName} on Ligament`
  const openedBy = inviter === "there" ? `Someone at ${opts.orgName}` : `${inviter} at ${opts.orgName}`

  const body = opts.hasAccount
    ? `${openedBy} has invited you to join their team on Ligament as ${/^[aeiou]/i.test(opts.roleLabel) ? "an" : "a"} ${opts.roleLabel.toLowerCase()}.

Sign in and accept to get access to their projects, briefs and vendors. Your own account stays exactly as it is.

This invitation expires in ${opts.expiresInDays} days. If you were not expecting it, you can decline, and nothing is shared with them either way.`
    : `${openedBy} has invited you to join their team on Ligament as ${/^[aeiou]/i.test(opts.roleLabel) ? "an" : "a"} ${opts.roleLabel.toLowerCase()}.

Create your account and the invitation will be waiting. It takes a minute.

This invitation expires in ${opts.expiresInDays} days. If you were not expecting it, you can ignore this email.`

  return {
    subject,
    html: buildBrandedEmailHtml({ title: subject, recipientName: "there", body, ctaText, ctaUrl }),
    text: buildBrandedEmailText({ title: subject, recipientName: "there", body, ctaText, ctaUrl }),
  }
}

export function buildVendorConfirmationEmail(opts: {
  vendorName?: string
  vendorEmail: string
  projectName: string
  submittedAt: string
  budgetSummary: string
  timelineSummary: string
}): EmailPayload {
  const recipientName = resolveGreetingName(opts.vendorName)
  const subject = `Your bid has been submitted: ${opts.projectName}`
  const submittedDisplay = formatDateTime(opts.submittedAt)
  const body = `We've received your bid for ${opts.projectName}, submitted ${submittedDisplay}.\n\nBudget: ${opts.budgetSummary}\nTimeline: ${opts.timelineSummary}\n\nThe agency will review your bid and be in touch.`
  const signUpUrl = `${siteBaseUrl()}/auth/sign-up?email=${encodeURIComponent(opts.vendorEmail)}&source=magic_link`
  return {
    subject,
    html: buildBrandedEmailHtml({
      title: subject,
      recipientName,
      body,
      footerNote: `Want to track this bid? <a href="${escapeHtml(signUpUrl)}" style="color:#C8F53C;text-decoration:none;">Create your Ligament profile</a>`,
    }),
    text: buildBrandedEmailText({
      title: subject,
      recipientName,
      body,
      footerNoteText: `Want to track this bid? Create your Ligament profile: ${signUpUrl}`,
    }),
  }
}

export function buildAgencyPoolNotificationEmail(opts: {
  agencyRecipientName: string
  vendorNameOrEmail: string
  vendorEmail: string
  proposalText: string
  budgetSummary: string
  timelineSummary: string
}): EmailPayload {
  const subject = `${opts.vendorNameOrEmail} was added to your vendor pool`
  const trimmedProposal = opts.proposalText.trim()
  const preview = trimmedProposal.slice(0, 150) + (trimmedProposal.length > 150 ? "..." : "")
  const body = `${opts.vendorNameOrEmail} (${opts.vendorEmail}) sent a bid through your guest link and has been added to your vendor pool.\n\n"${preview}"\n\nBudget: ${opts.budgetSummary}\nTimeline: ${opts.timelineSummary}`
  const ctaUrl = `${siteBaseUrl()}/agency/pool`
  const ctaText = "View Vendor Pool"
  return {
    subject,
    html: buildBrandedEmailHtml({ title: subject, recipientName: opts.agencyRecipientName, body, ctaText, ctaUrl }),
    text: buildBrandedEmailText({ title: subject, recipientName: opts.agencyRecipientName, body, ctaText, ctaUrl }),
  }
}

export function buildAgencyBidNotificationEmail(opts: {
  agencyRecipientName: string
  vendorNameOrEmail: string
  projectName: string
  scopeItemName: string
  proposalText: string
  budgetSummary: string
  timelineSummary: string
  isRevision?: boolean
}): EmailPayload {
  const subject = opts.isRevision
    ? `${opts.vendorNameOrEmail} updated their bid on ${opts.scopeItemName}`
    : `${opts.vendorNameOrEmail} submitted a bid on ${opts.scopeItemName}`
  const trimmedProposal = opts.proposalText.trim()
  const preview = trimmedProposal.slice(0, 150) + (trimmedProposal.length > 150 ? "..." : "")
  const body = `${opts.vendorNameOrEmail} has ${opts.isRevision ? "submitted a revised bid" : "submitted a bid"} for ${opts.scopeItemName.trim().toLowerCase() === opts.projectName.trim().toLowerCase() ? opts.projectName : `${opts.scopeItemName} on ${opts.projectName}`}.\n\n"${preview}"\n\nBudget: ${opts.budgetSummary}\nTimeline: ${opts.timelineSummary}`
  const ctaUrl = `${siteBaseUrl()}/agency/bids`
  const ctaText = "View Bid in Bid Management"
  return {
    subject,
    html: buildBrandedEmailHtml({
      title: opts.isRevision ? "Vendor bid updated" : "New vendor bid",
      recipientName: opts.agencyRecipientName,
      body,
      ctaText,
      ctaUrl,
    }),
    text: buildBrandedEmailText({
      title: opts.isRevision ? "Vendor bid updated" : "New vendor bid",
      recipientName: opts.agencyRecipientName,
      body,
      ctaText,
      ctaUrl,
    }),
  }
}

/**
 * A Supabase client, narrowed to the two queries the recipient resolver makes. Loose for
 * the same reason as lib/entitlements.ts: naming the real builder type reaches TS2589, and
 * this repository has no generated `Database` types for a strict signature to check
 * against.
 */
export type RecipientLookupClient = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any
}

export type OrgRecipient = {
  user_id: string
  email: string
  full_name: string | null
  company_name: string | null
}

/**
 * Who receives a notification addressed to an ORGANIZATION.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS FUNCTION EXISTS, AND WHY IT IS THE MOST DANGEROUS THING 079 TOUCHES
 *
 * Before 079, every agency-facing and vendor-facing notification resolved its recipient as
 * `profiles.email WHERE id = <a company id>`, because a company id WAS a user id. Under
 * the organization model that lookup is wrong, and the way it is wrong is the worst
 * available: it keeps working for every organization 079 backfilled, because their id
 * equals the founding user's id, and returns NOTHING for every organization created
 * afterwards. It fails late, for new customers only, and it does not throw.
 *
 * Ten of the eleven call sites used `.maybeSingle()` behind an `if (recipientEmail)` guard,
 * so the send was simply skipped with no log line. Agency notifications stopping quietly is
 * the worst outcome this rename could produce. Every one of them now routes through here.
 *
 * ---------------------------------------------------------------------------
 * THE RULING THIS ENCODES: EVERY MEMBER, WITH AN OPT-OUT
 *
 * docs/079-rename-plan.md section 7 put three options: the owner only, every member, or a
 * per-member preference. This implements "every member, with profiles.notification_preferences
 * as the opt-out", which the plan recommends, for the reason it gives: it is the only option
 * under which a colleague can act on an RFP that arrived while the founder was away, and it
 * is the only one that does not silently make the product worse for the second person who
 * joins. The storage for the opt-out already exists - notification_preferences has been jsonb
 * on profiles since scripts/017.
 *
 * The opt-out is read as `notification_preferences.email === false`. Anything else, including
 * an absent key and an absent row, is opted IN. A null preference is not an opt-out: the
 * failure direction for a notification system is to send one too many, never to go quiet.
 *
 * ---------------------------------------------------------------------------
 * WHY THE LOOKUP RUNS ON THE SERVICE ROLE (2026-12-22)
 *
 * org_members can be read by a person for their OWN row only ("Members read their own membership
 * row", user_id = auth.uid()). Read with the caller's session, the other company always came back
 * empty and its email was never sent, for every company whose id is not its founder's user id.
 * So this reads on the service role, as lib/notifications.ts does for the in-app row.
 *
 * THE LOOKUP IS THEREFORE NOT LIMITED BY THE CALLER'S OWN ACCESS. A caller must have proved its
 * right to act on this company BEFORE calling, and must never return an address, a name or a
 * member count from here to the person who asked. readOrgContactAsCaller() below is for a caller
 * that wants to store or show the identity rather than write to it.
 *
 * NO MEMBERS MEANS NOBODY. The old `profiles WHERE id = orgId` fallback is used only when the
 * service role is not configured or its read failed. When the membership read works and is empty,
 * writing to the person whose id happens to equal the company's could reach somebody who has left.
 * An older company has an owner row like any other, so it resolves through membership, once.
 *
 * LOGS CARRY IDS AND CODES ONLY, never an address.
 */
export type OrgRecipientLookup = {
  recipients: OrgRecipient[]
  /**
   * found       somebody is to be written to.
   * withheld    the company has people with an address, and every one of them opted out or is the
   *             person who acted. A caller must NOT fall back to another address: that would
   *             override an opt-out.
   * unresolved  nobody could be found. A caller holding an address of its own may use it.
   */
  outcome: "found" | "withheld" | "unresolved"
}

export type OrgRecipientOptions = {
  /** The person who acted. They are never told about their own action. */
  excludeUserId?: string | null
  /** The same, for a person known only by address (a guest bid). */
  excludeEmail?: string | null
  /** For tests. Omitted, the service-role client is built from the environment. */
  serviceClient?: RecipientLookupClient | null
}

const NOBODY: OrgRecipientLookup = { recipients: [], outcome: "unresolved" }

/** Built per call, so that importing this file never needs the key. */
function recipientServiceClient(): RecipientLookupClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createServiceClient(url, key, { auth: { persistSession: false } })
}

type RecipientProfileRow = {
  id?: string | null
  email?: string | null
  full_name?: string | null
  company_name?: string | null
  notification_preferences?: { email?: unknown } | null
}

/** One pass with one client. null means a read failed, which is not the same as finding nobody. */
async function readOrgRecipients(
  orgId: string,
  client: RecipientLookupClient,
  via: "service" | "caller",
  options: OrgRecipientOptions
): Promise<OrgRecipientLookup | null> {
  const { data: members, error: memberErr } = await client.from("org_members").select("user_id").eq("org_id", orgId)
  if (memberErr) {
    console.error("[email] org_members lookup failed", { orgId, via, code: memberErr.code })
    if (via === "service") return null
  }

  let userIds = Array.from(
    new Set(
      ((members ?? []) as Array<{ user_id?: string | null }>)
        .map((m) => m.user_id)
        .filter((id): id is string => Boolean(id))
    )
  )
  if (userIds.length === 0) {
    if (via === "service") {
      console.error("[email] the organization has no members, so nobody can be written to", { orgId })
      return NOBODY
    }
    // The caller's own client sees no other company's members. The id is tried as a person's,
    // which is right only for a company created before migration 079.
    userIds = [orgId]
  }

  const { data: profiles, error: profileErr } = await client
    .from("profiles")
    .select("id, email, full_name, company_name, notification_preferences")
    .in("id", userIds)
  if (profileErr) {
    console.error("[email] recipient profiles lookup failed", { orgId, via, code: profileErr.code })
    return null
  }

  const actorEmail = options.excludeEmail?.trim().toLowerCase() || null
  const seen = new Set<string>()
  const recipients: OrgRecipient[] = []
  let withheld = 0
  for (const row of (profiles ?? []) as RecipientProfileRow[]) {
    const email = row.email?.trim()
    if (!row.id || !email) continue
    const key = email.toLowerCase()
    const isActor = (options.excludeUserId && row.id === options.excludeUserId) || key === actorEmail
    // Opted out only on an explicit false. Absent, null and malformed all mean opted in.
    if (isActor || row.notification_preferences?.email === false) {
      withheld += 1
      continue
    }
    // One email per person: two accounts may share an address.
    if (seen.has(key)) continue
    seen.add(key)
    recipients.push({
      user_id: row.id,
      email,
      full_name: row.full_name ?? null,
      company_name: row.company_name ?? null,
    })
  }

  if (recipients.length > 0) return { recipients, outcome: "found" }
  return { recipients, outcome: withheld > 0 ? "withheld" : "unresolved" }
}

/**
 * Everybody at an organization who is to be written to, and why the list is empty when it is.
 * Never throws: a failed lookup must not undo what the user did.
 *
 * `client` is the caller's own client. It is used only when the service role cannot be.
 */
export async function lookupOrgNotificationRecipients(
  orgId: OrgId | null | undefined,
  client: RecipientLookupClient,
  options: OrgRecipientOptions = {}
): Promise<OrgRecipientLookup> {
  if (!orgId) return NOBODY
  try {
    const service = options.serviceClient === undefined ? recipientServiceClient() : options.serviceClient
    if (!service) {
      console.error("[email] SUPABASE_SERVICE_ROLE_KEY is not configured, so another company's members cannot be read", {
        orgId,
      })
    }
    const found =
      (service ? await readOrgRecipients(orgId, service, "service", options) : null) ??
      (await readOrgRecipients(orgId, client, "caller", options)) ??
      NOBODY
    if (found.recipients.length === 0) {
      console.warn("[email] an organization notification has no recipients", { orgId, outcome: found.outcome })
    }
    return found
  } catch (e) {
    console.error("[email] recipient lookup threw", { orgId, code: e instanceof Error ? e.name : "unknown" })
    return NOBODY
  }
}

/** The people only. For a caller that has no other address to fall back to. */
export async function resolveOrgNotificationRecipients(
  orgId: OrgId | null | undefined,
  client: RecipientLookupClient,
  options: OrgRecipientOptions = {}
): Promise<OrgRecipient[]> {
  return (await lookupOrgNotificationRecipients(orgId, client, options)).recipients
}

/**
 * The first person the CALLER can already see at an organization, or null. Not a notification
 * lookup: for a caller that stores or shows the address. It stays inside row level security, so it
 * can never give a company an address it was not already allowed to read.
 */
export async function readOrgContactAsCaller(
  orgId: OrgId | null | undefined,
  client: RecipientLookupClient
): Promise<OrgRecipient | null> {
  if (!orgId) return null
  return (await readOrgRecipients(orgId, client, "caller", {}))?.recipients[0] ?? null
}

/**
 * How a recipient is greeted: the person first. A colleague's own profile can carry the name of another
 * company, so that name is used only when the person has none. Never blank, and never their address.
 */
export function orgRecipientName(recipient: OrgRecipient): string {
  return recipient.full_name?.trim() || recipient.company_name?.trim() || "there"
}

/**
 * One separate email per recipient, so nobody sees a colleague's address. Resolves to how many
 * Resend accepted, and never throws. `cc` goes on the first ACCEPTED email only: the copy is of the
 * event, not of each person told.
 */
export async function sendToOrgRecipients(
  recipients: OrgRecipient[],
  build: (recipientName: string) => { subject: string; html: string; text?: string },
  options: { cc?: string } = {},
  send: typeof sendTransactionalEmail = sendTransactionalEmail
): Promise<number> {
  let accepted = 0
  for (const recipient of recipients) {
    try {
      const sent = await send({
        to: recipient.email,
        ...(options.cc && accepted === 0 ? { cc: options.cc } : {}),
        ...build(orgRecipientName(recipient)),
      })
      if (sent) accepted += 1
    } catch (e) {
      console.error("[email] not sent: building the message threw", { code: e instanceof Error ? e.name : "unknown" })
    }
  }
  if (accepted < recipients.length) {
    console.error("[email] some organization recipients were not emailed", { accepted, of: recipients.length })
  }
  return accepted
}
