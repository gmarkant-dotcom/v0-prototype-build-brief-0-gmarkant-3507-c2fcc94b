import { AGENCY_PAUSED, LIGAMENT_CONTACT_EMAIL } from "@/lib/agency-review"
import type { PlanLimits, PlanTier } from "@/lib/plan-limits"
import { buildBrandedEmailHtml, buildBrandedEmailText, siteBaseUrl } from "@/lib/email"

type Mail = { subject: string; html: string; text: string }

const mail = (subject: string, parts: Parameters<typeof buildBrandedEmailText>[0]): Mail => ({
  subject,
  html: buildBrandedEmailHtml(parts),
  text: buildBrandedEmailText(parts),
})

/** Access was given. Says what to do first. */
export function buildAgencyAccessEmail(opts: { recipientName: string; company: string; plan: PlanTier; limits: PlanLimits }): Mail {
  const planName = opts.plan.charAt(0).toUpperCase() + opts.plan.slice(1)
  const { projectsLimit, analysesLimit } = opts.limits
  const limits = Number.isFinite(projectsLimit) ? `: up to ${projectsLimit} active projects at a time and ${analysesLimit} AI analyses a month` : ""
  return mail(`${opts.company} can start on Ligament`, {
    title: "You can start",
    recipientName: opts.recipientName,
    body: [
      `${opts.company} now has access to Ligament, on the ${planName} plan${limits}.`,
      "Start with one real job:\n1. Add the client and the project.\n2. Set the budget.\n3. Write the request for proposal and send it to two or three vendors. They do not need an account to answer.",
      `Questions, or something that does not work? Write to ${LIGAMENT_CONTACT_EMAIL} and a person will answer.`,
    ].join("\n\n"),
    ctaText: "Open your dashboard",
    ctaUrl: `${siteBaseUrl()}/agency/dashboard`,
  })
}

/** Access was taken away. Says that nothing is lost and who to write to. */
export function buildAgencyPausedEmail(opts: { recipientName: string; company: string }): Mail {
  return mail(`Access to Ligament is paused for ${opts.company}`, {
    title: AGENCY_PAUSED.title,
    recipientName: opts.recipientName,
    body: `${AGENCY_PAUSED.what}\n\nThis applies to everyone at ${opts.company}. If you did not expect it, or want to start again, write to us and we will sort it out.`,
    ctaText: "Write to us",
    ctaUrl: `mailto:${LIGAMENT_CONTACT_EMAIL}?subject=${encodeURIComponent(`Access for ${opts.company}`)}`,
  })
}

/** To the administrators, for every new account. Only an agency waits for them, so only an agency has the button. */
export function buildSignUpNoticeEmail(opts: {
  isAgency: boolean
  company: string | null
  person: string | null
  email: string
  website: string | null
  signedUpAt: string | null
  approveUrl: string | null
}): Mail {
  const who = opts.company || opts.person || opts.email
  const facts = [
    `Type: ${opts.isAgency ? "Agency" : "Vendor"}`,
    `Company: ${opts.company || "not given"}`,
    `Person: ${opts.person || "not given"}`,
    `Email: ${opts.email}`,
    `Website: ${opts.website || "not given"}`,
    `Signed up: ${opts.signedUpAt || "not known"}`,
  ].join("\n")
  if (!opts.isAgency) {
    return mail(`New vendor on Ligament: ${who}`, {
      title: "A vendor signed up",
      recipientName: "Ligament team",
      body: `${facts}\n\nThere is nothing to do. Vendors can start at once.`,
    })
  }
  return mail(`New agency waiting for approval: ${who}`, {
    title: "An agency is waiting",
    recipientName: "Ligament team",
    body: `${facts}\n\nThey cannot use Ligament until you approve them, and were told to expect an answer within one business day. The button works for 24 hours. After that, use the administrator page: ${siteBaseUrl()}/admin/users`,
    ctaText: "Review and approve",
    ctaUrl: opts.approveUrl ?? `${siteBaseUrl()}/admin/users`,
  })
}
