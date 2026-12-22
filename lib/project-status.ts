/**
 * PROJECT STATUS: the values projects.status may be given, in one place.
 *
 * The database has the last word through a CHECK on projects.status. That CHECK was made outside this
 * repository, so its full list is not on file. What is recorded: it accepts `active`, and it refuses
 * `open` and `in_progress` (docs/122-vendor-write-guards-report.md section 11.7).
 *
 * Tests: lib/project-status.test.ts.
 */

/** Before any work is awarded. An award moves a project out of these and out of no other. */
const PRE_AWARD_STATUSES: readonly string[] = ["draft", "onboarding"]

/** The status an award gives the project, or null to leave it alone. */
export function statusAfterAward(current: unknown): "active" | null {
  return PRE_AWARD_STATUSES.includes(String(current ?? "").toLowerCase()) ? "active" : null
}
