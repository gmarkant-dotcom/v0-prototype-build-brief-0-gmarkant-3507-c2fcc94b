/**
 * PROJECT STATUS: the values projects.status may be given, in one place.
 *
 * The database has the last word through a CHECK on projects.status: draft, onboarding, active, on_hold,
 * completed, and cancelled from migration 128 (owner decision E, 2026-12-22). `paused` was never one.
 *
 * Tests: lib/project-status.test.ts.
 */

/** The statuses the project edit screen offers. */
export const PROJECT_STATUS_CHOICES = ["draft", "onboarding", "active", "on_hold", "completed", "cancelled"] as const

/**
 * WORK THAT IS OVER, the one list every active count and the plan limit read (owner, December 2026).
 * `archived` is an old spelling the database no longer takes. Reopening a project counts it again.
 */
export const CLOSED_PROJECT_STATUSES = ["completed", "cancelled", "archived"] as const

export function isClosedProject(status: unknown): boolean {
  return (CLOSED_PROJECT_STATUSES as readonly unknown[]).includes(status)
}

/** Cancelled work is not active, whatever its dates say. Nothing about it is deleted. */
export function isCancelledProject(status: unknown): boolean {
  return status === "cancelled"
}

/** What PATCH /api/projects/[id] accepts. */
export function isAcceptedProjectStatus(value: unknown): value is string {
  return typeof value === "string" && (PROJECT_STATUS_CHOICES as readonly string[]).includes(value)
}

export const PROJECT_STATUS_REFUSED = "That project status is not allowed. Choose draft, onboarding, active, on hold, completed or cancelled."

/** Before migration 128 the database refuses `cancelled`. */
export const CANCEL_NOT_ENABLED = "Cancelling a project is not switched on yet. Nothing was changed."

/** What to say when the database refused this status. */
export function statusRefusalMessage(status: unknown): string {
  return isCancelledProject(status) ? CANCEL_NOT_ENABLED : PROJECT_STATUS_REFUSED
}

/** Does this save cancel the project? Only then is the confirmation shown. */
export function isCancelling(stored: string | null | undefined, chosen: string | null | undefined): boolean {
  return isCancelledProject(statusChange(stored, chosen).status)
}

/** The database refused a write that carried a status because of a CHECK. */
export function isStatusRefusal(updates: Record<string, unknown>, error: unknown): boolean {
  return "status" in updates && (error as { code?: unknown } | null)?.code === "23514"
}

/**
 * The buttons for one project: the choices, plus the project's own stored status when it is not one of
 * them, so the screen never shows a different status from the one saved.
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
