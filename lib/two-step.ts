/**
 * TWO-STEP SIGN-IN, DECIDED ON THE SERVER. Somebody who has turned it on and has given only the password
 * holds a session that is real but not finished. Until they give the code, the server treats them as not
 * signed in: pages lead to the code page (middleware.ts), and routes answer 401 (lib/supabase/server.ts).
 *
 * Both facts come from the authentication service. The factors are on the user it returned for this token,
 * and how strongly the session was proved ("aal") is inside the token it has just accepted. Nothing a browser
 * can write is used. Somebody without a verified factor is answered from the user alone, with no extra wait.
 */
type Person = { id: string; factors?: { status: string }[] | null }

/** What the token says about itself. Read only after the authentication service has accepted that token. */
function claimsOf(accessToken: string): { aal?: unknown; sub?: unknown } {
  try {
    const part = accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (ch) => ch.charCodeAt(0))))
  } catch {
    return {}
  }
}

export const hasSecondStep = (person: Person) => (person.factors ?? []).some((f) => f.status === "verified")

/** True when the code is still owed. A token that cannot be read, or is another person's, owes it too. */
export function owesCode(person: Person, accessToken: string | null | undefined): boolean {
  if (!hasSecondStep(person)) return false
  const claims = claimsOf(accessToken ?? "")
  return claims.aal !== "aal2" || claims.sub !== person.id
}

type AuthClient = {
  auth: {
    getSession(): Promise<{ data: { session: { access_token: string } | null } }>
  }
}

/** The same question for the session a client has just had accepted. */
export async function sessionOwesCode(client: AuthClient, person: Person): Promise<boolean> {
  if (!hasSecondStep(person)) return false
  const { data } = await client.auth.getSession()
  return owesCode(person, data.session?.access_token)
}

/** Where the code is asked for, and back to `path` afterwards. */
export const codePage = (path: string) => `/auth/mfa-verify?${new URLSearchParams({ next: path })}`
