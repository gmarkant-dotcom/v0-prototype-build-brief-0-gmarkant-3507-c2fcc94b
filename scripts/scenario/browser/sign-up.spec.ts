/**
 * Signing up, as a person fills it in. THE AUTHENTICATION SERVICE IS NEVER REACHED: every call to it is
 * answered here, because a real sign-up makes that service send a real email.
 */
import { expect, test, type Page } from "@playwright/test"

type Answer = { status: number; body: unknown }
const USER = { id: "00000000-0000-4000-8000-000000000001", aud: "authenticated", email: "x", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" }

/** Answers the authentication service's calls and lists the ones that were made. */
async function pretend(page: Page, answer: (path: string, body: any) => Answer): Promise<{ path: string; body: any }[]> {
  const calls: { path: string; body: any }[] = []
  await page.route("**/auth/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/auth/v1", "")
    const body = route.request().postDataJSON?.() ?? null
    if (route.request().method() === "POST") calls.push({ path, body })
    const { status, body: out } = answer(path, body)
    await route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(out) })
  })
  return calls
}

async function fill(page: Page) {
  await page.getByLabel("Full Name").fill("Jordan Vale")
  await page.getByLabel("Company Name").fill("Vale Studio (test)")
  await page.getByLabel("Email Address").fill("new.person@example.com")
  await page.getByLabel("Password", { exact: true }).fill("a-long-password-9")
}

test("sign-up says what is wrong beside the field and keeps what was typed", async ({ page }) => {
  const calls = await pretend(page, () => ({ status: 200, body: { ...USER, identities: [{ id: "1" }] } }))
  await page.goto("/auth/sign-up")
  await page.getByRole("button", { name: /we run client projects/i }).click()
  await page.getByLabel("Full Name").fill("Jordan Vale")
  await page.getByLabel(/LinkedIn/).fill("not an address")
  await page.getByLabel("Email Address").fill("jordan")
  await page.getByLabel("Password", { exact: true }).fill("short")
  await page.getByRole("button", { name: "Create your account" }).click()
  await expect(page.getByText("Enter the name of your company", { exact: false })).toBeVisible()
  await expect(page.getByText("This is not a web address", { exact: false })).toBeVisible()
  await expect(page.getByText("Enter your email address, like", { exact: false })).toBeVisible()
  await expect(page.getByText("Use at least 8 characters.")).toBeVisible()
  await expect(page.getByText("Tick both boxes", { exact: false })).toBeVisible()
  await expect(page.getByLabel("Company Name")).toBeFocused()
  await expect(page.getByLabel("Full Name")).toHaveValue("Jordan Vale")
  expect(calls).toEqual([])
})

test("sign-up works without LinkedIn, names the address, and waits a minute before sending again", async ({ page }) => {
  const calls = await pretend(page, () => ({ status: 200, body: { ...USER, identities: [{ id: "1" }] } }))
  await page.goto("/auth/sign-up")
  await page.getByRole("button", { name: /we run client projects/i }).click()
  await fill(page)
  for (const box of await page.getByRole("checkbox").all()) await box.click()
  await page.getByRole("button", { name: "Create your account" }).dblclick()
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText("new.person@example.com")).toBeVisible()
  await expect(page.getByText(/within one business day/)).toBeVisible()
  await expect(page.getByRole("button", { name: /again in \d+ seconds/ })).toBeDisabled()
  const made = calls.filter((c) => c.path === "/signup")
  expect(made.length).toBe(1)
  expect(made[0].body.data.company_linkedin_url).toBeNull()
  expect(made[0].body.data.role).toBe("agency")
})

test("an address that has an account is told beside the email field, with the way in", async ({ page }) => {
  await pretend(page, () => ({ status: 200, body: { ...USER, identities: [] } }))
  await page.goto("/auth/sign-up")
  await page.getByRole("button", { name: /send them bids/i }).click()
  await fill(page)
  for (const box of await page.getByRole("checkbox").all()) await box.click()
  await page.getByRole("button", { name: "Create your account" }).click()
  await expect(page.getByText("This address already has an account.")).toBeVisible()
  await expect(page.getByRole("link", { name: "Sign in instead" })).toHaveAttribute("href", /email=new.person/)
  await expect(page.getByLabel("Company Name")).toHaveValue("Vale Studio (test)")
})

test("asking for the email again says the same for every address", async ({ browser }) => {
  const said: string[] = []
  const answers: Answer[] = [
    { status: 200, body: {} },
    { status: 429, body: { code: 429, error_code: "over_email_send_rate_limit", msg: "For security purposes, you can only request this after 30 seconds." } },
    { status: 400, body: { code: 400, error_code: "validation_failed", msg: "User already confirmed" } },
  ]
  for (const answer of answers) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await pretend(page, () => answer)
    await page.goto("/auth/error?reason=expired")
    await page.getByLabel(/Email address you signed up with/).fill("somebody@example.com")
    await page.getByRole("button", { name: "Send the email again" }).click()
    said.push((await page.getByRole("status").filter({ hasText: "somebody@example.com" }).textContent()) ?? "")
    await page.reload()
    await expect(page.getByRole("button", { name: /again in \d+ seconds/ })).toBeDisabled()
    await context.close()
  }
  expect(new Set(said).size).toBe(1)
  expect(said[0]).toContain("If somebody@example.com still needs confirming")
})

test("a link that was sent again confirms, and leads to signing in with the invitation kept", async ({ page }) => {
  await pretend(page, () => ({ status: 401, body: {} }))
  await page.goto("/auth/error?reason=link&next=%2Fpartner%2Frfps#access_token=not-a-real-one&type=signup")
  await expect(page.getByRole("heading", { name: "Your email is confirmed" })).toBeVisible()
  expect(page.url()).toContain("next=%2Fpartner%2Frfps")
  expect(page.url()).not.toContain("access_token")
})
