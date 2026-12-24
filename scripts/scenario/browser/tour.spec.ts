/**
 * LOOKING AT PAGES. Signs people of a run in and takes a picture of each page they are sent to, at 1280 and
 * 390 pixels wide. The pictures are for a person to look at; what a machine can see is printed beside them:
 * the heading, sideways scrolling, buttons too small for a thumb, raw values and browser errors.
 *
 *   .scenario/tour.json:  [{ "run": "scn...", "person": "agencyAdmin", "pages": ["/agency/dashboard"] }]
 *   pnpm scenario:browser --project tour      pictures and notes-*.txt in .scenario/browser/tour/
 *
 * `person` is an actor of the run, the suffix of somebody added during it, or null for nobody signed in.
 */
import fs from "node:fs"
import path from "node:path"
import { test, type Browser, type Page } from "@playwright/test"
import { loadConfig } from "../config"
import { loadManifest, loadSecrets, SCENARIO_DIR } from "../manifest"
import { actorEmail } from "../runner"

type Stop = { run?: string; person: string | null; pages: string[]; widths?: number[]; /** The project chosen in the agency's menu. */ project?: string }
/** A guest link opens a request for whoever holds it, so it is never printed and never in a file name. */
const quiet = (at: string) => at.split("?")[0].replace(/^(\/(?:invitation|join|rfp\/respond))\/([^/]+)/, (_, page, token) => `${page}/link-${[...token].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 9973, 7)}`)
const file = path.join(SCENARIO_DIR, "tour.json")
const stops: Stop[] = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : []
const PICTURES = path.join(SCENARIO_DIR, "browser", "tour")
const WIDTHS = [1280, 390]

async function sessionOf(browser: Browser, stop: Stop) {
  if (!stop.person) return undefined
  const m = loadManifest(stop.run)
  const page = await (await browser.newContext()).newPage()
  await page.goto("/auth/login")
  await page.locator('input[type="email"]').fill(actorEmail(loadConfig().testEmailBase!, m.runId, stop.person))
  await page.locator('input[type="password"]').fill(loadSecrets(m.runId)[stop.person])
  await page.getByRole("button", { name: "Sign In" }).click()
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/"), { timeout: 45_000 })
  const state = await page.context().storageState()
  await page.context().close()
  return state
}

const seen = (page: Page) =>
  page.evaluate(() => {
    const visible = (el: Element) => (el as HTMLElement).offsetParent !== null
    const small = [...document.querySelectorAll("main button, main a[class*='rounded'], [role=dialog] button")]
      .filter((el) => visible(el) && getComputedStyle(el).display !== "inline" && !/switch|checkbox|radio/.test(el.getAttribute("role") ?? "") && el.getBoundingClientRect().height < 32)
      .map((el) => (el.textContent || el.getAttribute("aria-label") || "?").trim().slice(0, 30))
    const unnamed = [...document.querySelectorAll("input:not([type=hidden]), select, textarea")].filter(
      (el) => visible(el) && !(el as HTMLInputElement).labels?.length && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby")
    ).length
    const mute = [...document.querySelectorAll("button, a[href]")].filter(
      (el) => visible(el) && !(el as HTMLButtonElement).labels?.length && !el.textContent?.trim() && !el.getAttribute("aria-label") && !el.getAttribute("title") && !el.querySelector("img[alt]:not([alt='']), svg[aria-label], [aria-label]")
    ).length
    return {
      headings: [...document.querySelectorAll("h1")].filter(visible).map((h) => h.textContent?.trim()).join(" | "),
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      raw: document.body.innerText.match(/\bundefined\b|\bnull\b|\bNaN\b|\[object Object\]|Invalid Date|coming soon/gi) ?? [],
      small: [...new Set(small)].slice(0, 6),
      unnamed,
      mute,
    }
  })

for (const [n, stop] of stops.entries()) {
  test(`tour ${n + 1}: ${stop.person ?? "nobody"}`, async ({ browser }) => {
    test.setTimeout(420_000)
    const state = await sessionOf(browser, stop)
    fs.mkdirSync(PICTURES, { recursive: true })
    const lines: string[] = []
    const visit = async (width: number) => {
      const context = await browser.newContext({ storageState: state, viewport: { width, height: width < 500 ? 844 : 900 }, isMobile: width < 500, hasTouch: width < 500 })
      if (stop.project) await context.addInitScript((id) => window.localStorage.setItem("selectedProjectId", id), stop.project)
      const page = await context.newPage()
      const errors: string[] = []
      page.on("pageerror", (e) => errors.push(e.message.slice(0, 120)))
      page.on("response", (r) => r.status() >= 500 && errors.push(`${r.status()} ${new URL(r.url()).pathname}`))
      for (const at of stop.pages) {
        errors.length = 0
        await page.goto(at, { waitUntil: "domcontentloaded" })
        await page.waitForLoadState("networkidle", { timeout: 6_000 }).catch(() => {})
        // A page still loading proves nothing about the page.
        await page.waitForFunction(() => !/\bLoading\b/i.test(document.body.innerText) && !document.querySelector("main .animate-spin"), undefined, { timeout: 25_000 }).catch(() => errors.push("STILL LOADING after 25 seconds"))
        await page.waitForTimeout(600)
        const s = await seen(page)
        // The shells scroll inside themselves: grow the window to the content, so the picture holds all of it.
        const tall = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, ...[...document.querySelectorAll("main, [class*='overflow-y-auto'], [class*='overflow-auto']")].map((el) => el.scrollHeight)))
        await page.setViewportSize({ width, height: Math.min(Math.max(tall, 700), 5000) })
        await page.waitForTimeout(200)
        const name = `${stop.person ?? "nobody"}${quiet(at).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "id").replace(/[^\w-]+/g, "_").slice(0, 60)}-${width}.png`
        await page.screenshot({ path: path.join(PICTURES, name) })
        await page.setViewportSize({ width, height: width < 500 ? 844 : 900 })
        const landed = quiet(new URL(page.url()).pathname)
        lines.push(
          [
            `${quiet(at)} @${width}: "${s.headings}"`,
            landed !== quiet(at) && `LANDED ON ${landed}`,
            s.sideways > 1 && `SIDEWAYS ${s.sideways}px`,
            s.raw.length && `RAW ${[...new Set(s.raw)].join(",")}`,
            width < 500 && s.small.length && `small: ${s.small.join(" / ")}`,
            s.unnamed && `${s.unnamed} fields without a label`,
            s.mute && `${s.mute} buttons without a name`,
            errors.length && `ERRORS ${[...new Set(errors)].join("; ")}`,
          ]
            .filter(Boolean)
            .join(" · ")
        )
      }
      await context.close()
    }
    await Promise.all((stop.widths ?? WIDTHS).map(visit))
    console.log(lines.sort().join("\n"))
    fs.writeFileSync(path.join(PICTURES, `notes-${n + 1}-${stop.person ?? "nobody"}.txt`), lines.join("\n") + "\n")
  })
}
