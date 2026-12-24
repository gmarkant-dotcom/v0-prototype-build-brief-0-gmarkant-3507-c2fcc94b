/** Tests for lib/server/plain-page.ts and the emails. Run: npx -y tsx lib/server/plain-page.test.ts */
import assert from "node:assert"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { buildBrandedEmailHtml, buildVendorConfirmationEmail, buildVendorInvitationEmail } from "../email"
import { plainPage } from "./plain-page"

const EVIL = `"><script>alert(1)</script><img src=x onerror='alert(2)'> & Co`
let passed = 0
function safe(label: string, html: string) {
  assert.ok(!/<script|<img/i.test(html), `${label}: markup from a name got through`)
  assert.ok(html.includes("&lt;script&gt;"), `${label}: the name is not shown as text`)
  passed++
}

async function main() {
  const res = plainPage(EVIL, `${EVIL} can start.`)
  safe("the administrator's page", await res.text())
  assert.ok(/default-src 'none'/.test(res.headers.get("content-security-policy") ?? "") && !/script-src/.test(res.headers.get("content-security-policy") ?? ""))
  passed++
  safe("an email's title, greeting, body and button", buildBrandedEmailHtml({ title: EVIL, recipientName: EVIL, body: EVIL, ctaText: EVIL, ctaUrl: `https://x.example/${EVIL}` }))
  safe("the guest invitation", buildVendorInvitationEmail({ agencyName: EVIL, vendorName: EVIL, projectName: EVIL, scopeSummary: EVIL, token: "t" }).html)
  safe("the guest's receipt", buildVendorConfirmationEmail({ vendorName: EVIL, vendorEmail: `${EVIL}@x.example`, projectName: EVIL, submittedAt: "2026-12-24T10:00:00Z", budgetSummary: EVIL, timelineSummary: EVIL }).html)

  // Nobody writes a page or an email by hand anywhere else, so the two builders above are the whole list.
  const found: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (p.endsWith(".ts") && !p.endsWith(".test.ts") && p !== "lib/say-error.ts" && /<!doctype|<\/(p|div|a|h1|td)>|footerNote:/i.test(readFileSync(p, "utf8"))) found.push(p)
    }
  }
  walk("app")
  walk("lib")
  assert.deepStrictEqual(found.sort(), ["app/api/admin/grant-access/route.ts", "lib/email.ts", "lib/server/plain-page.ts"])
  passed++
  console.log(`plain-page: ${passed} passed`)
}
main()
