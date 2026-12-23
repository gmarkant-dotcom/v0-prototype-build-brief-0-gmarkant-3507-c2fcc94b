/**
 * The first hour: an approved agency and a vendor, each with nothing in it yet. The two accounts are left as they
 * are, so the browser project "tour" can photograph every page of an empty company.
 */
import type { Check } from "./scenario"
import { addAdministrator } from "./access-checks"
import { fail, pass } from "./checks"
import { AGENCY_WORKFLOW_STEPS } from "../../lib/agency-workflow-steps"

const AGENCY_PAGES = ["/agency/dashboard", "/agency/pool", "/agency/brief", "/agency/budgeting", "/agency", "/agency/bids", "/agency/onboarding", "/agency/project", "/agency/clients", "/agency/documents", "/agency/usage", "/agency/magic-rfp"]
const VENDOR_PAGES = ["/partner", "/partner/network", "/partner/rfps", "/partner/bids", "/partner/onboarding", "/partner/projects", "/partner/legal", "/partner/payments", "/partner/profile"]

const emptyCompanies: Check = {
  id: "start.pages",
  says: "Every page in both menus opens for a company with nothing in it",
  check: async (c) => {
    const [desk, agency, vendor] = await Promise.all([
      addAdministrator(c, "desk-start"),
      c.addAgency("fresh-agency", "Rowan Blake", "Juniper Lane Studio (test)"),
      c.addVendor("fresh-vendor", "Noor Ellery", "Copper Finch Works (test)"),
    ])
    const problems: string[] = []
    const given = await c.attemptAs(desk, "PATCH", `/api/admin/users/${agency.userId}/flags`, { is_paid: true, plan: "starter" })
    if (!given.ok) return fail(`approving answered ${given.status}`)
    for (const [who, pages] of [[agency, AGENCY_PAGES], [vendor, VENDOR_PAGES]] as const) {
      const answers = await Promise.all(pages.map((p) => c.attemptAs(who, "GET", p)))
      answers.forEach((res, i) => {
        if (res.status !== 200) problems.push(`${pages[i]} answered ${res.status}${res.location ? ` to ${res.location}` : ""}`)
      })
    }
    const list = (await c.attemptAs(agency, "GET", "/api/agency/dashboard")).json?.checklist ?? {}
    const steps = ["project", ...AGENCY_WORKFLOW_STEPS.map((s) => s.key)]
    if (steps.some((s) => list[s] !== false) || Object.keys(list).length !== steps.length) problems.push("the checklist of an empty agency is not the project and the six steps, all open")
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

export const START_CHECKS: Check[] = [emptyCompanies]
