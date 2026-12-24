/**
 * Nothing disappears quietly: an email that was refused, and a message from the contact form.
 */
import fs from "node:fs"
import path from "node:path"
import { addAdministrator } from "./access-checks"
import { fail, notRun, pass } from "./checks"
import { guestLink } from "./guest-checks"
import { SCENARIO_DIR } from "./manifest"
import type { Check, Ctx } from "./scenario"

const NO_CAPTURE = "email capture is only available against the local scenario server (pnpm scenario:serve)"
const REPORTS = path.join(SCENARIO_DIR, "capture", "reports.jsonl")

/** Error reports the server has sent, as they were sent (server-preload.cjs stands in for the collector). */
export const reports = (): { at: string; event: Record<string, any> }[] =>
  fs.existsSync(REPORTS)
    ? fs
        .readFileSync(REPORTS, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : []

const refusedEmailIsSeen: Check = {
  id: "reports.email-refused",
  says: "A guest link whose email was refused says so on its row with a way to try again, and the error collector is told the route and the code, never who or what",
  check: async (c: Ctx) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const started = new Date().toISOString()
    const [refused, fine] = [await guestLink(c, "guest-refused", "Title cards"), await guestLink(c, "guest-arrives", "Title cards")]
    const problems: string[] = []
    const row = async (email: string) => {
      const list = await c.attempt("agencyAdmin", "GET", `/api/agency/rfp/magic-link?project_id=${c.ids.projectA}`)
      return ((list.json?.invites as { vendor_email: string; not_emailed?: boolean }[]) ?? []).find((r) => r.vendor_email === email)
    }
    if ((await row(refused.email))?.not_emailed !== true) problems.push("the row of the refused email does not say so")
    if ((await row(fine.email))?.not_emailed !== false) problems.push("the row of an email that went out says it did not")

    await new Promise((resolve) => setTimeout(resolve, 1500))
    const mine = reports().filter((r) => r.at >= started && r.event.tags?.subsystem === "email")
    if (mine.length === 0) return fail([...problems, "the collector was told nothing"].join("; "))
    const { event } = mine[0]
    if (event.tags.code !== "validation_error") problems.push(`the reason is ${event.tags.code}`)
    if (!/\/api\/agency\/rfp\/magic-link/.test(event.transaction ?? "")) problems.push(`the route is ${event.transaction ?? "missing"}`)
    const said = JSON.stringify(mine)
    for (const secret of [c.runId, refused.token, fine.token, "Alex Reed", "Title cards", "Harbor Pine", "@example"]) {
      if (said.includes(secret)) problems.push(`the report holds ${secret === refused.token || secret === fine.token ? "a guest link" : `"${secret}"`}`)
    }
    return problems.length ? fail(problems.join("; ")) : pass(`${mine.length} report(s)`)
  },
}

const contactMessageIsSeen: Check = {
  id: "reports.contact",
  says: "A message from the help entry is saved and shown to an administrator, and to nobody else",
  check: async (c: Ctx) => {
    const admin = await addAdministrator(c, "desk-messages")
    const words = `I cannot find my second project ${c.runId}`
    const sent = await c.attempt("vendor1", "POST", "/api/contact", {
      fullName: "Wren Calder",
      workEmail: c.actors.vendor1.email,
      companyName: "Copper Finch Works (test)",
      companyType: "Vendor",
      plan: "help",
      message: words,
    })
    try {
      if (!sent.ok) return fail(`sending answered ${sent.status}: ${sent.json?.error ?? ""}`)
      const problems: string[] = []
      const list = await c.attemptAs(admin, "GET", "/api/admin/messages")
      const found = ((list.json?.messages as { id: string; message: string | null; interested_product: string }[]) ?? []).find((m) => m.message === words)
      if (!found) problems.push(`the administrator does not see it (${list.status})`)
      if (found && found.interested_product !== "help") problems.push("it is not marked as help")
      for (const [who, status] of [
        ["an agency", (await c.attempt("agencyAdmin", "GET", "/api/admin/messages")).status],
        ["the vendor who wrote it", (await c.attempt("vendor1", "GET", "/api/admin/messages")).status],
        ["nobody signed in", (await c.attemptAs(null, "GET", "/api/admin/messages")).status],
      ] as const)
        if (status !== 401 && status !== 403) problems.push(`${who} got ${status}`)
      // The handled mark: administrators only. Before migration 131 the answer is "not enabled yet".
      if (found) {
        const mark = { id: found.id, handled: true }
        for (const [who, status] of [
          ["an agency", (await c.attempt("agencyAdmin", "PATCH", "/api/admin/messages", mark)).status],
          ["nobody signed in", (await c.attemptAs(null, "PATCH", "/api/admin/messages", mark)).status],
        ] as const)
          if (status !== 401 && status !== 403) problems.push(`${who} marking it got ${status}`)
        const marked = await c.attemptAs(admin, "PATCH", "/api/admin/messages", mark)
        if (list.json?.can_mark === true ? !marked.ok || !marked.json?.handled_at : marked.status !== 503) problems.push(`marking it as handled answered ${marked.status}`)
      }
      return problems.length ? fail(problems.join("; ")) : pass()
    } finally {
      // The row belongs to no company, so clean would not find it.
      c.repair("contact_submissions: this check's own message was removed again")
      await c.service.from("contact_submissions").delete().eq("message", words)
    }
  },
}

export const REPORT_CHECKS: Check[] = [refusedEmailIsSeen, contactMessageIsSeen]
