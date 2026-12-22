import { cn } from "@/lib/utils"
import { agencyStepMarker, type AgencyWorkflowStepKey } from "@/lib/agency-workflow-steps"

interface StageHeaderProps {
  /**
   * Only for a page that is one of the six workflow steps: shows "NN / 06" from the shared list.
   * Any other page (Vendor Pool, Master Documents, payments) leaves it out and claims no step.
   */
  step?: AgencyWorkflowStepKey
  /** A plain symbol for a page outside the workflow. Ignored when `step` is set. */
  icon?: string
  title: string
  subtitle?: string
  aiPowered?: boolean
  className?: string
}

const MARKER_CLASS = "font-mono text-xs text-foreground-muted"

/**
 * The "NN / 06" line on its own, for a workflow page whose title is not a StageHeader (Budgeting,
 * Bid Management, Delivery Performance). Same style and spacing as the line inside StageHeader.
 */
export function StageStepMarker({ step }: { step: AgencyWorkflowStepKey }) {
  return (
    <div className="flex items-center gap-4 mb-3">
      <span className={MARKER_CLASS}>{agencyStepMarker(step)}</span>
    </div>
  )
}

export function StageHeader({
  step,
  icon,
  title,
  subtitle,
  aiPowered = false,
  className
}: StageHeaderProps) {
  const marker = step ? agencyStepMarker(step) : icon
  return (
    <div className={cn("mb-8", className)}>
      {(marker || aiPowered) && (
        <div className="flex items-center gap-4 mb-3">
          {marker && (
            <span className={MARKER_CLASS}>
              {marker}
            </span>
          )}
          {aiPowered && (
            <span className="font-mono text-2xs text-accent bg-accent/10 px-2 py-0.5 rounded-full border border-accent/30 flex items-center gap-1">
              <span className="ai-badge">✦</span> AI-powered
            </span>
          )}
        </div>
      )}
      <h1 className="font-display font-black text-4xl md:text-5xl text-foreground leading-tight">
        {title}
      </h1>
      {subtitle && (
        <p className="mt-3 font-sans text-sm text-foreground-muted max-w-2xl leading-relaxed">
          {subtitle}
        </p>
      )}
    </div>
  )
}
