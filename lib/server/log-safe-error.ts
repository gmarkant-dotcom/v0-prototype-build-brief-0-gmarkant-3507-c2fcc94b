/**
 * An error as one line of text that is safe to log on a route that handles guest links.
 *
 * A guest link's token is all a visitor needs to open the invitation, and it is also a folder name in
 * file storage (`rfp-guest-uploads/{token}/...`). A storage error can quote the address it was working
 * on, so the raw error object is never logged on those routes: only its name and its message, with the
 * token taken out of any address in it.
 */
export function logSafeError(error: unknown): { name: string; message: string } {
  const name = error instanceof Error ? error.name : typeof error
  const message = error instanceof Error ? error.message : String(error)
  return { name, message: withoutGuestToken(message) }
}

/** A route's own pattern, "/rfp/respond/[token]", holds no token and stays readable. */
export function withoutGuestToken(text: string): string {
  return text
    .replace(/(rfp-guest-uploads(?:\/|%2F))[^/%?#\s"'<>]+/gi, "$1[removed]")
    // A link can also be the encoded `next` of a sign-in address, so each slash has two spellings.
    .replace(/((?:\/|%2F)rfp(?:\/|%2F)(?:(?:guest|respond)(?:\/|%2F))?)(?!guest\b|respond\b|upload\b|file\b|magic-link\b|\[)[^/%?&#\s"'<>]+/gi, "$1[removed]")
    .replace(/((?:\/|%2F)(?:invitation|join)(?:\/|%2F))(?!\[)[^/%?&#\s"'<>]+/gi, "$1[removed]")
    .replace(/((?:[?&]|%3F|%26)(?:token|invite)(?:=|%3D))[^&#%\s"'<>]+/gi, "$1[removed]")
}
