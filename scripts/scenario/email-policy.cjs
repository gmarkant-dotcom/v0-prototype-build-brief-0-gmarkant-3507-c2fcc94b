/**
 * Email recipient policy for the scenario tool. ONE copy, used by the command line tool's
 * preflight (scripts/scenario/email-policy.ts) and by the app-server preload
 * (scripts/scenario/server-preload.cjs). CommonJS so the preload can load it with --require.
 *
 * decide(address, allow, captureOnly) returns:
 *   "allow"         the address matches SCENARIO_EMAIL_ALLOW (a test inbox)
 *   "capture-only"  the address is one the app hard-codes (for example a cc) and the owner listed
 *                   it in SCENARIO_EMAIL_CAPTURE_ONLY: recorded in the captured copy, never sent to
 *   "stop"          anything else: the run stops
 */
"use strict"

function normalize(address) {
  return String(address || "").trim().toLowerCase()
}

/** Pulls the bare address out of `Name <a@b>`. */
function bareAddress(address) {
  const s = normalize(address)
  const m = /<([^>]+)>/.exec(s)
  return m ? m[1].trim() : s
}

function patternToRegExp(pattern) {
  const escaped = normalize(pattern).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^@,\\s]*")
  return new RegExp(`^${escaped}$`)
}

function matches(address, patterns) {
  const a = bareAddress(address)
  return (patterns || []).some((p) => patternToRegExp(p).test(a))
}

function decide(address, allow, captureOnly) {
  if (!bareAddress(address)) return "stop"
  if (matches(address, allow)) return "allow"
  if (matches(address, captureOnly)) return "capture-only"
  return "stop"
}

/** Flattens Resend's to / cc / bcc (string or array) into one list. */
function recipientsOf(payload) {
  const out = []
  for (const field of ["to", "cc", "bcc"]) {
    const v = payload && payload[field]
    if (!v) continue
    for (const a of Array.isArray(v) ? v : [v]) out.push({ field, address: bareAddress(a) })
  }
  return out
}

module.exports = { decide, recipientsOf, bareAddress, patternToRegExp }
