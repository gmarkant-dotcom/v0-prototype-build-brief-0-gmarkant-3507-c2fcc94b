"use client"

import { Fragment, useState, useEffect, useMemo } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { cn } from "@/lib/utils"
import { HolographicBlobs } from "./holographic-blobs"
import { LigamentLogo } from "./ligament-logo"
import { createClient } from "@/lib/supabase/client"
import { isDemoMode } from "@/lib/demo-data"
import { Settings, LogOut, User, Users, ChevronDown, FolderOpen, Check, Shield, Zap, Upload, Plus, Menu, X, CircleHelp } from "lucide-react"
import { SelectedProjectProvider, useSelectedProject, type MasterProject } from "@/contexts/selected-project-context"
import { PaidUserProvider } from "@/contexts/paid-user-context"
import { AgencySubscriptionGate } from "@/components/agency-subscription-gate"
import { UsageLimitBanner } from "@/components/usage-limit-banner"
import { UsageLimitModalProvider } from "@/contexts/usage-limit-modal-context"
import { RoleToggle } from "@/components/role-toggle"
import { NewProjectDialog } from "@/components/new-project-dialog"
import { NewClientDialog } from "@/components/new-client-dialog"
import { OrganizationSwitcher } from "@/components/organization-switcher"
import { NotificationBell } from "@/components/notification-bell"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { AGENCY_WORKFLOW_STEPS, type AgencyWorkflowStepKey } from "@/lib/agency-workflow-steps"
import { readOwnProfile } from "@/lib/own-profile"

declare global {
  interface Window {
    __ligamentRefreshAvatar?: () => void
  }
}

/**
 * THE AGENCY NAV, RESTRUCTURED TO MATCH THE VENDOR SIDE.
 *
 * The vendor portal shipped its half on 2026-08-21 - 01 Open RFPs, 02 My Bids, 03 Onboarding,
 * 04 Delivery & Projects - which left the agency side as the asymmetric one. Two things were
 * wrong with it and both are about what a NUMBER means.
 *
 * A NUMBERED ITEM IS A STAGE OF THE WORKFLOW. Vendor Pool carried "00" and is not a stage:
 * it is a roster of counterparties that every stage draws on and none of them advances
 * through. It moves to HQ beside the dashboard and loses the number. The vendor side's
 * "00 Agency Network" is the same item seen from the other end and loses its number in the
 * same pass, so both portals now agree that a counterparty roster is not a workflow step.
 *
 * THE WORKFLOW IS SIX EQUAL STEPS, 01 TO 06 (owner ruling, 2026-12-22; docs/nav-six-steps-report.md).
 * Names, order, numbers, links and tooltips come from lib/agency-workflow-steps.ts, which the page
 * headers read too. Creative Analysis is step 01 in its own right, no longer a sub-link of
 * Budgeting, and it stays optional. The vendor portal keeps its own 01 to 04, so the two portals no
 * longer show the same number for the same stage.
 *
 * EVERY STEP IS ALWAYS A LINK. Budgeting used to wait for a check that its tables exist (103), which
 * showed "Coming soon" for a moment on every page load, and for good when that check failed. The
 * tables are live; the budgeting page itself says so if they ever are not.
 *
 * "CLIENT PROFILES" IS NOW "CLIENTS + PROJECTS". Ruled in the same brief, answering OPEN-5.
 * The rename shipped first; /agency/clients now lists each client's projects
 * (docs/clients-and-projects-report.md), so the label and the page agree.
 *
 * NO URL CHANGES IN THIS RESTRUCTURE. Every href below is byte for byte what it was; labels,
 * grouping and numbering are the whole of the diff.
 */
type AgencyNavItem = {
  title: string
  href: string
  tooltip: string
  /** A workflow step has a number; every other item has an icon. */
  number?: string
  icon?: string
  hasPoolDropdown?: boolean
  hasRfpDropdown?: boolean
}

/** The sidebar-only behavior of a workflow step. Everything else about it is in the shared list. */
const stepNavExtras: Partial<Record<AgencyWorkflowStepKey, Pick<AgencyNavItem, "hasRfpDropdown">>> = {
  "rfp-broadcast": { hasRfpDropdown: true },
}

const navSections: { label: string; items: AgencyNavItem[] }[] = [
  {
    label: "Overview",
    items: [
      { icon: "◉", title: "Summary Dashboard", href: "/agency/dashboard", tooltip: "Overview of your active projects, pipeline, and platform activity" },
      // MOVED HERE FROM THE WORKFLOW SECTION, AND IT KEEPS hasPoolDropdown. The flag is what
      // routes this item to PoolNavItem, so its hover dropdown, its mobile inline list and
      // its caption move with it rather than being left behind in the section it came from.
      { icon: "▣", title: "Vendor Pool", href: "/agency/pool", hasPoolDropdown: true, tooltip: "Manage your vendor network across active vendors, invited vendors, and contacts you have not invited yet" },
    ]
  },
  {
    label: "Workflow",
    items: AGENCY_WORKFLOW_STEPS.map((step) => ({
      number: step.number,
      title: step.menuLabel,
      href: step.href,
      tooltip: step.tooltip,
      ...stepNavExtras[step.key],
    })),
  },
  {
    label: "Resources",
    items: [
      { icon: "◐", title: "Clients + Projects", href: "/agency/clients", tooltip: "Your clients: their documents, standing requirements and internal notes, used again in every new request" },
      { icon: "□", title: "Master Documents", href: "/agency/documents", tooltip: "Central repository for project documents and reference files" },
      { icon: "▤", title: "Usage", href: "/agency/usage", tooltip: "Track active-project and AI-analysis usage against your plan" },
      { icon: "?", title: "FAQ", href: "/faq", tooltip: "Help and guidance for using the platform" },
    ]
  }
]

/**
 * RFP Broadcast nav item: desktop shows a HoverCard with the Lightning RFP path;
 * mobile (<768px) skips the hover interaction (no hover on touch) and lists
 * it inline instead. Clicking the row itself always goes to /agency.
 */
function RfpBroadcastNavItem({ item, pathname }: { item: AgencyNavItem; pathname: string | null }) {
  const isActive = pathname === item.href

  const link = (
    <Link
      href={item.href}
      className={cn(
        "flex items-start gap-3 px-3 py-2.5 rounded-lg transition-all group",
        isActive
          ? "bg-accent/10 border border-accent/30"
          : "hover:bg-white/5 border border-transparent"
      )}
    >
      <span className={cn(
        "font-mono text-xs font-medium mt-0.5",
        isActive ? "text-accent" : "text-foreground-muted"
      )}>
        {item.number}
      </span>
      <div className="flex-1 min-w-0">
        <div className={cn(
          "font-display font-bold text-sm leading-tight",
          isActive ? "text-accent" : "text-foreground group-hover:text-white"
        )}>
          {item.title}
        </div>
      </div>
      {isActive && (
        <div className="w-1.5 h-1.5 rounded-full bg-accent mt-1.5" />
      )}
    </Link>
  )

  return (
    <div>
      {/* Desktop: hover dropdown */}
      <div className="hidden md:block">
        <HoverCard openDelay={200}>
          <HoverCardTrigger asChild>{link}</HoverCardTrigger>
          <HoverCardContent side="right" align="start" className="w-64 p-1.5 bg-background border-border">
            <p className="px-3 pt-1.5 pb-2 mb-1 border-b border-border text-xs text-foreground-muted">
              {item.tooltip}
            </p>
            <Link
              href="/agency/magic-rfp"
              className="flex items-center gap-2 px-3 py-2 rounded-md hover:bg-white/5 transition-colors text-sm text-foreground"
            >
              <Zap className="w-4 h-4 text-accent" />
              Send by guest link
            </Link>
          </HoverCardContent>
        </HoverCard>
      </div>

      {/* Mobile: no hover, list the option inline */}
      <div className="md:hidden">
        {link}
        <div className="ml-6 mt-1 space-y-1 border-l border-border pl-3">
          <Link
            href="/agency/magic-rfp"
            className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-foreground-muted hover:bg-white/5 hover:text-foreground transition-colors"
          >
            <Zap className="w-4 h-4 text-accent" />
            Send by guest link
          </Link>
        </div>
      </div>
    </div>
  )
}

/**
 * Vendor Pool nav item: same dropdown pattern as RFP Broadcast above - desktop shows a
 * HoverCard with the two pool paths; mobile lists both inline. Clicking the row itself
 * always goes to /agency/pool.
 */
function PoolNavItem({ pathname }: { pathname: string | null }) {
  const isActive = pathname === "/agency/pool" || Boolean(pathname?.startsWith("/agency/pool/"))

  const link = (
    <Link
      href="/agency/pool"
      className={cn(
        "flex items-start gap-3 px-3 py-2.5 rounded-lg transition-all group",
        isActive
          ? "bg-accent/10 border border-accent/30"
          : "hover:bg-white/5 border border-transparent"
      )}
    >
      {/* AN ICON, NOT "00". A number in this sidebar means a stage of the workflow, and a
          roster of counterparties is not one. The glyph and the text-sm sizing match the
          other unnumbered items (Summary Dashboard, and the three under Resources) rather
          than the font-mono numbering of the workflow steps. */}
      <span className={cn(
        "text-sm mt-0.5",
        isActive ? "text-accent" : "text-foreground-muted"
      )}>
        ▣
      </span>
      <div className="flex-1 min-w-0">
        <div className={cn(
          "font-display font-bold text-sm leading-tight",
          isActive ? "text-accent" : "text-foreground group-hover:text-white"
        )}>
          Vendor Pool
        </div>
      </div>
      {isActive && (
        <div className="w-1.5 h-1.5 rounded-full bg-accent mt-1.5" />
      )}
    </Link>
  )

  return (
    <div>
      {/* Desktop: hover dropdown */}
      <div className="hidden md:block">
        <HoverCard openDelay={200}>
          <HoverCardTrigger asChild>{link}</HoverCardTrigger>
          <HoverCardContent side="right" align="start" className="w-64 p-1.5 bg-background border-border">
            <p className="px-3 pt-1.5 pb-2 mb-1 border-b border-border text-xs text-foreground-muted">
              Manage your vendor network across active vendors, invited vendors, and contacts you have not invited yet
            </p>
            <Link
              href="/agency/pool"
              className="flex items-center gap-2 px-3 py-2 rounded-md hover:bg-white/5 transition-colors text-sm text-foreground"
            >
              Vendor Pool
            </Link>
            <Link
              href="/agency/pool?import=email"
              className="flex items-center gap-2 px-3 py-2 rounded-md hover:bg-white/5 transition-colors text-sm text-foreground"
            >
              <Upload className="w-4 h-4 text-accent" />
              Import vendors
            </Link>
          </HoverCardContent>
        </HoverCard>
      </div>

      {/* Mobile: no hover, list both options inline */}
      <div className="md:hidden">
        {link}
        <div className="ml-6 mt-1 space-y-1 border-l border-border pl-3">
          <Link
            href="/agency/pool"
            className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-foreground-muted hover:bg-white/5 hover:text-foreground transition-colors"
          >
            Vendor Pool
          </Link>
          <Link
            href="/agency/pool?import=email"
            className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-foreground-muted hover:bg-white/5 hover:text-foreground transition-colors"
          >
            <Upload className="w-4 h-4 text-accent" />
            Import vendors
          </Link>
        </div>
      </div>
    </div>
  )
}

/**
 * ONE RENDERER FOR EVERY NAV SECTION, WHICH IS WHAT MAKES THE RESTRUCTURE SAFE.
 *
 * The HQ section used to be a HAND-WRITTEN COPY of this markup, sitting above the loop that
 * rendered the other two, with its own duplicated active-state test and its own duplicated
 * tooltip string. That is exactly the arrangement in which moving an item between sections
 * breaks it: Vendor Pool would have had to be re-implemented by hand on arrival, and the
 * `hasPoolDropdown` branch - the thing that gives it its hover dropdown and its mobile
 * inline list - only exists in the loop.
 *
 * With one renderer, an item behaves the same wherever it is listed, and the only difference
 * between the sections is which items they contain.
 *
 * THE ACTIVE-STATE TEST IS UNCHANGED FROM THE LOOP'S. `pathname === item.href`, plus a
 * startsWith for every href except "/agency", which is excluded because it is a prefix of
 * every other agency route and would otherwise light up permanently. Summary Dashboard used
 * to be tested with a bare equality; startsWith("/agency/dashboard") is a superset of that
 * and there are no routes beneath it, so the item highlights on exactly the same pathnames
 * as before. Vendor Pool's own test lives inside PoolNavItem and is untouched, so it keeps
 * highlighting on /agency/pool and on /agency/pool/<id>.
 */
function NavSectionBlock({
  section,
  pathname,
  className,
}: {
  section: (typeof navSections)[number]
  pathname: string | null
  className?: string
}) {
  return (
    <div className={className ?? "mb-6"}>
      <div className="font-mono text-2xs text-foreground-muted/60 uppercase tracking-wider px-3 mb-2">
        {section.label}
      </div>
      <div className="space-y-1">
        {section.items.map((item) => {
          if (item.hasRfpDropdown) {
            return <RfpBroadcastNavItem key={item.href} item={item} pathname={pathname} />
          }
          if (item.hasPoolDropdown) {
            return <PoolNavItem key={item.href} pathname={pathname} />
          }
          const isActive = pathname === item.href ||
            (item.href !== "/agency" && Boolean(pathname?.startsWith(item.href)))
          const link = (
            <Link
              href={item.href}
              className={cn(
                "flex items-start gap-3 px-3 py-2.5 rounded-lg transition-all group",
                isActive
                  ? "bg-accent/10 border border-accent/30"
                  : "hover:bg-white/5 border border-transparent"
              )}
            >
              {item.number ? (
                <span className={cn(
                  "font-mono text-xs font-medium mt-0.5",
                  isActive ? "text-accent" : "text-foreground-muted"
                )}>
                  {item.number}
                </span>
              ) : (
                <span className={cn(
                  "text-sm mt-0.5",
                  isActive ? "text-accent" : "text-foreground-muted"
                )}>
                  {item.icon}
                </span>
              )}
              <div className="flex-1 min-w-0">
                <div className={cn(
                  "font-display font-bold text-sm leading-tight",
                  isActive ? "text-accent" : "text-foreground group-hover:text-white"
                )}>
                  {item.title}
                </div>
              </div>
              {isActive && (
                <div className="w-1.5 h-1.5 rounded-full bg-accent mt-1.5" />
              )}
            </Link>
          )
          return (
            <Tooltip key={item.href}>
              <TooltipTrigger asChild>{link}</TooltipTrigger>
              <TooltipContent side="right" showArrow={false} className="w-64 p-3 bg-background border-border">
                <p className="text-xs text-foreground-muted">{item.tooltip}</p>
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
    </div>
  )
}

interface AgencyLayoutProps {
  children: React.ReactNode
}

function AgencyLayoutInner({ children }: AgencyLayoutProps) {
  const pathname = usePathname()
  const router = useRouter()
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  // Going to a page closes the phone menu, and so does Escape.
  useEffect(() => setMenuOpen(false), [pathname])
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false)
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [menuOpen])
  const [projectSelectorOpen, setProjectSelectorOpen] = useState(false)
  const [userName, setUserName] = useState("Lead Agency")
  const [userInitials, setUserInitials] = useState("LA")
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
  const [avatarLoadError, setAvatarLoadError] = useState(false)
  const [isDemo, setIsDemo] = useState(false)
  const [isOwner, setIsOwner] = useState(false) // profiles.is_admin - controls admin nav link visibility only
  const { selectedProject, setSelectedProject, projects, isLoadingProjects } = useSelectedProject()
  const uniqueProjects = useMemo(
    () => Array.from(new Map(projects.map((project) => [project.id, project])).values()),
    [projects]
  )
  const activeProjects = useMemo(
    () => uniqueProjects.filter((project) => project.status === "active" || project.status === "onboarding"),
    [uniqueProjects]
  )
  const parkedGroups = useMemo(
    () =>
      [
        { label: "On Hold", projects: uniqueProjects.filter((project) => project.status === "on_hold") },
        { label: "Cancelled", projects: uniqueProjects.filter((project) => project.status === "cancelled") },
      ].filter((group) => group.projects.length > 0),
    [uniqueProjects]
  )
  const duplicateNameCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const project of uniqueProjects) {
      const key = project.name.trim().toLowerCase()
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    return counts
  }, [uniqueProjects])

  const formatProjectName = (project: MasterProject) => {
    const key = project.name.trim().toLowerCase()
    if ((duplicateNameCounts.get(key) || 0) <= 1) return project.name
    if (project.createdAt) {
      const date = new Date(project.createdAt)
      if (!Number.isNaN(date.getTime())) {
        return `${project.name} (${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })})`
      }
    }
    return project.name
  }
  
  // Check demo mode on mount
  useEffect(() => {
    setIsDemo(isDemoMode())
  }, [])
  
  const isWorkflowPage = pathname !== "/agency/dashboard" && 
    (pathname?.startsWith("/agency/") || pathname === "/agency")

  const loadUser = async () => {
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        try {
          const { data: profile } = await readOwnProfile<{ full_name: string | null; company_name: string | null; company_logo_url: string | null; is_admin: boolean | null }>(
            supabase,
            user.id,
            "full_name, company_name, company_logo_url, is_admin"
          )
          if (profile) {
            // Nav visibility only. profiles.is_admin, matching requireAdminRole on the API
            // side, so the link and the route it points at agree on who is an admin.
            setIsOwner(Boolean(profile.is_admin))
            setUserName(profile.company_name || profile.full_name || "Lead Agency")
            setAvatarUrl(profile.company_logo_url || null)
            setAvatarLoadError(false)
            const initials = (profile.company_name || profile.full_name || "A")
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

  /** Keep the current workflow route; only replace `projectId` in the query string. */
  const selectProjectAndNavigate = (project: MasterProject) => {
    setSelectedProject(project)
    setProjectSelectorOpen(false)
    const path = pathname || "/agency"
    const sp = new URLSearchParams(
      typeof window !== "undefined" ? window.location.search.slice(1) : ""
    )
    sp.set("projectId", project.id)
    router.push(`${path}?${sp.toString()}`)
  }

  return (
    <UsageLimitModalProvider>
    <div className="min-h-screen relative">
      <HolographicBlobs />

      {/* Sidebar. From 768 px it is always there. Below that it is closed until the menu button in the
          bar at the top of <main> opens it: `invisible` also takes its links out of the tab order. */}
      {menuOpen && (
        <button
          type="button"
          aria-label="Close the menu"
          onClick={() => setMenuOpen(false)}
          className="md:hidden fixed inset-0 z-[15] bg-black/80"
        />
      )}
      <aside
        id="agency-menu"
        aria-label="Menu"
        className={cn(
          "fixed left-0 top-0 bottom-0 w-[260px] glass border-r border-border z-20 flex flex-col max-md:bg-background max-md:transition-transform motion-reduce:transition-none",
          !menuOpen && "max-md:-translate-x-full max-md:invisible"
        )}
      >
        {/* Logo */}
        <div className="p-6 border-b border-border">
          {/* THE ONLY STRUCTURAL CHANGE THIS LAYOUT TAKES FOR THE BELL: the logo gains a row
              to sit in. Nothing about how this layout fetches or renders changes - the bell
              is self-contained and does its own SWR read, inheriting SWRProvider's
              configuration. See components/notification-bell.tsx. */}
          <div className="flex items-start justify-between gap-3">
            <Link href="/">
              {/* sm, not md: md is 220 wide and the row has 212, so it pushed the bell out of the
                  sidebar and over the page title. */}
              <LigamentLogo size="sm" variant="primary" />
            </Link>
            <div className="max-md:hidden">
              <NotificationBell variant="agency" />
            </div>
            <button
              type="button"
              aria-label="Close the menu"
              onClick={() => setMenuOpen(false)}
              className="md:hidden -mt-1 -mr-2 flex h-11 w-11 items-center justify-center rounded-lg text-foreground hover:bg-white/5"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="mt-2 font-mono text-2xs text-accent bg-accent/10 px-2 py-1 rounded inline-block">
            Lead Agency
          </div>
          <RoleToggle />
        </div>
        
        {/* Navigation */}
        <nav className="flex-1 p-4 overflow-y-auto">
          {/* Global "New Project" affordance - same guarded flow as the dashboard's own
              button (components/new-project-dialog.tsx), so every agency page (mobile
              included, since this sidebar is the only agency nav) can start a project
              without navigating to the dashboard first. */}
          <div className="mb-5 space-y-2">
            {/* ITEM 6. Same Tooltip primitive and same side/width/styling as every other nav
                entry - no new tooltip mechanism. The primitive already carries
                pointer-events-none and sideOffset 8, so the caption cannot sit over either
                button and swallow the click that opens its dialog. */}
            <Tooltip>
              <TooltipTrigger asChild>
                <div>
                  <NewProjectDialog
                    trigger={
                      <button
                        type="button"
                        className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-accent text-accent-foreground font-mono text-sm font-medium hover:bg-accent/90 transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        New project
                      </button>
                    }
                  />
                </div>
              </TooltipTrigger>
              <TooltipContent side="right" showArrow={false} className="w-64 p-3 bg-background border-border">
                <p className="font-mono text-2xs text-foreground-muted leading-relaxed">
                  Start a project to hold a brief, its scope, and every bid and engagement that
                  follows from it.
                </p>
              </TooltipContent>
            </Tooltip>
            {/* A1: directly beside New project, same dialog contract. Secondary styling on
                purpose - the design language allows one primary per view, and starting a project
                is the more common act. */}
            <Tooltip>
              <TooltipTrigger asChild>
                <div>
                  <NewClientDialog
                    trigger={
                      <button
                        type="button"
                        className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-border text-foreground font-mono text-sm transition-colors [@media(hover:hover)]:hover:bg-white/5 active:bg-white/10 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        <Plus className="w-4 h-4" />
                        New client profile
                      </button>
                    }
                  />
                </div>
              </TooltipTrigger>
              <TooltipContent side="right" showArrow={false} className="w-64 p-3 bg-background border-border">
                <p className="font-mono text-2xs text-foreground-muted leading-relaxed">
                  Store a client&apos;s documents and standing requirements once, then reuse them on
                  every RFP you run for that client.
                </p>
              </TooltipContent>
            </Tooltip>
          </div>

          {/* THE OVERVIEW SECTION. Rendered from navSections[0] through the same NavSectionBlock the
              other sections use, where it used to be a hand-written copy of that markup.
              Keeps its own mb-4 so the spacing above the project selector is unchanged. */}
          <NavSectionBlock section={navSections[0]} pathname={pathname} className="mb-4" />

          {/* Project Selector — hidden; inline selector used on broadcast page */}
          <div className="mb-4 px-3 hidden">
            <div className="font-mono text-2xs text-foreground-muted/60 uppercase tracking-wider mb-2">
              Current Project View
            </div>
            <div className="relative">
              <button
                onClick={() => setProjectSelectorOpen(!projectSelectorOpen)}
                className={cn(
                  "w-full flex items-center gap-2 p-2.5 rounded-lg border transition-all text-left",
                  selectedProject 
                    ? "bg-accent/10 border-accent/30 hover:border-accent/50"
                    : "bg-white/5 border-border hover:border-accent/30"
                )}
              >
                <FolderOpen className={cn(
                  "w-4 h-4 shrink-0",
                  selectedProject ? "text-accent" : "text-foreground-muted"
                )} />
                <div className="flex-1 min-w-0">
                  {selectedProject ? (
                    <>
                      <div className="font-display font-bold text-sm text-foreground truncate">
                        {formatProjectName(selectedProject)}
                      </div>
                      <div className="font-mono text-2xs text-foreground-muted truncate">
                        {selectedProject.client}
                      </div>
                    </>
                  ) : (
                    <div className="font-display text-sm text-foreground-muted">
                      Select a project...
                    </div>
                  )}
                </div>
                <ChevronDown className={cn(
                  "w-4 h-4 text-foreground-muted transition-transform shrink-0",
                  projectSelectorOpen && "rotate-180"
                )} />
              </button>
              
              {projectSelectorOpen && (
                <div className="absolute top-full left-0 right-0 mt-1 bg-background border border-border rounded-lg shadow-xl overflow-hidden z-50 max-h-[300px] overflow-y-auto">
                  <div className="p-2">
                    <Link
                      href="/agency/dashboard"
                      onClick={() => setProjectSelectorOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-white/5 transition-colors text-foreground-muted text-sm"
                    >
                      <span className="text-xs">◉</span>
                      View All Projects
                    </Link>
                  </div>
                  <div className="border-t border-border/50">
                    {activeProjects.map((project) => (
                      <button
                        key={project.id}
                        onClick={() => selectProjectAndNavigate(project)}
                        className={cn(
                          "w-full flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors text-left",
                          selectedProject?.id === project.id && "bg-accent/10"
                        )}
                      >
                        <div className={cn(
                          "w-2 h-2 rounded-full shrink-0",
                          project.status === "active" ? "bg-success" : "bg-yellow-400"
                        )} />
                        <div className="flex-1 min-w-0">
                          <div className="font-display font-bold text-sm text-foreground truncate">
                            {formatProjectName(project)}
                          </div>
                          <div className="font-mono text-2xs text-foreground-muted truncate">
                            {project.client}
                          </div>
                        </div>
                        {selectedProject?.id === project.id && (
                          <Check className="w-4 h-4 text-accent shrink-0" />
                        )}
                      </button>
                    ))}
                  </div>
                  {parkedGroups.map((group) => (
                    <Fragment key={group.label}>
                      <div className="px-4 py-1.5 bg-white/5 border-t border-border/50">
                        <span className="font-mono text-2xs text-foreground-muted uppercase tracking-wider">{group.label}</span>
                      </div>
                      {group.projects.map((project) => (
                        <button
                          key={project.id}
                          onClick={() => selectProjectAndNavigate(project)}
                          className={cn(
                            "w-full flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors text-left opacity-60",
                            selectedProject?.id === project.id && "bg-accent/10 opacity-100"
                          )}
                        >
                          <div className="w-2 h-2 rounded-full bg-gray-400 shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="font-display font-bold text-sm text-foreground truncate">
                              {formatProjectName(project)}
                            </div>
                            <div className="font-mono text-2xs text-foreground-muted truncate">
                              {project.client}
                            </div>
                          </div>
                          {selectedProject?.id === project.id && (
                            <Check className="w-4 h-4 text-accent shrink-0" />
                          )}
                        </button>
                      ))}
                    </Fragment>
                  ))}
                </div>
              )}
            </div>
            
            {/* Warning if on workflow page without project selected */}
            {isWorkflowPage && !isLoadingProjects && !selectedProject && uniqueProjects.length === 0 && (
              <div className="mt-2 p-2 rounded-lg bg-yellow-500/10 border border-yellow-500/30">
                <p className="font-mono text-2xs text-yellow-400">
                  Select a project to view workflow details
                </p>
              </div>
            )}
          </div>
          
          {/* WORKFLOW AND RESOURCES. navSections[0] is excluded because it is rendered
              above, in its own position relative to the project selector. */}
          {navSections.slice(1).map((section) => (
            <NavSectionBlock key={section.label} section={section} pathname={pathname} />
          ))}
        </nav>
        
        {/* User + Footer */}
        <div className="p-4 border-t border-border">
          <div className="relative">
            <button 
              onClick={() => setUserMenuOpen(!userMenuOpen)}
              className="w-full flex items-center gap-3 p-2 rounded-lg bg-white/5 hover:bg-white/10 transition-colors"
            >
              <div className="w-8 h-8 rounded-full bg-accent/20 flex items-center justify-center">
                {avatarUrl && !avatarLoadError ? (
                  <img
                    src={avatarUrl}
                    alt="Account avatar"
                    crossOrigin="anonymous"
                    className="w-8 h-8 rounded-full object-cover"
                    onError={() => setAvatarLoadError(true)}
                  />
                ) : (
                  <span className="font-mono text-xs text-accent">{userInitials}</span>
                )}
              </div>
              <div className="flex-1 min-w-0 text-left">
                <div className="font-display font-bold text-sm text-foreground truncate">{userName}</div>
                <div className="font-mono text-2xs text-foreground-muted">Lead Agency Account</div>
              </div>
              <ChevronDown className={cn(
                "w-4 h-4 text-foreground-muted transition-transform",
                userMenuOpen && "rotate-180"
              )} />
            </button>
            
            {userMenuOpen && (
              <div className="absolute bottom-full left-0 right-0 mb-2 bg-background border border-border rounded-lg shadow-xl overflow-hidden">
                {/* WHICH COMPANY AM I ACTING FOR. Built INTO the existing chip rather than
                    beside it: this button already reads as "who am I here", and a second
                    control saying the same thing in a different place is how two answers
                    start disagreeing. It renders nothing at all below two memberships,
                    which is every account today - see components/organization-switcher.tsx.

                    THIS IS NOT THE SAME CONTROL AS RoleToggle ("Switch to Vendor Mode") IN
                    THE SIDEBAR HEADER. That one switches ACTING ROLE, lead agency against
                    vendor; this one switches ACTING ORGANIZATION, which company. They are
                    orthogonal and a person can need both. Whether two switchers is the
                    right interface is a product question Greg has not ruled - it is
                    written up as the open question in docs/090-active-org-report.md. */}
                <OrganizationSwitcher onSwitched={() => setUserMenuOpen(false)} />
                <Link
                  href="/agency/settings/user"
                  onClick={() => setUserMenuOpen(false)}
                  className="w-full text-left flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors"
                >
                  <Settings className="w-4 h-4 text-foreground-muted" />
                  <span className="text-sm text-foreground">User Profile</span>
                </Link>
                <Link
                  href="/agency/settings/profile"
                  onClick={() => setUserMenuOpen(false)}
                  className="w-full text-left flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors"
                >
                  <User className="w-4 h-4 text-foreground-muted" />
                  <span className="text-sm text-foreground">Company Profile & Capabilities</span>
                </Link>
                {/* M1. Read only: who is in this organization. No invite or remove action,
                    because both need rulings that have not been made - see
                    docs/m1-invitation-flow-design.md. */}
                <Link
                  href="/agency/settings/team"
                  onClick={() => setUserMenuOpen(false)}
                  className="w-full text-left flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors"
                >
                  <Users className="w-4 h-4 text-foreground-muted" />
                  <span className="text-sm text-foreground">Team</span>
                </Link>
                <Link
                  href="/contact?from=agency"
                  onClick={() => setUserMenuOpen(false)}
                  className="w-full text-left flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors"
                >
                  <CircleHelp className="w-4 h-4 text-foreground-muted" />
                  <span className="text-sm text-foreground">Help</span>
                </Link>
                {isOwner && (
                  <Link
                    href="/admin/users"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors"
                  >
                    <Shield className="w-4 h-4 text-amber-400" />
                    <span className="text-sm text-foreground">Admin Panel</span>
                  </Link>
                )}
                <div className="border-t border-border">
                  <button
                    onClick={handleSignOut}
                    className="w-full flex items-center gap-3 px-4 py-3 hover:bg-red-500/10 transition-colors text-red-400"
                  >
                    <LogOut className="w-4 h-4" />
                    <span className="text-sm">Sign Out</span>
                  </button>
                </div>
              </div>
            )}
          </div>
          {isDemo && (
            <div className="flex items-center justify-between mt-3">
              <Link href="/partner" className="font-mono text-2xs text-foreground-muted hover:text-accent transition-colors">
                Switch to Vendor View →
              </Link>
            </div>
          )}
          
          {/* Legal Footer */}
          <div className="mt-4 pt-3 border-t border-border/30 flex items-center justify-center gap-3">
            <Link 
              href="/terms" 
              className="font-mono text-2xs text-foreground-muted/60 hover:text-foreground-muted transition-colors"
            >
              Terms
            </Link>
            <span className="text-foreground-muted/30">|</span>
            <Link 
              href="/privacy" 
              className="font-mono text-2xs text-foreground-muted/60 hover:text-foreground-muted transition-colors"
            >
              Privacy
            </Link>
          </div>
        </div>
      </aside>
      
      {/* Main Content */}
      <main className="md:ml-[260px] min-h-screen relative z-10">
        <div className="md:hidden relative z-30 flex items-center justify-between gap-3 border-b border-border bg-background px-4 py-2">
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="agency-menu"
            onClick={() => setMenuOpen(true)}
            className="-ml-2 flex h-11 items-center gap-2 rounded-lg px-3 text-sm text-foreground hover:bg-white/5"
          >
            <Menu className="w-5 h-5" />
            Menu
          </button>
          <LigamentLogo size="sm" variant="primary" />
          <NotificationBell variant="agency" />
        </div>
        <UsageLimitBanner />
        {children}
      </main>
    </div>
    </UsageLimitModalProvider>
  )
}

export function AgencyShell({ children }: AgencyLayoutProps) {
  return (
    <SelectedProjectProvider>
      <AgencyLayoutInner>{children}</AgencyLayoutInner>
    </SelectedProjectProvider>
  )
}

export function AgencyLayout({ children }: AgencyLayoutProps) {
  return (
    <PaidUserProvider>
      <AgencySubscriptionGate>
        <AgencyShell>{children}</AgencyShell>
      </AgencySubscriptionGate>
    </PaidUserProvider>
  )
}
