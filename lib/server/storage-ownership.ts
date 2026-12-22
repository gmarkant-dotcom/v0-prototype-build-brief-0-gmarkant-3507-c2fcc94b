/**
 * STORAGE OWNERSHIP: prove a stored blob path or URL belongs to the row before any storage call.
 *
 * `get()` and `del()` from @vercel/blob act with the app's read-write token on whatever path or
 * URL they are given. A route that has proved the caller may see a ROW has not proved anything
 * about the FILE the row names, because a caller who can write the row can point it anywhere
 * (docs/vendor-write-pass-2-design.md, PD-2 and PD-3; ruling 10). So every route that hands a
 * stored path or URL to storage first runs it through blobWithinScope() and answers 404 on null,
 * never revealing whether the file exists.
 *
 * The proof, in order:
 *   1. The value parses. A URL must be https on exactly THIS deployment's store host
 *      (ourBlobStoreAccess, the fourth `_` field of BLOB_READ_WRITE_TOKEN), with no credentials,
 *      port, query or fragment. A pathname must be relative and plain. Prefix matching is done
 *      on parsed segments, never on the raw string.
 *   2. No traversal. No empty, `.` or `..` segment, raw or percent-encoded, and no segment that
 *      decodes to a separator. A URL that only resolves inside the prefix after dot-segment
 *      removal is refused, not normalised.
 *   3. The pathname sits under one of the row's own prefixes, built server-side from the row's
 *      ids (scopePrefix), or, for a grandfathered legacy file, equals the one exact pathname the
 *      route has already proved for that same row, and nothing else.
 *
 * The value handed to storage afterwards is `target`, the canonical form of what was checked,
 * never the original string.
 *
 * Pure apart from reading BLOB_READ_WRITE_TOKEN. Tests: lib/server/storage-ownership.test.ts.
 */
import { isUuid, ourBlobStoreAccess, parseLibraryBlobPath } from "../vercel-blob-url"

export type StoredBlobRef = {
  /** Decoded pathname with no leading slash, segments joined by `/`. What scope checks compare. */
  pathname: string
  segments: string[]
  /** What to pass to get() or del(): the canonical URL for a URL input, the pathname for a pathname input. */
  target: string
  kind: "url" | "pathname"
  /** Store access for a URL input; null for a pathname input (the route already knows its access). */
  access: "public" | "private" | null
}

// Separators and control characters never belong inside a segment, decoded or not.
const FORBIDDEN_IN_SEGMENT = /[\\/\u0000-\u001f\u007f]/
// In a bare pathname a `?` or `#` would end the path when get() turns it into a URL. In a URL
// they can only appear percent-encoded inside a name (`Brief%20%232.pdf`), which is harmless
// because the canonical target keeps that encoding.
const FORBIDDEN_IN_BARE_SEGMENT = /[?#]/
// A dot segment in the raw string, plain or percent-encoded (`.`, `..`, `%2e`, `.%2E`, ...).
const RAW_DOT_SEGMENT = /(^|\/)(\.|%2e){1,2}(\/|$)/i

function decodeSegment(raw: string): string | null {
  if (raw === "") return null
  let decoded: string
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    return null
  }
  if (decoded === "" || decoded === "." || decoded === "..") return null
  if (FORBIDDEN_IN_SEGMENT.test(decoded)) return null
  return decoded
}

/**
 * Parse a stored blob path or URL, or null to refuse. `accept` limits which form the column may
 * hold: project_documents.blob_path is a pathname, every *_url column is a URL. get() treats any
 * string starting `http` as a URL, so a pathname column holding a URL is refused, not followed.
 */
export function parseStoredBlobRef(
  stored: unknown,
  accept: "url" | "pathname" | "either" = "either"
): StoredBlobRef | null {
  if (typeof stored !== "string") return null
  const value = stored.trim()
  if (!value) return null
  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:/i.test(value)

  if (looksLikeUrl) {
    if (accept === "pathname") return null
    const access = ourBlobStoreAccess(value)
    if (!access) return null
    let u: URL
    try {
      u = new URL(value)
    } catch {
      return null
    }
    if (u.search || u.hash || value.includes("?") || value.includes("#")) return null
    // The path as written, before the URL parser removes dot segments.
    const afterHost = value.slice(value.indexOf("//") + 2)
    const rawPath = afterHost.includes("/") ? afterHost.slice(afterHost.indexOf("/") + 1) : ""
    if (RAW_DOT_SEGMENT.test(rawPath) || rawPath.includes("\\")) return null
    const rawSegments = u.pathname.replace(/^\//, "").split("/")
    const segments: string[] = []
    for (const raw of rawSegments) {
      const d = decodeSegment(raw)
      if (d === null) return null
      segments.push(d)
    }
    if (segments.length === 0) return null
    return { pathname: segments.join("/"), segments, target: `${u.origin}${u.pathname}`, kind: "url", access }
  }

  if (accept === "url") return null
  // A pathname is used as-is by get(), which builds `https://{store}/{pathname}` and fetches it,
  // so a percent sign could decode into a separator or dot segment on the way. The project
  // document writer never produces one (app/api/documents/upload/route.ts sanitises the name).
  if (value.startsWith("/") || value.includes("%") || RAW_DOT_SEGMENT.test(value)) return null
  const segments: string[] = []
  for (const raw of value.split("/")) {
    const d = decodeSegment(raw)
    if (d === null || d !== raw || FORBIDDEN_IN_BARE_SEGMENT.test(d)) return null
    segments.push(d)
  }
  return { pathname: segments.join("/"), segments, target: segments.join("/"), kind: "pathname", access: null }
}

/**
 * A scope prefix built from server-side ids, e.g. scopePrefix("projects", projectId, "shared").
 * Null when any part is empty or would itself contain a separator, so a malformed id can never
 * widen the scope.
 */
export function scopePrefix(...parts: unknown[]): string | null {
  if (parts.length === 0) return null
  for (const p of parts) {
    if (typeof p !== "string" || decodeSegment(p) !== p || FORBIDDEN_IN_BARE_SEGMENT.test(p)) return null
  }
  return `${parts.join("/")}/`
}

export type BlobScope = {
  /** Server-built prefixes from scopePrefix(). Null entries (a malformed id) are ignored. */
  prefixes: readonly (string | null)[]
  /** For a grandfathered legacy file: the exact pathname the route proved for this same row. */
  grandfatheredPathname?: string | null
  accept?: "url" | "pathname" | "either"
}

/**
 * The stored value parsed and proved inside the row's own scope, or null to refuse (answer 404).
 * A prefix match needs at least one segment below the prefix, so the prefix itself never matches.
 */
export function blobWithinScope(stored: unknown, scope: BlobScope): (StoredBlobRef & { via: "prefix" | "grandfathered" }) | null {
  const ref = parseStoredBlobRef(stored, scope.accept ?? "either")
  if (!ref) return null
  for (const prefix of scope.prefixes) {
    if (!prefix) continue
    const want = prefix.replace(/\/$/, "").split("/")
    if (ref.segments.length > want.length && want.every((seg, i) => ref.segments[i] === seg)) {
      return { ...ref, via: "prefix" }
    }
  }
  const legacy = scope.grandfatheredPathname
  if (typeof legacy === "string" && legacy.length > 0 && ref.pathname === legacy) {
    return { ...ref, via: "grandfathered" }
  }
  return null
}

// ---------------------------------------------------------------------------
// project_documents
// ---------------------------------------------------------------------------

/**
 * The one prefix the project document writer has ever used for a row, from the row's own ids
 * (app/api/documents/upload/route.ts:89-91, unchanged since it was written):
 *   projects/{project_id}/assignments/{assignment_id}/...   when assignment_id is set
 *   projects/{project_id}/shared/...                        when it is not
 * The assignment level matters: a project-level prefix would still let a vendor on the project
 * point its own row at another vendor's assignment files.
 */
export function projectDocumentPrefix(row: { project_id?: unknown; assignment_id?: unknown }): string | null {
  if (!isUuid(row.project_id)) return null
  if (row.assignment_id === null || row.assignment_id === undefined) {
    return scopePrefix("projects", row.project_id, "shared")
  }
  if (!isUuid(row.assignment_id)) return null
  return scopePrefix("projects", row.project_id, "assignments", row.assignment_id)
}

/**
 * Both storage columns of a project_documents row, proved: blob_path is a pathname under the row's
 * prefix, blob_url is our store's URL for EXACTLY that pathname. There are no legacy rows: the
 * path shape has not changed since the table was created. Null to refuse.
 */
export function proveProjectDocumentFile(row: {
  project_id?: unknown
  assignment_id?: unknown
  blob_path?: unknown
  blob_url?: unknown
}): { pathname: string; url: string } | null {
  const prefix = projectDocumentPrefix(row)
  const path = blobWithinScope(row.blob_path, { prefixes: [prefix], accept: "pathname" })
  if (!path) return null
  const url = blobWithinScope(row.blob_url, { prefixes: [prefix], accept: "url" })
  if (!url || url.pathname !== path.pathname) return null
  return { pathname: path.target, url: url.target }
}

// ---------------------------------------------------------------------------
// onboarding_package_documents
// ---------------------------------------------------------------------------

/** Folders /api/upload writes as `{folder}/{uploaderUserId}/{timestamp}-{name}` that an agency attaches to a package. */
const ONBOARDING_UPLOAD_FOLDERS = ["agency-onboarding", "onboarding-project"] as const

/**
 * A package document URL that is in our store and organization-prefixed for the package's lead
 * organization: `{agency-library|reference-materials}/org/{orgId}/...`. Proved by the path alone.
 */
export function onboardingDocumentOrgScoped(url: unknown, packageOrgId: unknown) {
  if (!isUuid(packageOrgId)) return null
  return blobWithinScope(url, {
    prefixes: [scopePrefix("agency-library", "org", packageOrgId), scopePrefix("reference-materials", "org", packageOrgId)],
    accept: "url",
  })
}

/**
 * A package document URL in a LEGACY shape, which carries no organization: library paths written
 * before the org prefix, and every agency onboarding upload (/api/upload never org-prefixes those
 * folders). Returns the uploader user id the path names and the exact pathname, or null. The route
 * must then prove the uploader is a member of the package's organization before passing that
 * pathname as `grandfatheredPathname`.
 */
export function onboardingDocumentLegacyUploader(url: unknown): { uploaderId: string; pathname: string } | null {
  const ref = parseStoredBlobRef(url, "url")
  if (!ref) return null
  const s = ref.segments
  if ((ONBOARDING_UPLOAD_FOLDERS as readonly string[]).includes(s[0]) && s.length === 3 && isUuid(s[1])) {
    return { uploaderId: s[1], pathname: ref.pathname }
  }
  const lib = parseLibraryBlobPath(ref.target)
  if (lib && lib.scope === "legacy" && lib.pathname === ref.pathname) {
    return { uploaderId: lib.uploaderId, pathname: ref.pathname }
  }
  return null
}

// ---------------------------------------------------------------------------
// Caller-supplied blob URLs (download proxies, upload delete)
// ---------------------------------------------------------------------------

/**
 * For routes that take a blob URL from the request rather than a row: our store only, no
 * traversal, URL form. The route's own path-based ownership check then runs on `segments`.
 */
export function parseOurBlobUrl(value: unknown): StoredBlobRef | null {
  return parseStoredBlobRef(value, "url")
}
