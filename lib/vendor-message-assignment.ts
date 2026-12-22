/**
 * Which assignment a vendor's message belongs to (POST /api/projects/[id]/messages).
 *
 * `ownIds` are the assignments on THIS project that belong to the caller's own organizations, already
 * proved by the query. Usually there is one. A person in two vendor companies on the same project has
 * two, and then the message must say which. Migration 122 refuses a vendor message with no assignment,
 * so the caller's only one is used when none is named.
 *
 * Tests: lib/vendor-message-assignment.test.ts.
 */
export type VendorMessageAssignment =
  | { ok: true; assignmentId: string }
  | { ok: false; status: 400 | 403 | 404; error: string }

export function vendorMessageAssignment(ownIds: readonly string[], requested: unknown): VendorMessageAssignment {
  if (ownIds.length === 0) return { ok: false, status: 403, error: "Not assigned to this project" }
  if (requested) {
    return typeof requested === "string" && ownIds.includes(requested)
      ? { ok: true, assignmentId: requested }
      : { ok: false, status: 404, error: "Assignment not found" }
  }
  if (ownIds.length > 1) return { ok: false, status: 400, error: "Choose which assignment this message is about" }
  return { ok: true, assignmentId: ownIds[0] }
}
