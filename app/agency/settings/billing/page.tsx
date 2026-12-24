"use client"

import Link from "next/link"
import { AgencyLayout } from "@/components/agency-layout"
import { AGENCY_PAUSED, AGENCY_REVIEW, LIGAMENT_CONTACT_EMAIL } from "@/lib/agency-review"
import { usePaidUser } from "@/contexts/paid-user-context"
import { mayManageBilling } from "@/lib/entitlement-escape"

/**
 * THE SUBSCRIPTION PAGE, AND THE ONE ROUTE THE 092 LOCKOUT LETS A LAPSED BILLING MANAGER
 * REACH.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS FILE STOPPED BEING A REDIRECT
 *
 * It was three lines: `redirect("/agency/usage")`, kept so old bookmarks to the retired
 * Core/Studio/Network mock billing page landed somewhere useful.
 *
 * >>> THAT REDIRECT WOULD HAVE MADE R6's ESCAPE ROUTE A LOOP. lib/entitlement-escape.ts
 * >>> exempts /agency/settings/billing and NOTHING ELSE, deliberately. A lapsed owner
 * >>> following the wall's button would have been redirected to /agency/usage, which is
 * >>> not exempt, and hit the wall again - with the only visible escape being the button
 * >>> that had just sent them there.
 *
 * So the route now renders. The bookmark's intent is served better than by the redirect,
 * because "billing" is what this page is about, and it links on to /agency/usage for the
 * quota figures rather than replacing itself with them.
 *
 * ---------------------------------------------------------------------------
 * THERE IS NO BILLING PROVIDER IN THIS CODEBASE. No dependency, no webhook route, no
 * customer id column - established by grep at 091 and unchanged since. So this page STATES
 * THE SITUATION AND CARRIES CONTACT DETAILS rather than pretending at a checkout that does
 * not exist. It is the real billing screen the day a provider arrives, and the escape route
 * already points at it, so nothing about the lockout changes then.
 *
 * ---------------------------------------------------------------------------
 * IT IS REACHED IN TWO DIFFERENT STATES AND RENDERS FOR BOTH:
 *
 *   ENTITLED - somebody browsing to their own subscription. Normal navigation, full shell.
 *   LAPSED, AS OWNER OR ADMIN - arrived through the gate's exemption. This is the only
 *   /agency page they can see.
 *
 * A LAPSED PLAIN MEMBER NEVER GETS HERE. The gate refuses them on this route as on every
 * other, and tells them to ask an owner or admin - see components/agency-subscription-gate.tsx.
 * So the member-facing copy lives on the wall, not on this page, and this page does not
 * need a branch for a state it cannot be rendered in.
 */
export default function AgencyBillingSettingsPage() {
  // The layout provides what the page below reads. Without it the page said "Loading" for ever.
  return (
    <AgencyLayout>
      <PlanAndAccess />
    </AgencyLayout>
  )
}

function PlanAndAccess() {
  const { isLoading, isPaid, isDemo, isAdmin, orgRole } = usePaidUser()

  // Same rule as the gate: never render an entitlement claim before the answer is in.
  if (isLoading) {
    return (
      <div className="p-8">
        <div className="font-mono text-sm text-foreground-muted">Loading…</div>
      </div>
    )
  }

  const canManage = mayManageBilling(orgRole)
  const lapsed = !isPaid && !isDemo && !isAdmin

  return (
    <div className="p-4 md:p-8 max-w-2xl">
      <p className="font-mono text-2xs uppercase tracking-wider text-foreground-muted mb-2">
        Settings
      </p>
      <h1 className="font-display font-black text-2xl text-foreground mb-6">Plan and access</h1>

      <div className="rounded-xl border border-border bg-card p-6 mb-6">
        <div className="flex items-center justify-between mb-4">
          <span className="font-mono text-2xs uppercase tracking-wider text-foreground-muted">
            Status
          </span>
          <span
            className={
              lapsed
                ? "font-mono text-2xs uppercase tracking-wider text-amber-400"
                : "font-mono text-2xs uppercase tracking-wider text-accent"
            }
          >
            {lapsed ? "Not active" : "Active"}
          </span>
        </div>

        {lapsed ? (
          <p className="text-foreground-secondary text-sm leading-relaxed">
            Your company does not have access at the moment, and that applies to everyone on your
            team. {AGENCY_REVIEW.justSignedUp} If you were already using Ligament: {AGENCY_PAUSED.what}
          </p>
        ) : (
          <p className="text-foreground-secondary text-sm leading-relaxed">
            Your company has access. A plan is for the whole company, not for one person.
          </p>
        )}
      </div>

      {/* THE HONEST PART. There is no self-serve flow to link to, so this says who to talk
          to instead of rendering a button that does nothing. */}
      <div className="rounded-xl border border-border bg-card p-6 mb-6">
        <h2 className="font-display font-bold text-base text-foreground mb-3">
          {lapsed ? "Getting access" : "Changing your plan"}
        </h2>
        <p className="text-foreground-secondary text-sm leading-relaxed mb-4">
          {canManage
            ? "A person at Ligament makes these changes. Write to us and we will answer, normally within one business day."
            : "An owner or administrator of your company asks for these changes. If you need something changed, ask one of them to write to us."}
        </p>
        <a
          href={`mailto:${LIGAMENT_CONTACT_EMAIL}?subject=${encodeURIComponent("Our Ligament plan")}`}
          className="inline-block bg-accent text-[#0C3535] font-mono text-xs uppercase tracking-wider px-6 py-3 rounded-lg font-bold hover:bg-accent/90"
        >
          Write to us
        </a>
        <p className="font-mono text-2xs text-foreground-muted mt-3">
          {LIGAMENT_CONTACT_EMAIL}
        </p>
      </div>

      <div className="rounded-xl border border-border bg-card p-6">
        <h2 className="font-display font-bold text-base text-foreground mb-3">
          How plans work
        </h2>
        <ul className="text-foreground-secondary text-sm leading-relaxed space-y-2">
          <li>One plan for each company, not for each person.</li>
          <li>Active projects and AI analyses are counted for the company as a whole.</li>
          <li>Vendors you work with use Ligament for free.</li>
        </ul>
        {/* NOT LINKED WHEN LAPSED. /agency/usage is not an escape route, so following this
            from a locked-out account would land on the wall. */}
        {!lapsed && (
          <Link
            href="/agency/usage"
            className="inline-block mt-4 font-mono text-2xs uppercase tracking-wider text-accent hover:underline"
          >
            View this month&rsquo;s usage &rarr;
          </Link>
        )}
      </div>
    </div>
  )
}
