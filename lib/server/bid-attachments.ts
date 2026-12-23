/**
 * What a bid may list as an attachment. A link to somewhere else is only a link. A file in our storage must
 * be one that was uploaded for this very bid and is really there: the browser sends the address, so without
 * this a bid could list a file of somebody else, or one that never arrived.
 *
 * What the bid already listed is left alone, so an older bid can always be saved again.
 */
import { BlobNotFoundError, head } from "@vercel/blob"
import { parseOurBlobUrl, type StoredBlobRef } from "./storage-ownership"

export const MAX_BID_ATTACHMENTS = 10

export async function bidAttachmentProblem(
  attachments: readonly { label: string; url: string }[],
  alreadyListed: unknown,
  uploadedForThisBid: (ref: StoredBlobRef) => boolean
): Promise<string | null> {
  if (attachments.length > MAX_BID_ATTACHMENTS) return `A bid can hold ${MAX_BID_ATTACHMENTS} attachments. Remove ${attachments.length - MAX_BID_ATTACHMENTS} and send it again.`
  const before = new Set((Array.isArray(alreadyListed) ? alreadyListed : []).map((a) => (typeof a === "string" ? a : (a as { url?: unknown } | null)?.url)))
  for (const { label, url } of attachments) {
    const ref = before.has(url) ? null : parseOurBlobUrl(url)
    if (!ref) continue
    const gone = `"${label}" did not arrive. Remove it, attach it again, then send your bid.`
    if (!uploadedForThisBid(ref)) return gone
    try {
      await head(ref.target)
    } catch (e) {
      if (e instanceof BlobNotFoundError) return gone
      throw e
    }
  }
  return null
}
