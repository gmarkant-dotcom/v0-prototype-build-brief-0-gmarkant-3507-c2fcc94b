import { createHmac, timingSafeEqual } from "node:crypto"
import { FILE_LINK_TTL_SECONDS } from "./constants"

/**
 * RULING 8: NEW FILES LIVE UNDER AN ORGANIZATION-PREFIXED PATH.
 *
 *   budget/<orgId>/<projectId>/<documentId>/<sha256>.<ext>
 *
 * so a path alone names its tenant. Existing budget/<projectId>/ rows are grandfathered: not moved,
 * and never served by the feeder's file route. 123's source_documents guard refuses a new 'file' row
 * whose path does not start with budget/<the project's org>/<project>/<document>/.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const SHA = /^[0-9a-f]{64}$/

export function feederBlobPath(orgId: string, projectId: string, documentId: string, sha256: string, extension: string): string {
  if (![orgId, projectId, documentId].every((v) => UUID.test(v)) || !SHA.test(sha256) || !/^[a-z]{3,4}$/.test(extension)) {
    throw new Error("feederBlobPath: invalid part")
  }
  return `budget/${orgId}/${projectId}/${documentId}/${sha256}.${extension}`
}

/**
 * The second fence before a file is fetched: the stored path must be exactly the shape for THIS row's
 * organization, project and document. Anything else (a grandfathered path, another tenant's prefix,
 * a traversal) is refused.
 */
export function isFeederBlobPathFor(path: string | null | undefined, orgId: string, projectId: string, documentId: string): boolean {
  if (typeof path !== "string") return false
  const parts = path.split("/")
  if (parts.length !== 5 || parts[0] !== "budget") return false
  if (parts[1] !== orgId || parts[2] !== projectId || parts[3] !== documentId) return false
  return /^[0-9a-f]{64}\.(pdf|jpg|png|webp|gif)$/.test(parts[4])
}

// ---------------------------------------------------------------------------------------------
// SHORT-LIVED SIGNED VIEW LINKS.
//
// The private Blob store has no signed-URL API in @vercel/blob 2.3.3, so the app signs its own link
// to its own file route: HMAC-SHA256 over (document, user, expiry). The file route verifies the
// signature AND still requires the same user's session, the paid lead-agency gate and a read of the
// row under that session before it fetches a byte. A leaked link is useless to anyone else and dies
// in FILE_LINK_TTL_SECONDS.
//
// The key is derived from BLOB_READ_WRITE_TOKEN (present wherever the store is) with a fixed label,
// so no new environment variable is needed. No token, no link: it fails closed.
// ---------------------------------------------------------------------------------------------

export function fileLinkKey(secretSource: string | undefined): Buffer | null {
  if (!secretSource) return null
  return createHmac("sha256", secretSource).update("ligament-budget-file-link-v1").digest()
}

export function signFileLink(key: Buffer, documentId: string, userId: string, expiresAtSeconds: number): string {
  return createHmac("sha256", key).update(`${documentId}.${userId}.${expiresAtSeconds}`).digest("hex")
}

export function makeFileLink(key: Buffer, documentId: string, userId: string, nowSeconds: number, ttl = FILE_LINK_TTL_SECONDS): { exp: number; sig: string } {
  const exp = Math.floor(nowSeconds) + ttl
  return { exp, sig: signFileLink(key, documentId, userId, exp) }
}

export function verifyFileLink(key: Buffer, documentId: string, userId: string, exp: unknown, sig: unknown, nowSeconds: number): boolean {
  if (typeof exp !== "string" || !/^\d{1,12}$/.test(exp) || typeof sig !== "string" || !/^[0-9a-f]{64}$/.test(sig)) return false
  const expN = Number(exp)
  if (expN < nowSeconds || expN > nowSeconds + FILE_LINK_TTL_SECONDS + 5) return false
  const want = Buffer.from(signFileLink(key, documentId, userId, expN), "hex")
  const got = Buffer.from(sig, "hex")
  return want.length === got.length && timingSafeEqual(want, got)
}
