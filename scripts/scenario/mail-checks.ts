/**
 * What the emails themselves look like. The first check writes as a colleague whose own profile names
 * another company. The second reads every email this run has caused so far, so it belongs at the end.
 */
import type { Check, Ctx } from "./scenario"
import { fail, notRun, pass } from "./checks"

const NO_CAPTURE = "email capture is only available against the local scenario server (pnpm scenario:serve)"
const OTHER_COMPANY = "Tin Kettle Pictures (test)"
const AGENCY_A = "Harbor Pine Creative (test)"

/** Everything wrong with one email, for the person who opens it. */
export function mailProblems(mail: { subject: string | null; html?: string | null; text?: string | null; reply_to?: unknown }): string[] {
  const problems: string[] = []
  const subject = mail.subject ?? ""
  const html = mail.html ?? ""
  const text = mail.text ?? ""
  if (!subject.trim()) problems.push("no subject")
  if (!text.trim()) problems.push("no plain text")
  if (/<[a-z/]|&(amp|lt|gt|quot|#39);/i.test(text)) problems.push("code in the plain text")
  if (![mail.reply_to].flat().some((a) => /@/.test(String(a ?? "")))) problems.push("no reply address")
  if (/\u2014/.test(subject + html)) problems.push("an em dash")
  if (/\bundefined\b|\bnull\b|\[object|\bNaN\b|Invalid Date/.test(subject + text)) problems.push("a raw value")
  if (/^Hi [^\n]*@/m.test(text)) problems.push("it greets an address")
  if (/\b(MSA|SOW|COI|broadcast|magic link|org(anization)? id|pending_nda)\b/i.test(subject + "\n" + text)) problems.push("an internal word")
  const button = /<a href="([^"]+)" style="display:inline-block/.exec(html)?.[1]
  // A button opens a page by its full address, or starts an email to us.
  if (button && !/^(https?:\/\/|mailto:[^\s?]+@)/.test(button)) problems.push("a button without a full address")
  if (button && !text.includes(button.replace(/&amp;/g, "&"))) problems.push("the button's address is missing from the plain text")
  return problems
}

const colleagueWritesForTheCompany: Check = {
  id: "mail.colleague",
  says: "When a colleague acts, the email names the company, not the company on the colleague's own profile",
  check: async (c: Ctx) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const person = c.actors.agencyMember
    const setCompany = (company_name: string) => person.db.from("profiles").update({ company_name }).eq("id", person.userId)
    const saved = await setCompany(OTHER_COMPANY)
    if (saved.error) return fail(`the colleague could not save a profile (${saved.error.code})`)
    try {
      const vendor = await c.addVendor("mail-colleague", "Kit Loren", "Loren Props (test)")
      const sent = await c.attempt("agencyMember", "POST", "/api/partnerships", { partnerEmail: vendor.email })
      if (!sent.ok) return fail(`the invitation answered ${sent.status}: ${sent.json?.error ?? ""}`)
      const mail = (c.emails() ?? []).filter((e) => e.recipients.some((r) => r.address === vendor.email)).at(-1)
      if (!mail) return fail("nothing was sent")
      const words = `${mail.subject} ${mail.html}`
      if (words.includes(OTHER_COMPANY)) return fail("the email names the company on the colleague's own profile")
      return words.includes(AGENCY_A) ? pass() : fail("the email does not name the agency")
    } finally {
      await setCompany(AGENCY_A)
    }
  },
}

const everyEmailReads: Check = {
  id: "mail.every-email",
  says: "Every email so far has a subject, plain text, a reply address, a full link and no internal words",
  check: async (c: Ctx) => {
    const mails = c.emails()
    if (!mails) return notRun(NO_CAPTURE)
    const problems = new Set<string>()
    for (const mail of mails) for (const p of mailProblems(mail)) problems.add(`"${(mail.subject ?? "").replaceAll(c.runId, "")}": ${p}`)
    return problems.size ? fail([...problems].slice(0, 12).join("; ")) : pass(`${mails.length} emails`)
  },
}

export const MAIL_CHECKS: Check[] = [colleagueWritesForTheCompany, everyEmailReads]
