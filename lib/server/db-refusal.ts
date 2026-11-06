/**
 * DATABASE REFUSALS AS RESPONSES (docs/vendor-write-pass-2-design.md, ruling 42).
 *
 * When row level security, a write-guard trigger, a CHECK or a unique index refuses a write, the
 * caller did something the data does not allow. That is a 403 or a 409, not a 500, and the
 * response must not carry the database's own message, detail or hint, which can name tables,
 * columns, policies and values.
 *
 *   42501 insufficient_privilege (RLS WITH CHECK, a REVOKEd grant)  -> 403
 *   P0001 raise_exception (a write-guard trigger)                   -> 403
 *   23514 check_violation                                           -> 409
 *   23505 unique_violation                                          -> 409
 *
 * Anything else returns null and the route keeps its own handling (usually a generic 500).
 * The raw code stays in the server log only; log it at the call site.
 *
 * Works on a PostgREST `{ error }` value and on the same object after it has been thrown.
 * Tests: lib/server/db-refusal.test.ts.
 */
import { NextResponse } from "next/server"

export const DB_REFUSAL_FORBIDDEN = "You do not have permission to make this change."
export const DB_REFUSAL_CONFLICT = "This change conflicts with the current state of the record. Refresh and try again."

const FORBIDDEN_CODES = new Set(["42501", "P0001"])
const CONFLICT_CODES = new Set(["23514", "23505"])

export type DbRefusal = { status: 403 | 409; error: string }

/** Per-route wording. Plain copy only; never interpolate anything from the database error. */
export type DbRefusalMessages = { forbidden?: string; conflict?: string }

function codeOf(error: unknown): string | null {
  if (!error || typeof error !== "object") return null
  const code = (error as { code?: unknown }).code
  return typeof code === "string" ? code : null
}

/** The status and safe message for a refusal, or null when the error is not one. */
export function dbRefusal(error: unknown, messages: DbRefusalMessages = {}): DbRefusal | null {
  const code = codeOf(error)
  if (!code) return null
  if (FORBIDDEN_CODES.has(code)) return { status: 403, error: messages.forbidden || DB_REFUSAL_FORBIDDEN }
  if (CONFLICT_CODES.has(code)) return { status: 409, error: messages.conflict || DB_REFUSAL_CONFLICT }
  return null
}

/** dbRefusal() as a JSON response `{ error }`, or null when the error is not a refusal. */
export function dbRefusalResponse(
  error: unknown,
  messages: DbRefusalMessages = {},
  init: { headers?: HeadersInit } = {}
): NextResponse | null {
  const refusal = dbRefusal(error, messages)
  if (!refusal) return null
  return NextResponse.json({ error: refusal.error }, { status: refusal.status, headers: init.headers })
}
