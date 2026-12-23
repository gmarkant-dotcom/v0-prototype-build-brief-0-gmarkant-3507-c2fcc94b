/** Run: npx -y tsx lib/auth-copy.test.ts */
import assert from "node:assert/strict"
import { ALREADY_HAS_ACCOUNT, isUnconfirmed, resendMessage, signInMessage, signUpProblem } from "./auth-copy"

// Beside the field it is about, and never the service's own words.
assert.deepEqual(signUpProblem({ code: "user_already_exists", message: "User already registered" }), { field: "email", text: ALREADY_HAS_ACCOUNT })
assert.equal(signUpProblem({ code: "weak_password", message: "Password should contain..." }).field, "password")
assert.equal(signUpProblem({ code: "email_address_invalid", message: "Email address is invalid" }).field, "email")
const unknown = signUpProblem({ code: "unexpected_failure", message: "Database error saving new user", status: 500 })
assert.equal(unknown.field, "form")
assert.doesNotMatch(unknown.text, /database/i)
assert.match(unknown.text, /was not created/)
assert.match(signUpProblem({ status: 429, message: "email rate limit exceeded" }).text, /wait a minute/)

// Sending again never shows whether the address has an account.
for (const refusal of [
  null,
  { status: 429, code: "over_email_send_rate_limit", message: "For security purposes, you can only request this after 12 seconds" },
  { status: 400, message: "User already confirmed" },
  { status: 404, code: "user_not_found", message: "User not found" },
]) {
  assert.equal(resendMessage(refusal), null)
}
assert.match(resendMessage({ status: 0, message: "Failed to fetch" }) ?? "", /The email was not sent/)

assert.equal(isUnconfirmed({ code: "email_not_confirmed", message: "" }), true)
assert.match(signInMessage({ code: "invalid_credentials", message: "" }), /do not match/)
console.log("auth-copy: all passed")
