/**
 * The contact form's answer. Sends nothing. Run with: npx -y tsx lib/contact-outcome.test.ts
 */
import assert from "node:assert/strict"
import { NextRequest } from "next/server"
import { POST } from "../app/api/contact/route"
import { CONTACT_NOT_SENT, contactOutcome, contactTooLong } from "./contact-outcome"

assert.deepEqual(contactOutcome(true), { status: 200, body: { success: true } })
assert.deepEqual(contactOutcome(false), { status: 502, body: { error: CONTACT_NOT_SENT } })

assert.deepEqual(contactOutcome(false, true), { status: 200, body: { success: true } }, "saved with the message: received")
assert.equal(contactTooLong("x".repeat(5000), "y".repeat(200)), null)
assert.match(contactTooLong("x".repeat(5001), "") ?? "", /5,000/)
assert.match(contactTooLong("", "y".repeat(201)) ?? "", /200/)

/** Answers the database calls in memory. Nothing leaves this process. */
async function withDatabase<T>(answer: (row: Record<string, unknown>) => { status: number; code?: string }, run: () => Promise<T>) {
  const realFetch = globalThis.fetch
  const rows: Record<string, unknown>[] = []
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid"
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test"
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    assert.match(String(url), /^http:\/\/database\.invalid\/rest\/v1\/contact_submissions/)
    const row = JSON.parse(String(init?.body)) as Record<string, unknown>
    rows.push(row)
    const { status, code } = answer(row)
    return new Response(code ? JSON.stringify({ code, message: code }) : null, { status })
  }) as typeof fetch
  try {
    return { result: await run(), rows }
  } finally {
    globalThis.fetch = realFetch
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
  }
}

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
  assert.equal((await post({ fullName: "T", workEmail: "p@example.com", message: "x".repeat(5001) })).status, 400)

  const typed = { fullName: "Test Person", workEmail: "person@example.com", companyName: " Example Co ", message: " Hello " }
  // With 128: the row holds everything, so the person is told it was received although no email went out.
  const after = await withDatabase(() => ({ status: 201 }), () => post(typed))
  assert.equal(after.result.status, 200)
  assert.equal(after.rows.length, 1)
  assert.deepEqual([after.rows[0].message, after.rows[0].company_name], ["Hello", "Example Co"])
  for (const required of ["name", "title", "email", "company_type", "company_size", "interested_product"]) {
    assert.ok(after.rows[0][required], `${required} is NOT NULL in the database and must be filled`)
  }

  // Without 128: the old row is still saved, and it does not hold the message, so this is not a success.
  const before = await withDatabase((row) => ("message" in row ? { status: 400, code: "PGRST204" } : { status: 201 }), () => post(typed))
  assert.equal(before.result.status, 502)
  assert.equal(before.rows.length, 2)
  assert.equal("company_name" in before.rows[1], false)
  console.log("contact-outcome: all passed")
}
void main()
