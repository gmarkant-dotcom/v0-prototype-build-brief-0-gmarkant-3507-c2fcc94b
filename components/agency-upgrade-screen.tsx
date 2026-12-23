"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { LigamentLogo } from "@/components/ligament-logo"
import { OrganizationSwitcher } from "@/components/organization-switcher"
import { createClient } from "@/lib/supabase/client"
import { agencyAccess, AGENCY_PAUSED, AGENCY_REVIEW, LIGAMENT_CONTACT_EMAIL } from "@/lib/agency-review"
import { ENTITLEMENT_ESCAPE_HREF } from "@/lib/entitlement-escape"

/**
 * G1, THE ONE WALL (owner ruling, 2026-10-09). It says which of three things is true: a new agency is
 * waiting for a person to approve it, its access was paused, or this company is a vendor. Shown on every agency page when the
 * caller's active organization is not a paid lead agency: by middleware (a rewrite to
 * /agency-access) and by AgencySubscriptionGate inside the agency shell. No pricing numbers,
 * by ruling. The API routes refuse the same callers with 402 agency_entitlement_required.
 *
 * Escapes, because this replaces the whole agency shell: the organization switcher (renders
 * nothing below two memberships), a way back to the vendor portal for anyone who belongs to a
 * vendor company, and sign out. A billing manager of a lapsed lead agency (R6) also gets the
 * billing page link.
 */
export type AgencyUpgradeReason = "not_lead_agency" | "not_paid" | "unavailable"

export function AgencyUpgradeScreen({
  reason,
  canManageBilling = false,
}: {
  reason: AgencyUpgradeReason
  canManageBilling?: boolean
}) {
  const [vendorPortal, setVendorPortal] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [switchFailed, setSwitchFailed] = useState(false)
  // Waiting or paused, for a company that is an agency without access. Null until known.
  const [state, setState] = useState<"waiting" | "paused" | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const { hasVendorOrganization, resolveAgencyGate } = await import("@/lib/entitlements")
      const ok = await hasVendorOrganization(user.id, supabase)
      if (!cancelled) setVendorPortal(ok)
      if (reason !== "not_paid") return
      const { orgId } = await resolveAgencyGate(user.id, supabase)
      const { data } = orgId ? await supabase.from("usage_tracking").select("id").eq("org_id", orgId).limit(1) : { data: null }
      const access = agencyAccess(false, (data ?? []).length > 0)
      if (!cancelled) setState(access === "paused" ? "paused" : "waiting")
    }
    load().catch(() => {
      if (!cancelled) setState("waiting")
    })
    return () => {
      cancelled = true
    }
  }, [reason])

  const goToVendorPortal = async () => {
    setSwitching(true)
    setSwitchFailed(false)
    try {
      const res = await fetch("/api/profile/switch-role", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "partner" }),
      })
      if (res.ok) {
        window.location.href = "/partner"
        return
      }
    } catch (e) {
      console.error("[AgencyUpgradeScreen] switch to vendor portal failed", e)
    }
    setSwitching(false)
    setSwitchFailed(true)
  }

  const handleSignOut = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    window.location.href = "/"
  }

  const unavailable = reason === "unavailable"

  return (
    <div className="min-h-screen bg-[#081F1F] flex flex-col items-center justify-center p-8">
      <div className="max-w-lg w-full rounded-lg border border-white/10 bg-[#0C3535]/80 p-10 text-center">
        <Link href="/" className="inline-block mb-8">
          <LigamentLogo size="md" variant="primary" />
        </Link>

        {unavailable ? (
          <>
            <p className="font-mono text-2xs uppercase tracking-wider text-[#C8F53C]/80 mb-2">Access unavailable</p>
            <h1 className="font-display font-black text-2xl text-white mb-3">We could not confirm your company</h1>
            <p className="text-white/60 text-sm leading-relaxed mb-8">
              The fault is on our side, and nothing of yours was changed. Please try again in a moment, or write to us.
            </p>
          </>
        ) : reason === "not_lead_agency" ? (
          <>
            <h1 className="font-display font-black text-2xl text-white mb-3">This page is for agencies</h1>
            <p className="text-white/70 text-sm leading-relaxed mb-8">
              {vendorPortal
                ? "Your company is on Ligament as a vendor. Requests, bids and projects are in the vendor portal. If your company also hires vendors and wants to do that here, write to us."
                : "The company you are signed in with is not set up as an agency. Write to us and we will sort it out."}
            </p>
          </>
        ) : state === null ? (
          <p className="text-white/60 text-sm mb-8" role="status">One moment…</p>
        ) : state === "paused" ? (
          <>
            <h1 className="font-display font-black text-2xl text-white mb-3">{AGENCY_PAUSED.title}</h1>
            <p className="text-white/70 text-sm leading-relaxed mb-3">{AGENCY_PAUSED.what}</p>
            <p className="text-white/70 text-sm leading-relaxed mb-8">This applies to everyone at your company. Write to us and we will sort it out.</p>
          </>
        ) : (
          <>
            <h1 className="font-display font-black text-2xl text-white mb-3">{AGENCY_REVIEW.title}</h1>
            <p className="text-white/70 text-sm leading-relaxed mb-6">{AGENCY_REVIEW.what}</p>
            <div className="text-left rounded-lg border border-white/10 bg-white/5 p-4 mb-8">
              <h2 className="text-white text-sm font-semibold mb-2">Good to have ready for your first day</h2>
              <ul className="list-disc pl-5 space-y-1 text-white/70 text-sm">
                {AGENCY_REVIEW.haveReady.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </>
        )}

        <div className="flex flex-col items-center gap-3">
          {vendorPortal && reason === "not_lead_agency" && (
            <button
              type="button"
              onClick={goToVendorPortal}
              disabled={switching}
              className="bg-[#C8F53C] text-[#0C3535] font-mono text-xs uppercase tracking-wider px-6 py-3 rounded-lg font-bold hover:bg-[#C8F53C]/90 disabled:opacity-50"
            >
              {switching ? "Opening..." : "Go to the vendor portal"}
            </button>
          )}
          <p className="text-white/70 text-sm">
            Questions? Write to{" "}
            <a href={`mailto:${LIGAMENT_CONTACT_EMAIL}`} className="text-[#C8F53C] underline">
              {LIGAMENT_CONTACT_EMAIL}
            </a>
          </p>
          {switchFailed && (
            <p role="alert" className="text-red-300 text-sm">
              The vendor portal did not open. Please try again.
            </p>
          )}
          {state === "paused" && canManageBilling && (
            <Link
              href={ENTITLEMENT_ESCAPE_HREF}
              className="font-mono text-2xs uppercase tracking-wider text-white/70 hover:text-white"
            >
              Plan and access
            </Link>
          )}
          {vendorPortal && reason !== "not_lead_agency" && (
            <button
              type="button"
              onClick={goToVendorPortal}
              disabled={switching}
              className="font-mono text-2xs uppercase tracking-wider text-white/70 hover:text-white disabled:opacity-50"
            >
              {switching ? "Switching..." : "Go to the vendor portal"}
            </button>
          )}
        </div>

        <div className="mt-8 pt-6 border-t border-white/10">
          <OrganizationSwitcher />
          <button
            type="button"
            onClick={handleSignOut}
            className="mt-4 font-mono text-2xs uppercase tracking-wider text-white/50 hover:text-white/80 transition-colors"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  )
}
