import { cn } from "@/lib/utils"
import { workflowStatusLabel } from "@/lib/partner-status"
import type { VendorWorkUpdate } from "@/lib/latest-status-update"

const PILL = "font-mono text-2xs px-2 py-0.5 rounded-full border uppercase tracking-wider shrink-0"

/** Dark text on a pale fill. The vendor portal is light: text-success and the -200/-300 shades are too faint on it. */
const STATUS_PILL: Record<string, string> = {
  on_track: "bg-green-100 text-green-900 border-green-300",
  at_risk: "bg-amber-100 text-amber-900 border-amber-300",
  delayed: "bg-red-100 text-red-900 border-red-300",
  blocked: "bg-red-100 text-red-900 border-red-300",
  complete: "bg-cyan-100 text-cyan-900 border-cyan-300",
}
const NEUTRAL_PILL = "bg-gray-100 text-gray-800 border-gray-300"

export function VendorStatusPill({ status }: { status: string }) {
  return <span className={cn(PILL, STATUS_PILL[status] ?? NEUTRAL_PILL)}>{workflowStatusLabel(status)}</span>
}

/**
 * The status of awarded work on a vendor screen: the latest update, then a separate label when the
 * agency has the project on hold or cancelled. No other project status is shown.
 */
export function VendorWorkStatus({ update, failed, projectStatus }: {
  update: VendorWorkUpdate | null | undefined
  /** The updates could not be read, so "No update yet" would be a guess. */
  failed?: boolean
  projectStatus: string | null | undefined
}) {
  return (
    <>
      {update ? (
        <>
          <VendorStatusPill status={update.status} />
          <span className="font-mono text-2xs text-vendor-muted-strong shrink-0">{update.completion_pct}%</span>
          {update.set_by_agency && (
            <span className="font-mono text-2xs text-vendor-muted-strong shrink-0">Set by the agency</span>
          )}
        </>
      ) : (
        <span className={cn(PILL, NEUTRAL_PILL)}>{failed ? "Status unavailable" : "No update yet"}</span>
      )}
      {projectStatus === "on_hold" && (
        <span className={cn(PILL, "bg-orange-100 text-orange-900 border-orange-300")}>Project on hold</span>
      )}
      {projectStatus === "completed" && (
        <span className={cn(PILL, "bg-gray-200 text-gray-900 border-gray-400")}>Project completed</span>
      )}
      {projectStatus === "cancelled" && (
        <span className={cn(PILL, "bg-gray-200 text-gray-900 border-gray-400")}>Project cancelled</span>
      )}
    </>
  )
}
