/**
 * PROJECT STATUS: the values projects.status may be given, in one place.
 *
 * The database has the last word through a CHECK on projects.status. That CHECK was made outside this
 * repository, so its full list is not on file. What is recorded: it accepts `active`, and it refuses
 * `open` and `in_progress` (docs/122-vendor-write-guards-report.md section 11.7).
 *
 * Tests: lib/project-status.test.ts.
 */

/** The statuses the project edit screen offers. */
export const PROJECT_STATUS_CHOICES = ["draft", "onboarding", "active", "on_hold", "completed"] as const

/**
 * What PATCH /api/projects/[id] accepts: the choices, plus the two stored statuses the screen does not
 * offer. If the database's own list is shorter, its refusal (23514) gets the same plain message.
 */
const ACCEPTED_STATUSES: readonly string[] = [...PROJECT_STATUS_CHOICES, "paused", "cancelled"]

export function isAcceptedProjectStatus(value: unknown): value is string {
  return typeof value === "string" && ACCEPTED_STATUSES.includes(value)
}

export const PROJECT_STATUS_REFUSED = "That project status is not allowed. Choose draft, onboarding, active, on hold or completed."

/** The database refused a write that carried a status because of a CHECK. */
export function isStatusRefusal(updates: Record<string, unknown>, error: unknown): boolean {
  return "status" in updates && (error as { code?: unknown } | null)?.code === "23514"
}

/**
 * The buttons for one project: the choices, plus the project's own stored status when it is not one of
 * them (paused, cancelled), so the screen never shows a different status from the one saved.
 */
export function projectStatusButtons(stored: string | null | undefined): string[] {
  const choices: string[] = [...PROJECT_STATUS_CHOICES]
  return !stored || choices.includes(stored) ? choices : [stored, ...choices]
}

/**
 * The status part of a save: present only when the user picked a different one. Saving a name or a
 * date must never write a status the user did not touch.
 */
export function statusChange(stored: string | null | undefined, chosen: string | null | undefined): { status?: string } {
  return chosen && chosen !== stored ? { status: chosen } : {}
}

/** Before any work is awarded. An award moves a project out of these and out of no other. */
const PRE_AWARD_STATUSES: readonly string[] = ["draft", "onboarding"]

/** The status an award gives the project, or null to leave it alone. */
export function statusAfterAward(current: unknown): "active" | null {
  return PRE_AWARD_STATUSES.includes(String(current ?? "").toLowerCase()) ? "active" : null
}
