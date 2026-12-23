/**
 * THE AGENCY SETS A STATUS (owner decision B, 2026-12-22, migration 128).
 *
 * An agency's status is a row in partner_status_updates like a vendor's, so it becomes the current
 * status by being the latest. Its notes start with the mark below, the database stamps who set it, and
 * the vendor can read all of it.
 */
import { PARTNER_BUDGET_STATUSES, PARTNER_WORKFLOW_STATUSES } from "@/lib/partner-status"
import { markAgencyNote } from "@/lib/latest-status-update"

/** Beside the notes box. The vendor reads these rows on its own screens. */
export const OVERRIDE_NOTES_NOTICE = "The vendor can read this status and these notes. They are shown as set by the agency."

export const OVERRIDE_NOT_ENABLED =
  "Setting a status from the agency side is not switched on yet. Nothing was saved."

export const OVERRIDE_REFUSED =
  "Nothing was saved. A status can be set only on your own project, for a vendor whose work on it was awarded."

export type OverrideValues = {
  partnership_id: string
  project_assignment_id: string
  status: string
  budget_status: string
  completion_pct: number
  notes: string
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "")

/**
 * The row to save, or the reason it cannot be. Nothing is guessed: a missing completion used to be saved
 * as 0 and the budget status as a value the table does not allow. Who set it and when are left to the
 * database.
 */
export function readOverride(body: unknown): { ok: true; values: OverrideValues } | { ok: false; error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  const partnership_id = text(b.partnershipId)
  const project_assignment_id = text(b.projectAssignmentId)
  if (!partnership_id || !project_assignment_id) return { ok: false, error: "Choose the vendor's work on this project." }
  const status = text(b.status)
  if (!(PARTNER_WORKFLOW_STATUSES as readonly string[]).includes(status)) return { ok: false, error: "Choose a status." }
  const budget_status = text(b.budgetStatus)
  if (!(PARTNER_BUDGET_STATUSES as readonly string[]).includes(budget_status)) {
    return { ok: false, error: "Choose a budget status." }
  }
  const pct = b.completionPct
  if (typeof pct !== "number" || !Number.isInteger(pct) || pct < 0 || pct > 100) {
    return { ok: false, error: "Completion must be a whole number from 0 to 100." }
  }
  return {
    ok: true,
    values: { partnership_id, project_assignment_id, status, budget_status, completion_pct: pct, notes: markAgencyNote(text(b.note)) },
  }
}
