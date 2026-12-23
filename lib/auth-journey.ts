import { safeReturnPath } from "@/lib/safe-return-path"

/**
 * WHAT A PERSON WAS DOING BEFORE THEY HAD TO SIGN IN OR SIGN UP.
 *
 * Every page under /auth reads it from its address and passes all of it on to the next one, so an
 * invitation survives sign-up, a wrong password, a forgotten password, the two-step code and a
 * change of mind between signing in and signing up. Pure, and safe in the browser.
 *
 * Nothing here is trusted: the invitation is checked again on the server when it is opened, and a
 * return path is only ever a path inside this site.
 */
const CARRIED = ["invite", "email", "nda", "scope", "agency", "invite_type", "source"] as const
type CarriedKey = (typeof CARRIED)[number]

export type AuthJourney = Record<CarriedKey, string> & {
  /** A path inside this site, or "". */
  next: string
}

type Params = { get(name: string): string | null }

export function readJourney(params: Params): AuthJourney {
  const out = {} as AuthJourney
  for (const key of CARRIED) out[key] = (params.get(key) || "").trim().slice(0, 500)
  out.email = out.email.toLowerCase()
  if (!/^[\w-]{8,100}$/.test(out.invite)) out.invite = ""
  out.next = safeReturnPath(params.get("next") || params.get("redirect"), "")
  // The invitation's own page can be the return path. Read it as the invitation, so there is one answer.
  const fromNext = /^\/invitation\/([\w-]{8,100})$/.exec(out.next)
  if (fromNext && !out.invite) out.invite = fromNext[1]
  return out
}

/** `path` with the whole journey on it. `extra` adds to it or replaces parts of it. */
export function withJourney(path: string, journey: AuthJourney, extra: Record<string, string> = {}): string {
  const all: Record<string, string> = { ...journey, ...extra }
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(all)) if (value) qs.set(key, value)
  const text = qs.toString()
  return text ? `${path}?${text}` : path
}

/** The page that opens an invitation, whoever is looking at it. The button in the email leads here. */
export function invitationPath(token: string): string {
  return `/invitation/${encodeURIComponent(token)}`
}

/** Where this person was going, or "" when they came for nothing in particular. */
export function journeyDestination(journey: AuthJourney): string {
  if (journey.invite) return invitationPath(journey.invite)
  if (journey.next) return journey.next
  return journey.invite_type === "partnership" ? "/partner/invitations" : ""
}
