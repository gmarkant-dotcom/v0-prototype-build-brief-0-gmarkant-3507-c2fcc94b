/**
 * Matching one email address, exactly.
 *
 * Two steps, and both are needed wherever the match gives somebody something:
 *   1. NARROW the read with exactEmailIlike(), so the address is sent as text and not as a pattern.
 *   2. DECIDE with sameEmail() on the rows that came back, before linking, attaching or returning
 *      anything. The database read is never the decision.
 *
 * Pure: no client, no environment, safe to import anywhere. scripts/check-email-matches.mjs fails
 * when an email match appears that does not go through this file.
 */

/** Trimmed and lower case; "" for anything that is not text. The same comparison the database
 *  makes in 093's claim policy and 087's org_has_member_with_email: lower(btrim(x)). */
export function normalizeEmail(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim().toLowerCase() : ""
}

/** The same address, ignoring capital letters and outer spaces. Two missing addresses are NOT the
 *  same address. */
export function sameEmail(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = normalizeEmail(a)
  return left !== "" && left === normalizeEmail(b)
}

/**
 * Escapes every character that ilike reads as a pattern, so the value is matched as text:
 * underscore, percent and backslash (LIKE), and the asterisk, which PostgREST turns into a percent
 * sign before the database sees it.
 *
 * PostgREST has no way to ask for a literal asterisk. An escaped one arrives as an escaped percent
 * sign, so an address that really contains an asterisk is not found: a miss, never another
 * person's row.
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_*]/g, "\\$&")
}

/** The pattern for a case-insensitive match of one whole email address with .ilike(). */
export function exactEmailIlike(email: string): string {
  return escapeLikePattern(email.trim())
}

/** One value inside a filter written as text (.or(), in.(...)): quoted, so a comma, bracket or
 *  quotation mark in it stays part of the value. Not for ilike: use two queries instead. */
export function quotedFilterValue(value: string): string {
  return `"${value.replace(/[\\"]/g, "\\$&")}"`
}
