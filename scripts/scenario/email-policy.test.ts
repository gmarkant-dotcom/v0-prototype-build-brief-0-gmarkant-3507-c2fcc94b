/**
 * Plain assertion test for the email allow-list and the app-server preload - run with:
 *   npx -y tsx scripts/scenario/email-policy.test.ts
 *
 * The preload half starts a separate Node process with server-preload.cjs loaded the way
 * `pnpm scenario:serve` loads it (NODE_OPTIONS=--require), in OFFLINE mode, where any fetch the
 * preload does not intercept throws. So this test cannot reach the network even if the
 * interception were broken; a broken interception shows up as a failed assertion instead.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { decideRecipient, recipientsOf } from "./email-policy"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

const allow = ["qa+*@example.com", "owner-test@example.org"]
const captureOnly = ["hello@withligament.com"]

check("plus address allowed", decideRecipient("qa+scn1-vendor1@example.com", allow, captureOnly), "allow")
check("exact allowed", decideRecipient("Owner-Test@Example.org", allow, captureOnly), "allow")
check("named form allowed", decideRecipient("Riley <qa+x@example.com>", allow, captureOnly), "allow")
check("bare base not matched by plus pattern", decideRecipient("qa@example.com", allow, captureOnly), "stop")
check("other domain stops", decideRecipient("qa+x@example.com.evil.test", allow, captureOnly), "stop")
check("wildcard does not cross @", decideRecipient("qa+x@evil.test@example.com", allow, captureOnly), "stop")
check("hard-coded cc is capture-only", decideRecipient("hello@withligament.com", allow, captureOnly), "capture-only")
check("hard-coded cc stops when not listed", decideRecipient("hello@withligament.com", allow, []), "stop")
check("real person stops", decideRecipient("gmarkant@gmail.com", allow, captureOnly), "stop")
check("empty stops", decideRecipient("", allow, captureOnly), "stop")
check("recipients flattened", recipientsOf({ to: "a@x.com", cc: ["b@x.com"], bcc: "C <c@x.com>" }), [
  { field: "to", address: "a@x.com" },
  { field: "cc", address: "b@x.com" },
  { field: "bcc", address: "c@x.com" },
])

// The preload, in a child process, offline.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scenario-preload-"))
const probe = path.join(__dirname, "fixtures", "preload-probe.cjs")
const preload = path.join(__dirname, "server-preload.cjs")
function runProbe(extraEnv: Record<string, string>): { status: number | null; out: string; err: string } {
  const r = spawnSync(process.execPath, [probe], {
    env: {
      NODE_ENV: "test",
      PATH: process.env.PATH ?? "",
      NODE_OPTIONS: `--require ${preload}`,
      SCENARIO_PRELOAD_OFFLINE: "1",
      SCENARIO_CAPTURE_DIR: dir,
      SCENARIO_EMAIL_ALLOW: allow.join(","),
      SCENARIO_EMAIL_CAPTURE_ONLY: captureOnly.join(","),
      ...extraEnv,
    },
    encoding: "utf8",
  })
  return { status: r.status, out: r.stdout, err: r.stderr }
}

const r = runProbe({})
check("probe exited cleanly", r.status, 0)
const results = JSON.parse(r.out.trim().split("\n").pop() || "{}") as Record<string, unknown>
check("allowed email answered as sent", results.allowed, 200)
check("hard-coded cc email answered as sent (captured)", results.withCc, 200)
check("unlisted recipient refused", results.blocked, 422)
check("AI stubbed", results.aiText, "[scenario stub] AI is turned off for this run. Start the server with --with-ai to call the real model.")
check("AI stream stubbed", String(results.aiStream).includes("message_stop"), true)
check("other hosts refused in offline mode", results.otherHost, "refused")

const lines = fs.readFileSync(path.join(dir, "emails.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l))
check("three emails recorded", lines.length, 3)
check("first captured, not sent", [lines[0].decision, lines[0].sent], ["captured", false])
check("cc recorded as capture-only", lines[1].recipients.find((x: { field: string }) => x.field === "cc")?.decision, "capture-only")
check("blocked recorded as stop", lines[2].decision, "stop")
check("STOP file written", fs.existsSync(path.join(dir, "STOP")), true)
check("STOP names the address", fs.readFileSync(path.join(dir, "STOP"), "utf8").includes("person@real.test"), true)
check("AI call recorded as stubbed", fs.readFileSync(path.join(dir, "ai.jsonl"), "utf8").includes('"stubbed":true'), true)

fs.rmSync(dir, { recursive: true, force: true })
console.log(`scenario email policy and preload: ${passed} assertions passed`)
