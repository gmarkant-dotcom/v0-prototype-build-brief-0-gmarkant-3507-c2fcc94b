/**
 * Plain assertion test for lib/server/storage-ownership.ts - no test framework, run with:
 *   npx -y tsx lib/server/storage-ownership.test.ts
 */
import assert from "node:assert/strict"

// The store id is the fourth `_` field of the token, as ourBlobStoreAccess reads it.
process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_teststore123_secret"

import {
  blobWithinScope,
  onboardingDocumentLegacyUploader,
  onboardingDocumentOrgScoped,
  parseOurBlobUrl,
  parseStoredBlobRef,
  projectDocumentPrefix,
  proveProjectDocumentFile,
  scopePrefix,
} from "./storage-ownership"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

const HOST = "https://teststore123.private.blob.vercel-storage.com"
const PUBLIC_HOST = "https://teststore123.public.blob.vercel-storage.com"
const ORG_A = "11111111-1111-4111-8111-111111111111"
const ORG_B = "22222222-2222-4222-8222-222222222222"
const PROJECT = "33333333-3333-4333-8333-333333333333"
const OTHER_PROJECT = "44444444-4444-4444-8444-444444444444"
const ASSIGN = "55555555-5555-4555-8555-555555555555"
const OTHER_ASSIGN = "66666666-6666-4666-8666-666666666666"
const USER = "77777777-7777-4777-8777-777777777777"

const prefixA = scopePrefix("agency-library", "org", ORG_A)
const ownUrl = `${HOST}/agency-library/org/${ORG_A}/${USER}/1700000000000-brief.pdf`
const otherUrl = `${HOST}/agency-library/org/${ORG_B}/${USER}/1700000000000-brief.pdf`
const ok = (v: unknown) => v !== null

// --- own prefix allowed --------------------------------------------------------------------------
check("own org prefix allowed", ok(blobWithinScope(ownUrl, { prefixes: [prefixA] })), true)
check("own prefix target is canonical url", blobWithinScope(ownUrl, { prefixes: [prefixA] })?.target, ownUrl)
check("own prefix via", blobWithinScope(ownUrl, { prefixes: [prefixA] })?.via, "prefix")
check("public store host also ours", ok(blobWithinScope(`${PUBLIC_HOST}/agency-library/org/${ORG_A}/${USER}/f.pdf`, { prefixes: [prefixA] })), true)
check("encoded name decodes for compare", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}/${USER}/1-my%20brief.pdf`, { prefixes: [prefixA] })?.pathname, `agency-library/org/${ORG_A}/${USER}/1-my brief.pdf`)

// --- other org refused ---------------------------------------------------------------------------
check("other org refused", blobWithinScope(otherUrl, { prefixes: [prefixA] }), null)
check("prefix itself is not a file", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}`, { prefixes: [prefixA] }), null)
check("prefix needs a segment boundary", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}x/${USER}/f.pdf`, { prefixes: [prefixA] }), null)
check("null prefix ignored, nothing allowed", blobWithinScope(ownUrl, { prefixes: [null] }), null)
check("scopePrefix refuses a slash in an id", scopePrefix("projects", `${PROJECT}/../x`), null)
check("scopePrefix refuses empty", scopePrefix("projects", ""), null)

// --- traversal refused ---------------------------------------------------------------------------
check("dot-dot refused", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}/../${ORG_B}/${USER}/f.pdf`, { prefixes: [prefixA] }), null)
check("dot-dot that resolves inside refused", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}/x/../${USER}/f.pdf`, { prefixes: [prefixA] }), null)
check("encoded dot-dot refused", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}/%2e%2e/${ORG_B}/f.pdf`, { prefixes: [prefixA] }), null)
check("mixed encoded dot-dot refused", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}/.%2E/f.pdf`, { prefixes: [prefixA] }), null)
check("single dot refused", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}/./${USER}/f.pdf`, { prefixes: [prefixA] }), null)
check("encoded slash refused", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}/${USER}%2F..%2F..%2Fx/f.pdf`, { prefixes: [prefixA] }), null)
check("encoded backslash refused", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}/${USER}/a%5Cb.pdf`, { prefixes: [prefixA] }), null)
check("double slash refused", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}//${USER}/f.pdf`, { prefixes: [prefixA] }), null)
check("encoded # and ? in a name allowed", blobWithinScope(`${HOST}/agency-library/org/${ORG_A}/${USER}/1-Brief%20%232%3F.pdf`, { prefixes: [prefixA] })?.target, `${HOST}/agency-library/org/${ORG_A}/${USER}/1-Brief%20%232%3F.pdf`)
check("pathname with # refused", parseStoredBlobRef(`projects/${PROJECT}/shared/1_a#b.pdf`, "pathname"), null)
check("pathname with ? refused", parseStoredBlobRef(`projects/${PROJECT}/shared/1_a?b.pdf`, "pathname"), null)
check("query refused",blobWithinScope(`${ownUrl}?download=1`, { prefixes: [prefixA] }), null)
check("fragment refused", blobWithinScope(`${ownUrl}#x`, { prefixes: [prefixA] }), null)
check("pathname traversal refused", parseStoredBlobRef(`projects/${PROJECT}/shared/../../partner-documents/x`, "pathname"), null)
check("pathname percent refused", parseStoredBlobRef(`projects/${PROJECT}/shared/%2e%2e/x`, "pathname"), null)
check("pathname leading slash refused", parseStoredBlobRef(`/projects/${PROJECT}/shared/x`, "pathname"), null)

// --- other host refused --------------------------------------------------------------------------
check("other store refused", blobWithinScope(`https://attacker999.private.blob.vercel-storage.com/agency-library/org/${ORG_A}/${USER}/f.pdf`, { prefixes: [prefixA] }), null)
check("lookalike host refused", blobWithinScope(`https://teststore123.private.blob.vercel-storage.com.evil.example/agency-library/org/${ORG_A}/${USER}/f.pdf`, { prefixes: [prefixA] }), null)
check("http refused", blobWithinScope(ownUrl.replace("https:", "http:"), { prefixes: [prefixA] }), null)
check("credentials refused", blobWithinScope(ownUrl.replace("https://", "https://u:p@"), { prefixes: [prefixA] }), null)
check("port refused", blobWithinScope(ownUrl.replace(".com/", ".com:8443/"), { prefixes: [prefixA] }), null)
check("non-string refused", blobWithinScope(42, { prefixes: [prefixA] }), null)
check("url in a pathname column refused", parseStoredBlobRef(ownUrl, "pathname"), null)
check("pathname in a url column refused", parseStoredBlobRef(`agency-library/org/${ORG_A}/${USER}/f.pdf`, "url"), null)
check("parseOurBlobUrl other host", parseOurBlobUrl("https://example.com/projects/x/y"), null)
{
  const saved = process.env.BLOB_READ_WRITE_TOKEN
  delete process.env.BLOB_READ_WRITE_TOKEN
  check("no token, no store: fails closed", blobWithinScope(ownUrl, { prefixes: [prefixA] }), null)
  process.env.BLOB_READ_WRITE_TOKEN = saved
}

// --- legacy exact match allowed, legacy mismatch refused -----------------------------------------
const legacyPath = `onboarding-project/${USER}/1700000000000-deck.pdf`
const legacyUrl = `${HOST}/${legacyPath}`
check("legacy exact match allowed", blobWithinScope(legacyUrl, { prefixes: [prefixA], grandfatheredPathname: legacyPath })?.via, "grandfathered")
check("legacy mismatch refused", blobWithinScope(`${HOST}/onboarding-project/${USER}/1700000000001-other.pdf`, { prefixes: [prefixA], grandfatheredPathname: legacyPath }), null)
check("legacy prefix-of refused", blobWithinScope(`${HOST}/onboarding-project/${USER}/1700000000000-deck.pdf.exe`, { prefixes: [prefixA], grandfatheredPathname: legacyPath }), null)
check("legacy empty never matches", blobWithinScope(legacyUrl, { prefixes: [prefixA], grandfatheredPathname: "" }), null)
check("legacy on another host refused", blobWithinScope(`https://attacker999.private.blob.vercel-storage.com/${legacyPath}`, { prefixes: [], grandfatheredPathname: legacyPath }), null)

// --- project documents ---------------------------------------------------------------------------
const pdPath = `projects/${PROJECT}/assignments/${ASSIGN}/1700000000000_brief.pdf`
const pdRow = { project_id: PROJECT, assignment_id: ASSIGN, blob_path: pdPath, blob_url: `${HOST}/${pdPath}` }
check("project prefix with assignment", projectDocumentPrefix(pdRow), `projects/${PROJECT}/assignments/${ASSIGN}/`)
check("project prefix shared", projectDocumentPrefix({ project_id: PROJECT, assignment_id: null }), `projects/${PROJECT}/shared/`)
check("project prefix bad id", projectDocumentPrefix({ project_id: "x/../y", assignment_id: null }), null)
check("own project document allowed", proveProjectDocumentFile(pdRow), { pathname: pdPath, url: `${HOST}/${pdPath}` })
check("shared project document allowed", ok(proveProjectDocumentFile({ project_id: PROJECT, assignment_id: null, blob_path: `projects/${PROJECT}/shared/1_a.pdf`, blob_url: `${HOST}/projects/${PROJECT}/shared/1_a.pdf` })), true)
check("PD-2 path at another org's file refused", proveProjectDocumentFile({ ...pdRow, blob_path: `partner-documents/${USER}/doc/1-coi.pdf` }), null)
check("path in another project refused", proveProjectDocumentFile({ ...pdRow, blob_path: `projects/${OTHER_PROJECT}/shared/1_a.pdf`, blob_url: `${HOST}/projects/${OTHER_PROJECT}/shared/1_a.pdf` }), null)
check("path at another vendor's assignment refused", proveProjectDocumentFile({ ...pdRow, blob_path: `projects/${PROJECT}/assignments/${OTHER_ASSIGN}/1_a.pdf`, blob_url: `${HOST}/projects/${PROJECT}/assignments/${OTHER_ASSIGN}/1_a.pdf` }), null)
check("shared row cannot read assignment files", proveProjectDocumentFile({ ...pdRow, assignment_id: null }), null)
check("PD-3 url at a different file refused", proveProjectDocumentFile({ ...pdRow, blob_url: `${HOST}/projects/${PROJECT}/assignments/${ASSIGN}/1700000000001_agency.pdf` }), null)
check("url on another store refused", proveProjectDocumentFile({ ...pdRow, blob_url: `https://attacker999.private.blob.vercel-storage.com/${pdPath}` }), null)
check("path as url refused", proveProjectDocumentFile({ ...pdRow, blob_path: `${HOST}/${pdPath}` }), null)
check("missing url refused", proveProjectDocumentFile({ ...pdRow, blob_url: null }), null)

// --- onboarding package documents ----------------------------------------------------------------
check("onboarding org-scoped own", ok(onboardingDocumentOrgScoped(ownUrl, ORG_A)), true)
check("onboarding org-scoped reference material", ok(onboardingDocumentOrgScoped(`${PUBLIC_HOST}/reference-materials/org/${ORG_A}/${PROJECT}/${USER}/1-a.pdf`, ORG_A)), true)
check("onboarding org-scoped other org", onboardingDocumentOrgScoped(otherUrl, ORG_A), null)
check("onboarding org-scoped bad org id", onboardingDocumentOrgScoped(ownUrl, "nope"), null)
check("onboarding legacy upload uploader", onboardingDocumentLegacyUploader(legacyUrl), { uploaderId: USER, pathname: legacyPath })
check("onboarding legacy agency-onboarding", onboardingDocumentLegacyUploader(`${HOST}/agency-onboarding/${USER}/1-nda.pdf`)?.uploaderId, USER)
check("onboarding legacy library", onboardingDocumentLegacyUploader(`${HOST}/agency-library/${USER}/1-a.pdf`)?.uploaderId, USER)
check("onboarding legacy reference materials", onboardingDocumentLegacyUploader(`${PUBLIC_HOST}/reference-materials/${ORG_A}/${PROJECT}/${USER}/1-a.pdf`)?.uploaderId, USER)
check("onboarding legacy refuses vendor folders", onboardingDocumentLegacyUploader(`${HOST}/partner-documents/${USER}/doc/1-coi.pdf`), null)
check("onboarding legacy refuses rfp bids", onboardingDocumentLegacyUploader(`${HOST}/partner-rfp-bids/${USER}/${PROJECT}/1-bid.pdf`), null)
check("onboarding legacy refuses project docs", onboardingDocumentLegacyUploader(`${HOST}/${pdPath}`), null)
check("onboarding legacy refuses org-prefixed", onboardingDocumentLegacyUploader(otherUrl), null)
check("onboarding legacy refuses extra depth", onboardingDocumentLegacyUploader(`${HOST}/onboarding-project/${USER}/x/1-a.pdf`), null)
check("onboarding legacy refuses non-uuid uploader", onboardingDocumentLegacyUploader(`${HOST}/onboarding-project/someone/1-a.pdf`), null)
check("onboarding legacy refuses other host", onboardingDocumentLegacyUploader(`https://attacker999.private.blob.vercel-storage.com/${legacyPath}`), null)

console.log(`storage-ownership: ${passed} passed`)
