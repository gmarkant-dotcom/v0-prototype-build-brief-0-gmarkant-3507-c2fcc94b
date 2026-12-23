import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { createClient } from "@/lib/supabase/server"
import { resolveAgencyGate } from "@/lib/entitlements"
import { safeReturnPath } from "@/lib/safe-return-path"
import { encrypt } from "@/lib/token-encryption"
import type { MailboxConnectError } from "@/lib/mailbox-connect-messages"

/**
 * Connecting a mailbox, for Google and Microsoft alike.
 *
 * WHO THE MAILBOX IS SAVED FOR is decided only by the signed-in session, once when the person starts
 * and again when they come back. The link that travels through Google or Microsoft (the "state")
 * carries two things: a random one-time value, and the page to return to. It names nobody.
 *
 * THE ONE-TIME VALUE ties the return to the start. When a person starts, their browser gets a cookie
 * holding a hash of the one-time value and their own user id. On return, the value in the link and
 * the user id of the session must give that same hash. So the return is refused in another browser,
 * for another signed-in person, a second time, and after ten minutes. A refusal saves nothing.
 */
export type MailboxProvider = {
  provider: "google" | "microsoft"
  /** This provider's route. The cookie is sent nowhere else. */
  path: "/api/auth/google-email" | "/api/auth/microsoft-email"
  cookieName: string
  scopes: string
  authUrl: (state: string) => string
  exchangeCode: (code: string) => Promise<{ access_token: string; refresh_token?: string; expires_in: number }>
}

const DEFAULT_RETURN = "/agency/pool"
const COOKIE_SECONDS = 60 * 10

export type MailboxState = { returnUrl: string; nonce: string }

export function encodeMailboxState(state: MailboxState): string {
  return Buffer.from(JSON.stringify({ returnUrl: state.returnUrl, nonce: state.nonce })).toString("base64url")
}

/** Null for anything that is not a state this code made. The return page is checked here, so no
 *  caller can use an unchecked one. */
export function decodeMailboxState(encoded: string | null): MailboxState | null {
  if (!encoded) return null
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<MailboxState> | null
    if (!parsed || typeof parsed.nonce !== "string" || parsed.nonce.length < 32) return null
    return { nonce: parsed.nonce, returnUrl: safeReturnPath(parsed.returnUrl, DEFAULT_RETURN) }
  } catch {
    return null
  }
}

const digest = (value: string) => createHash("sha256").update(value).digest()

/** What the cookie holds: neither the one-time value nor the user id can be read from it. */
export function mailboxCookieValue(nonce: string, userId: string): string {
  return digest(`${nonce}:${userId}`).toString("base64url")
}

export type MailboxReturn =
  | { ok: true; code: string; returnUrl: string }
  | { ok: false; error: MailboxConnectError; reason: string }

/** The whole decision on return, before anything is exchanged or saved. */
export function checkMailboxReturn(input: {
  cookie: string | undefined
  state: string | null
  sessionUserId: string | null
  code: string | null
  providerError: string | null
}): MailboxReturn {
  const state = decodeMailboxState(input.state)
  if (!state) return { ok: false, error: "not_matched", reason: "no usable state" }
  if (!input.sessionUserId) return { ok: false, error: "not_matched", reason: "nobody is signed in" }
  if (!input.cookie) return { ok: false, error: "not_matched", reason: "no cookie from the start of this connection" }
  const expected = mailboxCookieValue(state.nonce, input.sessionUserId)
  if (!timingSafeEqual(digest(input.cookie), digest(expected))) {
    return { ok: false, error: "not_matched", reason: "the cookie does not match this return and this person" }
  }
  if (input.providerError) {
    return { ok: false, error: input.providerError === "access_denied" ? "cancelled" : "connection_failed", reason: "the provider returned an error" }
  }
  if (!input.code) return { ok: false, error: "connection_failed", reason: "no authorization code" }
  return { ok: true, code: input.code, returnUrl: state.returnUrl }
}

function cookieOptions(p: MailboxProvider, maxAge: number) {
  return {
    httpOnly: true,
    // Plain http is only ever a developer's own machine.
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const, // the return is a top-level visit from the provider's own site
    maxAge,
    path: p.path,
  }
}

/** The page that shows the message: the pool, with the import panel open. */
function failurePage(origin: string, error: MailboxConnectError): URL {
  const page = new URL(DEFAULT_RETURN, origin)
  page.searchParams.set("import", "email")
  page.searchParams.set("email_error", error)
  return page
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export async function startMailboxConnect(request: Request, p: MailboxProvider): Promise<NextResponse> {
  const url = new URL(request.url)
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.redirect(new URL("/auth/login?redirect=%2Fagency%2Fpool", url.origin))
    }

    // G1: the active organization must be a paid lead agency. No role column is read. A
    // refused caller is sent back to the agency portal, which shows the upgrade screen.
    const gate = await resolveAgencyGate(user.id, supabase)
    if (!gate.entitled) {
      return NextResponse.redirect(new URL(DEFAULT_RETURN, url.origin))
    }

    const nonce = randomBytes(32).toString("base64url")
    const returnUrl = safeReturnPath(url.searchParams.get("returnUrl"), DEFAULT_RETURN)
    const authUrl = p.authUrl(encodeMailboxState({ nonce, returnUrl }))
    const cookieStore = await cookies()
    cookieStore.set(p.cookieName, mailboxCookieValue(nonce, user.id), cookieOptions(p, COOKIE_SECONDS))
    return NextResponse.redirect(authUrl)
  } catch (error) {
    console.error("[api] failure", { route: p.path, method: "GET", message: messageOf(error) })
    return NextResponse.redirect(failurePage(url.origin, "connection_failed"))
  }
}

export async function finishMailboxConnect(request: Request, p: MailboxProvider): Promise<NextResponse> {
  const route = `${p.path}/callback`
  const url = new URL(request.url)
  const cookieStore = await cookies()
  const cookie = cookieStore.get(p.cookieName)?.value
  // One use only, whatever happens next.
  cookieStore.set(p.cookieName, "", cookieOptions(p, 0))
  const fail = (error: MailboxConnectError, reason: string) => {
    console.error("[api] failure", { route, method: "GET", message: reason })
    return NextResponse.redirect(failurePage(url.origin, error))
  }

  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    const result = checkMailboxReturn({
      cookie,
      state: url.searchParams.get("state"),
      sessionUserId: user?.id ?? null,
      code: url.searchParams.get("code"),
      providerError: url.searchParams.get("error"),
    })
    if (!result.ok) return fail(result.error, result.reason)
    if (!user) return fail("not_matched", "nobody is signed in")

    // The same gate as the start: it may have changed while the person was away.
    const gate = await resolveAgencyGate(user.id, supabase)
    if (!gate.entitled) return NextResponse.redirect(new URL(DEFAULT_RETURN, url.origin))

    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return fail("connection_failed", "Missing Supabase service configuration")
    }
    const service = createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

    const tokens = await p.exchangeCode(result.code)
    const { error: upsertErr } = await service.from("email_connections").upsert(
      {
        user_id: user.id,
        provider: p.provider,
        access_token_encrypted: encrypt(tokens.access_token),
        ...(tokens.refresh_token ? { refresh_token_encrypted: encrypt(tokens.refresh_token) } : {}),
        token_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
        scopes: p.scopes,
        connected_at: new Date().toISOString(),
        status: "active",
      },
      { onConflict: "user_id,provider" }
    )
    if (upsertErr) return fail("connection_failed", upsertErr.message)

    console.log("[api] success", { route, method: "GET", userId: user.id })
    return NextResponse.redirect(new URL(result.returnUrl, url.origin))
  } catch (error) {
    return fail("connection_failed", messageOf(error))
  }
}
