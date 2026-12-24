/**
 * What the contact form is told, and how long its two free text fields may be.
 *
 * Success means the message reached Ligament one way or the other: the email carrying it was accepted for
 * delivery, or the row was saved WITH the message and the company name (migration 128). A row saved
 * without them, which is all a database without 128 can hold, would lose what the person typed, so it
 * does not count.
 */
export const CONTACT_NOT_SENT =
  "Your message was not sent. Everything you typed is still in the form. Please try again, or email hello@withligament.com."

/** What a message is about, by the value stored in contact_submissions.interested_product. */
export const CONTACT_TOPICS: Record<string, string> = {
  starter: "Starter",
  professional: "Professional",
  enterprise: "Enterprise",
  not_sure: "Not sure yet",
  demo: "Demo Request",
  help: "Help, from somebody signed in",
}

/** The same limits as the CHECKs in migration 128. */
export const CONTACT_MESSAGE_MAX = 5000
export const CONTACT_COMPANY_MAX = 200

/** The refusal for text over a limit, or null. */
export function contactTooLong(message: string, companyName: string): string | null {
  if (message.length > CONTACT_MESSAGE_MAX) return "Your message is too long. Please keep it to 5,000 characters."
  if (companyName.length > CONTACT_COMPANY_MAX) return "The company name is too long. Please keep it to 200 characters."
  return null
}

export function contactOutcome(
  emailAccepted: boolean,
  savedInFull = false
): { status: number; body: { success: true } | { error: string } } {
  return emailAccepted || savedInFull
    ? { status: 200, body: { success: true } }
    : { status: 502, body: { error: CONTACT_NOT_SENT } }
}
