/**
 * `pnpm scenario:serve [--with-ai]`. Starts the app locally against the STAGING project, with the
 * scenario preload (server-preload.cjs) so the app's emails are captured, not sent, and AI calls
 * are stubbed. Changes no application file.
 *
 * The child process gets a CONSTRUCTED environment, not this one: only what the app needs, all
 * from .env.scenario. It refuses to start while any other .env file sits in the project root,
 * because Next.js would load it and could fill a gap with a production key (for example
 * BLOB_READ_WRITE_TOKEN). Those files are checked for existence only and never opened.
 */
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { loadConfig } from "./config"
import { CAPTURE_DIR } from "./runner"
import { checkBlobStore, checkTarget } from "./safety"

export function strayEnvFiles(root: string): string[] {
  return fs.readdirSync(root).filter((name) => name.startsWith(".env") && !name.startsWith(".env.scenario"))
}

export function serve(withAi: boolean): void {
  const root = process.cwd()
  const cfg = loadConfig(root)
  const decision = checkTarget({ ...cfg, appBaseUrl: `http://localhost:${cfg.servePort}` })
  const reasons = decision.ok ? [] : [...decision.reasons]
  const stray = strayEnvFiles(root)
  if (stray.length) reasons.push(`Other environment files are present (${stray.join(", ")}). Next.js would load them. Run from a clean worktree.`)
  const blob = checkBlobStore(cfg.blobToken, cfg.blobStoreId)
  if (blob) reasons.push(blob)
  if (cfg.emailMode === "send" && !cfg.resendKey) reasons.push("SCENARIO_EMAIL_MODE=send needs SCENARIO_RESEND_API_KEY (a staging-only Resend key).")
  if (withAi && !cfg.anthropicKey) reasons.push("--with-ai needs SCENARIO_ANTHROPIC_API_KEY.")
  if (cfg.appBaseUrl && cfg.appBaseUrl !== `http://localhost:${cfg.servePort}`) {
    reasons.push(`SCENARIO_APP_URL should be http://localhost:${cfg.servePort} when using the local scenario server (got ${cfg.appBaseUrl}).`)
  }
  if (reasons.length) {
    console.error(`Refusing to start the scenario server:\n  - ${reasons.join("\n  - ")}`)
    process.exit(2)
  }

  const passthrough = ["PATH", "HOME", "TMPDIR", "LANG", "TERM", "SHELL", "USER"]
  const env: NodeJS.ProcessEnv = { NODE_ENV: "development" }
  for (const k of passthrough) if (process.env[k]) env[k] = process.env[k] as string
  Object.assign(env, {
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: cfg.supabaseUrl!,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: cfg.anonKey!,
    SUPABASE_SERVICE_ROLE_KEY: cfg.serviceRoleKey!,
    NEXT_PUBLIC_SITE_URL: `http://localhost:${cfg.servePort}`,
    NEXT_PUBLIC_APP_URL: `http://localhost:${cfg.servePort}`,
    // The error collector is a listener inside the server itself (server-preload.cjs). Nothing leaves.
    NEXT_PUBLIC_SENTRY_DSN: `http://scenario@127.0.0.1:${cfg.servePort + 40000}/1`,
    SCENARIO_COLLECTOR_PORT: String(cfg.servePort + 40000),
    COLLEAGUE_INVITATIONS: "true",
    // A placeholder key makes the app attempt its sends, which the preload captures. If the preload
    // were ever missing, Resend would refuse the placeholder: nothing could be delivered.
    RESEND_API_KEY: cfg.emailMode === "send" ? cfg.resendKey! : "re_scenario_placeholder_not_a_key",
    ANTHROPIC_API_KEY: withAi ? cfg.anthropicKey! : "sk-ant-scenario-placeholder-not-a-key",
    NODE_OPTIONS: `--require ${path.join(root, "scripts", "scenario", "server-preload.cjs")}`,
    SCENARIO_CAPTURE_DIR: CAPTURE_DIR,
    SCENARIO_EMAIL_MODE: cfg.emailMode,
    SCENARIO_EMAIL_ALLOW: cfg.emailAllow.join(","),
    SCENARIO_EMAIL_CAPTURE_ONLY: cfg.emailCaptureOnly.join(","),
    SCENARIO_WITH_AI: withAi ? "1" : "0",
  })
  if (cfg.blobToken) env.BLOB_READ_WRITE_TOKEN = cfg.blobToken

  fs.mkdirSync(CAPTURE_DIR, { recursive: true })
  const marker = path.join(CAPTURE_DIR, "server.json")
  const next = path.join(root, "node_modules", ".bin", "next")
  const child = spawn(next, ["dev", "-p", String(cfg.servePort)], { cwd: root, env, stdio: "inherit" })
  fs.writeFileSync(
    marker,
    JSON.stringify({ port: cfg.servePort, pid: child.pid, startedAt: new Date().toISOString(), emailMode: cfg.emailMode, withAi, supabaseRef: decision.ok ? decision.ref : null }, null, 2) + "\n"
  )
  console.log(`scenario server on http://localhost:${cfg.servePort} (staging ${decision.ok ? decision.ref : "?"}, email ${cfg.emailMode}, AI ${withAi ? "on" : "stubbed"})`)
  const cleanup = () => {
    try {
      fs.rmSync(marker, { force: true })
    } catch {
      /* already gone */
    }
  }
  child.on("exit", (code) => {
    cleanup()
    process.exit(code ?? 0)
  })
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      child.kill(sig)
    })
  }
}
