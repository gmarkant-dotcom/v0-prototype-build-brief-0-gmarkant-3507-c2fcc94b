/**
 * Where to send somebody afterwards, when the answer came in with the request.
 *
 * Only a path inside this site is accepted. Anything else gives the caller's own fallback, so a bad
 * value costs a person their place and never sends them elsewhere. Pure, and safe in the browser.
 *
 * Accepted:  /partner/rfps   /join/abc   /agency/pool?import=email   /a?next=%2Fb
 * Refused:   a full address, "//", a backslash, control characters, any of those written in
 *            encoded form in the path, "." and ".." path parts, and anything longer than 2,000
 *            characters.
 *
 * The query string may contain an encoded slash: a path kept inside it is checked again where it
 * is used.
 */
const MAX_LENGTH = 2000
// Deep enough for a value encoded more than once on the way here. What is still encoded after this
// is refused.
const MAX_DECODES = 3

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/

function isInsidePath(path: string): boolean {
  return path.startsWith("/") && !path.includes("//") && !FORBIDDEN.test(path) && !path.split("/").some((part) => part === "." || part === "..")
}

export function safeReturnPath<F extends string>(value: unknown, fallback: F): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_LENGTH) return fallback
  if (FORBIDDEN.test(value)) return fallback

  let path = value.split(/[?#]/, 1)[0]
  const slashes = (path.match(/\//g) ?? []).length
  for (let i = 0; i <= MAX_DECODES; i++) {
    if (!isInsidePath(path)) return fallback
    let decoded: string
    try {
      decoded = decodeURIComponent(path)
    } catch {
      return fallback
    }
    if (decoded === path) break
    if (i === MAX_DECODES) return fallback
    // An encoded slash adds a path part that was not visible in the value.
    if ((decoded.match(/\//g) ?? []).length !== slashes) return fallback
    path = decoded
  }

  try {
    const base = "https://this-site.invalid"
    if (new URL(value, base).origin !== base) return fallback
  } catch {
    return fallback
  }
  return value
}
