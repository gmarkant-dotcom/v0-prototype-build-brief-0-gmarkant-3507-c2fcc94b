/**
 * THE TARGET GATE. Runs before any network call, from every command, and has its own test
 * (safety.test.ts). Pure: no fetch, no Supabase client, no file reads.
 *
 * A run is allowed only when ALL of these hold:
 *   1. SCENARIO_TARGET is exactly "staging".
 *   2. The Supabase URL is https://<ref>.supabase.co, so the project ref can be read from it.
 *      A custom domain hides the ref and is refused.
 *   3. The ref is on the explicit staging allow-list (SCENARIO_STAGING_REFS).
 *   4. The ref is not a production ref. This is checked separately from (3), so a production
 *      ref that was pasted into the allow-list by mistake is still refused, and the allow-list
 *      itself is refused for containing it.
 *   5. Any key that is a JWT and carries a `ref` claim names the same project as the URL. This
 *      catches a production key paired with a staging URL.
 *   6. Neither the app URL nor the Supabase URL is the production domain or a subdomain of it.
 */

/**
 * Production Supabase project ref. Supplied by the owner in the run brief (2026-12-22). It is
 * not in any tracked file or in the git history of this repository, so it could not be
 * confirmed from config; see docs/scenario-tool-report.md section 2.
 */
export const PRODUCTION_SUPABASE_REFS: readonly string[] = ["jtoyptxaqjcwquuhdewr"]

/** The production site (lib/email.ts siteBaseUrl default) and every subdomain of it. */
export const PRODUCTION_DOMAINS: readonly string[] = ["withligament.com"]

export type TargetInput = {
  target: string | undefined
  supabaseUrl: string | undefined
  anonKey: string | undefined
  serviceRoleKey: string | undefined
  stagingRefs: readonly string[]
  appBaseUrl: string | undefined
}

export type TargetDecision =
  | { ok: true; ref: string; notes: string[] }
  | { ok: false; reasons: string[] }

const REF_SHAPE = /^[a-z0-9]{20}$/

/** The project ref from https://<ref>.supabase.co, or null for any other shape. */
export function supabaseRefFromUrl(raw: string | undefined): string | null {
  if (!raw) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== "https:") return null
  const host = url.hostname.toLowerCase()
  const match = /^([a-z0-9]+)\.supabase\.co$/.exec(host)
  if (!match) return null
  return REF_SHAPE.test(match[1]) ? match[1] : null
}

/** The `ref` claim of a Supabase JWT key, or null when the key is not a JWT or has no claim. */
export function jwtRefClaim(key: string | undefined): string | null {
  if (!key) return null
  const parts = key.split(".")
  if (parts.length !== 3) return null
  try {
    const json = Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")
    const claims = JSON.parse(json) as { ref?: unknown }
    return typeof claims.ref === "string" ? claims.ref : null
  } catch {
    return null
  }
}

/** True when the host is a production domain or any subdomain of one. */
export function isProductionHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "")
  return PRODUCTION_DOMAINS.some((d) => h === d || h.endsWith(`.${d}`) || h.includes("withligament"))
}

function hostOf(raw: string | undefined): string | null {
  if (!raw) return null
  try {
    return new URL(raw).hostname
  } catch {
    return null
  }
}

export function checkTarget(input: TargetInput): TargetDecision {
  const reasons: string[] = []
  const notes: string[] = []

  if (input.target !== "staging") {
    reasons.push(`SCENARIO_TARGET must be exactly "staging" (got ${JSON.stringify(input.target ?? null)}).`)
  }

  const prodInAllowList = input.stagingRefs.filter((r) => PRODUCTION_SUPABASE_REFS.includes(r))
  if (prodInAllowList.length > 0) {
    reasons.push(`SCENARIO_STAGING_REFS contains a production project ref (${prodInAllowList.join(", ")}). Remove it.`)
  }

  const ref = supabaseRefFromUrl(input.supabaseUrl)
  if (!ref) {
    reasons.push("The Supabase URL must be https://<project-ref>.supabase.co so the project can be identified. Custom domains are refused.")
  } else {
    if (PRODUCTION_SUPABASE_REFS.includes(ref)) {
      reasons.push(`The Supabase project ${ref} is PRODUCTION. Refused.`)
    }
    if (!input.stagingRefs.includes(ref)) {
      reasons.push(`The Supabase project ${ref} is not on the staging allow-list (SCENARIO_STAGING_REFS).`)
    }
  }

  for (const [name, key] of [
    ["anon key", input.anonKey],
    ["service role key", input.serviceRoleKey],
  ] as const) {
    if (!key) {
      reasons.push(`The ${name} is missing.`)
      continue
    }
    const claim = jwtRefClaim(key)
    if (claim === null) {
      notes.push(`The ${name} carries no project claim, so it was matched by the URL only.`)
      continue
    }
    if (PRODUCTION_SUPABASE_REFS.includes(claim)) {
      reasons.push(`The ${name} belongs to the PRODUCTION project ${claim}. Refused.`)
    } else if (ref && claim !== ref) {
      reasons.push(`The ${name} belongs to project ${claim}, not to the URL's project ${ref}.`)
    }
  }

  const supabaseHost = hostOf(input.supabaseUrl)
  if (supabaseHost && isProductionHost(supabaseHost)) {
    reasons.push(`The Supabase URL host ${supabaseHost} is a production domain.`)
  }

  const appHost = hostOf(input.appBaseUrl)
  if (!appHost) {
    reasons.push("SCENARIO_APP_URL is missing or not a URL.")
  } else if (isProductionHost(appHost)) {
    reasons.push(`SCENARIO_APP_URL ${appHost} is the production site. Refused.`)
  }

  if (reasons.length > 0) return { ok: false, reasons }
  return { ok: true, ref: ref as string, notes }
}

/**
 * Every company made today has an id of its own. The oldest ones have the id of the person who founded them, and
 * code that mixes the two up works for them and for nobody else. The stranger scenario must not pass for that reason.
 */
export function oldKindRefusal(label: string, userId: string, orgId: string): string | null {
  if (userId && orgId && userId !== orgId) return null
  return `the stranger scenario refuses to run: the company of ${label} has the same id as the person, or none, which no new company has`
}

/**
 * A Vercel Blob read-write token embeds its store id: vercel_blob_rw_<storeId>_<secret>.
 * The tool refuses a token unless the owner has named that store id as staging, because a
 * production token would put test files in production storage.
 */
export function blobStoreIdFromToken(token: string | undefined): string | null {
  if (!token) return null
  const m = /^vercel_blob_rw_([A-Za-z0-9]+)_/.exec(token)
  return m ? m[1] : null
}

export function checkBlobStore(token: string | undefined, allowedStoreId: string | undefined): string | null {
  if (!token) return null
  const storeId = blobStoreIdFromToken(token)
  if (!storeId) return "SCENARIO_BLOB_READ_WRITE_TOKEN is not a Vercel Blob read-write token."
  if (!allowedStoreId || storeId.toLowerCase() !== allowedStoreId.toLowerCase()) {
    return `The Blob token is for store ${storeId}; set SCENARIO_BLOB_STORE_ID=${storeId} only if that store is the staging store.`
  }
  return null
}
