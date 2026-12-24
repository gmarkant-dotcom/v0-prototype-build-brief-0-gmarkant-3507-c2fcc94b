/**
 * A SIGNED-IN TEST USER. Signs in with email and password through the same @supabase/ssr
 * library the app uses (lib/supabase/server.ts), into an in-memory cookie jar, and sends those
 * cookies on every request. The app's routes read the session from exactly these cookies
 * (lib/api-auth.ts:30-38), so nothing in the app is changed or bypassed.
 *
 * `db` is a plain Supabase client carrying the same user's access token: it sees what row level
 * security lets that person see, exactly as the browser client in the app does. The smoke test
 * uses it to try reads and writes a user could make from their own browser console.
 */
import { createServerClient } from "@supabase/ssr"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import type { ScenarioConfig } from "./config"

export type Side = "agency" | "vendor"

export type ApiResult = {
  status: number
  ok: boolean
  json: any
  text: string
  /** Where a redirect goes. Redirects are never followed. */
  location: string | null
  /** The cookies the answer sets, as sent. */
  setCookies: string[]
}

export type CallLog = { actor: string; method: string; path: string; status: number; ms: number }

export class Actor {
  readonly key: string
  readonly label: string
  readonly side: Side
  readonly email: string
  readonly password: string
  userId = ""
  orgId = ""
  ownOrgId = ""
  accessToken = ""
  db!: SupabaseClient
  private jar = new Map<string, string>()

  constructor(opts: { key: string; label: string; side: Side; email: string; password: string }) {
    this.key = opts.key
    this.label = opts.label
    this.side = opts.side
    this.email = opts.email
    this.password = opts.password
  }

  /** `code` finishes a two-step sign-in, as the code page does in the same browser. */
  async signIn(cfg: ScenarioConfig, code?: { factorId: string; now: () => string }): Promise<void> {
    const jar = this.jar
    const ssr = createServerClient(cfg.supabaseUrl!, cfg.anonKey!, {
      cookies: {
        getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
        setAll: (list) => {
          for (const { name, value } of list) {
            if (value) jar.set(name, value)
            else jar.delete(name)
          }
        },
      },
    })
    const { data, error } = await ssr.auth.signInWithPassword({ email: this.email, password: this.password })
    if (error || !data.session) throw new Error(`${this.label} could not sign in: ${error?.message ?? "no session"}`)
    let accessToken = data.session.access_token
    if (code) {
      const second = await ssr.auth.mfa.challengeAndVerify({ factorId: code.factorId, code: code.now() })
      if (second.error || !second.data) throw new Error(`${this.label} could not give the code: ${second.error?.code}`)
      accessToken = second.data.access_token
    }
    this.userId = data.user.id
    this.accessToken = accessToken
    this.db = createClient(cfg.supabaseUrl!, cfg.anonKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    })
  }

  /** The session cookies, for Playwright's saved browser state. */
  cookies(): { name: string; value: string }[] {
    return [...this.jar.entries()].map(([name, value]) => ({ name, value }))
  }

  cookieHeader(): string {
    return [...this.jar.entries()].map(([n, v]) => `${n}=${v}`).join("; ")
  }
}

export class Api {
  readonly log: CallLog[] = []
  constructor(
    private readonly baseUrl: string,
    private readonly bypassSecret?: string
  ) {}

  /** `extraCookies` are sent beside the actor's own session. `logPath` replaces the path in the saved call log. */
  async call(actor: Actor | null, method: string, path: string, body?: unknown, opts: { extraCookies?: string[]; logPath?: string } = {}): Promise<ApiResult> {
    const started = Date.now()
    const headers: Record<string, string> = { origin: this.baseUrl }
    const cookies = [...(actor ? [actor.cookieHeader()] : []), ...(opts.extraCookies ?? [])]
    if (cookies.length) headers.cookie = cookies.join("; ")
    if (this.bypassSecret) headers["x-vercel-protection-bypass"] = this.bypassSecret
    let payload: BodyInit | undefined
    if (body instanceof FormData) {
      payload = body
    } else if (body !== undefined) {
      headers["content-type"] = "application/json"
      payload = JSON.stringify(body)
    }
    const res = await fetch(`${this.baseUrl}${path}`, { method, headers, body: payload, redirect: "manual" })
    const text = await res.text()
    let json: any = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    this.log.push({ actor: actor?.key ?? "anonymous", method, path: opts.logPath ?? path, status: res.status, ms: Date.now() - started })
    return { status: res.status, ok: res.ok, json, text, location: res.headers.get("location"), setCookies: res.headers.getSetCookie() }
  }
}
