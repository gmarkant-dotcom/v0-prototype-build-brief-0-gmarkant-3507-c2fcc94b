/**
 * Reads the scenario tool's configuration from `.env.scenario` and nothing else.
 *
 * It never opens `.env.local`, `.env`, `.env.production` or any other environment file, and it
 * refuses a path that names one. The file is git-ignored by the `.env*` rule in `.gitignore`.
 * Values already in the process environment win, so a CI runner can pass them without a file.
 */
import fs from "node:fs"
import path from "node:path"

export const SCENARIO_ENV_FILE = ".env.scenario"

export type ScenarioConfig = {
  target: string | undefined
  supabaseUrl: string | undefined
  anonKey: string | undefined
  serviceRoleKey: string | undefined
  stagingRefs: string[]
  appBaseUrl: string | undefined
  /** Exact addresses or `*` patterns, e.g. `qa+*@example.com`. */
  emailAllow: string[]
  /** Addresses the app hard-codes (cc), recorded in a captured email but never sent to. */
  emailCaptureOnly: string[]
  /** capture (default): nothing leaves. send: allow-listed recipients only, staging key only. */
  emailMode: "capture" | "send"
  /** Base address for test accounts; each actor gets base+<run>-<actor>@domain. */
  testEmailBase: string | undefined
  blobToken: string | undefined
  blobStoreId: string | undefined
  resendKey: string | undefined
  anthropicKey: string | undefined
  /** Where `pnpm scenario:serve` listens. */
  servePort: number
  /** The owner confirms a remote target has no RESEND_API_KEY (no email can leave it). */
  remoteEmailDisabled: boolean
  /** Vercel "Protection Bypass for Automation" secret, for a protected preview. Sent as a header. */
  vercelBypass: string | undefined
}

/** Refuses any env file other than .env.scenario (or a sibling starting with .env.scenario). */
export function assertScenarioEnvPath(file: string): void {
  const base = path.basename(file)
  if (!base.startsWith(SCENARIO_ENV_FILE)) {
    throw new Error(`Refusing to read ${base}: the scenario tool reads ${SCENARIO_ENV_FILE} only.`)
  }
  if (/\.(local|production|development|preview)$/.test(base)) {
    throw new Error(`Refusing to read ${base}: it looks like an application environment file.`)
  }
}

/** Minimal KEY=VALUE parser: no expansion, no multi-line values, `#` comments. */
export function parseEnvText(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith("#")) continue
    const eq = line.indexOf("=")
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    out[key] = value
  }
  return out
}

function list(value: string | undefined): string[] {
  return (value || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

export function configFromValues(v: Record<string, string | undefined>): ScenarioConfig {
  return {
    target: v.SCENARIO_TARGET,
    supabaseUrl: v.SCENARIO_SUPABASE_URL,
    anonKey: v.SCENARIO_SUPABASE_ANON_KEY,
    serviceRoleKey: v.SCENARIO_SUPABASE_SERVICE_ROLE_KEY,
    stagingRefs: list(v.SCENARIO_STAGING_REFS),
    appBaseUrl: v.SCENARIO_APP_URL?.replace(/\/$/, ""),
    emailAllow: list(v.SCENARIO_EMAIL_ALLOW),
    emailCaptureOnly: list(v.SCENARIO_EMAIL_CAPTURE_ONLY),
    emailMode: v.SCENARIO_EMAIL_MODE === "send" ? "send" : "capture",
    testEmailBase: v.SCENARIO_TEST_EMAIL_BASE?.trim().toLowerCase(),
    blobToken: v.SCENARIO_BLOB_READ_WRITE_TOKEN || undefined,
    blobStoreId: v.SCENARIO_BLOB_STORE_ID || undefined,
    resendKey: v.SCENARIO_RESEND_API_KEY || undefined,
    anthropicKey: v.SCENARIO_ANTHROPIC_API_KEY || undefined,
    servePort: Number(v.SCENARIO_SERVE_PORT || 3100),
    remoteEmailDisabled: v.SCENARIO_REMOTE_EMAIL_DISABLED === "yes",
    vercelBypass: v.SCENARIO_VERCEL_BYPASS_SECRET || undefined,
  }
}

/** Loads .env.scenario from the repository root, then lets the process environment override. */
export function loadConfig(root = process.cwd(), file = process.env.SCENARIO_ENV_FILE || SCENARIO_ENV_FILE): ScenarioConfig {
  assertScenarioEnvPath(file)
  const full = path.resolve(root, file)
  const fromFile = fs.existsSync(full) ? parseEnvText(fs.readFileSync(full, "utf8")) : {}
  const merged: Record<string, string | undefined> = { ...fromFile }
  for (const [k, val] of Object.entries(process.env)) {
    if (k.startsWith("SCENARIO_")) merged[k] = val
  }
  return configFromValues(merged)
}
