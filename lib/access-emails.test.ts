/** Run: npx -y tsx lib/access-emails.test.ts */
import assert from "node:assert/strict"
import { buildAgencyAccessEmail, buildAgencyPausedEmail, buildSignUpNoticeEmail } from "./access-emails"
import { agencyAccess, AGENCY_REVIEW, isGivenPlan, LIGAMENT_CONTACT_EMAIL, NO_AGENCY_ACCESS, waitingFor } from "./agency-review"
import { getPlanLimits } from "./plan-limits"

assert.equal(agencyAccess(true, false), "active")
assert.equal(agencyAccess(false, false), "waiting")
assert.equal(agencyAccess(false, true), "paused")
assert.equal(isGivenPlan("enterprise"), false)

const now = Date.parse("2026-12-23T12:00:00Z")
assert.equal(waitingFor("2026-12-23T11:40:00Z", now), "less than an hour")
assert.equal(waitingFor("2026-12-23T11:00:00Z", now), "1 hour")
assert.equal(waitingFor("2026-12-20T11:00:00Z", now), "3 days")

const given = buildAgencyAccessEmail({ recipientName: "Rowan", company: "Juniper (test)", plan: "professional", limits: getPlanLimits("professional") })
assert.match(given.text, /Professional plan: up to 20 active projects at a time and 250 AI analyses a month/)
assert.match(given.text, /\/agency\/dashboard/)
const unlimited = buildAgencyAccessEmail({ recipientName: "Rowan", company: "Juniper (test)", plan: "enterprise", limits: getPlanLimits("enterprise") })
assert.doesNotMatch(unlimited.text, /Infinity/)
const paused = buildAgencyPausedEmail({ recipientName: "Rowan", company: "Juniper (test)" })
assert.match(paused.text, /Nothing has been deleted/)

const facts = { company: "Juniper (test)", person: "Rowan Blake", email: "rowan@example.com", website: "https://juniper.example", signedUpAt: "Dec 23, 2026" }
const agency = buildSignUpNoticeEmail({ ...facts, isAgency: true, approveUrl: "https://site.example/approve" })
assert.match(agency.text, /Type: Agency[\s\S]*Company: Juniper \(test\)[\s\S]*Website: https:\/\/juniper\.example/)
assert.match(agency.html, /https:\/\/site\.example\/approve/)
const vendor = buildSignUpNoticeEmail({ ...facts, isAgency: false, approveUrl: "https://site.example/approve" })
assert.match(vendor.text, /Type: Vendor/)
assert.doesNotMatch(vendor.html + vendor.text, /approve/i)

for (const text of [given.text, paused.text, agency.text, vendor.text, NO_AGENCY_ACCESS, AGENCY_REVIEW.what]) assert.doesNotMatch(text, /paid lead-agency|—/)
assert.ok(NO_AGENCY_ACCESS.includes(LIGAMENT_CONTACT_EMAIL))
console.log("access-emails: all passed")
