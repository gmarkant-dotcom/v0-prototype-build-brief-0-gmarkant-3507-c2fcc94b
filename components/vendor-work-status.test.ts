/**
 * What a vendor card prints. Plain assertion test - no test framework, run with:
 *   npx -y tsx components/vendor-work-status.test.ts
 */
import assert from "node:assert/strict"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { toVendorWorkUpdate } from "../lib/latest-status-update"

// tsx compiles the component's JSX to React.createElement and expects React in scope.
;(globalThis as { React?: typeof React }).React = React

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

async function main() {
  const { VendorWorkStatus } = await import("./vendor-work-status")
  /** The visible words, one entry per label. */
  const words = (props: Parameters<typeof VendorWorkStatus>[0]) =>
    renderToStaticMarkup(React.createElement(VendorWorkStatus, props)).replace(/<[^>]+>/g, "|").split("|").filter(Boolean)
  const row = (status: string, completion_pct: number, notes: string | null = null) => toVendorWorkUpdate({ status, completion_pct, notes })

  check("on track, project on hold", words({ update: row("on_track", 72), projectStatus: "on_hold" }), ["On Track", "72%", "Project on hold"])
  for (const projectStatus of ["active", "draft", "completed", null]) {
    check(`project ${projectStatus} is not shown`, words({ update: row("at_risk", 10), projectStatus }), ["At Risk", "10%"])
  }
  check("on track, project cancelled", words({ update: row("on_track", 72), projectStatus: "cancelled" }), ["On Track", "72%", "Project cancelled"])
  check("no update", words({ update: null, projectStatus: "active" }), ["No update yet"])
  check("no update, project on hold", words({ update: null, projectStatus: "on_hold" }), ["No update yet", "Project on hold"])
  check("updates not readable", words({ update: null, failed: true, projectStatus: null }), ["Status unavailable"])
  check("agency override", words({ update: row("delayed", 40, "[Agency override] Client moved the date"), projectStatus: null }), ["Delayed", "40%", "Set by the agency"])
  check("the agency's note is not sent", Object.keys(row("delayed", 40, "[Agency override] Client moved the date") ?? {}), ["status", "completion_pct", "set_by_agency"])
  check("no row gives null", toVendorWorkUpdate(undefined), null)

  console.log(`vendor-work-status: ${passed} assertions passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
