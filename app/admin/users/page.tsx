"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { LigamentLogo } from "@/components/ligament-logo"
import { GIVEN_PLANS, isGivenPlan, PLAN_NAMES, waitingFor, type AgencyAccess, type GivenPlan } from "@/lib/agency-review"
import { getPlanLimits } from "@/lib/plan-limits"
import { cn, formatDate } from "@/lib/utils"
import { sayError } from "@/lib/say-error"
import { ArrowLeft, Check, Search, Shield, X } from "lucide-react"

// Mirrors what app/api/admin/users/route.ts sends. Access, plan and company name are facts about the
// COMPANY: two colleagues show the same ones, and changing one changes both.
type User = {
  id: string
  email: string
  full_name: string | null
  company_name: string | null
  company_website: string | null
  company_linkedin_url: string | null
  role: string | null
  org_id: string | null
  access: AgencyAccess | null
  plan: string | null
  address_confirmed: boolean | null
  demo_access: boolean
  created_at: string
}

type Flags = { is_paid?: boolean; plan?: GivenPlan; demo_access?: boolean }

const planName = (plan: string | null) => (isGivenPlan(plan) ? PLAN_NAMES[plan] : plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : "Starter")
const nameOf = (user: User) => user.company_name || user.full_name || user.email

function PlanSelect({ value, onChange, disabled, label }: { value: string; onChange: (plan: GivenPlan) => void; disabled: boolean; label: string }) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => isGivenPlan(e.target.value) && onChange(e.target.value)}
      className="rounded-lg border border-white/20 bg-[#0C3535] px-3 py-2 text-sm text-white disabled:opacity-50"
    >
      {!isGivenPlan(value) && <option value={value}>{planName(value)}</option>}
      {GIVEN_PLANS.map((plan) => {
        const { projectsLimit, analysesLimit } = getPlanLimits(plan)
        return (
          <option key={plan} value={plan}>
            {PLAN_NAMES[plan]} ({projectsLimit} projects, {analysesLimit} analyses)
          </option>
        )
      })}
    </select>
  )
}

export default function AdminUsersPage() {
  const router = useRouter()
  const [users, setUsers] = useState<User[]>([])
  const [searchQuery, setSearchQuery] = useState("")
  const [isOwner, setIsOwner] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [updating, setUpdating] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [plans, setPlans] = useState<Record<string, GivenPlan>>({})

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/users", { credentials: "same-origin" })
      const data = await res.json()
      if (!res.ok || !Array.isArray(data.users)) throw new Error()
      setUsers(data.users)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [])

  useEffect(() => {
    const checkOwnerAndFetchUsers = async () => {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        router.push("/auth/login")
        return
      }

      // A convenience only: the real boundary is requireAdminRole in the routes, which reads the same flag.
      const { data: profile } = await supabase.from("profiles").select("is_admin").eq("id", user.id).maybeSingle()
      if (!profile?.is_admin) {
        router.push("/agency")
        return
      }

      setIsOwner(true)
      await load()
      setIsLoading(false)
    }
    checkOwnerAndFetchUsers()
  }, [router, load])

  // One line for each company, for the person who has waited longest.
  const waiting = useMemo(() => {
    const byCompany = new Map<string, User>()
    for (const user of users) {
      if (user.access !== "waiting" || !user.org_id) continue
      const seen = byCompany.get(user.org_id)
      if (!seen || user.created_at < seen.created_at) byCompany.set(user.org_id, user)
    }
    return [...byCompany.values()].sort((a, b) => a.created_at.localeCompare(b.created_at))
  }, [users])

  const filteredUsers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return users
    return users.filter((user) => [user.email, user.full_name, user.company_name].some((text) => text?.toLowerCase().includes(query)))
  }, [users, searchQuery])

  /**
   * Every change goes through the server route, and the list is read again afterwards. Nothing is flipped
   * on the screen first: these used to be browser writes that changed nothing and looked as if they had.
   */
  const change = async (user: User, flags: Flags, say: (access: { changed: boolean; emailed: number } | null) => string) => {
    setUpdating(user.id)
    setError(null)
    setDone(null)
    try {
      const res = await fetch(`/api/admin/users/${user.id}/flags`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(flags),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(sayError(payload?.error, "Nothing was changed. Please try again."))
        return
      }
      setDone(say(payload.access ?? null))
      await load()
    } catch {
      setError("We lost the connection and do not know whether it was changed. Reload the page to see how it stands now.")
    } finally {
      setUpdating(null)
    }
  }

  const told = (access: { changed: boolean; emailed: number } | null) =>
    !access?.changed ? "Nobody was emailed, because their access was already so." : access.emailed ? "They were told by email." : "The email to them could not be sent. Please write to them yourself."

  const approve = (user: User, plan: GivenPlan) =>
    change(user, { is_paid: true, plan }, (access) => `${nameOf(user)} has access on the ${PLAN_NAMES[plan]} plan. ${told(access)}`)

  const pause = (user: User) => {
    if (!window.confirm(`Pause access for everyone at ${nameOf(user)}? They keep all their data and are told by email.`)) return
    change(user, { is_paid: false }, (access) => `Access for ${nameOf(user)} is paused. ${told(access)}`)
  }

  const makeAgency = (user: User) => {
    if (!window.confirm(`Give ${nameOf(user)} the agency side as well? It stays a vendor, starts on the Starter plan and is told by email.`)) return
    approve(user, "starter")
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#0C3535] flex items-center justify-center">
        <div className="text-white/60" role="status">Loading...</div>
      </div>
    )
  }

  if (!isOwner) return null

  const count = (access: AgencyAccess) => new Set(users.filter((u) => u.access === access).map((u) => u.org_id)).size
  const stats: [string, number][] = [
    ["People", users.length],
    ["Agencies with access", count("active")],
    ["Agencies waiting", waiting.length],
    ["Agencies paused", count("paused")],
    ["Vendor accounts", users.filter((u) => u.role === "partner").length],
  ]
  const smallButton = "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50"

  return (
    <div className="min-h-screen bg-[#0C3535]">
      <header className="border-b border-white/10 px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <Link href="/" aria-label="Ligament home page">
              <LigamentLogo size="md" variant="primary" />
            </Link>
            <div className="flex items-center gap-2 text-white/60">
              <Shield className="w-4 h-4" aria-hidden="true" />
              <span className="font-mono text-xs uppercase tracking-wider">Administrator</span>
            </div>
          </div>
          <Button asChild variant="outline" className="border-white/20 text-white hover:bg-white/10 bg-transparent">
            <Link href="/">
              <ArrowLeft className="w-4 h-4 mr-2" aria-hidden="true" />
              Back to site
            </Link>
          </Button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-8">
        <h1 className="font-display font-bold text-3xl text-white mb-2">People and companies</h1>
        <p className="text-white/70 mb-8">Approve new agencies, choose their plan, and pause or restore access.</p>

        {/* A failed change must be impossible to mistake for a successful one. */}
        {(error || loadFailed) && (
          <div role="alert" className="mb-6 flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3">
            <X className="mt-0.5 h-4 w-4 shrink-0 text-red-300" aria-hidden="true" />
            <div className="flex-1 text-sm text-red-100">{error || "The list could not be loaded, so what you see here may be missing or out of date."}</div>
            <button type="button" onClick={() => (error ? setError(null) : load())} className="text-sm text-red-100 underline">
              {error ? "Close" : "Try again"}
            </button>
          </div>
        )}
        {done && (
          <div role="status" className="mb-6 flex items-start gap-3 rounded-xl border border-[#C8F53C]/30 bg-[#C8F53C]/10 px-4 py-3">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#C8F53C]" aria-hidden="true" />
            <div className="flex-1 text-sm text-white">{done}</div>
          </div>
        )}

        <section aria-labelledby="waiting-title" className="mb-10">
          <h2 id="waiting-title" className="font-display font-bold text-xl text-white mb-3">
            Agencies waiting for approval ({waiting.length})
          </h2>
          {waiting.length === 0 ? (
            !loadFailed && <p className="text-white/70 text-sm">Nobody is waiting.</p>
          ) : (
            <ul className="space-y-3">
              {waiting.map((user) => {
                const site = user.company_website || user.company_linkedin_url
                const plan = plans[user.id] ?? "starter"
                return (
                  <li key={user.id} className="bg-white/5 border border-white/10 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="text-white font-medium break-words">{nameOf(user)}</div>
                      <div className="text-sm text-white/70 break-words">
                        {[user.full_name, user.email].filter(Boolean).join(", ")}
                        {site && /^https?:\/\//i.test(site) ? (
                          <>
                            {" · "}
                            <a href={site} target="_blank" rel="noopener noreferrer" className="text-[#C8F53C] underline break-all">{site}</a>
                          </>
                        ) : (
                          ` · ${site || "no website given"}`
                        )}
                      </div>
                      <div className="text-sm text-white/70">
                        Waiting for {waitingFor(user.created_at)}
                        {user.address_confirmed === false && <span className="text-amber-300"> · has not confirmed the email address yet</span>}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <PlanSelect
                        label={`Plan for ${nameOf(user)}`}
                        value={plan}
                        disabled={updating !== null}
                        onChange={(next) => setPlans((prev) => ({ ...prev, [user.id]: next }))}
                      />
                      <Button onClick={() => approve(user, plan)} disabled={updating !== null} className="bg-[#C8F53C] text-[#0C3535] hover:bg-[#C8F53C]/90">
                        {updating === user.id ? "Approving..." : "Approve"}
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <h2 className="font-display font-bold text-xl text-white mb-3">Everyone</h2>
        <dl className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
          {stats.map(([label, value]) => (
            <div key={label} className="bg-white/5 border border-white/10 rounded-xl p-4 flex flex-col-reverse">
              <dt className="text-xs text-white/70">{label}</dt>
              <dd className="text-2xl font-display font-bold text-white">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="relative max-w-md mb-6">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/50" aria-hidden="true" />
          <Input
            aria-label="Search people and companies"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by email, name or company"
            className="pl-10 bg-white/5 border-white/10 text-white placeholder:text-white/50"
          />
        </div>

        <div className="bg-white/5 border border-white/10 rounded-xl overflow-x-auto">
          <table className="w-full min-w-[820px]">
            <thead>
              <tr className="border-b border-white/10">
                {["Person", "Signed up as", "Joined", "Agency access", "Demo site"].map((heading) => (
                  <th key={heading} scope="col" className="text-left px-4 py-3 font-mono text-2xs text-white/70 uppercase tracking-wider">
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredUsers.map((user) => (
                <tr key={user.id} className="border-b border-white/5">
                  <td className="px-4 py-3">
                    <div className="text-sm font-medium text-white">{user.email}</div>
                    <div className="text-xs text-white/60">{user.company_name || user.full_name || "No name given"}</div>
                  </td>
                  <td className="px-4 py-3 text-sm text-white/80">{user.role === "agency" ? "Agency" : user.role === "partner" ? "Vendor" : "Not known"}</td>
                  <td className="px-4 py-3 text-sm text-white/70">{formatDate(user.created_at)}</td>
                  <td className="px-4 py-3">
                    {user.access === "active" ? (
                      <div className="flex items-center gap-3">
                        <PlanSelect
                          label={`Plan of ${nameOf(user)}`}
                          value={user.plan ?? "starter"}
                          disabled={updating !== null}
                          onChange={(plan) => change(user, { is_paid: true, plan }, () => `${nameOf(user)} is now on the ${PLAN_NAMES[plan]} plan. Nobody was emailed about it.`)}
                        />
                        <button type="button" onClick={() => pause(user)} disabled={updating !== null} className={cn(smallButton, "bg-white/5 text-white hover:bg-red-500/20")}>
                          Pause access
                        </button>
                      </div>
                    ) : user.access === "paused" ? (
                      <div className="flex items-center gap-3 text-sm text-amber-300">
                        Paused ({planName(user.plan)})
                        <button
                          type="button"
                          onClick={() => change(user, { is_paid: true }, (access) => `${nameOf(user)} has access again. ${told(access)}`)}
                          disabled={updating !== null}
                          className={cn(smallButton, "bg-white/5 text-white hover:bg-white/10")}
                        >
                          Restore access
                        </button>
                      </div>
                    ) : user.access === "waiting" ? (
                      <span className="text-sm text-amber-300">Waiting, see above</span>
                    ) : (
                      <button type="button" onClick={() => makeAgency(user)} disabled={updating !== null || !user.org_id} className={cn(smallButton, "bg-white/5 text-white hover:bg-white/10")}>
                        Give agency access
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      aria-pressed={user.demo_access}
                      onClick={() => change(user, { demo_access: !user.demo_access }, () => `The demo site is ${user.demo_access ? "closed" : "open"} for ${user.email}.`)}
                      disabled={updating !== null}
                      className={cn(smallButton, user.demo_access ? "bg-amber-500/10 text-amber-300 hover:bg-amber-500/20" : "bg-white/5 text-white hover:bg-white/10")}
                    >
                      {user.demo_access ? "On" : "Off"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredUsers.length === 0 && !loadFailed && <div className="px-4 py-12 text-center text-white/60">Nobody matches your search.</div>}
        </div>
      </main>
    </div>
  )
}
