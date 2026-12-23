import { createHash, timingSafeEqual } from "node:crypto"

/**
 * Is the secret a caller sent the one we expect? The comparison takes the same time whatever was sent:
 * both sides are hashed first, so the two values compared always have the same length. A missing or
 * empty expected secret never matches anything.
 */
export function sharedSecretMatches(provided: string | null | undefined, expected: string | null | undefined): boolean {
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest()
  const same = timingSafeEqual(digest(provided ?? ""), digest(expected ?? ""))
  return same && Boolean(expected) && Boolean(provided)
}
