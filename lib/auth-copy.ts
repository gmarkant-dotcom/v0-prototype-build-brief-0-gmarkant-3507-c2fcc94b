/**
 * What the pages around signing in say when the authentication service refuses. Its own messages are
 * written for programmers, so none of them is shown. Pure.
 */
export type AuthFailure = { code?: string | null; message?: string | null; status?: number | null } | null | undefined

const is = (error: AuthFailure, code: string, text: RegExp) => error?.code === code || text.test(error?.message ?? "")

const TOO_MANY = "There were too many tries in a short time. Please wait a minute and try again."
const OFFLINE = "We could not reach Ligament. Please check your connection and try again. Nothing was changed."

function common(error: AuthFailure): string | null {
  if (error?.status === 429 || is(error, "over_request_rate_limit", /rate limit|security purposes/i) || error?.code === "over_email_send_rate_limit") return TOO_MANY
  if (error?.status === 0 || /failed to fetch|network|load failed|fetch/i.test(error?.message ?? "")) return OFFLINE
  return null
}

/** Signed up and never opened the confirmation email. */
export function isUnconfirmed(error: AuthFailure): boolean {
  return is(error, "email_not_confirmed", /email not confirmed/i)
}

export function signInMessage(error: AuthFailure): string {
  if (is(error, "invalid_credentials", /invalid login credentials/i))
    return "That email address and password do not match. Check both, or use “Forgot password?” to choose a new password."
  if (isUnconfirmed(error)) return "Your email address is not confirmed yet. Open the confirmation email we sent you and use the link in it."
  return common(error) ?? "We could not sign you in. Nothing was changed. Please try again."
}

export type SignUpField = "email" | "password" | "form"

/** What to say when an account could not be made, and beside which field. */
export function signUpProblem(error: AuthFailure): { field: SignUpField; text: string } {
  if (is(error, "user_already_exists", /already registered|already exists/i) || error?.code === "email_exists") return { field: "email", text: ALREADY_HAS_ACCOUNT }
  if (is(error, "email_address_invalid", /email.*invalid|invalid.*email|unable to validate email/i))
    return { field: "email", text: "This email address does not look right. Check it for a typing mistake." }
  if (is(error, "weak_password", /password should|weak password/i)) return { field: "password", text: "This password is too easy to guess. Choose a longer one, with letters and numbers." }
  return { field: "form", text: common(error) ?? "Your account was not created. What you typed is still here. Please try again." }
}

export const ALREADY_HAS_ACCOUNT = "This address already has an account."

/**
 * Null when the page should say that the email is on its way. A refusal that only a real, unconfirmed
 * address can get (asked twice within a minute) is not told apart, so the answer never shows who has an account.
 */
export function resendMessage(error: AuthFailure): string | null {
  if (!error) return null
  return common(error) === OFFLINE ? OFFLINE.replace("Nothing was changed.", "The email was not sent.") : null
}

export function newPasswordMessage(error: AuthFailure): string {
  if (is(error, "same_password", /different from the old/i)) return "This is already your password. Choose a new one, or go back and sign in with it."
  if (is(error, "weak_password", /weak|at least|should contain/i)) return "This password is too easy to guess. Choose a longer one, with letters and numbers."
  if (is(error, "insufficient_aal", /aal2/i))
    return "Your account uses two-step sign-in, so a new password also needs the code from your authenticator app. If you no longer have it, write to us from the contact page."
  if (is(error, "session_not_found", /session missing|session_not_found|jwt expired/i)) return "This page has been open too long. Ask for a new link and try again. Your old password still works."
  return common(error) ?? "Your password was not changed. Please try again."
}

export function codeMessage(error: AuthFailure): string {
  if (is(error, "mfa_verification_failed", /invalid totp|invalid.*code/i)) return "That code is not right. Codes change every 30 seconds, so type the one your app shows now."
  return common(error) ?? "We could not check the code. Please try again."
}

export function sendLinkMessage(error: AuthFailure): string {
  return common(error) ?? "The email was not sent. Please try again in a moment."
}
