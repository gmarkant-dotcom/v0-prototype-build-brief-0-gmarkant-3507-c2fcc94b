"use client"

import { resolveCallerOrgIds, resolveCallerWriteOrgId } from "@/lib/entitlements"
import { useEffect, useMemo, useState } from "react"
import { PartnerLayout } from "@/components/partner-layout"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createClient } from "@/lib/supabase/client"
import { isDemoMode } from "@/lib/demo-data"
import { Building2, Globe, Search, Send, X, Zap } from "lucide-react"

type AgencyProfile = {
  /** The contact person's profile id. */
  id: string
  /** The agency's company id: what a request to join is kept against. */
  org_id?: string | null
  role?: "agency" | "partner"
  company_name: string | null
  full_name: string | null
  bio: string | null
  location: string | null
  email?: string | null
  website?: string | null
  company_website?: string | null
  company_linkedin_url?: string | null
  reel_url?: string | null
  capabilities?: unknown
  avatar_url?: string | null
  company_logo_url?: string | null
  agency_type?: string | null
  vouch_count?: number
}

type AccessRequest = {
  lead_org_id: string
  status: "pending" | "approved" | "declined"
}

const demoAgencies: AgencyProfile[] = [
  {
    id: "demo-agency-1",
    company_name: "Electric Animal",
    full_name: "Electric Animal",
    bio: "Sports and entertainment-led campaign strategy and production.",
    location: "Los Angeles, CA",
  },
  {
    id: "demo-agency-2",
    company_name: "Momentum",
    full_name: "Momentum",
    bio: "Global brand experience and partnership activation agency.",
    location: "New York, NY",
  },
]

export default function PartnerMarketplacePage() {
  const isDemo = isDemoMode()
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [agencies, setAgencies] = useState<AgencyProfile[]>([])
  const [requests, setRequests] = useState<AccessRequest[]>([])
  const [submittingId, setSubmittingId] = useState<string | null>(null)
  const [selectedAgency, setSelectedAgency] = useState<AgencyProfile | null>(null)
  const [requestError, setRequestError] = useState<string | null>(null)
  // Cache user ID after first auth check so requestConnection can reuse it without
  // creating a second client and triggering a second auth-token lock acquisition.
  const [cachedUserId, setCachedUserId] = useState<string | null>(null)

  useEffect(() => {
    const load = async () => {
      if (isDemo) {
        setAgencies(demoAgencies.map((a) => ({ ...a, org_id: a.id })))
        setRequests([{ lead_org_id: "demo-agency-2", status: "pending" }])
        setLoading(false)
        return
      }
      try {
        // Single client instance — one auth lock acquisition for the whole load sequence
        const supabase = createClient()
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (!user) {
          setLoading(false)
          return
        }

        // 079: partner_access_requests.vendor_org_id is an ORGANIZATION id. Scope the read by
        // membership rather than by the caller's user id.
        const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)
        setCachedUserId(user.id)

        const [discoverableRes, myReqRes] = await Promise.all([
          fetch("/api/marketplace/discoverable?role=agency", { cache: "no-store" }),
          supabase.from("partner_access_requests").select("lead_org_id, status").in("vendor_org_id", callerOrgIds),
        ])

        const discoverablePayload = await discoverableRes.json().catch(() => ({}))
        if (!discoverableRes.ok) throw new Error(discoverablePayload?.error || "Failed to load discoverable agencies")

        setAgencies(discoverablePayload?.profiles || [])
        setRequests((myReqRes.data || []) as AccessRequest[])
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [isDemo])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return agencies
    return agencies.filter((a) => {
      const name = (a.company_name || a.full_name || "").toLowerCase()
      const location = (a.location || "").toLowerCase()
      const bio = (a.bio || "").toLowerCase()
      return name.includes(q) || location.includes(q) || bio.includes(q)
    })
  }, [agencies, search])

  const requestStatus = (agency: AgencyProfile) => requests.find((r) => r.lead_org_id === agency.org_id)?.status

  const requestConnection = async (agency: AgencyProfile) => {
    if (isDemo) {
      setRequests((prev) => [...prev, { lead_org_id: agency.org_id ?? "", status: "pending" }])
      return
    }
    setSubmittingId(agency.id)
    setRequestError(null)
    try {
      // Reuse cached user ID — avoids a second auth-token lock acquisition
      const userId = cachedUserId
      if (requestStatus(agency)) return
      const supabase = createClient()
      // Both halves are COMPANY ids: the caller's own, and the one listed beside the agency.
      const writeOrgId = userId ? await resolveCallerWriteOrgId(userId, supabase) : null
      const leadOrgId = agency.org_id
      const { error } =
        writeOrgId && leadOrgId
          ? await supabase.from("partner_access_requests").insert({
              vendor_org_id: writeOrgId,
              lead_org_id: leadOrgId,
              status: "pending",
            })
          : { error: { code: "no_company" } }
      if (error || !leadOrgId) {
        console.error("[partner/marketplace] access request not saved", { code: error?.code })
        setRequestError(`Your request to ${agency.company_name || "this agency"} was not sent. Nothing was saved. Please try again.`)
        return
      }
      setRequests((prev) => [...prev, { lead_org_id: leadOrgId, status: "pending" }])
    } finally {
      setSubmittingId(null)
    }
  }

  return (
    <PartnerLayout>
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="font-display font-bold text-3xl text-vendor-foreground">Marketplace</h1>
          <p className="text-vendor-muted-strong mt-1">Browse discoverable lead agencies and request connections.</p>
        </div>

        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-vendor-muted/70 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input aria-label="Search agencies"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search agencies..."
            className="pl-10 bg-vendor-surface border-vendor-border text-vendor-foreground"
          />
        </div>

        {requestError && (
          <p role="alert" className="text-sm text-red-700">
            {requestError}
          </p>
        )}

        {loading ? (
          <div className="bg-vendor-surface rounded-xl border border-vendor-border p-8 text-center text-vendor-muted">Loading marketplace...</div>
        ) : filtered.length === 0 ? (
          /* THE SEARCH CASE WAS BEING TOLD THE MARKETPLACE IS EMPTY.
             This branch is reached both when no agency has opted in AND when the search box
             excluded every one that has, and it asserted the first explanation either way.
             A vendor who typed a company name that is not listed was told that no agency
             anywhere is discoverable and pointed at a setting on somebody else's account.
             Same rule as VENDOR_RFPS_EMPTY on /partner/rfps: the search case is its own
             message and the "nothing exists" case keeps the original one. */
          <div className="bg-vendor-surface rounded-xl border border-vendor-border p-10 text-center">
            <div className="font-display font-bold text-lg text-vendor-foreground">
              {search.trim() ? "No agencies match your search" : "No discoverable agencies right now"}
            </div>
            <p className="text-sm text-vendor-muted mt-2">
              {search.trim()
                ? "Try a different search term. Only agencies that have opted in to Marketplace visibility are listed here."
                : "Agencies can opt in to Marketplace visibility from their account settings."}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filtered.map((agency) => {
              const status = requestStatus(agency)
              return (
                <div key={agency.id} className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
                  <div className="flex items-start gap-3">
                    <div className="w-12 h-12 rounded-lg bg-vendor-foreground/10 flex items-center justify-center">
                      {agency.company_logo_url ? (
                        <img src={agency.company_logo_url} alt={agency.company_name || "Agency"} className="w-full h-full object-cover rounded-xl" />
                      ) : (
                        <Building2 className="w-6 h-6 text-vendor-foreground" />
                      )}
                    </div>
                    <div className="flex-1">
                      <h2 className="font-display font-bold text-lg text-vendor-foreground">
                        {agency.company_name || agency.full_name || "Lead Agency"}
                      </h2>
                      {agency.agency_type && (
                        <p className="font-mono text-xs text-vendor-muted-strong mt-1">{agency.agency_type}</p>
                      )}
                      {agency.location && <p className="font-mono text-xs text-vendor-muted mt-1">{agency.location}</p>}
                      <p className="font-mono text-xs text-vendor-muted mt-1">{agency.website || "-"}</p>
                      <p className="text-sm text-vendor-muted-strong mt-2 line-clamp-2">
                        {agency.bio || "Discoverable lead agency on Ligament Marketplace."}
                      </p>
                      <div className="mt-4 flex items-center gap-2 flex-wrap">
                        <Button
                          type="button"
                          variant="vendor-outline"
                          size="sm"
                          onClick={() => setSelectedAgency(agency)}
                          className="border-vendor-border text-vendor-foreground hover:bg-vendor-background text-xs"
                        >
                          View Profile
                        </Button>
                        {status === "approved" ? (
                          <span className="inline-flex text-xs px-3 py-1.5 rounded-lg bg-success/15 text-success">Connected</span>
                        ) : status === "pending" ? (
                          <span className="inline-flex text-xs px-3 py-1.5 rounded-lg bg-amber-100 text-amber-700">Request Pending</span>
                        ) : (
                          <Button
                            onClick={() => requestConnection(agency)}
                            className="bg-vendor-foreground hover:bg-vendor-foreground/90 text-white"
                            disabled={submittingId === agency.id}
                          >
                            <Send className="w-4 h-4 mr-2" />
                            {submittingId === agency.id ? "Sending..." : "Request Connection"}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      {/* Agency Profile Modal */}
      {selectedAgency && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setSelectedAgency(null)}>
          <div className="w-full max-w-2xl bg-vendor-surface rounded-xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-vendor-foreground/10 flex items-center justify-center overflow-hidden shrink-0">
                  {selectedAgency.company_logo_url ? (
                    <img src={selectedAgency.company_logo_url} alt={selectedAgency.company_name || "Agency"} className="w-full h-full object-cover" />
                  ) : (
                    <Building2 className="w-5 h-5 text-vendor-foreground" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-display font-bold text-xl text-vendor-foreground">
                      {selectedAgency.company_name || selectedAgency.full_name || "Agency"}
                    </h2>
                    {(selectedAgency.vouch_count ?? 0) >= 3 && (
                      <span className="flex items-center gap-0.5 font-mono text-2xs px-1.5 py-0.5 rounded-full border border-yellow-500/40 bg-yellow-500/15 text-yellow-300 uppercase tracking-wider shrink-0">
                        <Zap className="w-2.5 h-2.5" /><Zap className="w-2.5 h-2.5" /><Zap className="w-2.5 h-2.5" />
                        Triple-Vouched
                      </span>
                    )}
                  </div>
                  {selectedAgency.agency_type && (
                    <p className="font-mono text-xs text-vendor-muted mt-0.5">{selectedAgency.agency_type}</p>
                  )}
                  {selectedAgency.location && (
                    <p className="font-mono text-xs text-vendor-muted">{selectedAgency.location}</p>
                  )}
                </div>
              </div>
              <button onClick={() => setSelectedAgency(null)} className="text-vendor-foreground hover:text-vendor-foreground shrink-0">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              {selectedAgency.bio && (
                <p className="text-sm text-vendor-foreground">{selectedAgency.bio}</p>
              )}

              {(selectedAgency.website || selectedAgency.company_website || selectedAgency.company_linkedin_url || selectedAgency.reel_url) && (
                <div className="flex flex-wrap gap-3 text-sm">
                  {(selectedAgency.website || selectedAgency.company_website) && (
                    <a
                      href={(() => { const w = selectedAgency.website || selectedAgency.company_website || ""; return w.startsWith("http") ? w : "https://" + w })()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 text-blue-600 hover:underline"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      Company Website
                    </a>
                  )}
                  {selectedAgency.company_linkedin_url && (
                    <a href={selectedAgency.company_linkedin_url} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                      LinkedIn Profile
                    </a>
                  )}
                  {selectedAgency.reel_url && (
                    <a href={selectedAgency.reel_url} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                      View Reel
                    </a>
                  )}
                </div>
              )}

              {(() => {
                const caps = selectedAgency.capabilities
                if (!Array.isArray(caps) || caps.length === 0) return null
                return (
                  <div>
                    <div className="font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">Capabilities</div>
                    <div className="flex flex-wrap gap-1">
                      {(caps as string[]).map((cap: string, i: number) => (
                        <span key={i} className="px-2 py-0.5 rounded-full bg-gray-100 text-vendor-foreground text-xs">{cap}</span>
                      ))}
                    </div>
                  </div>
                )
              })()}

              <div className="rounded-lg border border-vendor-border p-4">
                <div className="font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">Contact</div>
                <div className="text-sm text-vendor-foreground font-medium">{selectedAgency.full_name || selectedAgency.company_name || "Not provided"}</div>
                {selectedAgency.email ? (
                  <div className="text-sm text-vendor-muted-strong mt-1">{selectedAgency.email}</div>
                ) : (
                  <button
                    onClick={() => {
                      requestConnection(selectedAgency)
                      setSelectedAgency(null)
                    }}
                    className="text-sm text-blue-600 hover:underline mt-1 text-left"
                  >
                    Request collaboration access to view contact info &rarr;
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </PartnerLayout>
  )
}
