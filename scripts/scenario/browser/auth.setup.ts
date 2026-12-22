/**
 * Test 1 of 7. Signs each role in ONCE through the real login page and saves the session, which
 * the specs then reuse. The password comes from the run's git-ignored secrets file.
 */
import { expect, test as setup } from "@playwright/test"
import { currentRun, ROLES, sessionFile } from "./session"

setup("sign in once per role through the login page", async ({ browser }) => {
  const { m, secrets } = currentRun()
  for (const role of ROLES) {
    const actor = m.actors.find((a) => a.key === role)
    if (!actor || !secrets[role]) throw new Error(`Run ${m.runId} has no account or password for ${role}`)
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.goto("/auth/login")
    await page.locator('input[type="email"]').fill(actor.email)
    await page.locator('input[type="password"]').fill(secrets[role])
    await page.getByRole("button", { name: "Sign In" }).click()
    await page.waitForURL(role === "agencyAdmin" ? /\/agency/ : /\/partner/, { timeout: 30_000 })
    await expect(page).not.toHaveURL(/\/auth\//)
    await context.storageState({ path: sessionFile(role) })
    await context.close()
  }
})
