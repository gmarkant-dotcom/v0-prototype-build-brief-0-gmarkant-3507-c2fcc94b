/**
 * The contact form's answer. Sends nothing. Run with: npx -y tsx lib/contact-outcome.test.ts
 */
import assert from "node:assert/strict"
import { NextRequest } from "next/server"
import { POST } from "../app/api/contact/route"
import { CONTACT_NOT_SENT, contactOutcome } from "./contact-outcome"

assert.deepEqual(contactOutcome(true), { status: 200, body: { success: true } })
assert.deepEqual(contactOutcome(false), { status: 502, body: { error: CONTACT_NOT_SENT } })

async function main() {
  // With no database and no email service configured, everything fails and the route must say so.
  delete process.env.RESEND_API_KEY
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
  const post = (body: unknown) =>
    POST(new NextRequest("http://localhost/api/contact", { method: "POST", body: JSON.stringify(body) }))

  const failed = await post({ fullName: "Test Person", workEmail: "person@example.com", message: "Hello" })
  assert.equal(failed.status, 502)
  assert.deepEqual(await failed.json(), { error: CONTACT_NOT_SENT })

  assert.equal((await post({ fullName: "Test Person" })).status, 400)
  console.log("contact-outcome: all passed")
}
void main()
