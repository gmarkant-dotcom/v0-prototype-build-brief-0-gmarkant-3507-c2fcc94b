/** Who is told that a request went to another vendor. Run: npx tsx lib/server/unopened-requests.test.ts */
import { neverOpened, type SentRequest } from "./unopened-requests"
import { closureEmailCopy } from "../rfp-closure-copy"

let failed = 0
const check = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
}
const row = (id: string, more: Partial<SentRequest> = {}): SentRequest => ({
  id, vendor_org_id: null, recipient_email: null, scope_item_name: "Lights", project_id: "p", invite_token: null, status: "new", viewed_at: null, ...more,
})
const winner = { orgId: "winner", emails: ["Win@example.test"] }
const ids = (rows: SentRequest[]) => neverOpened(rows, winner).map((r) => r.id)

check("never opened: told", ids([row("a", { vendor_org_id: "x" }), row("b", { recipient_email: "new@example.test" })]), ["a", "b"])
check("opened, so perhaps writing a bid: left alone", ids([row("a", { vendor_org_id: "x", viewed_at: "2026-12-01" }), row("b", { vendor_org_id: "y", status: "viewed" })]), [])
check("bid, declined, closed or taken back already: left alone", ids(["bid_submitted", "declined", "closed", "not_selected", "awarded"].map((status) => row(status, { vendor_org_id: status, status }))), [])
check("the winner's other copy, by company", ids([row("a", { vendor_org_id: "winner" })]), [])
check("the winner's other copy, by address in any case", ids([row("a", { recipient_email: "win@EXAMPLE.test" })]), [])
check("a second copy to a company that opened the first", ids([row("a", { vendor_org_id: "x", status: "viewed", viewed_at: "2026-12-01" }), row("b", { vendor_org_id: "x" })]), [])
check("a second copy to an address that bid on the first", ids([row("a", { recipient_email: "v@example.test", status: "bid_submitted" }), row("b", { recipient_email: "V@example.test" })]), [])

const mail = closureEmailCopy("not_selected", { agencyName: "Fernwood", scopeItemName: "Lights", toAnotherVendor: true })
check("the email says where the work went", /given the work to another vendor/.test(mail.body), true)
check("and does not judge them", /not selected|declined|rejected|\u2014/i.test(`${mail.title} ${mail.body}`), false)
check("the ordinary one is as it was", closureEmailCopy("not_selected", { agencyName: "Fernwood", scopeItemName: "Lights" }).title, "You were not selected for this scope")

if (failed) {
  console.error(`${failed} failed`)
  process.exit(1)
}
console.log("all passed")
