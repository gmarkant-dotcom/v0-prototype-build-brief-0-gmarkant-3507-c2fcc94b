/**
 * Plain assertion test for lib/vendor-expertise.ts (migration 125) - no test framework, run with:
 *   npx -y tsx lib/vendor-expertise.test.ts
 */
import assert from "node:assert/strict"
import {
  EXPERTISE_LABEL_MAX,
  cleanExpertiseLabel,
  editDistance,
  expertiseMatchesSelection,
  findNearDuplicates,
  normalizeExpertiseLabel,
  searchExpertiseTags,
  tokenOverlap,
  validateNewExpertiseLabel,
  type ExpertiseTag,
} from "./vendor-expertise"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

// THE SHARED VECTORS. 125_preapply_test.sql S9 runs public.vendor_expertise_normalize() over exactly
// these inputs and expects exactly these outputs. Change one side, change both.
const SHARED_NORMALIZATION_VECTORS: [string, string][] = [
  ["Theatrical Lighting", "theatrical lighting"],
  ["  theatrical-LIGHTING!! ", "theatrical lighting"],
  ["AV/Lighting & Sound", "av lighting sound"],
  ["3D  projection", "3d projection"],
  ["Café_Crème", "café crème"],
  ["!!!", ""],
  ["a b", "a b"],
  ["Rigging (Motors)", "rigging motors"],
]
for (const [input, expected] of SHARED_NORMALIZATION_VECTORS) {
  check(`normalize ${JSON.stringify(input)}`, normalizeExpertiseLabel(input), expected)
}
// The migration's own post-check vector.
check("normalize post-check vector", normalizeExpertiseLabel("  Theatrical--LIGHTING!! "), "theatrical lighting")
// Non-ASCII capitals are not folded (the database uses translate(), not a locale).
check("normalize keeps non-ASCII case", normalizeExpertiseLabel("ÉCLAIRAGE"), "Éclairage")
check("normalize tab and newline", normalizeExpertiseLabel("stage\tlighting\n"), "stage lighting")
check("normalize underscore", normalizeExpertiseLabel("stage_lighting"), "stage lighting")
check("normalize digits kept", normalizeExpertiseLabel("16mm Film"), "16mm film")

// cleanExpertiseLabel: what is stored.
check("clean trims and collapses", cleanExpertiseLabel("  Theatrical   Lighting \n"), "Theatrical Lighting")
check("clean keeps case and punctuation", cleanExpertiseLabel("AV/Lighting"), "AV/Lighting")

// editDistance.
check("distance equal", editDistance("lighting", "lighting"), 0)
check("distance one insert", editDistance("lighting", "lightning"), 1)
check("distance transposition is one", editDistance("theatre", "theater"), 1)
check("distance substitution", editDistance("rigging", "rogging"), 1)
check("distance empty", editDistance("", "abc"), 3)

// tokenOverlap.
check("overlap same words reordered", tokenOverlap("lighting theatrical", "theatrical lighting"), 1)
check("overlap half", tokenOverlap("theatrical lighting", "lighting"), 0.5)
check("overlap fuzzy token", tokenOverlap("theater lighting", "theatre lighting"), 1)
check("overlap none", tokenOverlap("rigging", "projection mapping"), 0)

const tag = (id: string, label: string): ExpertiseTag => ({ id, label, normalizedLabel: normalizeExpertiseLabel(label) })
const vocab: ExpertiseTag[] = [
  tag("t1", "Theatrical lighting"),
  tag("t2", "Rigging"),
  tag("t3", "Projection mapping"),
  tag("t4", "Theatre lighting"),
  tag("t5", "AV"),
]

// validateNewExpertiseLabel: exact normalized duplicates are refused.
const dup = validateNewExpertiseLabel("THEATRICAL--lighting!", vocab)
check("duplicate refused", dup.ok, false)
check("duplicate names the existing tag", dup.ok === false && dup.reason === "duplicate" ? dup.existing.id : null, "t1")
check("duplicate with spacing", validateNewExpertiseLabel("  theatrical    lighting ", vocab).ok, false)
check("empty refused", validateNewExpertiseLabel("   ", vocab), { ok: false, reason: "empty", label: "" })
check("punctuation only refused", validateNewExpertiseLabel("!!!", vocab), { ok: false, reason: "empty", label: "!!!" })
const long = "x".repeat(EXPERTISE_LABEL_MAX + 1)
check("too long refused", validateNewExpertiseLabel(long, vocab), { ok: false, reason: "too_long", label: long })
check("exactly max accepted", validateNewExpertiseLabel("x".repeat(EXPERTISE_LABEL_MAX), vocab).ok, true)
const fresh = validateNewExpertiseLabel("  Stage   automation ", vocab)
check("new label accepted", fresh.ok, true)
check("new label cleaned", fresh.ok ? fresh.label : null, "Stage automation")
check("new label normalized", fresh.ok ? fresh.normalized : null, "stage automation")
check("new label no near match", fresh.ok ? fresh.nearMatches.length : null, 0)
// A rename compares against everything but itself.
check("rename to own key allowed", validateNewExpertiseLabel("theatrical LIGHTING", vocab, "t1").ok, true)
check("rename onto another refused", validateNewExpertiseLabel("rigging", vocab, "t1").ok, false)

// findNearDuplicates: suggestions while typing.
const ids = (label: string) => findNearDuplicates(label, vocab).map((m) => `${m.tag.id}:${m.reason}`)
check("near: misspelling", ids("Theatrical lightning"), ["t1:spelling", "t4:overlap"])
check("near: reordered words", ids("lighting theatrical"), ["t1:same words", "t4:overlap"])
check("near: theater vs theatre", findNearDuplicates("Theater lighting", vocab)[0]?.tag.id, "t4")
check("near: split word", ids("Rig ging"), ["t2:spelling"])
check("near: typo in rigging", ids("Riging"), ["t2:spelling"])
check("near: subset of words", ids("Lighting").sort(), ["t1:overlap", "t4:overlap"])
check("near: exact is not near", ids("Theatrical lighting").includes("t1:spelling"), false)
check("near: unrelated", ids("Stage automation"), [])
check("near: short words need exact", ids("VR"), [])
check("near: empty", ids("  "), [])
check("near: limit", findNearDuplicates("lighting", vocab, 1).length, 1)

// searchExpertiseTags: type-ahead options.
check("search empty lists all alphabetically", searchExpertiseTags("", vocab).map((t) => t.id), ["t5", "t3", "t2", "t4", "t1"])
check("search two prefixes alphabetically", searchExpertiseTags("theat", vocab).map((t) => t.id), ["t4", "t1"])
check("search prefix before inner match", searchExpertiseTags("rig", [...vocab, tag("t6", "Aerial rigging")]).map((t) => t.id), ["t2", "t6"])
check("search inner token", searchExpertiseTags("light", vocab).map((t) => t.id), ["t4", "t1"])
check("search all tokens", searchExpertiseTags("map proj", vocab).map((t) => t.id), ["t3"])
check("search punctuation ignored", searchExpertiseTags("PROJECTION-", vocab).map((t) => t.id), ["t3"])
check("search no match", searchExpertiseTags("sound", vocab), [])

// expertiseMatchesSelection: every selected tag, like Designations.
check("filter none selected", expertiseMatchesSelection(undefined, []), true)
check("filter row without tags", expertiseMatchesSelection([], ["t1"]), false)
check("filter row undefined", expertiseMatchesSelection(undefined, ["t1"]), false)
check("filter one of one", expertiseMatchesSelection(["t1", "t2"], ["t1"]), true)
check("filter all of two", expertiseMatchesSelection(["t1", "t2"], ["t1", "t2"]), true)
check("filter missing one", expertiseMatchesSelection(["t1"], ["t1", "t2"]), false)

console.log(`vendor-expertise: ${passed} assertions passed`)
