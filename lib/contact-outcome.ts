/**
 * What the contact form is told.
 *
 * Success means one thing: the email carrying the whole message was accepted for delivery. The saved
 * row is a record, not a delivery: contact_submissions has no column for the message or the company
 * name, so a row alone would lose what the person typed.
 */
export const CONTACT_NOT_SENT =
  "Your message was not sent. Everything you typed is still in the form. Please try again, or email support@withligament.com."

export function contactOutcome(emailAccepted: boolean): { status: number; body: { success: true } | { error: string } } {
  return emailAccepted ? { status: 200, body: { success: true } } : { status: 502, body: { error: CONTACT_NOT_SENT } }
}
