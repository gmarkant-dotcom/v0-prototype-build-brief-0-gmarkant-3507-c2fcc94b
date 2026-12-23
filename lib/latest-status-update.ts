/**
 * THE STATUS OF AWARDED WORK. One rule, used by every screen that shows or counts vendor updates.
 *
 *   1. The latest partner_status_updates row on an assignment is its status. Older rows are history.
 *   2. Only that latest row can need attention: unresolved, and not on_track or complete.
 *
 * Find the latest FIRST, then test it. Filtering to unresolved rows first brings an old alert back as
 * soon as the latest one is resolved. So a caller must read resolved rows too: see
 * lib/server/read-status-updates.ts.
 *
 * Agency overrides are rows in the same table and count as the latest like any other.
 */

export type StatusUpdateKeyFields = {
  id: string
  project_assignment_id: string
  created_at: string
}

const NO_ATTENTION_STATUSES: ReadonlySet<string> = new Set(["on_track", "complete"])

const AGENCY_OVERRIDE_PREFIX = "[Agency override]"

export function isAgencyOverrideNote(notes: string | null | undefined): boolean {
  return typeof notes === "string" && notes.startsWith(AGENCY_OVERRIDE_PREFIX)
}

/** The agency's own words with the mark that makes them the agency's. */
export function markAgencyNote(note: string): string {
  return note ? `${AGENCY_OVERRIDE_PREFIX} ${note}` : AGENCY_OVERRIDE_PREFIX
}

/** A note as a person reads it. The mark is shown as a "Set by the agency" label, not as text. */
export function statusNoteText(notes: string | null | undefined): string {
  const t = notes ?? ""
  return (isAgencyOverrideNote(t) ? t.slice(AGENCY_OVERRIDE_PREFIX.length) : t).trim()
}

function isNewer(a: StatusUpdateKeyFields, b: StatusUpdateKeyFields): boolean {
  const byTime = Date.parse(a.created_at) - Date.parse(b.created_at)
  if (byTime !== 0 && !Number.isNaN(byTime)) return byTime > 0
  // Date.parse stops at milliseconds and the database keeps microseconds, so compare the text next.
  if (a.created_at !== b.created_at) return a.created_at > b.created_at
  // Same instant: any fixed order will do, so that every screen picks the same row.
  return a.id > b.id
}

/** The latest update of each assignment, keyed by project_assignment_id. Input order does not matter. */
export function latestUpdateByAssignment<T extends StatusUpdateKeyFields>(updates: readonly T[]): Map<string, T> {
  const latest = new Map<string, T>()
  for (const update of updates) {
    const current = latest.get(update.project_assignment_id)
    if (!current || isNewer(update, current)) latest.set(update.project_assignment_id, update)
  }
  return latest
}

/** Rule 2's test. Call it on a LATEST update only. */
function needsAttention(latest: { status: string; is_resolved: boolean }): boolean {
  return !latest.is_resolved && !NO_ATTENTION_STATUSES.has(latest.status)
}

/** What a vendor screen is sent about the latest update. The note itself is left out. */
export type VendorWorkUpdate = { status: string; completion_pct: number; set_by_agency: boolean }

export function toVendorWorkUpdate(
  latest: { status: string; completion_pct: number; notes: string | null } | undefined
): VendorWorkUpdate | null {
  if (!latest) return null
  return {
    status: latest.status,
    completion_pct: latest.completion_pct,
    set_by_agency: isAgencyOverrideNote(latest.notes),
  }
}

/** The updates that need attention: at most one per assignment. Pass every update, resolved ones included. */
export function updatesNeedingAttention<T extends StatusUpdateKeyFields & { status: string; is_resolved: boolean }>(
  updates: readonly T[]
): T[] {
  return [...latestUpdateByAssignment(updates).values()].filter(needsAttention)
}
