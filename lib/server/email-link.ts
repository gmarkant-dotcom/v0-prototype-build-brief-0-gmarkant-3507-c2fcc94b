/**
 * THE PROOF INSIDE A LINK FROM THE SIGN-IN SERVICE'S EMAILS (token_hash), from the moment the link is opened
 * until the person presses the button on /auth/continue. docs/supabase-email-templates.md has the templates.
 */
import type { NextResponse } from "next/server"

export const EMAIL_LINK_COOKIE = "ligament-email-link"
/** As long as the links themselves are good for. */
const KEPT_SECONDS = 60 * 60

/** The kinds our emails send. A change of address is not one: no page offers it. */
const TYPES = ["signup", "email", "recovery", "invite", "magiclink"] as const
export type EmailLink = { tokenHash: string; type: (typeof TYPES)[number] }

function checked(tokenHash: string | null, type: string | null): EmailLink | null {
  const known = TYPES.find((t) => t === type)
  return known && tokenHash && /^[\w-]{16,200}$/.test(tokenHash) ? { tokenHash, type: known } : null
}

/** From the address of the link, or from the cookie. */
export function readEmailLink(from: URLSearchParams | string | undefined): EmailLink | null {
  if (from === undefined) return null
  if (typeof from !== "string") return checked(from.get("token_hash"), from.get("type"))
  const [type, tokenHash] = from.split(".")
  return checked(tokenHash ?? null, type)
}

export function writeEmailLink(response: NextResponse, link: EmailLink): void {
  response.cookies.set(EMAIL_LINK_COOKIE, `${link.type}.${link.tokenHash}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/auth",
    maxAge: KEPT_SECONDS,
  })
}

/**
 * What the link says, with what is inside its "to". Our templates cannot take the address apart that the page
 * asked to come back to, so they hand it over whole. Only its path and its words are read, never its server.
 */
export function emailLinkParams(address: string): URLSearchParams {
  const own = new URL(address).searchParams
  const to = own.get("to")
  if (!to) return own
  own.delete("to")
  let back: URL
  try {
    back = new URL(to, address)
  } catch {
    return own
  }
  const all = back.pathname === "/auth/callback" ? new URLSearchParams(back.searchParams) : new URLSearchParams()
  if (back.pathname !== "/auth/callback" && back.pathname !== "/") all.set("next", back.pathname + back.search)
  // The proof and its type come from the link itself, never from the address inside it.
  for (const key of ["token_hash", "type", "code", "to"]) all.delete(key)
  for (const [key, value] of own) all.set(key, value)
  return all
}
