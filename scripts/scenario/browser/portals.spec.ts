/**
 * Tests 2 to 7 of 7: what only a browser proves. Uses the sessions saved by auth.setup.ts.
 *
 *   2. the agency portal loads          5. vendor navigation: no console errors, no 5xx
 *   3. the vendor portal loads          6. the client name tag: shown to the agency, hidden from vendors
 *   4. agency navigation: no console    7. the award, made in the browser, reaches vendor 1
 *      errors, no 5xx
 *
 * The RFP and both bids were made by `pnpm scenario:create --stage bids` through the same routes
 * the wizard and bid form call; the award in test 7 is the browser's own click.
 */
import { expect, test, type Browser } from "@playwright/test"
import { fixtures } from "../scenario"
import { currentRun, sessionFile, watch, type Role, type Watch } from "./session"

const { m } = currentRun()
const f = fixtures(m.runId)
const ids = m.ids ?? {}

const AGENCY_NAV = ["/agency/dashboard", "/agency/pool", "/agency/brief", "/agency/budgeting", "/agency", "/agency/bids", "/agency/onboarding", "/agency/project", "/agency/clients", "/agency/documents", "/agency/usage"]
const VENDOR_NAV = ["/partner", "/partner/rfps", "/partner/bids", "/partner/projects", "/partner/onboarding", "/partner/payments", "/partner/budget-documents", "/partner/network", "/partner/legal"]

async function asRole(browser: Browser, role: Role) {
  const context = await browser.newContext({ storageState: sessionFile(role) })
  const page = await context.newPage()
  return { context, page, w: watch(page) }
}

function report(w: Watch) {
  if (w.aiErrors.length) test.info().annotations.push({ type: "AI route (stubbed) answered 5xx", description: w.aiErrors.join("\n") })
}

async function sweep(browser: Browser, role: Role, paths: string[], portal: RegExp) {
  const { context, page, w } = await asRole(browser, role)
  const bad: string[] = []
  for (const p of paths) {
    const res = await page.goto(p, { waitUntil: "load" })
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined)
    if (!res || res.status() >= 500) bad.push(`${p} answered ${res?.status()}`)
    if (!portal.test(new URL(page.url()).pathname)) bad.push(`${p} landed on ${page.url()}`)
  }
  report(w)
  await context.close()
  expect(bad, "every page loads inside its portal").toEqual([])
  expect(w.serverErrors, "no 5xx responses").toEqual([])
  expect(w.consoleErrors, "no console errors").toEqual([])
}

test("the agency portal loads", async ({ browser }) => {
  const { context, page, w } = await asRole(browser, "agencyAdmin")
  const res = await page.goto("/agency/dashboard")
  expect(res?.status()).toBeLessThan(400)
  await expect(page).toHaveURL(/\/agency\/dashboard/)
  await expect(page.getByText("Summary Dashboard").first()).toBeVisible()
  report(w)
  await context.close()
  expect(w.serverErrors).toEqual([])
})

test("the vendor portal loads", async ({ browser }) => {
  const { context, page, w } = await asRole(browser, "vendor1")
  const res = await page.goto("/partner")
  expect(res?.status()).toBeLessThan(400)
  await expect(page).toHaveURL(/\/partner/)
  report(w)
  await context.close()
  expect(w.serverErrors).toEqual([])
})

test("at 1100 pixels the project name is readable and the bell is clear of the page title", async ({ browser }) => {
  const context = await browser.newContext({ storageState: sessionFile("agencyAdmin"), viewport: { width: 1100, height: 800 } })
  const page = await context.newPage()
  await page.goto("/agency/dashboard")
  const row = page.locator(`a[title="${f.projectA}"]`)
  const name = row.getByText(f.projectA)
  await expect(name).toBeVisible({ timeout: 30_000 })
  const cut = await name.evaluate((el) => ({ width: el.scrollWidth - el.clientWidth, height: el.scrollHeight - el.clientHeight }))
  expect(cut.width, "no letters cut off sideways").toBeLessThanOrEqual(1)
  expect(cut.height, "no line cut off").toBeLessThanOrEqual(1)
  // The unread badge sticks out of the button by 4 pixels, so it is measured too.
  const bell = page.getByRole("button", { name: /notification/i }).first()
  const right = await bell.evaluate((el) => Math.max(...[el, ...el.querySelectorAll("*")].map((x) => x.getBoundingClientRect().right)))
  const sidebar = await page.locator("aside").first().boundingBox()
  const title = await page.getByRole("heading", { level: 1, name: "Dashboard" }).boundingBox()
  if (!sidebar || !title) throw new Error("the sidebar or the page title is not on the page")
  expect(right, "the bell stays inside the sidebar").toBeLessThanOrEqual(sidebar.x + sidebar.width)
  expect(sidebar.x + sidebar.width, "the page title starts after the sidebar").toBeLessThanOrEqual(title.x)
  await page.screenshot({ path: test.info().outputPath("dashboard-1100.png") })
  await context.close()
})

test("cancelling a project asks first, says what it does, and Keep project changes nothing", async ({ browser }) => {
  const { context, page } = await asRole(browser, "agencyAdmin")
  let saves = 0
  page.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().includes("/api/projects/")) saves++
  })
  await page.goto(`/agency/projects/${m.projectIds[0]}`)
  await page.getByRole("button", { name: "cancelled", exact: true }).click({ timeout: 30_000 })
  await page.getByRole("button", { name: "Save Changes" }).click()
  const dialog = page.getByRole("alertdialog")
  await expect(dialog).toContainText("Nothing is deleted")
  await expect(dialog).toContainText("Nobody is emailed")
  await expect(dialog).toContainText("undo")
  await expect(dialog).not.toContainText("open RFPs")
  await page.screenshot({ path: test.info().outputPath("cancel-dialog.png") })
  await dialog.getByRole("button", { name: "Keep project" }).click()
  await expect(dialog).toBeHidden()
  // The same project with an RFP a vendor can still answer. Only this page's read is answered here.
  await page.route(/\/rest\/v1\/partner_rfp_inbox/, (r) => r.fulfill({ json: [{ id: "open" }] }))
  await page.getByRole("button", { name: "cancelled", exact: true }).click()
  await page.getByRole("button", { name: "Save Changes" }).click()
  await expect(dialog).toContainText("They stay open")
  await expect(dialog).toContainText("Close them separately")
  await dialog.getByRole("button", { name: "Keep project" }).click()
  expect(saves, "nothing was saved").toBe(0)
  await context.close()
})

test("agency navigation has no console errors and no 5xx", async ({ browser }) => {
  await sweep(browser, "agencyAdmin", AGENCY_NAV, /^\/agency/)
})

test("vendor navigation has no console errors and no 5xx", async ({ browser }) => {
  await sweep(browser, "vendor1", VENDOR_NAV, /^\/partner/)
})

test("the guest-link form knows the project already, and keeps what was typed", async ({ browser }) => {
  const { context, page } = await asRole(browser, "agencyAdmin")
  await page.addInitScript((id) => window.localStorage.setItem("selectedProjectId", id as string), ids.projectA)
  await page.goto("/agency/magic-rfp")
  const name = page.getByRole("textbox", { name: "Project name" })
  await expect(name).toHaveValue(f.projectA, { timeout: 30_000 })
  await expect(page.getByRole("textbox", { name: "Client name" })).toHaveValue(f.clientA)
  // The project's description is the agency's own and is not put into a vendor's request unasked.
  expect(await page.content()).not.toContain(f.overview)
  await name.fill("Typed by hand")
  await page.waitForTimeout(500)
  await expect(name).toHaveValue("Typed by hand")
  await context.close()
})

test("a new vendor profile starts empty and says who reads the notes for one agency", async ({ browser }) => {
  const { context, page } = await asRole(browser, "vendor2")
  await page.goto("/partner/profile")
  await expect(page.getByRole("combobox", { name: "Primary Discipline" })).toHaveValue("", { timeout: 30_000 })
  await expect(page.getByRole("combobox", { name: "Team Size" })).toHaveValue("")
  await expect(page.getByRole("combobox", { name: "Company Type" })).toHaveValue("")
  await expect(page.getByText("Ligament does not show them to any agency", { exact: false })).toBeVisible()
  await context.close()
})

test("the client name tag shows the agency a hidden client, and vendors never see the name", async ({ browser }) => {
  const agency = await asRole(browser, "agencyAdmin")
  await agency.page.goto("/agency/bids")
  const tag = agency.page.getByRole("button", { name: /Client name hidden from vendors/ }).first()
  await expect(tag).toBeVisible({ timeout: 30_000 })
  await expect(tag).toHaveAttribute("title", `Client: ${f.clientA}`)
  await agency.context.close()

  for (const role of ["vendor1", "vendor2"] as const) {
    const v = await asRole(browser, role)
    const inbox = role === "vendor1" ? ids.inboxV1 : ids.inboxV2
    for (const p of ["/partner/rfps", ...(inbox ? [`/partner/rfps/${inbox}`] : [])]) {
      await v.page.goto(p)
      await v.page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined)
      const text = (await v.page.content()).toLowerCase()
      expect(text.includes(f.clientA.toLowerCase()), `${role} ${p} shows the client name`).toBe(false)
    }
    await v.context.close()
  }
})

test("an award made in the browser reaches vendor 1", async ({ browser }) => {
  test.skip(!ids.bidV1, "the run has no vendor 1 bid")
  test.skip(m.stageReached !== "bids", `run is at "${m.stageReached}"; the award test needs a fresh run at bids`)
  const agency = await asRole(browser, "agencyAdmin")
  await agency.page.goto(`/agency/bids?response=${ids.bidV1}`)
  await agency.page.getByRole("button", { name: "Award", exact: true }).click({ timeout: 30_000 })
  await agency.page.getByRole("button", { name: "Confirm Award" }).click()
  await expect(agency.page.getByRole("button", { name: "Award", exact: true })).toBeDisabled({ timeout: 30_000 })
  report(agency.w)
  expect(agency.w.serverErrors).toEqual([])
  await agency.context.close()

  const v1 = await asRole(browser, "vendor1")
  // Decided, so it has left the open requests, which say where it went; the bid is in the history, as won.
  await v1.page.goto("/partner/rfps")
  await v1.page.getByRole("link", { name: "See your bids" }).click({ timeout: 30_000 })
  await expect(v1.page).toHaveURL(/\/partner\/bids\?tab=history/)
  await expect(v1.page.getByText("Awarded", { exact: true }).first()).toBeVisible({ timeout: 30_000 })
  await expect(v1.page.getByText(f.scopeName).first()).toBeVisible()
  await v1.context.close()
})
