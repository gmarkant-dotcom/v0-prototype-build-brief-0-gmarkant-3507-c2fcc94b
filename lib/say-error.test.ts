/** Run: npx -y tsx lib/say-error.test.ts */
import assert from "node:assert/strict"
import { sayError } from "./say-error"

const save = "Failed to save evaluation"
const cases: [string, unknown, string, string][] = [
  ["nothing came back", null, save, "We could not save the evaluation. Nothing was changed. Please try again."],
  ["the server only says failed", "Failed", save, "We could not save the evaluation. Nothing was changed. Please try again."],
  ["the server's own Failed to", "Failed to load projects", "Failed to load", "We could not load the projects. Reload the page to try again."],
  ["a determiner is kept", null, "Failed to save the status", "We could not save the status. Nothing was changed. Please try again."],
  ["database text", new Error('new row violates row-level security policy for table "clients"'), save, "We could not save the evaluation. Nothing was changed. Please try again."],
  ["a missing column", 'column "x" of relation "y" does not exist', save, "We could not save the evaluation. Nothing was changed. Please try again."],
  ["a code alone", "some_new_code", save, "We could not save the evaluation. Nothing was changed. Please try again."],
  ["a parameter name", "project_id is required", save, "We could not save the evaluation. Nothing was changed. Please try again."],
  ["a web page instead of an answer", "Unexpected token '<', \"<!DOCTYPE\" is not valid JSON", save, "We could not save the evaluation. Nothing was changed. Please try again."],
  ["a setting is missing", "Missing Supabase service configuration", save, "We could not save the evaluation. Nothing was changed. Please try again."],
  ["signed out", "Unauthorized", save, "You are signed out, so nothing was changed. Sign in again and retry."],
  ["lost connection while saving", new TypeError("Failed to fetch"), save, "We lost the connection, so we cannot say whether this went through. Reload the page and look before you try again."],
  ["lost connection while loading", new TypeError("Load failed"), "Failed to load projects", "We could not reach Ligament. Check your connection and reload the page."],
  ["gone", "Bid not found", "Failed to update bid", "We could not update the bid. What you opened is no longer there, or your account cannot open it. Reload the page."],
  ["not allowed", "Forbidden", save, "We could not save the evaluation. Your account may not do this. Ask the owner of your company."],
  ["a sentence for people is untouched", "Choose at least one vendor.", save, "Choose at least one vendor."],
  ["a sentence without its period", "A project with this name already exists", save, "A project with this name already exists."],
  ["x failed", null, "Brief extraction failed", "Brief extraction did not work. Nothing was saved. Please try again."],
  ["save failed", "Save failed", "Save failed", "That did not go through. Nothing was saved. Please try again."],
]
for (const [name, problem, fallback, want] of cases) assert.equal(sayError(problem, fallback), want, name)
assert.match(sayError("nda_required", save), /non-disclosure agreement/)
console.log(`${cases.length + 1} passed`)
