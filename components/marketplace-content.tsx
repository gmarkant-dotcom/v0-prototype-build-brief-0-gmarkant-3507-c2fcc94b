"use client"

import { useEffect, useMemo, useState } from "react"
import { GlassCard } from "@/components/glass-card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isDemoMode } from "@/lib/demo-data"
import { cn } from "@/lib/utils"
import { sayError } from "@/lib/say-error"
import { Building2, ExternalLink, Search, UserPlus, X, Zap } from "lucide-react"
import {
  DESIGNATION_KEYS,
  DESIGNATION_LABELS,
  INSURANCE_KEYS,
  INSURANCE_LABELS,
  withBusinessCriteriaDefaults,
} from "@/lib/business-criteria"

type PartnerProfile = {
  id: string
  org_id?: string | null
  company_name: string | null
  full_name: string | null
  bio: string | null
  location: string | null
  email: string | null
  company_website?: string | null
  company_linkedin_url?: string | null
  company_logo_url?: string | null
  agency_type?: string | null
  reel_url?: string | null
  capabilities?: unknown
  business_criteria?: unknown
  vouch_count?: number
}

const demoPartners: PartnerProfile[] = [
  {
    id: "demo-partner-1",
    company_name: "Sample Production Studio",
    full_name: "Sample Production Studio",
    bio: "Sports and documentary storytelling with nimble production teams.",
    location: "Los Angeles, CA",
    email: "contact@demo.withligament.com",
    company_website: "demo.withligament.com",
    agency_type: "Production",
  },
  {
    id: "demo-partner-2",
    company_name: "Tandem Social",
    full_name: "Tandem Social",
    bio: "Social-first creative and creator-led campaign production.",
    location: "Austin, TX",
    email: "contact@tandemsocial.com",
    company_website: "tandemsocial.com",
    agency_type: "Social",
  },
]

const externalHubs = [
  { name: "Upwork", description: "Broad freelance marketplace across disciplines.", url: "https://www.upwork.com" },
  { name: "Fiverr", description: "Fast-turn service marketplace for creative and production tasks.", url: "https://www.fiverr.com" },
  { name: "Toptal", description: "Curated network of high-end freelance talent.", url: "https://www.toptal.com" },
  { name: "Contra", description: "Commission-free independent talent marketplace.", url: "https://www.contra.com" },
  { name: "Clutch", description: "Agency and studio discovery with verified reviews.", url: "https://clutch.co" },
  { name: "99designs", description: "Design-focused marketplace for brand and visual work.", url: "https://99designs.com" },
]

interface MarketplaceContentProps {
  /** Use a single-column layout — for narrow containers like the Partner Pool sheet. */
  compact?: boolean
  /**
   * Partner ids the caller already knows have an active partnership (e.g. the Partner Pool
   * page's already-loaded partnerships list). Merged with this component's own connectedIds
   * fetch and excluded from the discover list entirely - an existing partner showing up in
   * Discover is confusing since they're already in the pool.
   */
  excludePartnerIds?: string[]
}

export function MarketplaceContent({ compact = false, excludePartnerIds }: MarketplaceContentProps) {
  const normalizeWebsiteUrl = (value: string | null | undefined) => {
    if (!value) return null
    const trimmed = value.trim()
    if (!trimmed) return null
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  }

  const isDemo = isDemoMode()
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [partners, setPartners] = useState<PartnerProfile[]>([])
  const [connectedIds, setConnectedIds] = useState<Set<string>>(new Set())
  const [invitePartnerId, setInvitePartnerId] = useState<string | null>(null)
  const [inviteMessage, setInviteMessage] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [banner, setBanner] = useState<string | null>(null)
  const [selectedPartner, setSelectedPartner] = useState<PartnerProfile | null>(null)

  useEffect(() => {
    const load = async () => {
      if (isDemo) {
        setPartners(demoPartners)
        setLoading(false)
        return
      }
      try {
        const [discoverableResult, partnershipsResult] = await Promise.all([
          fetch("/api/marketplace/discoverable?role=partner", { cache: "no-store" }),
          fetch("/api/partnerships", { cache: "no-store" }),
        ])

        const payload = await discoverableResult.json().catch(() => ({}))
        if (!discoverableResult.ok) throw new Error(payload?.error || "Failed to load discoverable vendors")
        setPartners(payload?.profiles || [])

        if (partnershipsResult.ok) {
          const partnershipsPayload = await partnershipsResult.json().catch(() => ({}))
          const nextConnectedIds = new Set<string>(
            ((partnershipsPayload?.partnerships || []) as Array<{ vendor_org_id?: string; vendor_org?: { id?: string | null } }>)
              .map((p) => p.vendor_org_id || p.vendor_org?.id)
              .filter((id): id is string => Boolean(id))
          )
          setConnectedIds(nextConnectedIds)
        } else {
          const partnershipsError = await partnershipsResult.json().catch(() => ({}))
          console.error(
            "[marketplace] failed to load partnerships",
            partnershipsError?.error || partnershipsResult.statusText
          )
        }
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [isDemo])

  const excludedIds = useMemo(
    () => new Set<string>([...connectedIds, ...(excludePartnerIds || [])]),
    [connectedIds, excludePartnerIds]
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return partners.filter((p) => {
      // The excluded ids are companies; `id` is the listed person.
      if (excludedIds.has(p.org_id ?? p.id)) return false
      if (!q) return true
      const name = (p.company_name || p.full_name || "").toLowerCase()
      const location = (p.location || "").toLowerCase()
      const bio = (p.bio || "").toLowerCase()
      const agencyType = (p.agency_type || "").toLowerCase()
      const caps = Array.isArray(p.capabilities)
        ? (p.capabilities as unknown[]).some((c) => typeof c === "string" && c.toLowerCase().includes(q))
        : false
      return name.includes(q) || location.includes(q) || bio.includes(q) || agencyType.includes(q) || caps
    })
  }, [partners, search, excludedIds])

  const invitePartner = useMemo(
    () => partners.find((p) => p.id === invitePartnerId) ?? null,
    [partners, invitePartnerId]
  )

  // Same detail depth as the /agency/pool/[partnerId] view (commit 466f17d): designations,
  // insurance coverage, and company facts, each omitted entirely when the partner holds nothing.
  const selectedPartnerCriteria = selectedPartner ? withBusinessCriteriaDefaults(selectedPartner.business_criteria) : null
  const selectedPartnerDesignations = selectedPartnerCriteria
    ? DESIGNATION_KEYS.filter((key) => selectedPartnerCriteria.designations[key].holds)
    : []
  const selectedPartnerInsurance = selectedPartnerCriteria
    ? INSURANCE_KEYS.filter((key) => selectedPartnerCriteria.insurance[key].has_coverage)
    : []
  const selectedPartnerHasInsurance =
    selectedPartnerInsurance.length > 0 || Boolean(selectedPartnerCriteria?.insurance.coi_on_file)
  const selectedPartnerFacts = selectedPartnerCriteria?.company_facts ?? null
  const selectedPartnerHasFacts = Boolean(
    selectedPartnerFacts &&
      (selectedPartnerFacts.years_in_business != null ||
        selectedPartnerFacts.union_signatory.trim() ||
        selectedPartnerFacts.sustainability_approach.trim() ||
        selectedPartnerFacts.workforce_diversity_summary.trim())
  )

  const inviteToPool = async () => {
    if (!invitePartnerId) return
    setSubmitting(true)
    setBanner(null)
    if (isDemo) {
      setBanner("Demo mode - invitation simulated.")
      setInvitePartnerId(null)
      setInviteMessage("")
      setSubmitting(false)
      return
    }
    try {
      const res = await fetch("/api/partnerships", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ partnerId: invitePartnerId, message: inviteMessage || null }),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(payload?.error || "Failed to invite vendor")
      setBanner(payload.email_sent === false ? payload.message : "Invitation sent successfully.")
      setInvitePartnerId(null)
      setInviteMessage("")
    } catch (error) {
      setBanner(sayError(error, "Failed to invite vendor."))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <h2 className="font-display font-bold text-xl text-foreground">Discover Vendors</h2>
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-foreground-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <Input aria-label="Search vendors"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search vendors..."
            className="pl-10 bg-white/5 border-border text-foreground"
          />
        </div>
        {/* The invite dialog closes on success, so its result is shown here. */}
        {banner && !invitePartnerId && (
          <p role="status" className="text-sm text-foreground">
            {banner}
          </p>
        )}

        {loading ? (
          <GlassCard className="p-8 text-center text-foreground-muted">Loading discoverable vendors...</GlassCard>
        ) : filtered.length === 0 ? (
          <GlassCard className="p-10 text-center">
            <div className="font-display font-bold text-lg text-foreground">No discoverable vendors yet</div>
            <p className="text-sm text-foreground-muted mt-2">
              Vendors can opt in from their profile to appear in Marketplace discovery.
            </p>
          </GlassCard>
        ) : (
          <div className={cn("grid grid-cols-1 gap-4", !compact && "md:grid-cols-2")}>
            {filtered.map((partner) => (
              <GlassCard key={partner.id} className="p-5">
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-10 h-10 rounded-lg overflow-hidden bg-white/10 flex items-center justify-center flex-shrink-0">
                    {partner.company_logo_url ? (
                      <img src={partner.company_logo_url} alt={partner.company_name || "Vendor"} className="w-full h-full object-cover" />
                    ) : (
                      <Building2 className="w-5 h-5 text-foreground-muted" />
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="font-display font-bold text-lg text-foreground leading-tight">
                      {partner.company_name || partner.full_name || "Vendor"}
                    </div>
                    {(partner.vouch_count ?? 0) >= 3 && (
                      <span className="flex items-center gap-0.5 font-mono text-2xs px-1.5 py-0.5 rounded-full border border-yellow-500/40 bg-yellow-500/15 text-yellow-300 uppercase tracking-wider shrink-0">
                        <Zap className="w-2.5 h-2.5" /><Zap className="w-2.5 h-2.5" /><Zap className="w-2.5 h-2.5" />
                      </span>
                    )}
                  </div>
                </div>
                <p className="text-sm text-foreground-muted line-clamp-2">
                  {partner.bio || "Discoverable vendor on Ligament Marketplace."}
                </p>
                <div className="mt-3 space-y-1">
                  <p className="font-mono text-xs text-foreground-muted">{partner.location || "-"}</p>
                  {partner.company_website && normalizeWebsiteUrl(partner.company_website) ? (
                    <a
                      href={normalizeWebsiteUrl(partner.company_website) as string}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono text-xs text-foreground hover:text-foreground underline"
                    >
                      {partner.company_website}
                    </a>
                  ) : (
                    <p className="font-mono text-xs text-foreground-muted">-</p>
                  )}
                  <p className="font-mono text-xs text-foreground-muted">{partner.agency_type || "-"}</p>
                </div>
                <div className="mt-4 flex items-center gap-2 flex-wrap">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedPartner(partner)}
                    className="border-border text-foreground hover:bg-white/10 text-xs"
                  >
                    View Profile
                  </Button>
                  <Button
                    className="bg-accent text-accent-foreground hover:bg-accent/90"
                    onClick={() => setInvitePartnerId(partner.id)}
                    disabled={!partner.id}
                  >
                    <UserPlus className="w-4 h-4 mr-2" />
                    Invite to Pool
                  </Button>
                </div>
              </GlassCard>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-4">
        <h2 className="font-display font-bold text-xl text-foreground">External Resource Hubs</h2>
        <div className={cn("grid grid-cols-1 gap-4", !compact && "md:grid-cols-2 lg:grid-cols-3")}>
          {externalHubs.map((hub) => (
            <GlassCard key={hub.name} className="p-5">
              <div className="font-display font-bold text-lg text-foreground">{hub.name}</div>
              <p className="text-sm text-foreground-muted mt-2">{hub.description}</p>
              <a href={hub.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center mt-4 text-accent hover:underline text-sm">
                Visit
                <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
              </a>
            </GlassCard>
          ))}
        </div>
      </div>

      {invitePartnerId && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setInvitePartnerId(null)}>
          <GlassCard className="w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
            <div className="font-display font-bold text-xl text-foreground">Invite vendor to Pool</div>
            <p className="font-mono text-xs text-foreground-muted mt-1">
              {invitePartner?.company_name || invitePartner?.full_name || "Vendor"}
            </p>
            <Input
              value={inviteMessage}
              onChange={(e) => setInviteMessage(e.target.value)}
              placeholder="Optional message"
              className="mt-4 bg-white/5 border-border text-foreground"
            />
            {banner && <p className="text-xs text-foreground-muted mt-3">{banner}</p>}
            <div className="flex gap-3 mt-5">
              <Button variant="outline" className="flex-1 border-border" onClick={() => setInvitePartnerId(null)}>
                Cancel
              </Button>
              <Button className="flex-1 bg-accent text-accent-foreground" onClick={inviteToPool} disabled={submitting}>
                {submitting ? "Sending..." : "Send Invite"}
              </Button>
            </div>
          </GlassCard>
        </div>
      )}
      {selectedPartner && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setSelectedPartner(null)}>
          <div className="w-full max-w-2xl bg-card border border-border rounded-xl p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl overflow-hidden bg-white/10 flex items-center justify-center flex-shrink-0">
                  {selectedPartner.company_logo_url ? (
                    <img src={selectedPartner.company_logo_url} alt={selectedPartner.company_name || ""} className="w-full h-full object-cover" />
                  ) : (
                    <Building2 className="w-6 h-6 text-foreground-muted" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="font-display font-bold text-xl text-foreground">{selectedPartner.company_name || selectedPartner.full_name || "Vendor"}</h2>
                  {(selectedPartner.vouch_count ?? 0) >= 3 && (
                    <span className="flex items-center gap-0.5 font-mono text-2xs px-1.5 py-0.5 rounded-full border border-yellow-500/40 bg-yellow-500/15 text-yellow-300 uppercase tracking-wider shrink-0">
                      <Zap className="w-2.5 h-2.5" /><Zap className="w-2.5 h-2.5" /><Zap className="w-2.5 h-2.5" />
                      Triple-Vouched
                    </span>
                  )}
                </div>
                  <p className="font-mono text-xs text-foreground-muted">{selectedPartner.agency_type || "Vendor"}</p>
                  {selectedPartner.location && <p className="font-mono text-xs text-foreground-muted">{selectedPartner.location}</p>}
                </div>
              </div>
              <button onClick={() => setSelectedPartner(null)} className="text-foreground-muted hover:text-foreground">
                <X className="w-5 h-5" />
              </button>
            </div>

            {selectedPartner.bio && <p className="text-sm text-foreground-muted">{selectedPartner.bio}</p>}

            <div className="flex flex-wrap gap-3 text-sm">
              {selectedPartner.company_website && (
                <a href={selectedPartner.company_website.startsWith("http") ? selectedPartner.company_website : "https://" + selectedPartner.company_website} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">Company website</a>
              )}
              {selectedPartner.company_linkedin_url && (
                <a href={selectedPartner.company_linkedin_url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">LinkedIn profile</a>
              )}
              {selectedPartner.reel_url && (
                <a href={selectedPartner.reel_url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">View reel</a>
              )}
            </div>

            {Array.isArray(selectedPartner.capabilities) && (selectedPartner.capabilities as string[]).length > 0 && (
              <div>
                <div className="font-mono text-2xs text-foreground-muted uppercase tracking-wider mb-2">Capabilities</div>
                <div className="flex flex-wrap gap-1">
                  {(selectedPartner.capabilities as string[]).map((cap: string, i: number) => (
                    <span key={i} className="px-2 py-0.5 rounded-full bg-white/10 text-foreground-muted text-xs">{cap}</span>
                  ))}
                </div>
              </div>
            )}

            {selectedPartnerDesignations.length > 0 && (
              <div>
                <div className="font-mono text-2xs text-foreground-muted uppercase tracking-wider mb-2">
                  Business Designations
                </div>
                <ul className="space-y-2 text-sm">
                  {selectedPartnerDesignations.map((key) => {
                    const designation = selectedPartnerCriteria!.designations[key]
                    return (
                      <li key={key}>
                        <div className="text-foreground font-medium">{DESIGNATION_LABELS[key]}</div>
                        {(designation.certifying_body || designation.certification_number) && (
                          <div className="font-mono text-2xs text-foreground-muted mt-0.5">
                            {[designation.certifying_body, designation.certification_number].filter(Boolean).join(" · ")}
                          </div>
                        )}
                        {designation.self_certified && (
                          <div className="font-mono text-2xs text-foreground-muted mt-0.5">Self-certified</div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}

            {selectedPartnerHasInsurance && (
              <div>
                <div className="font-mono text-2xs text-foreground-muted uppercase tracking-wider mb-2">
                  Insurance Coverage
                </div>
                <ul className="space-y-2 text-sm">
                  {selectedPartnerInsurance.map((key) => {
                    const coverage = selectedPartnerCriteria!.insurance[key]
                    return (
                      <li key={key} className="flex items-center justify-between gap-3">
                        <span className="text-foreground font-medium">{INSURANCE_LABELS[key]}</span>
                        <span className="font-mono text-2xs text-foreground-muted">
                          {coverage.limit || "No limit on file"}
                        </span>
                      </li>
                    )
                  })}
                  <li className="flex items-center justify-between gap-3 pt-2 border-t border-border">
                    <span className="text-foreground font-medium">Certificate of Insurance</span>
                    <span
                      className={cn(
                        "font-mono text-2xs px-2 py-0.5 rounded-full",
                        selectedPartnerCriteria?.insurance.coi_on_file
                          ? "bg-success/15 text-success"
                          : "bg-white/10 text-foreground-muted"
                      )}
                    >
                      {selectedPartnerCriteria?.insurance.coi_on_file ? "On file" : "Not on file"}
                    </span>
                  </li>
                </ul>
              </div>
            )}

            {selectedPartnerHasFacts && selectedPartnerFacts && (
              <div>
                <div className="font-mono text-2xs text-foreground-muted uppercase tracking-wider mb-2">
                  Company Facts
                </div>
                <dl className="space-y-2 text-sm">
                  {selectedPartnerFacts.years_in_business != null && (
                    <div>
                      <dt className="font-mono text-2xs text-foreground-muted uppercase">Years in Business</dt>
                      <dd className="text-foreground">{selectedPartnerFacts.years_in_business}</dd>
                    </div>
                  )}
                  {selectedPartnerFacts.union_signatory.trim() && (
                    <div>
                      <dt className="font-mono text-2xs text-foreground-muted uppercase">Union Signatory</dt>
                      <dd className="text-foreground">{selectedPartnerFacts.union_signatory}</dd>
                    </div>
                  )}
                  {selectedPartnerFacts.sustainability_approach.trim() && (
                    <div>
                      <dt className="font-mono text-2xs text-foreground-muted uppercase">Sustainability Approach</dt>
                      <dd className="text-foreground whitespace-pre-wrap">{selectedPartnerFacts.sustainability_approach}</dd>
                    </div>
                  )}
                  {selectedPartnerFacts.workforce_diversity_summary.trim() && (
                    <div>
                      <dt className="font-mono text-2xs text-foreground-muted uppercase">Workforce Diversity Summary</dt>
                      <dd className="text-foreground whitespace-pre-wrap">{selectedPartnerFacts.workforce_diversity_summary}</dd>
                    </div>
                  )}
                </dl>
              </div>
            )}

            <div className="rounded-lg border border-border p-4">
              <div className="font-mono text-2xs text-foreground-muted uppercase tracking-wider mb-2">Contact</div>
              <div className="text-sm text-foreground font-medium">{selectedPartner.full_name || selectedPartner.company_name || "Not provided"}</div>
                  {selectedPartner.email ? (
                    <div className="text-sm text-foreground-muted mt-1">{selectedPartner.email}</div>
                  ) : (
                    <button
                      onClick={() => {
                        setSelectedPartner(null)
                        setInvitePartnerId(selectedPartner.id)
                      }}
                      className="text-sm text-accent hover:underline mt-1 text-left"
                    >
                      Request collaboration access to view contact info →
                    </button>
                  )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
