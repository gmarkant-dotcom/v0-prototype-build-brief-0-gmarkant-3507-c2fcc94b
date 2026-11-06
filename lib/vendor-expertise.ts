/**
 * Vendor expertise (migration 125): an agency-private vocabulary of free-text tags on vendor pool
 * rows. This file is the pure half - normalization, near-duplicate matching and the filter rule -
 * so it can be tested with `npx tsx lib/vendor-expertise.test.ts` and shared by the pool filter and
 * the picker. The data half is lib/vendor-expertise-client.ts.
 *
 * THE DUPLICATE KEY IS THE DATABASE'S. normalizeExpertiseLabel() mirrors
 * public.vendor_expertise_normalize() in supabase/migrations/125_vendor_expertise.sql, and the
 * UNIQUE (lead_org_id, normalized_label) constraint there is what actually refuses a duplicate
 * (23505). This copy exists so the picker can say so while the user is still typing. The two are
 * checked against the same vectors: SHARED_NORMALIZATION_VECTORS in the test file and S9 in
 * 125_preapply_test.sql. Change them together or not at all.
 */

/** The longest label the database accepts (vendor_expertise_tags_label_shape). */
export const EXPERTISE_LABEL_MAX = 60

export type ExpertiseTag = {
  id: string
  label: string
  normalizedLabel: string
}

/**
 * ASCII A-Z lower-cased, every run of ASCII non-alphanumerics (space and punctuation) and U+00A0
 * replaced by one space, trimmed. Non-ASCII characters are kept exactly as typed: the database
 * lower-cases with translate(), not a locale, so "É" and "é" stay different keys on both sides.
 */
export function normalizeExpertiseLabel(raw: string): string {
  return raw
    .replace(/[A-Z]/g, (c) => c.toLowerCase())
    .replace(/[\x01-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f ]+/g, " ")
    .replace(/^ +| +$/g, "")
}

/** The label as stored: trimmed, inner whitespace collapsed. Case and punctuation are the user's. */
export function cleanExpertiseLabel(raw: string): string {
  return raw.replace(/\s+/g, " ").trim()
}

/**
 * Edit distance with adjacent transpositions (optimal string alignment), so "theatre" and
 * "theater" are one typo apart, not two. Labels are at most 60 characters.
 */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  let prevPrev: number[] = []
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cur[j] = Math.min(cur[j], prevPrev[j - 2] + 1)
      }
    }
    prevPrev = prev
    prev = cur
  }
  return prev[b.length]
}

/** How many edits two strings of this length may differ by and still read as the same term. */
function editAllowance(length: number): number {
  if (length <= 4) return 0
  if (length <= 8) return 1
  return 2
}

function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true
  const shorter = Math.min(a.length, b.length)
  return shorter >= 5 && editDistance(a, b) <= 1
}

/**
 * Share of tokens the two labels have in common (fuzzy per token: "theater" matches "theatre"),
 * over the larger token count. 1 means the same words in any order.
 */
export function tokenOverlap(a: string, b: string): number {
  const ta = a.split(" ").filter(Boolean)
  const tb = b.split(" ").filter(Boolean)
  if (!ta.length || !tb.length) return 0
  const used = new Set<number>()
  let shared = 0
  for (const x of ta) {
    const j = tb.findIndex((y, k) => !used.has(k) && tokensMatch(x, y))
    if (j >= 0) {
      used.add(j)
      shared++
    }
  }
  return shared / Math.max(ta.length, tb.length)
}

export type NearMatch = {
  tag: ExpertiseTag
  /** Why it was suggested, for the hint under the input. */
  reason: "spelling" | "same words" | "overlap"
  score: number
}

/**
 * Existing tags close enough to `candidate` that the user probably means one of them. Never
 * includes an exact normalized match: that is a duplicate, reported by validateNewExpertiseLabel().
 *
 *   spelling   the whole key, or the key with spaces removed, is within a small edit distance
 *              ("theatrical lightning", "theater lighting" vs "theatre lighting", "light ing")
 *   same words every token matches in any order ("lighting theatrical")
 *   overlap    at least half the tokens match and one shared token has 4+ characters
 *              ("theatrical lighting" vs "lighting")
 */
export function findNearDuplicates(candidate: string, existing: ExpertiseTag[], limit = 3): NearMatch[] {
  const key = normalizeExpertiseLabel(candidate)
  if (!key) return []
  const compact = key.replace(/ /g, "")
  const out: NearMatch[] = []
  for (const tag of existing) {
    const other = tag.normalizedLabel || normalizeExpertiseLabel(tag.label)
    if (!other || other === key) continue
    const otherCompact = other.replace(/ /g, "")
    const allowance = editAllowance(Math.min(compact.length, otherCompact.length))
    const distance = Math.min(editDistance(key, other), editDistance(compact, otherCompact))
    if (compact === otherCompact || distance <= allowance) {
      out.push({ tag, reason: "spelling", score: 3 - distance / 10 })
      continue
    }
    const overlap = tokenOverlap(key, other)
    if (overlap === 1) {
      out.push({ tag, reason: "same words", score: 2 })
      continue
    }
    if (overlap >= 0.5) {
      const longShared = key
        .split(" ")
        .some((t) => t.length >= 4 && other.split(" ").some((u) => tokensMatch(t, u)))
      if (longShared) out.push({ tag, reason: "overlap", score: 1 + overlap / 2 })
    }
  }
  return out
    .sort((a, b) => b.score - a.score || a.tag.label.localeCompare(b.tag.label, undefined, { sensitivity: "base" }))
    .slice(0, limit)
}

export type NewLabelCheck =
  | { ok: true; label: string; normalized: string; nearMatches: NearMatch[] }
  | { ok: false; reason: "empty" | "too_long"; label: string }
  | { ok: false; reason: "duplicate"; label: string; existing: ExpertiseTag }

/**
 * Whether `raw` may be created as a new tag in this vocabulary. An exact normalized duplicate is
 * refused here (the database refuses it too); near matches are returned for the user to consider,
 * never enforced. `ignoreId` lets a rename compare against every tag but itself.
 */
export function validateNewExpertiseLabel(raw: string, existing: ExpertiseTag[], ignoreId?: string): NewLabelCheck {
  const label = cleanExpertiseLabel(raw)
  const normalized = normalizeExpertiseLabel(label)
  if (!normalized) return { ok: false, reason: "empty", label }
  if (label.length > EXPERTISE_LABEL_MAX) return { ok: false, reason: "too_long", label }
  const others = ignoreId ? existing.filter((t) => t.id !== ignoreId) : existing
  const dup = others.find((t) => (t.normalizedLabel || normalizeExpertiseLabel(t.label)) === normalized)
  if (dup) return { ok: false, reason: "duplicate", label, existing: dup }
  return { ok: true, label, normalized, nearMatches: findNearDuplicates(label, others) }
}

/** Options for the type-ahead: tags whose key contains every typed token, best first. */
export function searchExpertiseTags(query: string, tags: ExpertiseTag[], limit = 8): ExpertiseTag[] {
  const key = normalizeExpertiseLabel(query)
  const sorted = [...tags].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }))
  if (!key) return sorted.slice(0, limit)
  const tokens = key.split(" ")
  return sorted
    .filter((t) => {
      const other = t.normalizedLabel || normalizeExpertiseLabel(t.label)
      return tokens.every((tok) => other.includes(tok))
    })
    .sort((a, b) => {
      const ap = (a.normalizedLabel || normalizeExpertiseLabel(a.label)).startsWith(key) ? 0 : 1
      const bp = (b.normalizedLabel || normalizeExpertiseLabel(b.label)).startsWith(key) ? 0 : 1
      return ap - bp
    })
    .slice(0, limit)
}

/**
 * The pool filter, the same rule as Designations (lib/business-criteria.ts
 * businessCriteriaHoldsMatchesSelection): a row matches when it carries EVERY selected tag. No
 * selection matches everything.
 */
export function expertiseMatchesSelection(rowTagIds: readonly string[] | undefined, selected: readonly string[]): boolean {
  if (!selected.length) return true
  if (!rowTagIds?.length) return false
  return selected.every((id) => rowTagIds.includes(id))
}
