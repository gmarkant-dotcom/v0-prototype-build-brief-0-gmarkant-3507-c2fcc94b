/**
 * Plain assertion test for the scenario tool's target gate - no test framework, run with:
 *   npx -y tsx scripts/scenario/safety.test.ts
 *
 * Proves: production is refused by ref, by key claim and by domain; only the staging allow-list
 * is admitted; and preflight() refuses BEFORE any network call (fetch is replaced with a spy that
 * records every call, and must record none).
 */
import assert from "node:assert/strict"
import { assertScenarioEnvPath, configFromValues, parseEnvText } from "./config"
import { preflight } from "./runner"
import { blobStoreIdFromToken, checkBlobStore, checkTarget, isProductionHost, jwtRefClaim, oldKindRefusal, supabaseRefFromUrl, type TargetInput } from "./safety"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

const PROD = "jtoyptxaqjcwquuhdewr"
const STAGING = "abcdefghijklmnopqrst"
const OTHER = "zyxwvutsrqponmlkjihg"

function fakeJwt(claims: Record<string, unknown>): string {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url")
  return `${b({ alg: "HS256", typ: "JWT" })}.${b(claims)}.signature`
}

const good: TargetInput = {
  target: "staging",
  supabaseUrl: `https://${STAGING}.supabase.co`,
  anonKey: fakeJwt({ ref: STAGING, role: "anon" }),
  serviceRoleKey: fakeJwt({ ref: STAGING, role: "service_role" }),
  stagingRefs: [STAGING],
  appBaseUrl: "http://localhost:3100",
}

// Parsing.
check("ref from url", supabaseRefFromUrl(`https://${STAGING}.supabase.co`), STAGING)
check("ref from url with path", supabaseRefFromUrl(`https://${STAGING}.supabase.co/rest/v1`), STAGING)
check("http refused", supabaseRefFromUrl(`http://${STAGING}.supabase.co`), null)
check("custom domain refused", supabaseRefFromUrl("https://db.example.com"), null)
check("lookalike refused", supabaseRefFromUrl(`https://${STAGING}.supabase.co.evil.test`), null)
check("jwt claim", jwtRefClaim(fakeJwt({ ref: PROD })), PROD)
check("non-jwt key", jwtRefClaim("sb_secret_abc"), null)
check("prod host", isProductionHost("www.withligament.com"), true)
check("prod apex", isProductionHost("withligament.com"), true)
check("prod demo", isProductionHost("demo.withligament.com"), true)
check("local host", isProductionHost("localhost"), false)

// The gate.
check("staging admitted", checkTarget(good).ok, true)
const refused = (over: Partial<TargetInput>) => checkTarget({ ...good, ...over }).ok
check("target missing", refused({ target: undefined }), false)
check("target production", refused({ target: "production" }), false)
check("target Staging (case)", refused({ target: "Staging" }), false)
check("production url", refused({ supabaseUrl: `https://${PROD}.supabase.co`, stagingRefs: [STAGING] }), false)
check("production url even if allow-listed", refused({ supabaseUrl: `https://${PROD}.supabase.co`, stagingRefs: [PROD] }), false)
check("allow-list containing production", refused({ stagingRefs: [STAGING, PROD] }), false)
check("ref not allow-listed", refused({ supabaseUrl: `https://${OTHER}.supabase.co`, anonKey: fakeJwt({ ref: OTHER }), serviceRoleKey: fakeJwt({ ref: OTHER }) }), false)
check("empty allow-list", refused({ stagingRefs: [] }), false)
check("production service key with staging url", refused({ serviceRoleKey: fakeJwt({ ref: PROD, role: "service_role" }) }), false)
check("production anon key with staging url", refused({ anonKey: fakeJwt({ ref: PROD }) }), false)
check("other project's key", refused({ serviceRoleKey: fakeJwt({ ref: OTHER }) }), false)
check("missing service key", refused({ serviceRoleKey: undefined }), false)
check("production app url", refused({ appBaseUrl: "https://www.withligament.com" }), false)
check("production app subdomain", refused({ appBaseUrl: "https://demo.withligament.com" }), false)
check("app url missing", refused({ appBaseUrl: undefined }), false)
const noClaim = checkTarget({ ...good, anonKey: "sb_publishable_x", serviceRoleKey: "sb_secret_y" })
check("keys without a claim pass on the url, with a note", noClaim.ok && noClaim.notes.length, 2)
const many = checkTarget({ ...good, target: "prod", supabaseUrl: `https://${PROD}.supabase.co`, appBaseUrl: "https://withligament.com" })
check("every reason reported", !many.ok && many.reasons.length >= 3, true)

// Blob store pinning.
check("blob store id", blobStoreIdFromToken("vercel_blob_rw_AbC123_secret"), "AbC123")
check("blob no token is fine", checkBlobStore(undefined, undefined), null)
check("blob unpinned refused", typeof checkBlobStore("vercel_blob_rw_AbC123_secret", undefined), "string")
check("blob wrong store refused", typeof checkBlobStore("vercel_blob_rw_AbC123_secret", "Other1"), "string")
check("blob pinned store admitted", checkBlobStore("vercel_blob_rw_AbC123_secret", "abc123"), null)

// The env file rule: .env.scenario only.
const throwsFor = (name: string) => {
  try {
    assertScenarioEnvPath(name)
    return false
  } catch {
    return true
  }
}
check(".env.scenario allowed", throwsFor(".env.scenario"), false)
check(".env.local refused", throwsFor(".env.local"), true)
check(".env refused", throwsFor(".env"), true)
check(".env.production refused", throwsFor(".env.production"), true)
check(".env.scenario.local refused", throwsFor(".env.scenario.local"), true)
check("env parse", parseEnvText("# c\nA=1\nB = \"two\"\n\nC='3'"), { A: "1", B: "two", C: "3" })

// preflight refuses before any network call. fetch is replaced with a recording spy.
const calls: string[] = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: unknown) => {
  calls.push(String(input))
  throw new Error("network used in a test")
}) as typeof fetch
const base = {
  SCENARIO_TARGET: "staging",
  SCENARIO_SUPABASE_URL: `https://${PROD}.supabase.co`,
  SCENARIO_SUPABASE_ANON_KEY: fakeJwt({ ref: PROD }),
  SCENARIO_SUPABASE_SERVICE_ROLE_KEY: fakeJwt({ ref: PROD }),
  SCENARIO_STAGING_REFS: STAGING,
  SCENARIO_APP_URL: "http://localhost:3100",
  SCENARIO_TEST_EMAIL_BASE: "qa@example.com",
  SCENARIO_EMAIL_ALLOW: "qa+*@example.com",
}
const preflightThrows = (values: Record<string, string>, opts?: { forClean?: boolean }) => {
  try {
    preflight(configFromValues(values), opts)
    return null
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}
check("a company of the new kind may be in the stranger scenario", oldKindRefusal("x", "person-1", "company-1"), null)
check("a company with its founder's id may not", oldKindRefusal("x", "same", "same")?.includes("refuses to run"), true)
check("a person with no company may not", oldKindRefusal("x", "person-1", "")?.includes("refuses to run"), true)

const prodMsg = preflightThrows(base)
check("preflight refuses production", typeof prodMsg === "string" && prodMsg.includes("PRODUCTION"), true)
const cleanMsg = preflightThrows(base, { forClean: true })
check("clean preflight refuses production", typeof cleanMsg === "string" && cleanMsg.includes("PRODUCTION"), true)
const stagingNoAllow = preflightThrows({
  ...base,
  SCENARIO_SUPABASE_URL: `https://${STAGING}.supabase.co`,
  SCENARIO_SUPABASE_ANON_KEY: fakeJwt({ ref: STAGING }),
  SCENARIO_SUPABASE_SERVICE_ROLE_KEY: fakeJwt({ ref: STAGING }),
  SCENARIO_EMAIL_ALLOW: "someone@else.com",
})
check("preflight refuses test addresses off the allow-list", typeof stagingNoAllow === "string" && stagingNoAllow.includes("SCENARIO_EMAIL_ALLOW"), true)
const remote = preflightThrows({
  ...base,
  SCENARIO_SUPABASE_URL: `https://${STAGING}.supabase.co`,
  SCENARIO_SUPABASE_ANON_KEY: fakeJwt({ ref: STAGING }),
  SCENARIO_SUPABASE_SERVICE_ROLE_KEY: fakeJwt({ ref: STAGING }),
  SCENARIO_APP_URL: "https://scenario-preview.example.vercel.app",
})
check("preflight refuses a remote app with email not confirmed off", typeof remote === "string" && remote.includes("SCENARIO_REMOTE_EMAIL_DISABLED"), true)
check("no network call was made", calls, [])
globalThis.fetch = realFetch

console.log(`scenario safety: ${passed} assertions passed`)
