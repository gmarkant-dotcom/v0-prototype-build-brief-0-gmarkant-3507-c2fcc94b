/**
 * The agency's status override. No network. Run with: npx -y tsx lib/agency-status-override.test.ts
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { readOverride } from "./agency-status-override"
import { isAgencyOverrideNote, statusNoteText } from "./latest-status-update"
import { PARTNER_BUDGET_STATUSES } from "./partner-status"

const good = { partnershipId: "p", projectAssignmentId: "a", status: "at_risk", budgetStatus: "over_budget", completionPct: 40, note: " Client moved the date " }

const read = readOverride(good)
assert.deepEqual(read, {
  ok: true,
  values: {
    partnership_id: "p",
    project_assignment_id: "a",
    status: "at_risk",
    budget_status: "over_budget",
    completion_pct: 40,
    notes: "[Agency override] Client moved the date",
  },
})

// Always marked, with a note or without one.
for (const note of ["", undefined, "text"]) {
  const r = readOverride({ ...good, note })
  assert.equal(r.ok && isAgencyOverrideNote(r.values.notes), true)
}

// Every budget status the table allows, and not the one that used to be sent.
for (const budgetStatus of PARTNER_BUDGET_STATUSES) assert.equal(readOverride({ ...good, budgetStatus }).ok, true, budgetStatus)
for (const budgetStatus of ["on_track", "", undefined]) assert.equal(readOverride({ ...good, budgetStatus }).ok, false)

// Nothing is filled in for the sender.
for (const completionPct of [undefined, null, "40", -1, 101, 1.5, NaN]) assert.equal(readOverride({ ...good, completionPct }).ok, false, String(completionPct))
for (const key of ["partnershipId", "projectAssignmentId", "status"]) assert.equal(readOverride({ ...good, [key]: "" }).ok, false, key)
for (const body of [null, undefined, "x", []]) assert.equal(readOverride(body).ok, false)

// What a reader sees: the words, without the mark. The mark becomes a label.
assert.equal(statusNoteText("[Agency override] Client moved the date"), "Client moved the date")
assert.equal(statusNoteText("[Agency override]"), "")
assert.equal(statusNoteText("Cut is ready"), "Cut is ready")
assert.equal(statusNoteText(null), "")

// The database decides who and when, so neither writer sends them.
const route = readFileSync(new URL("../app/api/agency/projects/[projectId]/status-updates/route.ts", import.meta.url), "utf8")
const post = route.slice(route.indexOf("export async function POST"))
assert.equal(/agency_set_by:|created_at:/.test(post), false)
// The form goes through the route: the browser no longer writes the table itself.
const page = readFileSync(new URL("../app/agency/project/page.tsx", import.meta.url), "utf8")
assert.equal(page.includes("partner_status_updates"), false)

console.log("agency-status-override: all passed")
