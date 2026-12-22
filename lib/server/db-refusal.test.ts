/**
 * Plain assertion test for lib/server/db-refusal.ts - no test framework, run with:
 *   npx -y tsx lib/server/db-refusal.test.ts
 */
import assert from "node:assert/strict"
import { DB_REFUSAL_CONFLICT, DB_REFUSAL_FORBIDDEN, dbRefusal, dbRefusalResponse } from "./db-refusal"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

// What PostgREST hands back, with the text a response must never carry.
const pg = (code: string) => ({
  code,
  message: 'new row violates row-level security policy for table "project_documents"',
  details: "Failing row contains (secret-value)",
  hint: "policy project_documents_insert",
})
const SECRET = /project_documents|secret-value|policy|row-level/

check("42501 is 403", dbRefusal(pg("42501")), { status: 403, error: DB_REFUSAL_FORBIDDEN })
check("P0001 is 403", dbRefusal(pg("P0001")), { status: 403, error: DB_REFUSAL_FORBIDDEN })
check("23514 is 409", dbRefusal(pg("23514")), { status: 409, error: DB_REFUSAL_CONFLICT })
check("23505 is 409", dbRefusal(pg("23505")), { status: 409, error: DB_REFUSAL_CONFLICT })

check("other code is not a refusal", dbRefusal(pg("23503")), null)
check("PGRST116 is not a refusal", dbRefusal(pg("PGRST116")), null)
check("42703 is not a refusal", dbRefusal(pg("42703")), null)
check("null is not a refusal", dbRefusal(null), null)
check("undefined is not a refusal", dbRefusal(undefined), null)
check("plain Error is not a refusal", dbRefusal(new Error("42501")), null)
check("numeric code is not a refusal", dbRefusal({ code: 42501 }), null)
check("string is not a refusal", dbRefusal("42501"), null)

check("forbidden wording override", dbRefusal(pg("42501"), { forbidden: "Only the lead agency can change this." })?.error, "Only the lead agency can change this.")
check("conflict wording override", dbRefusal(pg("23505"), { conflict: "This already exists." })?.error, "This already exists.")
check("forbidden override does not touch conflict", dbRefusal(pg("23505"), { forbidden: "x" })?.error, DB_REFUSAL_CONFLICT)
check("empty override falls back", dbRefusal(pg("42501"), { forbidden: "" })?.error, DB_REFUSAL_FORBIDDEN)

// A thrown PostgrestError keeps its code.
{
  let caught: unknown
  try {
    throw pg("P0001")
  } catch (e) {
    caught = e
  }
  check("thrown error mapped", dbRefusal(caught)?.status, 403)
}

// Copy rules: no em dash, and the database text never reaches the message.
for (const code of ["42501", "P0001", "23514", "23505"]) {
  const r = dbRefusal(pg(code))
  check(`${code} message has no db text`, SECRET.test(r?.error ?? ""), false)
  check(`${code} message has no em dash`, (r?.error ?? "").includes("—"), false)
}

async function responses() {
  const res = dbRefusalResponse(pg("42501"), {}, { headers: { "Cache-Control": "no-store" } })
  check("response status 403", res?.status, 403)
  check("response header kept", res?.headers.get("Cache-Control"), "no-store")
  const body = await res!.json()
  check("response body is only the safe message", body, { error: DB_REFUSAL_FORBIDDEN })
  check("response body has no db text", SECRET.test(JSON.stringify(body)), false)
  const conflict = dbRefusalResponse(pg("23514"))
  check("response status 409", conflict?.status, 409)
  check("non-refusal response is null", dbRefusalResponse(pg("XX000")), null)
}

responses().then(() => console.log(`db-refusal: ${passed} passed`))
