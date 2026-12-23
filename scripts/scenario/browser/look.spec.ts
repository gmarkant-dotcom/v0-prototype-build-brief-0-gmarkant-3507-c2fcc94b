/**
 * Pictures of every page a stranger meets, on a computer (1280) and a phone (390), for a person to look at,
 * and the two things only a browser proves about them: nothing is wider than the screen, and a file too
 * large for a request to the server still arrives.
 *
 *   pnpm scenario:browser --project look                  everything
 *   pnpm scenario:browser --project look --grep vendor    one side
 *
 * Pictures go to .scenario/look/ (git-ignored). They hold fictional data only.
 */
import fs from "node:fs"
import path from "node:path"
import { expect, test, type Browser, type Page } from "@playwright/test"
import { loadConfig } from "../config"
import { SCENARIO_DIR } from "../manifest"
import { actorEmail } from "../runner"
import { currentRun, sessionFile, watch, type Role } from "./session"

const { m } = currentRun()
const ids = m.ids ?? {}
const OUT = path.join(SCENARIO_DIR, "look")
fs.mkdirSync(OUT, { recursive: true })

const PUBLIC = ["/", "/pricing", "/contact", "/partners", "/auth/login", "/auth/sign-up", "/auth/sign-up-success", "/auth/confirmed", "/auth/error", "/auth/forgot-password"]
const AGENCY = [
  "/agency/dashboard", "/agency/pool", "/agency/brief", "/agency/budgeting", "/agency", "/agency/magic-rfp", "/agency/bids", "/agency/onboarding",
  "/agency/project", "/agency/clients", "/agency/documents", "/agency/usage", "/agency/settings/profile", "/agency/settings/team", "/agency/marketplace",
]
const VENDOR = [
  "/partner", "/partner/rfps", `/partner/rfps/${ids.inboxV1 ?? ""}`, "/partner/bids", "/partner/projects", "/partner/onboarding", "/partner/payments",
  "/partner/budget-documents", "/partner/network", "/partner/legal", "/partner/profile", "/partner/marketplace",
]
const SIZES = [{ name: "computer", width: 1280, height: 900 }, { name: "phone", width: 390, height: 844 }]

/** What sticks out past the right edge, by the outermost element that does. */
async function tooWide(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const limit = document.documentElement.clientWidth
    if (document.documentElement.scrollWidth <= limit + 1) return []
    const out: string[] = []
    for (const el of document.querySelectorAll("body *")) {
      const box = el.getBoundingClientRect()
      if (box.width && box.right > limit + 1 && !(el.parentElement && el.parentElement.getBoundingClientRect().right > limit + 1)) {
        out.push(`${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).slice(0, 80)} (${Math.round(box.right)})`)
      }
    }
    return out.slice(0, 4)
  })
}

async function pictures(browser: Browser, role: Role | null, side: string, pages: string[]) {
  const wide: string[] = []
  const errors: string[] = []
  await Promise.all(
    SIZES.map(async (size) => {
      const context = await browser.newContext({
        storageState: role ? sessionFile(role) : undefined,
        viewport: { width: size.width, height: size.height },
        isMobile: size.name === "phone",
        hasTouch: size.name === "phone",
      })
      const page = await context.newPage()
      const w = watch(page)
      for (const p of pages) {
        await page.goto(p, { waitUntil: "load" })
        await page.waitForLoadState("networkidle", { timeout: 6_000 }).catch(() => undefined)
        await page.waitForTimeout(400)
        const name = `${side}-${p.replace(/^\//, "").replace(/[^a-z0-9]+/gi, "-").slice(0, 40) || "home"}-${size.name}.png`
        await page.screenshot({ path: path.join(OUT, name), fullPage: true })
        const over = await tooWide(page)
        if (over.length) wide.push(`${p} at ${size.width}: ${over.join(" | ")}`)
      }
      errors.push(...w.serverErrors, ...w.consoleErrors)
      await context.close()
    })
  )
  fs.writeFileSync(path.join(OUT, `${side}.json`), JSON.stringify({ wide, errors }, null, 2))
  expect(wide, "nothing is wider than the screen").toEqual([])
  expect(errors, "no errors").toEqual([])
}

test("pictures: public pages", async ({ browser }) => {
  test.setTimeout(300_000)
  await pictures(browser, null, "public", PUBLIC)
})
test("pictures: agency", async ({ browser }) => {
  test.setTimeout(400_000)
  await pictures(browser, "agencyAdmin", "agency", AGENCY)
})
test("pictures: vendor", async ({ browser }) => {
  test.setTimeout(400_000)
  await pictures(browser, "vendor1", "vendor", VENDOR.filter((p) => !p.endsWith("/")))
})

test("a guest on a phone attaches a 6 MB file and sends a bid", async ({ browser }) => {
  test.setTimeout(180_000)
  const agency = await browser.newContext({ storageState: sessionFile("agencyAdmin") })
  const invited = await agency.request.post("/api/agency/rfp/magic-link", {
    headers: { origin: new URL(m.appBaseUrl).origin },
    data: {
      project_id: ids.projectA,
      vendor_email: actorEmail(loadConfig().testEmailBase!, m.runId, `look-guest-${Date.now().toString(36)}`),
      vendor_name: "Alex Reed",
      scope_item_name: "Aerial filming",
      scope_item_description: "One day of filming from the air (test).",
      require_terms_disclosure: false,
    },
  })
  const { token } = (await invited.json()) as { token: string }
  await agency.close()

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await phone.newPage()
  await page.goto(`/rfp/respond/${token}`)
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined)
  await page.screenshot({ path: path.join(OUT, "guest-request-phone.png"), fullPage: true })
  expect(await tooWide(page)).toEqual([])
  await page.getByRole("tab", { name: /your bid|my bid/i }).click()
  const file = Buffer.alloc(6 * 1024 * 1024)
  file.write("%PDF-1.4\n")
  const field = page.locator('input[type="file"]').first()
  if (!(await field.count())) await page.getByRole("button", { name: /attachments/i }).first().click({ timeout: 10_000 })
  await field.setInputFiles({ name: "reel.pdf", mimeType: "application/pdf", buffer: file })
  await expect(page.getByText("reel.pdf")).toBeVisible({ timeout: 60_000 })
  await page.screenshot({ path: path.join(OUT, "guest-form-phone.png"), fullPage: true, style: "nextjs-portal{display:none}" })
  expect(await tooWide(page)).toEqual([])
  await page.getByPlaceholder(/describe your approach/i).fill("We film from the air with two licensed pilots (test).")
  await page.getByPlaceholder(/50,000/).fill("12000")
  await page.getByPlaceholder(/weeks from kickoff/i).fill("Two weeks")
  await page.locator("#guest-bid-form button[type=submit]").click()
  await expect(page.getByRole("heading", { name: /^Your bid for / })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/has your bid and answers by email/)).toBeVisible()
  await page.screenshot({ path: path.join(OUT, "guest-sent-phone.png"), fullPage: true })
  expect(await tooWide(page)).toEqual([])
  await phone.close()
})
