"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { cn } from "@/lib/utils"
import { createClient } from "@/lib/supabase/client"
import { isDemoMode } from "@/lib/demo-data"
import { Settings, LogOut, User, ChevronDown, Globe, ArrowUpRight, CircleHelp } from "lucide-react"
import { LigamentLogo } from "./ligament-logo"
import { NotificationBell } from "@/components/notification-bell"
import { PaidUserProvider } from "@/contexts/paid-user-context"
import { LeadAgencyFilterProvider } from "@/contexts/lead-agency-filter-context"
import { RoleToggle } from "./role-toggle"
import { OrganizationSwitcher } from "@/components/organization-switcher"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useBudgetSpineEnabled } from "@/lib/budget/use-spine-enabled"

declare global {
  interface Window {
    __ligamentRefreshAvatar?: () => void
  }
}

type NavItem = { icon?: string; number?: string; title: string; href: string; tooltip: string }

/**
 * THE SAME THREE SECTIONS AS THE LEAD AGENCY SIDEBAR (components/agency-layout.tsx): HQ,
 * Workflow, Resources. Greg ruled that the workflow and its NUMBERS mirror across both
 * portals, because the in-sync workflow is the proposition. The mirror is of the three
 * sections, not of the whole sidebar: the vendor has no creation block at the top, has no
 * 00 (Budgeting happens before a vendor is in the engagement), and Resources may differ.
 *
 * Rendered with a vertical divider between sections instead of visible section labels - the
 * horizontal top bar has no room for both step numbers and text labels. The label is still
 * given to assistive technology, as the aria-label on each section's role="group".
 */
const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: "Overview",
    items: [
      { icon: "◇", title: "Summary Dashboard", href: "/partner", tooltip: "Overview of your bid submissions, active projects, and agency relationships" },
      // NO NUMBER, MIRRORING THE LEAD AGENCY SIDE. A number in either nav means a stage of the
      // workflow. A roster of counterparties is not a stage: every stage draws on it and none
      // of them advances through it. It sits in Overview beside the dashboard, the same position as
      // the agency portal's Vendor Pool, which is this item seen from the other end.
      //
      // href IS UNCHANGED. /partner/network is what it was.
      { icon: "▣", title: "Agency Network", href: "/partner/network", tooltip: "Your agency partnerships, pending invitations, and discover new agencies" },
    ],
  },
  {
    label: "Workflow",
    items: [
      // THE SPLIT. "Open RFPs & Bids" was one item covering two stages, and it was the only
      // thing breaking the 1:1 with the lead agency nav. 01 and 02 below are now the two halves
      // it contained, numbered to match agency 01 RFP Broadcast and 02 Bid Management, and 03
      // and 04 renumbered to match 03 Onboarding and 04 Delivery Performance.
      //
      // /partner/rfps IS UNCHANGED AS A URL. It is the call to action in five vendor emails and
      // the auth callback default; splitting the nav added /partner/bids beside it rather than
      // renaming it. See app/partner/rfps/page.tsx for the enumerated list.
      { number: "01", title: "Open RFPs", href: "/partner/rfps", tooltip: "Requests for proposal (RFPs) that agencies sent you, and the bid form for each" },
      { number: "02", title: "My Bids", href: "/partner/bids", tooltip: "Bids you have submitted, and the history of every outcome including awarded and declined" },
      { number: "03", title: "Onboarding", href: "/partner/onboarding", tooltip: "Kickoff packages and documents from your lead agencies" },
      { number: "04", title: "Delivery & Projects", href: "/partner/projects", tooltip: "The jobs you won, and their progress" },
    ],
  },
  {
    label: "Resources",
    items: [
      { icon: "◎", title: "Legal & Compliance", href: "/partner/legal", tooltip: "Business designations, insurance coverage, and legal entity information" },
      { icon: "$", title: "Invoices & Payments", href: "/partner/payments", tooltip: "Send an invoice, see where each one stands, and confirm the payments you received" },
      { icon: "?", title: "FAQ", href: "/faq", tooltip: "Help and guidance for using the platform" },
    ],
  },
]

// The mobile row is flat, and its order is unchanged by the HQ move: Agency Network was
// already second, directly after Summary Dashboard. Only the desktop divider moved.
const navItems = navGroups.flatMap((group) => group.items)

// BUDGET DOCUMENTS, SHOWN ONLY WHEN THE SPINE IS ENABLED. Unnumbered, in Resources: it is a
// read-only list of documents a lead agency shared with this vendor (and the vendor's own
// uploads), not a workflow stage, and the vendor side still has no 00.
const budgetDocumentsItem: NavItem = {
  icon: "▤",
  title: "Budget Documents",
  href: "/partner/budget-documents",
  tooltip: "Project documents your lead agencies have shared with you, and documents you provided",
}
const navGroupsWithBudgetDocuments = navGroups.map((group) =>
  group.label === "Resources" ? { ...group, items: [...group.items.slice(0, -1), budgetDocumentsItem, ...group.items.slice(-1)] } : group
)
const navItemsWithBudgetDocuments = navGroupsWithBudgetDocuments.flatMap((group) => group.items)

interface PartnerLayoutProps {
  children: React.ReactNode
}

/** Partner header + main + footer only — no PaidUserProvider. Use for flows that must not sit under agency subscription gating (e.g. RFP bid submit). */
export function PartnerChrome({ children }: PartnerLayoutProps) {
  const pathname = usePathname()
  const router = useRouter()
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [userName, setUserName] = useState("Vendor")
  const [userInitials, setUserInitials] = useState("V")
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
  const [avatarLoadError, setAvatarLoadError] = useState(false)
  const [isDemo, setIsDemo] = useState(false)

  useEffect(() => {
    setIsDemo(isDemoMode())
  }, [])

  // Budget Documents appears only once source_documents (104) exists. The probe never throws;
  // any failure keeps the item hidden. See lib/budget/use-spine-enabled.ts.
  const budgetDocsEnabled = useBudgetSpineEnabled("documents")
  const groups = budgetDocsEnabled ? navGroupsWithBudgetDocuments : navGroups
  const flatItems = budgetDocsEnabled ? navItemsWithBudgetDocuments : navItems

  const loadUser = async () => {
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        try {
          const { data: profile } = await supabase
            .from("profiles")
            .select("full_name, company_name, company_logo_url")
            .eq("id", user.id)
            .single()
          if (profile) {
            setUserName(profile.company_name || profile.full_name || "Vendor")
            setAvatarUrl(profile.company_logo_url || null)
            setAvatarLoadError(false)
            const initials = (profile.company_name || profile.full_name || "V")
              .split(" ")
              .map((n: string) => n[0])
              .join("")
              .toUpperCase()
              .slice(0, 2)
            setUserInitials(initials)
          }
        } catch {
          // Profile table doesn't exist or query failed, use defaults
        }
      }
    } catch {
      // Auth query failed, use defaults
    }
  }

  useEffect(() => {
    loadUser()
  }, [])

  useEffect(() => {
    window.__ligamentRefreshAvatar = loadUser
    return () => { delete window.__ligamentRefreshAvatar }
  }, [])

  const handleSignOut = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push("/")
    router.refresh()
  }

  const navigateFromMenu = (path: string) => {
    setUserMenuOpen(false)
    router.push(path)
  }

  return (
    /**
     * [color-scheme:light] IS A DEFENCE, NOT A CHANGE. It renders this subtree exactly as
     * it renders today.
     *
     * app/globals.css sets `color-scheme: dark` on :root, because body is #0C3535 and every
     * other surface in the product inherits it. THE VENDOR PORTAL IS THE ONE EXCEPTION -
     * this div paints #FAFAFA and --vendor-surface is #FFFFFF - so without this override the
     * root declaration would reach in here and darken every native control on the vendor
     * side: the 14 <select> controls across profile, rfps, projects, payments and legal, the
     * file pickers, the number spinners, the checkboxes, the range slider, the textarea
     * resize handles, and the browser's form autofill. All of those are correct today
     * because the browser default is light. This keeps them correct.
     *
     * IT COVERS THE WHOLE VENDOR PORTAL, INCLUDING THE DARK HEADER BELOW. That is deliberate
     * and safe: the header bar is the only dark element here, it contains NO native control
     * (every item in it is a <button> or an <a> with explicit Tailwind colours), and every
     * surface that floats out of it is light anyway - the avatar dropdown and the tooltip are
     * bg-vendor-surface (#FFFFFF) and the notification bell's vendor branch is bg-white.
     * Scoping to <main> instead would leave those three floating surfaces under the dark root.
     *
     * EVERY vendor page reaches this component, via PartnerChrome directly (the RFP detail
     * and profile pages) or via PartnerLayout (everything else). The three /partner routes
     * that use neither - bids, invitations, rfps - are redirect stubs with no markup.
     */
    <div className="min-h-screen bg-[#FAFAFA] [color-scheme:light]">
      {/* Header */}
      <header className="bg-[#0C3535] text-white sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-6 py-4">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="flex items-center gap-8">
              <Link href="/">
                <LigamentLogo size="sm" variant="primary" />
              </Link>
              
            </div>

            {/* Navigation. On a row of its own: beside the logo it pushed the bell and the account menu,
                with the only way to sign out, off a 1280 pixel wide screen. */}
            <nav className="hidden md:flex order-last basis-full items-center gap-1">
                {groups.map((group, groupIndex) => (
                  <div key={group.label} role="group" aria-label={group.label} className="flex items-center gap-1">
                    {groupIndex > 0 && <div className="w-px h-6 bg-white/15 mx-2" aria-hidden="true" />}
                    {group.items.map((item) => {
                      const isActive = pathname === item.href ||
                        (item.href !== "/partner" && pathname?.startsWith(item.href))
                      return (
                        <Tooltip key={item.href}>
                          <TooltipTrigger asChild>
                            <Link
                              href={item.href}
                              className={cn(
                                "flex items-center gap-2 px-3 py-2 rounded-lg font-mono text-xs transition-colors",
                                isActive
                                  ? "bg-white/10 text-[#C8F53C]"
                                  : "text-white/90 hover:text-white hover:bg-white/5"
                              )}
                            >
                              {item.number ? (
                                <span className={cn("font-mono text-xs font-medium", isActive ? "text-[#C8F53C]" : "text-white/60")}>
                                  {item.number}
                                </span>
                              ) : (
                                <span>{item.icon}</span>
                              )}
                              <span>{item.title}</span>
                            </Link>
                          </TooltipTrigger>
                          <TooltipContent side="bottom" showArrow={false} className="w-64 p-3 bg-vendor-surface border border-vendor-border shadow-xl">
                            <p className="text-xs text-vendor-muted-strong">{item.tooltip}</p>
                          </TooltipContent>
                        </Tooltip>
                      )
                    })}
                  </div>
                ))}
            </nav>
            
            <div className="flex items-center gap-4">
              {/* Pure insertion. The bell reads /api/notifications on its own through SWR;
                  nothing about how this header fetches or renders changes. See
                  components/notification-bell.tsx. */}
              <NotificationBell variant="vendor" />
              {isDemo && (
                <Link 
                  href="/agency" 
                  className="font-mono text-2xs text-white/85 hover:text-[#C8F53C] transition-colors"
                >
                  Switch to Lead Agency View →
                </Link>
              )}
              <div className="relative">
                <button 
                  onClick={() => setUserMenuOpen(!userMenuOpen)}
                  className="flex items-center gap-3 p-2 rounded-lg hover:bg-white/10 transition-colors"
                >
                  <div className="text-right hidden sm:block">
                    <div className="font-display font-bold text-sm">{userName}</div>
                    <div className="font-mono text-2xs text-[#C8F53C]">Vendor Account</div>
                  </div>
                  <div className="w-9 h-9 rounded-full bg-[#C8F53C]/20 flex items-center justify-center">
                    {avatarUrl && !avatarLoadError ? (
                      <img
                        src={avatarUrl}
                        alt="Account avatar"
                        crossOrigin="anonymous"
                        className="w-8 h-8 rounded-full object-cover"
                        onError={() => setAvatarLoadError(true)}
                      />
                    ) : (
                      <span className="font-mono text-xs text-[#C8F53C]">{userInitials}</span>
                    )}
                  </div>
                  <ChevronDown className={cn(
                    "w-4 h-4 text-white/60 transition-transform",
                    userMenuOpen && "rotate-180"
                  )} />
                </button>
                
                {userMenuOpen && (
                  <div className="absolute top-full right-0 mt-2 w-56 bg-vendor-surface rounded-lg shadow-xl overflow-hidden z-50">
                    {/* WHICH COMPANY AM I ACTING FOR. The same control as the agency
                        sidebar's, in the chip that already answers "who am I here", and
                        it renders nothing at all below two memberships - which is every
                        account today. An organization can be a vendor, so a vendor org's
                        colleague hits the same "ambiguous" lockout an agency org's does
                        and needs the same way out. variant="vendor" because this portal
                        is light and uses the vendor-* tokens.

                        NOT THE SAME CONTROL AS RoleToggle below ("Switch to Lead
                        Agency"): that switches acting ROLE, this switches acting
                        ORGANIZATION. Whether two switchers is the right interface is an
                        open product question - docs/090-active-org-report.md. */}
                    <OrganizationSwitcher variant="vendor" onSwitched={() => setUserMenuOpen(false)} />
                    <button
                      onClick={() => navigateFromMenu("/partner/settings/user")}
                      className="w-full text-left flex items-center gap-3 px-4 py-3 hover:bg-vendor-background transition-colors text-vendor-foreground"
                    >
                      <Settings className="w-4 h-4 text-vendor-muted" />
                      <span className="text-sm">User Profile</span>
                    </button>
                    <button
                      onClick={() => navigateFromMenu("/partner/profile")}
                      className="w-full text-left flex items-center gap-3 px-4 py-3 hover:bg-vendor-background transition-colors text-vendor-foreground"
                    >
                      <User className="w-4 h-4 text-vendor-muted" />
                      <span className="text-sm">Company Profile & Capabilities</span>
                    </button>
                    <button
                      onClick={() => navigateFromMenu("/partner/marketplace")}
                      className="w-full text-left flex items-center gap-3 px-4 py-3 hover:bg-vendor-background transition-colors text-vendor-foreground"
                    >
                      <Globe className="w-4 h-4 text-vendor-muted" />
                      <span className="text-sm">Marketplace</span>
                    </button>
                    <button
                      onClick={() => navigateFromMenu("/contact?from=vendor")}
                      className="w-full text-left flex items-center gap-3 px-4 py-3 hover:bg-vendor-background transition-colors text-vendor-foreground"
                    >
                      <CircleHelp className="w-4 h-4 text-vendor-muted" />
                      <span className="text-sm">Help</span>
                    </button>
                    <div className="border-t border-vendor-border">
                      <button
                        onClick={() => navigateFromMenu("/pricing")}
                        className="w-full text-left flex items-start gap-3 px-4 py-3 hover:bg-vendor-background transition-colors text-vendor-foreground"
                      >
                        <ArrowUpRight className="w-4 h-4 mt-0.5 text-vendor-muted" />
                        <span className="text-sm">
                          <span className="block">Become a Lead Agency</span>
                          <span className="block text-xs text-vendor-muted">See the plans and how to start.</span>
                        </span>
                      </button>
                    </div>
                    <div className="border-t border-vendor-border">
                      <button
                        onClick={handleSignOut}
                        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-red-50 transition-colors text-red-600"
                      >
                        <LogOut className="w-4 h-4" />
                        <span className="text-sm">Sign Out</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Mobile nav: the grouped/tooltip nav above is `hidden md:flex` (disappears
              entirely below md) - extend rather than rebuild with a flat, horizontally
              scrollable row so every item (including the 01-04 step numbers) stays
              reachable on small screens. No hover, so no tooltips here. */}
          <nav className="flex md:hidden items-center gap-1 overflow-x-auto -mx-6 px-6 pb-1 mt-3">
            {flatItems.map((item) => {
              const isActive = pathname === item.href ||
                (item.href !== "/partner" && pathname?.startsWith(item.href))
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex items-center gap-1.5 px-2.5 py-2 rounded-lg font-mono text-2xs whitespace-nowrap shrink-0 transition-colors",
                    isActive
                      ? "bg-white/10 text-[#C8F53C]"
                      : "text-white/90 hover:text-white hover:bg-white/5"
                  )}
                >
                  {item.number ? (
                    <span className={cn("font-mono text-2xs font-medium", isActive ? "text-[#C8F53C]" : "text-white/60")}>
                      {item.number}
                    </span>
                  ) : (
                    <span>{item.icon}</span>
                  )}
                  <span>{item.title}</span>
                </Link>
              )
            })}
          </nav>

          <div className="mt-3 max-w-[220px]">
            <RoleToggle />
          </div>
        </div>
      </header>
      
      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-6 py-8">
        {children}
      </main>

      {/* Legal Footer */}
      <footer className="bg-vendor-surface border-t border-vendor-border py-6">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="font-mono text-2xs text-vendor-muted/70">
            &copy; {new Date().getFullYear()} LIGAMENT. All rights reserved.
          </div>
          <div className="flex items-center gap-4">
            <Link 
              href="/terms" 
              className="font-mono text-2xs text-vendor-muted hover:text-vendor-foreground transition-colors"
            >
              Terms of Service
            </Link>
            <span className="text-vendor-muted/50">|</span>
            <Link 
              href="/privacy" 
              className="font-mono text-2xs text-vendor-muted hover:text-vendor-foreground transition-colors"
            >
              Privacy Policy
            </Link>
          </div>
        </div>
      </footer>
    </div>
  )
}

export function PartnerLayout({ children }: PartnerLayoutProps) {
  return (
    <PaidUserProvider>
      <LeadAgencyFilterProvider>
        <PartnerChrome>{children}</PartnerChrome>
      </LeadAgencyFilterProvider>
    </PaidUserProvider>
  )
}
