/**
 * Playwright pass for what only a browser proves (7 tests, the brief allows 8). Run after a
 * scenario run reached the bids stage:
 *
 *   pnpm scenario:create --stage bids
 *   pnpm scenario:browser
 *
 * The target gate runs when this file loads, before any browser starts. Sessions are signed in
 * once per role by auth.setup.ts and saved under .scenario/browser/ (git-ignored).
 */
import { defineConfig, devices } from "@playwright/test"
import { loadConfig } from "../config"
import { checkTarget } from "../safety"

const cfg = loadConfig()
const gate = checkTarget(cfg)
if (!gate.ok) throw new Error(`Refusing to start the browser pass:\n  - ${gate.reasons.join("\n  - ")}`)

export default defineConfig({
  testDir: __dirname,
  outputDir: `${__dirname}/test-results`,
  reporter: [["list"], ["html", { outputFolder: `${__dirname}/playwright-report`, open: "never" }]],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  use: {
    baseURL: cfg.appBaseUrl,
    trace: "retain-on-failure",
    extraHTTPHeaders: cfg.vercelBypass ? { "x-vercel-protection-bypass": cfg.vercelBypass, "x-vercel-set-bypass-cookie": "true" } : undefined,
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    { name: "portals", testMatch: /portals\.spec\.ts/, dependencies: ["setup"], use: { ...devices["Desktop Chrome"] } },
  ],
})
