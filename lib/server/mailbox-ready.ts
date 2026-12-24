/**
 * Which mailboxes an agency can really connect here. Each provider needs its own two keys, and both need
 * the key the saved connection is encrypted with. With one missing, connecting can only end in an error,
 * so the screens do not offer it.
 */
export type Mailbox = "google" | "microsoft"

const KEYS: Record<Mailbox, readonly string[]> = {
  google: ["GOOGLE_EMAIL_CLIENT_ID", "GOOGLE_EMAIL_CLIENT_SECRET"],
  microsoft: ["MICROSOFT_EMAIL_CLIENT_ID", "MICROSOFT_EMAIL_CLIENT_SECRET"],
}

export function readyMailboxes(env: Record<string, string | undefined> = process.env): Mailbox[] {
  if (!env.TOKEN_ENCRYPTION_KEY) return []
  return (Object.keys(KEYS) as Mailbox[]).filter((mailbox) => KEYS[mailbox].every((key) => Boolean(env[key])))
}
