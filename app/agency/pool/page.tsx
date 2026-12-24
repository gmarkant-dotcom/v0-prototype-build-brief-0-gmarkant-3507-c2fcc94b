"use client"

import { InvitationSendLine } from "@/components/invitation-send-line"
import { sendStateFrom } from "@/lib/invitation-resend"
import { resolveCallerOrgIds } from "@/lib/entitlements"
import { useState, useEffect, useMemo, Suspense } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { AgencyLayout } from "@/components/agency-layout"
import { useSelectedProjectSafe } from "@/contexts/selected-project-context"
import { StageHeader } from "@/components/stage-header"
import { GlassCard } from "@/components/glass-card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { EmptyState } from "@/components/empty-state"
import { cn, formatDateTime } from "@/lib/utils"
import { toast } from "sonner"
import { sayError } from "@/lib/say-error"
import { isDemoMode, demoPartners, partnerTypes, type Partner, type PartnerNote, type ProjectRating, type PartnerAvailability } from "@/lib/demo-data"
import { usePaidUser } from "@/contexts/paid-user-context"
import { createClient } from "@/lib/supabase/client"
import {
  ORG_CONTACT_SELECT,
  logOrgContactGap,
  orgDisplayName,
  UNPUBLISHED_VENDOR_LABEL,
  resolveOrgContact,
  type OrgEmbed,
} from "@/lib/org-contact"
import { Star, Shield, Building2, User, Users, Video, X, ExternalLink, Mail, MapPin, Calendar, Briefcase, Award, ChevronRight, Ban, Plus, Globe, Send, CheckCircle, AlertCircle, UserPlus, Pencil, Compass, Upload } from "lucide-react"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { MarketplaceContent } from "@/components/marketplace-content"
import { PartnerImportSheet } from "@/components/partner-import-sheet"
import {
  DESIGNATION_KEYS,
  DESIGNATION_LABELS,
  INSURANCE_KEYS,
  INSURANCE_LABELS,
  type DesignationKey,
  type InsuranceKey,
  businessCriteriaHoldsMatchesSelection,
  emptyBusinessCriteriaHolds,
  withBusinessCriteriaDefaults,
} from "@/lib/business-criteria"
import { HelpTerm } from "@/components/help-term"
import {
  ExpertiseChips,
  ExpertiseEditButton,
  ExpertiseEditDialog,
  ExpertiseManageDialog,
  ExpertisePicker,
  useVendorExpertise,
} from "@/components/vendor-expertise"
import { expertiseMatchesSelection, type ExpertiseTag } from "@/lib/vendor-expertise"
import {
  EMPTY_EXPERTISE_SELECTION,
  saveVendorExpertise,
  type ExpertiseSelection,
} from "@/lib/vendor-expertise-client"
import { partnershipPoolColumn, partnershipStateLabel } from "@/lib/partnership-state"
import { RELATIONSHIP_ACT_COPY } from "@/lib/relationship-copy"
import { statusForAct, type RelationshipAct } from "@/lib/relationship-transitions"
import {
  describeColleagueEvidence,
  evidenceIsCurrent,
  sortColleagueEvidence,
  type ColleagueEvidence,
} from "@/lib/colleague-connection"
import {
  anyFilterActive,
  poolColleagueEmpty,
  POOL_NETWORK_EMPTY,
  POOL_INVITED_EMPTY,
  POOL_DISCOVERED_EMPTY,
} from "@/lib/agency-empty-copy"

// Partnership type (Tier 1 - business relationship). Which of the three pool columns a row
// belongs in is NOT decided here - it is decided once, by partnershipPoolColumn() in
// lib/partnership-state.ts, from `status` plus `invitationSentAt`. partnerId is an account
// fact (has this contact claimed a login) and never a relationship fact.
type Partnership = {
  id: string
  /** The vendor COMPANY's id. */
  partnerId?: string
  /** The company's contact person, whose profile holds the logo and the text. */
  contactUserId?: string
  partnerEmail: string
  partnerName?: string
  partnerCompany?: string
  status: "pending" | "active" | "suspended" | "terminated" | "removed"
  /** Raw partnerships.created_at - when the contact entered the pool. The legacy
   *  partnerships.invited_at is deliberately not read: it is DB-defaulted at insert and
   *  equals created_at on every live row, so it says "added", not "invited". */
  partnershipCreatedAt: string
  acceptedAt?: string
  ndaConfirmedAt?: string | null
  ndaConfirmedBy?: string | null
  invitationMessage?: string
  /** Agency-private JSON from DB; used for blacklisted flag in pool stats */
  partnership_notes?: unknown
  /** Enriched client-side from profiles; msaConfirmedAt comes directly from partnerships row */
  partnerDisplayName?: string | null
  partnerAgencyType?: string | null
  partnerBio?: string | null
  partnerCapabilities?: string[]
  partnerLogoUrl?: string | null
  partnerJoinedAt?: string | null
  partnerBusinessCriteria?: unknown
  msaConfirmedAt?: string | null
  /** partnerships.invitation_sent_at (migration 063) - written only after a confirmed
   *  successful send, so it is the only timestamp that means an email went out. */
  invitationSentAt?: string | null
  /** Ghost/unclaimed rows only - cross-referenced from rfp_magic_tokens by email. */
  vendorName?: string | null
  poolStatus?: string | null
  domainMatchProfile?: { id: string; company_name: string | null; full_name: string | null } | null
  /** Ghost/unclaimed rows only - partnerships' own contact_name/company_name/phone/website
   *  columns (migration 068). There is no profiles row to join for an unclaimed contact, so
   *  these are the only place manual Add Partner / spreadsheet import / email-scan-name can
   *  persist that data pre-claim. Once claimed, profiles data (partnerName/partnerCompany
   *  above) takes precedence in the UI - these are not merged into those fields. */
  contactName?: string | null
  companyName?: string | null
  phone?: string | null
  website?: string | null
}

// Legacy Partner invitation type (for backward compatibility)
type PartnerInvitation = {
  id: string
  partnerEmail: string
  partnerName?: string
  status: "pending" | "accepted" | "confirmed" | "declined"
  invitedAt: string
  acceptedAt?: string
  confirmedAt?: string
  invitationMessage?: string
}

// Partner access request type (partner requesting to join agency network)
type AccessRequest = {
  id: string
  partnerId: string
  partnerName?: string
  partnerEmail?: string
  partnerCompany?: string
  status: "pending" | "approved" | "declined"
  requestMessage?: string
  createdAt: string
}

type NetworkRow =
  | { mode: "demo"; inv: PartnerInvitation; partner?: Partner }
  | { mode: "prod"; p: Partnership }

/** Add/Edit Partner modal fields - trimmed to what the real partnerships schema can
 *  persist for a ghost contact (migration 068). Demo-only concepts (rate, rating, tags,
 *  credentials, bio, NDA/MSA checkboxes) are not offered here since they were never wired
 *  to real persistence and this modal now is. */
type PoolContactFormData = {
  companyName: string
  contactName: string
  email: string
  phone: string
  website: string
  notes: string
}

// Demo invitations
const demoInvitations: PartnerInvitation[] = [
  {
    id: "demo-inv-1",
    partnerEmail: "contact@demo.withligament.com",
    partnerName: "Sample Production Studio",
    status: "accepted",
    invitedAt: "2026-02-15",
    acceptedAt: "2026-02-18",
    invitationMessage: "We'd love to have you join our vendor network.",
  },
  {
    id: "demo-inv-2",
    partnerEmail: "partnerships@tandemsocial.com",
    partnerName: "Tandem Social",
    status: "pending",
    invitedAt: "2026-03-20",
    invitationMessage: "Looking for social media vendors for Q2 campaigns.",
  },
]

function isPartnershipNotesBlacklisted(notes: unknown): boolean {
  if (notes == null) return false
  if (typeof notes === "string") {
    try {
      const o = JSON.parse(notes) as { blacklisted?: unknown }
      return o?.blacklisted === true || String(o?.blacklisted) === "true"
    } catch {
      return false
    }
  }
  if (typeof notes === "object" && !Array.isArray(notes)) {
    const b = (notes as { blacklisted?: unknown }).blacklisted
    return b === true || String(b) === "true"
  }
  return false
}

const NEW_PARTNERSHIP_DAYS = 30

/** Split profile `agency_type` when it lists multiple specialties (comma or semicolon). */
function splitAgencyTypeValues(value: string | null | undefined): string[] {
  if (!value?.trim()) return []
  return value
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function extractCapabilityValues(raw: unknown): string[] {
  if (!raw) return []
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x).trim()).filter(Boolean)
  }
  if (typeof raw === "string") {
    return raw
      .split(/[,;]+/)
      .map((x) => x.trim())
      .filter(Boolean)
  }
  if (typeof raw === "object") {
    const maybeTags = (raw as { tags?: unknown }).tags
    if (Array.isArray(maybeTags)) {
      return maybeTags.map((x) => String(x).trim()).filter(Boolean)
    }
  }
  return []
}

function agencyTypeMatchesFilter(selectedType: string, agencyType: string | null | undefined): boolean {
  if (selectedType === "All") return true
  const at = (agencyType || "").trim().toLowerCase()
  if (!at) return false
  const s = selectedType.toLowerCase()
  if (at === s) return true
  if (s === "agency" && /\bagency\b/.test(at)) return true
  if (s === "freelancer" && /freelancer|independent|contractor|solo/.test(at)) return true
  if (s === "production" && /production|studio|video|film/.test(at)) return true
  return at.includes(s) || s.split(/\s+/).some((w) => w.length > 2 && at.includes(w))
}

function disciplineMatches(
  selectedDiscipline: string,
  agencyType: string | null | undefined,
  capabilities: unknown,
): boolean {
  if (selectedDiscipline === "All") return true
  const needle = selectedDiscipline.trim().toLowerCase()
  if (!needle) return true
  for (const token of splitAgencyTypeValues(agencyType)) {
    const x = token.toLowerCase()
    if (x === needle || x.includes(needle) || needle.includes(x)) return true
  }
  for (const cap of extractCapabilityValues(capabilities)) {
    const x = cap.toLowerCase()
    if (x === needle || x.includes(needle) || needle.includes(x)) return true
  }
  return false
}

function partnershipIsNew(p: Partnership): boolean {
  if (p.status !== "active" || isPartnershipNotesBlacklisted(p.partnership_notes)) return false
  const raw = p.acceptedAt || p.invitationSentAt || p.partnershipCreatedAt
  if (!raw) return false
  const t = new Date(raw).getTime()
  if (Number.isNaN(t)) return false
  const days = (Date.now() - t) / (86400 * 1000)
  return days >= 0 && days <= NEW_PARTNERSHIP_DAYS
}

function partnershipMatchesStatusFilter(p: Partnership, selectedStatus: string): boolean {
  if (selectedStatus === "All") return true
  const bl = isPartnershipNotesBlacklisted(p.partnership_notes)
  if (selectedStatus === "Blacklisted") return bl
  if (bl) return false
  if (selectedStatus === "Pending") return p.status === "pending"
  if (selectedStatus === "New") return partnershipIsNew(p)
  if (selectedStatus === "Active") {
    return p.status === "active"
  }
  return true
}

function partnershipMatchesLegalFilter(p: Partnership, selectedLegal: string): boolean {
  if (selectedLegal === "All") return true
  const nda = Boolean(p.ndaConfirmedAt)
  const msa = Boolean(p.msaConfirmedAt)
  if (selectedLegal === "NDA Signed") return nda
  if (selectedLegal === "Services agreement signed") return msa
  if (selectedLegal === "No NDA") return !nda
  if (selectedLegal === "No services agreement") return !msa
  return true
}

function demoInvitationEffectiveStatus(inv: PartnerInvitation, partner: Partner | undefined): string {
  if (partner?.status === "blacklisted") return "Blacklisted"
  if (inv.status === "pending") return "Pending"
  if (partner?.status === "new") return "New"
  if (inv.status === "accepted" || inv.status === "confirmed") return "Active"
  return "Pending"
}

function demoInvitationMatchesStatus(inv: PartnerInvitation, partner: Partner | undefined, selectedStatus: string): boolean {
  if (selectedStatus === "All") return true
  const eff = demoInvitationEffectiveStatus(inv, partner)
  if (selectedStatus === "Blacklisted") return eff === "Blacklisted"
  if (eff === "Blacklisted") return false
  return eff === selectedStatus
}

function demoPartnerAgencyTypeLabel(partner: Partner | undefined): string | null {
  if (!partner) return null
  if (partner.type === "agency") return "Agency"
  if (partner.type === "freelancer") return "Freelancer"
  return "Production"
}

function demoInvitationMatchesLegal(partner: Partner | undefined, selectedLegal: string): boolean {
  if (selectedLegal === "All") return true
  const nda = Boolean(partner?.ndaSigned)
  const msa = Boolean(partner?.msaApproved)
  if (selectedLegal === "NDA Signed") return nda
  if (selectedLegal === "Services agreement signed") return msa
  if (selectedLegal === "No NDA") return !nda
  if (selectedLegal === "No services agreement") return !msa
  return true
}

const legalFilters = ["All", "NDA Signed", "Services agreement signed", "No NDA", "No services agreement"]
const statusFilters = ["All", "Active", "Pending", "New", "Blacklisted"]
const types = partnerTypes

function PartnerPoolPageInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const projectContext = useSelectedProjectSafe()
  const selectedProject = projectContext?.selectedProject ?? null
  const isDemo = projectContext?.isDemo ?? isDemoMode()
  const { checkFeatureAccess } = usePaidUser()

  const [partners, setPartners] = useState<Partner[]>([])
  const [isLoaded, setIsLoaded] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [selectedDiscipline, setSelectedDiscipline] = useState("All")
  const [selectedType, setSelectedType] = useState("All")
  const [selectedLegal, setSelectedLegal] = useState("All")
  const [selectedStatus, setSelectedStatus] = useState("All")
  const [showBookmarkedOnly, setShowBookmarkedOnly] = useState(false)
  /** A3: derived strictly from award history - see /api/agency/pool/client-history. Empty until
   *  it loads, and empty forever for an agency with no awarded work, which is why the filter row
   *  below renders only when there is something real to filter by. */
  const [clientHistory, setClientHistory] = useState<{
    options: { key: string; label: string; vendorCount: number }[]
    byPartnership: Record<string, string[]>
  }>({ options: [], byPartnership: {} })
  const [selectedClientKey, setSelectedClientKey] = useState<string>("All")
  /** M4: one colleague filter, three sources of evidence - see /api/agency/pool/colleague-connections.
   *  `colleagues` is the whole roster of the ACTING organization, including people with no
   *  connected vendor yet, so "Chris has worked with nobody" stays distinguishable from "Chris is
   *  not on this team". `byColleague` is keyed userId -> partnershipId -> why. */
  const [colleagueConnections, setColleagueConnections] = useState<{
    colleagues: { userId: string; name: string; email: string | null; isYou: boolean; vendorCount: number }[]
    byColleague: Record<string, Record<string, ColleagueEvidence[]>>
  }>({ colleagues: [], byColleague: {} })
  const [selectedColleagueId, setSelectedColleagueId] = useState<string>("All")
  const [selectedDesignationFilters, setSelectedDesignationFilters] = useState<DesignationKey[]>([])
  const [selectedInsuranceFilters, setSelectedInsuranceFilters] = useState<InsuranceKey[]>([])
  const [selectedPartner, setSelectedPartner] = useState<Partner | null>(null)

  const toggleDesignationFilter = (key: DesignationKey) => {
    setSelectedDesignationFilters((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  const toggleInsuranceFilter = (key: InsuranceKey) => {
    setSelectedInsuranceFilters((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  /** Migration 125: the agency's private expertise vocabulary and every pool row's tags, two
   *  queries for the whole page. `available` is false before 125 is applied, and then nothing
   *  about expertise renders. A row must carry every selected tag, as with Designations, but this
   *  filter narrows all three columns (owner ruling, 2026-12-22): a tag belongs to the pool row,
   *  whichever column it is in. */
  const { expertise, reload: reloadExpertise } = useVendorExpertise(!isDemo)
  const [selectedExpertiseFilters, setSelectedExpertiseFilters] = useState<string[]>([])
  const [expertiseEditTarget, setExpertiseEditTarget] = useState<{ partnershipId: string; vendorName: string } | null>(null)
  const [expertiseManageOpen, setExpertiseManageOpen] = useState(false)
  // A merged-away or renamed-away tag drops out of the selection rather than matching nothing.
  const activeExpertiseFilters = useMemo(
    () => selectedExpertiseFilters.filter((id) => expertise.tags.some((t) => t.id === id)),
    [selectedExpertiseFilters, expertise.tags]
  )
  const toggleExpertiseFilter = (id: string) => {
    setSelectedExpertiseFilters((prev) => (prev.includes(id) ? prev.filter((k) => k !== id) : [...prev, id]))
  }

  // Discover New Partners sheet (embeds Marketplace)
  const [discoverSheetOpen, setDiscoverSheetOpen] = useState(false)
  const [marketplaceOpened, setMarketplaceOpened] = useState(false)

  // Import from Email sheet
  const [emailImportSheetOpen, setEmailImportSheetOpen] = useState(false)
  useEffect(() => {
    if (searchParams.get("import") === "email") setEmailImportSheetOpen(true)
  }, [searchParams])

  // Partnerships state (new closed ecosystem)
  const [partnerships, setPartnerships] = useState<Partnership[]>([])
  /**
   * The archive, kept in its own state and NEVER merged into `partnerships`.
   *
   * That separation is the whole design. Every count on this page - the three stat tiles,
   * the three section counts, "Showing N results" - is derived from `partnerships`, so a
   * removed contact that never enters that array cannot change a single one of them. The
   * alternative, adding removed rows to `partnerships` and filtering them back out at each
   * render site, is how a header ends up disagreeing with the list beneath it.
   */
  const [removedRows, setRemovedRows] = useState<Partnership[]>([])
  const [removedOpen, setRemovedOpen] = useState(false)
  const [partnersWithActiveEngagements, setPartnersWithActiveEngagements] = useState(0)
  const [resendingEmail, setResendingEmail] = useState<string | null>(null)
  const [resendMsg, setResendMsg] = useState<string | null>(null)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [partnershipToRemove, setPartnershipToRemove] = useState<Partnership | null>(null)
  // Suspend / terminate / reinstate on an Active vendors card. One dialog, three acts; the
  // copy for each lives in lib/relationship-copy.ts and is pinned to what the code does.
  const [relationshipTarget, setRelationshipTarget] = useState<{ row: Partnership; act: RelationshipAct } | null>(null)
  const [relationshipBusy, setRelationshipBusy] = useState(false)
  const [relationshipError, setRelationshipError] = useState<string | null>(null)

  // Invitation state
  const [invitations, setInvitations] = useState<PartnerInvitation[]>([])
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [inviteEmail, setInviteEmail] = useState("")
  const [inviteMessage, setInviteMessage] = useState("")
  const [isInviting, setIsInviting] = useState(false)
  
  // Access requests state (partners requesting to join)
  const [accessRequests, setAccessRequests] = useState<AccessRequest[]>([])
  const [processingRequest, setProcessingRequest] = useState<string | null>(null)
  const [confirmingNdaFor, setConfirmingNdaFor] = useState<string | null>(null)
  const [confirmingMsaFor, setConfirmingMsaFor] = useState<string | null>(null)
  
  // Delete confirmation state

  // Success notification state
  const [successModal, setSuccessModal] = useState<{
    show: boolean
    title: string
    message: string
    email?: string
  }>({ show: false, title: '', message: '' })

  // Demo access requests
  const demoAccessRequests: AccessRequest[] = [
    {
      id: "demo-req-1",
      partnerId: "demo-partner-1",
      partnerName: "Studio X Productions",
      partnerEmail: "hello@studiox.com",
      partnerCompany: "Studio X Productions",
      status: "pending",
      requestMessage: "We'd love to be part of your vendor network. We specialize in documentary-style branded content.",
      createdAt: new Date().toISOString()
    }
  ]

  /**
   * M4. Same failure rule as loadClientHistory: a filter that cannot load is a filter that
   * does not render. The route logs the reason; there is nothing here a user could act on.
   *
   * DECLARED ABOVE THE EFFECT, UNLIKE ITS THREE SIBLINGS, AND THAT IS THE ONLY REASON IT
   * SITS APART FROM THEM. loadPartnerships, loadAccessRequests and loadClientHistory are all
   * declared below the effect that calls them and each raises its own
   * "accessed before it is declared" error under `pnpm lint`. Following them would have made
   * that count four. The three existing ones are left exactly where they are - moving code
   * this session did not otherwise touch is not this session's business.
   */
  const loadColleagueConnections = async () => {
    try {
      const res = await fetch("/api/agency/pool/colleague-connections", {
        credentials: "same-origin",
        cache: "no-store",
      })
      if (!res.ok) return
      const data = await res.json().catch(() => ({}))
      setColleagueConnections({
        colleagues: data?.colleagues || [],
        byColleague: data?.byColleague || {},
      })
    } catch {
      // Deliberately silent, exactly as above.
    }
  }

  useEffect(() => {
    // Only load demo data on demo site
    if (isDemo) {
      setPartners(demoPartners)
      setInvitations(demoInvitations)
      setAccessRequests(demoAccessRequests)
    } else {
      // Production: load partnerships and access requests from database
      setPartners([])
      loadPartnerships()
      loadAccessRequests()
      void loadClientHistory()
      void loadColleagueConnections()
    }
    setIsLoaded(true)
  }, [isDemo])

  useEffect(() => {
    if (isDemo || !isLoaded) return
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch("/api/agency/utilization")
        if (!res.ok || cancelled) return
        const data = await res.json()
        const n = (data.summary as { partners_with_active_engagements?: number } | undefined)
          ?.partners_with_active_engagements
        if (!cancelled) {
          setPartnersWithActiveEngagements(Number.isFinite(Number(n)) ? Number(n) : 0)
        }
      } catch {
        if (!cancelled) setPartnersWithActiveEngagements(0)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isDemo, isLoaded])
  
  const loadClientHistory = async () => {
    try {
      const res = await fetch("/api/agency/pool/client-history", { credentials: "same-origin", cache: "no-store" })
      if (!res.ok) return
      const data = await res.json().catch(() => ({}))
      setClientHistory({ options: data?.options || [], byPartnership: data?.byPartnership || {} })
    } catch {
      // A filter that cannot load is a filter that does not render. Never a blocking error.
    }
  }

  /**
   * The removed contacts, read through `?include=removed`, which returns ONLY those rows.
   *
   * A failure here is swallowed on purpose: the archive is a recovery aid, and a pool page
   * that refuses to render because an optional list did not load would be a worse outcome
   * than an archive section that is briefly absent. The section does not render at all when
   * the array is empty, so a failed load and a genuinely empty archive look the same - which
   * is why the failure is logged.
   */
  const loadRemovedPartnerships = async () => {
    try {
      const response = await fetch('/api/partnerships?include=removed', { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) {
        console.error('[agency/pool] GET /api/partnerships?include=removed failed', { status: response.status })
        return
      }
      const data = await response.json().catch(() => ({}))
      setRemovedRows(
        ((data.partnerships || []) as Record<string, unknown>[]).map((p) => ({
          id: p.id as string,
          partnerId: (p.vendor_org as { id?: string } | undefined)?.id || (p.vendor_org_id as string | undefined) || undefined,
          partnerEmail:
            (p.vendor_org as { contact_email?: string } | undefined)?.contact_email || (p.partner_email as string),
          partnerName: (p.vendor_org as { contact_name?: string } | undefined)?.contact_name,
          partnerCompany: (p.vendor_org as { name?: string } | undefined)?.name,
          status: p.status as Partnership["status"],
          partnershipCreatedAt: p.created_at as string,
          invitationSentAt: (p.invitation_sent_at as string | null) ?? null,
          vendorName: (p.vendor_name as string | null) ?? null,
          contactName: (p.contact_name as string | null) ?? null,
          companyName: (p.company_name as string | null) ?? null,
        })) as Partnership[],
      )
    } catch (error) {
      console.error('[agency/pool] GET /api/partnerships?include=removed threw', { error })
    }
  }

  const loadPartnerships = async () => {
    try {
      const response = await fetch('/api/partnerships')
      if (!response.ok) return
      const data = await response.json().catch(() => ({}))
      let loaded: Partnership[] = (data.partnerships || []).map((p: Record<string, unknown>) => ({
        id: p.id as string,
        // Wire key renamed from `partner` to `vendor_org` by Greg's 079 ruling. The three
        // field names moved with it: name is organizations.name, contact_email and
        // contact_name belong to the organization's primary contact.
        partnerId: (p.vendor_org as { id?: string } | undefined)?.id || (p.vendor_org_id as string | undefined) || undefined,
        contactUserId: (p.vendor_org as { contact_user_id?: string | null } | undefined)?.contact_user_id ?? undefined,
        partnerEmail:
          (p.vendor_org as { contact_email?: string } | undefined)?.contact_email || (p.partner_email as string),
        partnerName: (p.vendor_org as { contact_name?: string } | undefined)?.contact_name,
        partnerCompany: (p.vendor_org as { name?: string } | undefined)?.name,
        status: p.status as Partnership["status"],
        partnershipCreatedAt: p.created_at as string,
        acceptedAt: p.accepted_at as string | undefined,
        ndaConfirmedAt: (p.nda_confirmed_at as string | null) ?? null,
        ndaConfirmedBy: (p.nda_confirmed_by as string | null) ?? null,
        msaConfirmedAt: (p.msa_confirmed_at as string | null) ?? null,
        invitationMessage: p.invitation_message as string | undefined,
        partnership_notes: p.partnership_notes,
        invitationSentAt: (p.invitation_sent_at as string | null) ?? null,
        vendorName: (p.vendor_name as string | null) ?? null,
        poolStatus: (p.pool_status as string | null) ?? null,
        domainMatchProfile:
          (p.domain_match_profile as { id: string; company_name: string | null; full_name: string | null } | null) ?? null,
        contactName: (p.contact_name as string | null) ?? null,
        companyName: (p.company_name as string | null) ?? null,
        phone: (p.phone as string | null) ?? null,
        website: (p.website as string | null) ?? null,
      }))

      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (user && loaded.length > 0) {
        // Logo, text and designations are on the contact PERSON's profile. partnerId is the company.
        const contactUserIds = [
          ...new Set(
            loaded
              .map((row) => row.contactUserId)
              .filter((id): id is string => typeof id === "string" && id.length > 0),
          ),
        ]
        const profileById: Record<
          string,
          {
            company_name: string | null
            full_name: string | null
            display_name: string | null
            agency_type: string | null
            bio: string | null
            capabilities: unknown
            company_logo_url: string | null
            business_criteria: unknown
            created_at: string | null
          }
        > = {}
        if (contactUserIds.length > 0) {
          const { data: profs } = await supabase
            .from("profiles")
            .select("id, company_name, full_name, display_name, agency_type, bio, capabilities, company_logo_url, business_criteria, created_at")
            .in("id", contactUserIds)
          for (const pr of profs || []) {
            profileById[pr.id as string] = {
              company_name: pr.company_name as string | null,
              full_name: pr.full_name as string | null,
              display_name: pr.display_name as string | null,
              agency_type: pr.agency_type as string | null,
              bio: pr.bio as string | null,
              capabilities: (pr as { capabilities?: unknown }).capabilities ?? null,
              company_logo_url: (pr as { company_logo_url?: string | null }).company_logo_url ?? null,
              business_criteria: (pr as { business_criteria?: unknown }).business_criteria ?? null,
              created_at: (pr as { created_at?: string | null }).created_at ?? null,
            }
          }
        }
        loaded = loaded.map((row) => {
          const prof = row.contactUserId ? profileById[row.contactUserId] : undefined
          return {
            ...row,
            partnerDisplayName: prof?.display_name ?? null,
            partnerAgencyType: prof?.agency_type ?? null,
            partnerBio: prof?.bio ?? null,
            partnerCapabilities: extractCapabilityValues(prof?.capabilities),
            partnerLogoUrl: prof?.company_logo_url ?? null,
            partnerBusinessCriteria: prof?.business_criteria ?? null,
            partnerJoinedAt: prof?.created_at ?? null,
            partnerName: row.partnerName || prof?.full_name || undefined,
            partnerCompany: row.partnerCompany || prof?.company_name || undefined,
            // msaConfirmedAt already set from API response
          }
        })
      } else {
        loaded = loaded.map((row) => ({ ...row }))
      }
      setPartnerships(loaded)

      // The archive is the other half of this read and is refreshed with it, rather than
      // from the mount effect. Two reasons, and the second is the real one: every caller
      // that reloads the pool (invite, add, import, remove) wants both lists current, and
      // calling it from the effect would reference it above its own declaration, which
      // react-hooks/immutability flags as an error. Not awaited - the pool must never wait
      // on the archive to render.
      void loadRemovedPartnerships()
    } catch (error) {
      console.error('Error loading partnerships:', error)
    }
  }

  /** Emails the invitation to a vendor in the pool, the first time or again. A send stamps
   *  invitation_sent_at, which is what puts the row under Invited. */
  const sendPoolInvitation = async (row: Partnership): Promise<{ ok: true } | { ok: false; error: string }> => {
    try {
      const res = await fetch('/api/agency/pool/resend-invitation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vendorEmail: row.partnerEmail, vendorName: row.vendorName }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) return { ok: false, error: sayError(data?.error, 'The invitation was not sent. Please try again.') }
      await loadPartnerships()
      return { ok: true }
    } catch {
      return { ok: false, error: 'We could not reach Ligament, so nothing was sent. Check your connection and try again.' }
    }
  }

  const handleSendInvitation = async (row: Partnership) => {
    setResendMsg(null)
    setResendingEmail(row.partnerEmail)
    const result = await sendPoolInvitation(row)
    setResendMsg(result.ok ? `Invitation sent to ${row.partnerEmail}.` : result.error)
    setResendingEmail(null)
    setTimeout(() => setResendMsg(null), 8000)
  }

  /** Discovered-section "Remove" action - sets status='removed' instead of deleting, so the
   *  associated rfp_magic_tokens and bid history survive.
   *
   *  THE ROW DISAPPEARS FROM THE POOL. IT IS NOT PROMOTED, AND THE COMMENT THAT SAID SO IS
   *  CORRECTED. The previous comment here claimed Remove moves a Discovered contact INTO
   *  "Active vendors" badged `Vendor (removed)`. It does not, and the reason is one line
   *  above partnershipPoolColumn(): GET /api/partnerships never returns the row.
   *  The agency branch filters `.neq('status', 'removed')` on BOTH of its queries - the
   *  embed at app/api/partnerships/route.ts:95 and the plain fallback at :129 - so a removed
   *  row is gone before any column function sees it. This handler awaits loadPartnerships()
   *  on success, which refetches through exactly that route. That is also what migration
   *  063 said 'removed' was for: "lets an agency hide a Discovered/Invited row from the pool
   *  without deleting the row outright".
   *
   *  partnershipPoolColumn() WOULD route 'removed' to "network" if it were ever asked, and
   *  that is a live trap rather than a live defect - it is masked only by the API filter.
   *  lib/partnership-state.ts closes it.
   *
   *  WHAT REMOVAL DOES NOT DO IS REVOKE ANYTHING. No policy in the schema filters on
   *  partnerships.status, and /api/partner/projects reads the vendor's awarded work with no
   *  status filter at all, so a removed vendor keeps every project, document and onboarding
   *  package they had. See docs/vendor-removal-report.md section 1 for the full list of what
   *  does and does not change. The stat counters are unaffected: activePartnersStat filters
   *  status === 'active', and no removed row is in `partnerships` to be counted. */
  const handleRemovePartnership = async (row: Partnership) => {
    setRemovingId(row.id)
    try {
      const res = await fetch('/api/partnerships', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ partnershipId: row.id, status: 'removed' }),
      })
      if (res.ok) {
        // Refreshes both lists: the row left `partnerships` and joined `removedRows` in the
        // same act, and loadPartnerships() reloads the archive alongside itself.
        await loadPartnerships()
      } else {
        const data = await res.json().catch(() => ({}))
        toast.error(sayError(data?.error, 'Failed to remove contact'))
      }
    } catch (error) {
      console.error('Error removing partnership:', error)
      toast.error(sayError(error, 'Failed to remove the contact'))
    } finally {
      setRemovingId(null)
    }
  }

  /** SUSPEND, TERMINATE OR REINSTATE an established partnership. The route is the authority:
   *  it proves the caller's acting organization owns the row, checks the prior status, and is
   *  idempotent. This only sends the status the act maps to. Nothing here revokes access. */
  const handleRelationshipAct = async () => {
    if (!relationshipTarget) return
    const { row, act } = relationshipTarget
    setRelationshipBusy(true)
    setRelationshipError(null)
    try {
      const res = await fetch('/api/partnerships', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ partnershipId: row.id, status: statusForAct(act) }),
      })
      if (res.ok) {
        await loadPartnerships()
        setRelationshipTarget(null)
      } else {
        const data = await res.json().catch(() => ({}))
        setRelationshipError((data?.error as string) || 'That did not go through. Try again.')
      }
    } catch (error) {
      console.error('Error changing partnership state:', error)
      setRelationshipError('That did not go through. Try again.')
    } finally {
      setRelationshipBusy(false)
    }
  }

  const loadAccessRequests = async () => {
    try {
      const supabase = createClient()
      const { data: { user }, error: authErr } = await supabase.auth.getUser()
      if (authErr) {
        console.error('[agency/pool] loadAccessRequests getUser failed', { message: authErr.message })
        return
      }
      if (!user) return
      
      const { data, error } = await supabase
        // 079-EMBED: this one was BROKEN DIFFERENTLY from the other twelve and is fixed to
        // the same shape. It read `profiles!vendor_org_id` - a COLUMN-name disambiguator
        // where the other twelve carry a CONSTRAINT name, and still targeting `profiles`.
        // The half-rename made it look repaired: the column name is the new one, so the
        // guard sees nothing and a reader sees a modern-looking selector. It was as broken
        // as the rest, because after 079 vendor_org_id's foreign key reaches
        // `organizations` and not `profiles`, whichever way the hint is spelled.
        //
        // THIS SITE HAS THE ONE ROW LEVEL SECURITY PROBLEM IN THE SET. A
        // partner_access_request is a vendor asking to JOIN this agency's pool, so no
        // partnership exists yet, so the caller is not a counterparty of that vendor
        // organization. See the security matrix in docs/079-embed-closure-report.md: this
        // embed returns null unless the vendor is discoverable, and that was already true
        // before 079. It is not made worse here and it is not fixed here either - fixing
        // it means loosening a policy, which is Greg's decision.
        .from('partner_access_requests')
        .select(`
          *,
          vendor_org:organizations!vendor_org_id(${ORG_CONTACT_SELECT})
        `)
        .in('lead_org_id', await resolveCallerOrgIds(user.id, supabase))
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
      
      if (error) {
        console.error('[agency/pool] partner_access_requests select failed', {
          agencyId: user.id,
          message: error.message,
          code: error.code,
        })
      } else if (data) {
        const loaded: AccessRequest[] = data.map((req: any) => {
          const contact = resolveOrgContact(req.vendor_org as OrgEmbed, null)
          if (req.vendor_org_id) {
            logOrgContactGap('agency/pool loadAccessRequests', contact, {
              requestId: req.id,
              vendorOrgId: req.vendor_org_id,
            })
          }
          return {
            id: req.id,
            partnerId: req.vendor_org_id,
            // The company name leads now. It used to be the person's, with the company as
            // the fallback; under the organization model the company is the fact this row
            // is about, and orgDisplayName() guarantees it is never blank.
            //
            // GREG'S RULING, option 3: the visibility rule is NOT widened for this card.
            // A partner_access_requests row is unilateral - the vendor writes it alone -
            // so admitting it to the counterparty set would let any vendor make itself
            // visible to any agency by requesting access. The card falls back instead,
            // and the fallback SAYS WHY so that meeting it in six weeks reads as expected
            // behaviour rather than as a bug. One string, defined once, in
            // lib/org-contact.ts.
            partnerName: orgDisplayName(contact, UNPUBLISHED_VENDOR_LABEL),
            partnerEmail: contact.contactEmail ?? undefined,
            partnerCompany: contact.orgName ?? undefined,
            status: req.status,
            requestMessage: req.request_message,
            createdAt: req.created_at,
          }
        })
        setAccessRequests(loaded)
      }
    } catch (error) {
      console.error('[agency/pool] loadAccessRequests threw', {
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const handleApproveRequest = async (requestId: string) => {
    setProcessingRequest(requestId)
    
    if (isDemo) {
      setAccessRequests(prev => prev.filter(r => r.id !== requestId))
      setProcessingRequest(null)
      return
    }

    try {
      const supabase = createClient()
      const { error } = await supabase
        .from('partner_access_requests')
        .update({ status: 'approved', reviewed_at: new Date().toISOString() })
        .eq('id', requestId)
      
      if (error) {
        console.error('[agency/pool] approve access request update failed', {
          requestId,
          message: error.message,
          code: error.code,
        })
      } else {
        await loadAccessRequests()
      }
    } catch (error) {
      console.error('[agency/pool] handleApproveRequest threw', {
        requestId,
        message: error instanceof Error ? error.message : String(error),
      })
    }
    setProcessingRequest(null)
  }

  const handleDeclineRequest = async (requestId: string) => {
    setProcessingRequest(requestId)
    
    if (isDemo) {
      setAccessRequests(prev => prev.filter(r => r.id !== requestId))
      setProcessingRequest(null)
      return
    }

    try {
      const supabase = createClient()
      const { error } = await supabase
        .from('partner_access_requests')
        .update({ status: 'declined', reviewed_at: new Date().toISOString() })
        .eq('id', requestId)
      
      if (error) {
        console.error('[agency/pool] decline access request update failed', {
          requestId,
          message: error.message,
          code: error.code,
        })
      } else {
        await loadAccessRequests()
      }
    } catch (error) {
      console.error('[agency/pool] handleDeclineRequest threw', {
        requestId,
        message: error instanceof Error ? error.message : String(error),
      })
    }
    setProcessingRequest(null)
  }

  const handleConfirmNdaSigned = async (partnershipId: string) => {
    if (isDemo) {
      return
    }
    setConfirmingNdaFor(partnershipId)
    try {
      const response = await fetch('/api/partnerships', {
        method: 'PATCH',
        credentials: "same-origin",
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ partnershipId, action: 'confirm_nda' }),
      })
      if (response.ok) {
        await loadPartnerships()
      } else {
        const data = await response.json().catch(() => ({}))
        toast.error(sayError(data?.error, 'Failed to confirm NDA'))
      }
    } catch (error) {
      console.error('Error confirming NDA:', error)
      toast.error(sayError(error, 'Failed to mark the NDA as signed'))
    } finally {
      setConfirmingNdaFor(null)
    }
  }

  const handleConfirmMsaSigned = async (partnershipId: string) => {
    if (isDemo) return
    setConfirmingMsaFor(partnershipId)
    try {
      const response = await fetch('/api/partnerships', {
        method: 'PATCH',
        credentials: "same-origin",
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ partnershipId, action: 'confirm_msa' }),
      })
      if (response.ok) {
        await loadPartnerships()
      } else {
        const data = await response.json().catch(() => ({}))
        toast.error(sayError(data?.error, 'The services agreement could not be marked as signed'))
      }
    } catch (error) {
      console.error('Error confirming MSA:', error)
      toast.error(sayError(error, 'Failed to mark the services agreement as signed'))
    } finally {
      setConfirmingMsaFor(null)
    }
  }

  const updatePartners = (newPartners: Partner[]) => {
    setPartners(newPartners)
  }

  const toggleBookmark = (partnerId: string) => {
    if (!checkFeatureAccess()) return
    const updated = partners.map(p =>
      p.id === partnerId ? { ...p, bookmarked: !p.bookmarked } : p
    )
    updatePartners(updated)
    if (selectedPartner?.id === partnerId) {
      setSelectedPartner(prev => prev ? { ...prev, bookmarked: !prev.bookmarked } : null)
    }
  }
  
  // Invite a partner
  const handleInvitePartner = async () => {
    if (!inviteEmail.trim()) return
    
    setIsInviting(true)
    
    if (isDemo) {
      // Demo mode: add to local state
      const newInvitation: PartnerInvitation = {
        id: `demo-inv-${Date.now()}`,
        partnerEmail: inviteEmail,
        status: "pending",
        invitedAt: new Date().toISOString().split('T')[0],
        invitationMessage: inviteMessage || undefined,
      }
      setInvitations(prev => [newInvitation, ...prev])
      setShowInviteModal(false)
      setInviteEmail("")
      setInviteMessage("")
      setIsInviting(false)
      return
    }
    
    // Production: create partnership via API
    try {
      const response = await fetch('/api/partnerships', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          partnerEmail: inviteEmail,
          message: inviteMessage || null,
        }),
      })
      
      const data = await response.json().catch(() => ({}))
      if (response.ok) {
        await loadPartnerships()
        const savedEmail = inviteEmail
        setShowInviteModal(false)
        setInviteEmail("")
        setInviteMessage("")
        // Show success modal
        setSuccessModal(data.email_sent === false ? {
          show: true,
          title: 'Invitation Saved, Unable to Email',
          message: data.message,
          email: savedEmail
        } : {
          show: true,
          title: data.partnerExists ? 'Invitation Sent' : 'Invitation Created',
          message: data.partnerExists
            ? 'Your invitation has been sent. The vendor will receive a notification to accept.'
            : 'The vendor will see this invitation when they sign up with this email address.',
          email: savedEmail
        })
      } else {
        setSuccessModal({
          show: true,
          title: 'Unable to Send Invitation',
          message: sayError(data.error, 'Failed to invite the vendor'),
        })
      }
    } catch (error) {
      console.error('[agency/pool] POST /api/partnerships (invite) threw', {
        message: error instanceof Error ? error.message : String(error),
      })
    }

    setIsInviting(false)
  }
  
  // Active partnerships count
  const activePartnerships = isDemo
    ? invitations.filter(inv => inv.status === 'accepted' || inv.status === 'confirmed').length
    : partnerships.filter(p => p.status === 'active').length

  // State for add/edit partner modal
  const [showAddPartnerModal, setShowAddPartnerModal] = useState(false)
  const [editingPartner, setEditingPartner] = useState<Partial<Partner> | null>(null)
  
  // Sample partner template for production - shows all editable fields
  const samplePartnerTemplate: Partner = {
    id: "sample-1",
    name: "Vendor organization",
    discipline: "Video Production",
    type: "agency",
    location: "New York, NY",
    email: "",
    website: "",
    rate: "$$$",
    experience: "10+ years of experience in video production for sports and entertainment brands.",
    rating: 4.8,
    status: "active",
    joinedDate: "Mar 2026",
    bookmarked: false,
    ndaSigned: false,
    msaApproved: false,
    tags: ["Sports", "Entertainment", "Branded Content"],
    credentials: ["Emmy Award Winner", "DGA Member"],
    pastProjects: [],
    availability: { notes: "" },
    notes: [],
  }
  
  // In production, start with one editable sample partner so users can see all fields
  useEffect(() => {
    if (!isDemo && partners.length === 0 && isLoaded) {
      // Don't auto-add - let the UI show the empty state with add button
    }
  }, [isDemo, partners.length, isLoaded])
  
  const [addPartnerSaving, setAddPartnerSaving] = useState(false)
  const [addPartnerError, setAddPartnerError] = useState<string | null>(null)
  const [expertiseSaveMsg, setExpertiseSaveMsg] = useState<string | null>(null)

  // Add Partner writes to the same ghost-partnerships write path the spreadsheet importer
  // uses (see lib/server/partner-pool-import.ts) - it shows up in the Discovered column,
  // same as an email-scan or spreadsheet import would. Demo mode keeps the old local-state
  // fixture behavior since there's no real per-visitor agency pool to write to there.
  const handleAddPartner = async (data: PoolContactFormData, expertiseSelection: ExpertiseSelection = EMPTY_EXPERTISE_SELECTION) => {
    if (isDemo) {
      const newPartner: Partner = {
        id: `partner-${Date.now()}`,
        name: data.companyName || data.contactName || "New Vendor",
        discipline: "General",
        type: "agency",
        location: "",
        email: data.email,
        website: data.website,
        rate: "$",
        experience: "",
        rating: 0,
        status: "active",
        joinedDate: new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
        bookmarked: false,
        ndaSigned: false,
        msaApproved: false,
        tags: [],
        credentials: [],
        pastProjects: [],
        availability: { notes: "" },
        notes: [],
      }
      setPartners(prev => [...prev, newPartner])
      setShowAddPartnerModal(false)
      setEditingPartner(null)
      return
    }

    setAddPartnerSaving(true)
    setAddPartnerError(null)
    try {
      const res = await fetch('/api/agency/pool/add-partner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: data.email,
          contactName: data.contactName,
          companyName: data.companyName,
          phone: data.phone,
          website: data.website,
          notes: data.notes,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to add vendor')
      // Migration 125: the expertise picked in the modal, saved once the pool row exists. The
      // route does not return the row's id, so it is read back by email through the caller's own
      // session (the importer stores partner_email trimmed and lower-cased). A failure here does
      // not undo the vendor: the modal closes and the page says what did not save.
      const wantsExpertise = expertiseSelection.tagIds.length > 0 || expertiseSelection.newLabels.length > 0
      if (wantsExpertise && expertise.available && expertise.orgId) {
        const supabase = createClient()
        const { data: added } = await supabase
          .from('partnerships')
          .select('id')
          .eq('lead_org_id', expertise.orgId)
          .eq('partner_email', data.email.trim().toLowerCase())
          .neq('status', 'removed')
          .limit(1)
          .maybeSingle()
        const saved = added?.id
          ? await saveVendorExpertise(supabase, expertise.orgId, added.id as string, expertiseSelection, [])
          : { error: 'The new vendor could not be found to save its expertise.' }
        if ('error' in saved) {
          setExpertiseSaveMsg(`Vendor added. Its expertise was not saved: ${saved.error} Use the expertise button on the card to try again.`)
        }
        void reloadExpertise()
      }
      await loadPartnerships()
      setShowAddPartnerModal(false)
      setEditingPartner(null)
      // A former vendor is not simply back: they were invited, and the agency should know it.
      if (json?.reinvited) {
        setSuccessModal({
          show: true,
          title: json.email_sent === false ? 'Invitation Saved, Unable to Email' : 'New Invitation Sent',
          message: json.message,
          email: data.email,
        })
      }
    } catch (err) {
      setAddPartnerError(sayError(err, 'Failed to add vendor'))
    } finally {
      setAddPartnerSaving(false)
    }
  }

  const handleEditPartner = (partner: Partner) => {
    setEditingPartner(partner)
    setShowAddPartnerModal(true)
  }

  // Demo-fixture edit only (see AddEditPartnerModal comment) - real partnerships never
  // populate `partners`, so this path only ever touches local demo state.
  const handleUpdatePartner = (data: PoolContactFormData) => {
    if (!editingPartner?.id) return
    setPartners(prev => prev.map(p =>
      p.id === editingPartner.id
        ? { ...p, name: data.companyName || data.contactName || p.name, email: data.email, website: data.website }
        : p
    ))
    setShowAddPartnerModal(false)
    setEditingPartner(null)
  }

  const allNetworkRows: NetworkRow[] = useMemo(() => {
    if (!isLoaded) return []
    if (isDemo) {
      return invitations
        .filter((inv) => inv.status !== "declined")
        .map((inv) => ({
          mode: "demo" as const,
          inv,
          partner: partners.find((x) => x.email.toLowerCase() === inv.partnerEmail.toLowerCase()),
        }))
    }
    // Column A holds every row whose relationship has moved past the invitation - active,
    // and the paused/ended states that were once active. Membership is decided by `status`
    // via lib/partnership-state.ts, never by partnerId: partnerId only says the contact has
    // claimed a login, and the claim runs automatically on their next page load, which is
    // what used to promote never-accepted invitations into this column.
    return partnerships
      .filter((p) => partnershipPoolColumn(p) === "network")
      .map((p) => ({ mode: "prod" as const, p }))
  }, [isDemo, isLoaded, invitations, partners, partnerships])

  /**
   * M4: the chosen colleague's vendor map, or null when no colleague is chosen.
   *
   * `{}` IS A REAL ANSWER AND MUST NOT COLLAPSE TO NULL. "This colleague is connected to no
   * vendor yet" is the normal state of a new hire and of an organization that has not set a
   * point person on anything; turning it into null would silently switch the filter off and
   * show the whole pool as if it had matched.
   */
  const colleagueVendorEvidence = useMemo(() => {
    if (selectedColleagueId === "All") return null
    return colleagueConnections.byColleague[selectedColleagueId] ?? {}
  }, [selectedColleagueId, colleagueConnections])

  const selectedColleague = useMemo(
    () =>
      selectedColleagueId === "All"
        ? null
        : colleagueConnections.colleagues.find((c) => c.userId === selectedColleagueId) ?? null,
    [selectedColleagueId, colleagueConnections],
  )

  /** How many rows in the Active vendors column are suspended or terminated. They stay in this
   *  column on purpose (a new grouping is an owed ruling, docs/relationship-end-report.md), so
   *  the column says so rather than leaving its header to promise something it does not mean. */
  const inactiveNetworkCount = useMemo(
    () =>
      allNetworkRows.filter(
        (row) => row.mode === "prod" && (row.p.status === "suspended" || row.p.status === "terminated")
      ).length,
    [allNetworkRows]
  )

  const filteredNetworkRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return allNetworkRows.filter((row) => {
      // A3: "worked with client", from award history only. A vendor with no awarded work has no
      // entry at all, so any client filter correctly excludes them - there is no self-reported
      // fallback to fall back to. Demo rows carry no real award history and are excluded for the
      // same reason rather than being given a fabricated one.
      if (selectedClientKey !== "All") {
        if (row.mode !== "prod") return false
        const worked = clientHistory.byPartnership[row.p.id] || []
        if (!worked.includes(selectedClientKey)) return false
      }
      // M4: ONE colleague filter. The evidence for WHY goes in the result, not here - see the
      // "Connected through" lines on each card below. A vendor with no entry under this
      // colleague is excluded. Demo rows carry no real project_leads or partnership_owners
      // history, so an active colleague filter excludes them rather than inventing one.
      if (colleagueVendorEvidence) {
        if (row.mode !== "prod") return false
        if (!colleagueVendorEvidence[row.p.id]) return false
      }
      if (row.mode === "demo") {
        const { inv, partner } = row
        if (q) {
          const hay = [inv.partnerName, inv.partnerEmail, partner?.name, partner?.email]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
          if (!hay.includes(q)) return false
        }
        const at = demoPartnerAgencyTypeLabel(partner)
        if (!agencyTypeMatchesFilter(selectedType, at)) return false
        if (!demoInvitationMatchesStatus(inv, partner, selectedStatus)) return false
        if (!demoInvitationMatchesLegal(partner, selectedLegal)) return false
        if (!disciplineMatches(selectedDiscipline, partner?.discipline ?? null, partner?.tags ?? [])) return false
        // Demo partners carry no real profiles.business_criteria - an empty selection always
        // matches (no filter applied), but any active filter excludes all demo rows rather than
        // erroring on data that doesn't exist for them.
        if (
          !businessCriteriaHoldsMatchesSelection(
            emptyBusinessCriteriaHolds(),
            selectedDesignationFilters,
            selectedInsuranceFilters
          )
        )
          return false
        // Demo rows carry no expertise, so any expertise selection excludes them, as above.
        if (activeExpertiseFilters.length > 0) return false
        return true
      }
      const p = row.p
      if (q) {
        const hay = [p.partnerCompany, p.partnerName, p.partnerDisplayName, p.partnerEmail]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      if (!agencyTypeMatchesFilter(selectedType, p.partnerAgencyType)) return false
      if (!partnershipMatchesStatusFilter(p, selectedStatus)) return false
      if (!partnershipMatchesLegalFilter(p, selectedLegal)) return false
      if (!disciplineMatches(selectedDiscipline, p.partnerAgencyType, p.partnerCapabilities ?? [])) return false
      if (
        !businessCriteriaHoldsMatchesSelection(
          withBusinessCriteriaDefaults(p.partnerBusinessCriteria),
          selectedDesignationFilters,
          selectedInsuranceFilters
        )
      )
        return false
      if (!expertiseMatchesSelection(expertise.byPartnership[p.id], activeExpertiseFilters)) return false
      return true
    })
  }, [
    allNetworkRows,
    selectedClientKey,
    clientHistory,
    colleagueVendorEvidence,
    searchQuery,
    selectedType,
    selectedStatus,
    selectedLegal,
    selectedDiscipline,
    selectedDesignationFilters,
    selectedInsuranceFilters,
    activeExpertiseFilters,
    expertise.byPartnership,
  ])

  const filteredPartners = useMemo(() => {
    if (!isLoaded) return []
    const q = searchQuery.trim().toLowerCase()
    return partners.filter((p) => {
      if (q) {
        const hay = [p.name, p.email, ...(p.tags || [])].filter(Boolean).join(" ").toLowerCase()
        if (!hay.includes(q)) return false
      }
      const typeLabel = demoPartnerAgencyTypeLabel(p)
      if (!agencyTypeMatchesFilter(selectedType, typeLabel)) return false
      if (selectedStatus === "Blacklisted") {
        if (p.status !== "blacklisted") return false
      } else if (selectedStatus !== "All") {
        if (p.status === "blacklisted") return false
        if (selectedStatus === "Active" && p.status !== "active") return false
        if (selectedStatus === "Pending" && p.status !== "pending") return false
        if (selectedStatus === "New" && p.status !== "new") return false
      }
      if (selectedLegal === "NDA Signed" && !p.ndaSigned) return false
      if (selectedLegal === "Services agreement signed" && !p.msaApproved) return false
      if (selectedLegal === "No NDA" && p.ndaSigned) return false
      if (selectedLegal === "No services agreement" && p.msaApproved) return false
      if (!disciplineMatches(selectedDiscipline, p.discipline, p.tags || [])) return false
      if (showBookmarkedOnly && !p.bookmarked) return false
      return true
    })
  }, [
    isLoaded,
    partners,
    searchQuery,
    selectedType,
    selectedStatus,
    selectedLegal,
    selectedDiscipline,
    showBookmarkedOnly,
  ])

  // Invited: still pending, and an invitation email was confirmed sent. A contact who has
  // since claimed a Ligament login stays here until they accept - claiming is not accepting.
  const invitedRows = useMemo(
    () => partnerships.filter((p) => p.partnerEmail && partnershipPoolColumn(p) === "invited"),
    [partnerships],
  )

  // Discovered: still pending, with no confirmed invitation send (email import, spreadsheet
  // import, or a guest bid via a shared magic link).
  const discoveredRows = useMemo(
    () => partnerships.filter((p) => p.partnerEmail && partnershipPoolColumn(p) === "discovered"),
    [partnerships],
  )

  // General search (company name, contact name, or email) - shared with the Active
  // Partners search above, so one search bar filters all three pool columns at once.
  const contactMatchesSearch = (row: Partnership, q: string) => {
    if (!q) return true
    const hay = [row.partnerCompany, row.partnerName, row.vendorName, row.partnerEmail]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
    return hay.includes(q)
  }

  const filteredInvitedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return invitedRows.filter(
      (row) => contactMatchesSearch(row, q) && expertiseMatchesSelection(expertise.byPartnership[row.id], activeExpertiseFilters)
    )
  }, [invitedRows, searchQuery, expertise.byPartnership, activeExpertiseFilters])

  const filteredDiscoveredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return discoveredRows.filter(
      (row) => contactMatchesSearch(row, q) && expertiseMatchesSelection(expertise.byPartnership[row.id], activeExpertiseFilters)
    )
  }, [discoveredRows, searchQuery, expertise.byPartnership, activeExpertiseFilters])

  const dynamicDisciplineFilters = useMemo(() => {
    const seen = new Map<string, string>()
    const add = (raw: string) => {
      const t = raw.trim()
      if (!t) return
      const k = t.toLowerCase()
      if (!seen.has(k)) seen.set(k, t)
    }

    if (isDemo) {
      for (const p of partners) {
        for (const part of splitAgencyTypeValues(p.discipline)) add(part)
        for (const part of extractCapabilityValues(p.tags || [])) add(part)
      }
    } else {
      for (const p of partnerships) {
        for (const part of splitAgencyTypeValues(p.partnerAgencyType)) add(part)
        for (const part of extractCapabilityValues(p.partnerCapabilities || [])) add(part)
      }
    }

    const sorted = [...seen.values()].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" }),
    )
    return ["All", ...sorted]
  }, [isDemo, partners, partnerships])

  // Already-loaded partnerships data, reused so the Discover sheet doesn't need its own
  // duplicate fetch to know who's already an active partner.
  const activePartnerIds = useMemo(
    () =>
      partnerships
        .filter((p) => p.status === "active")
        .map((p) => p.partnerId)
        .filter((id): id is string => Boolean(id)),
    [partnerships]
  )

  // Spreadsheet import's dedup-against-existing-pool step needs every email already in the
  // pool, across all statuses (Active, Invited, Discovered) - not just active partners.
  const existingStatusByEmail = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of partnerships) {
      const email = (p.partnerEmail || "").trim().toLowerCase()
      if (!email) continue
      map.set(email, partnershipStateLabel(p))
    }
    return map
  }, [partnerships])

  const hasNetworkSource = allNetworkRows.length > 0

  if (!isLoaded) {
    return (
      <AgencyLayout>
        <div className="flex items-center justify-center h-64">
          <div className="text-foreground-muted">Loading...</div>
        </div>
      </AgencyLayout>
    )
  }

  /** Migration 125: a pool row's expertise chips and the control that edits them. The same line on
   *  Active, Invited and Discovered cards; a tag belongs to the pool row whatever its column. */
  const renderExpertiseLine = (partnershipId: string, vendorName: string) => {
    if (!expertise.available) return null
    const tagged = (expertise.byPartnership[partnershipId]?.length ?? 0) > 0
    return (
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <ExpertiseChips tagIds={expertise.byPartnership[partnershipId]} tags={expertise.tags} />
        <ExpertiseEditButton
          tagged={tagged}
          vendorName={vendorName}
          onClick={() => setExpertiseEditTarget({ partnershipId, vendorName })}
        />
      </div>
    )
  }

  /**
   * THE TILE AND THE COLUMN A HEADER ARE NOT THE SAME COUNT, AND THEY AGREE ONLY BY ACCIDENT.
   *
   * This tile counts `status === 'active'`. The "Active vendors" column header beneath it
   * counts `filteredNetworkRows`, whose membership is decided by partnershipPoolColumn(),
   * which routes EVERY non-pending non-removed status into "network" - so 'suspended' and
   * 'terminated' land there too and are NOT counted here.
   *
   * They read equal today because nothing in app/ ever writes 'suspended' or 'terminated'
   * from the agency side (see docs/relationship-end-rulings.md, "what the build actually
   * costs"). The first agency-side control that ends a relationship makes these two numbers
   * diverge under the same words, with no change to either expression.
   *
   * NOT FIXED HERE, DELIBERATELY. Choosing what the column is then called is a product
   * decision and it belongs with the ruling that creates the statuses. It is recorded as an
   * owed ruling in docs/pool-counts-and-payments-report.md. What this run did instead is make
   * the divergence visible the moment it happens: the summary line above the columns prints
   * "Active vendors {filtered} of {allNetworkRows.length}", and that denominator counts
   * suspended and terminated rows while this tile does not.
   */
  const activePartnersStat = isDemo
    ? activePartnerships
    : partnerships.filter((p) => p.status === "active").length

  /**
   * "Vendors with active engagements" - DISTINCT PARTNERSHIPS with at least one awarded
   * response on a live project, liveness by projectActiveByEndDate (lib/project-liveness.ts),
   * computed in app/api/agency/utilization/route.ts.
   *
   * UNCHANGED BY GREG'S RULING OF 2026-09-15, OPTION B, AND DELIBERATELY SO. Option B makes an
   * engagement one awarded scope commitment, so a vendor holding two scope items holds two
   * engagements and still counts ONCE here. That is not a contradiction: the label says
   * "Vendors", and a count of vendors is what it is. This tile is the naming discipline the
   * rest of the phrase was measured against - it never claimed to count engagements. No
   * relabel and no recount was made here on 2026-09-15.
   */
  const partnersWithActiveEngagementsStat = isDemo
    ? Math.min(activePartnerships, 2)
    : partnersWithActiveEngagements

  /**
   * Counts blacklisted rows across the WHOLE pool - Active vendors, Invited and Discovered
   * alike - because `partnerships` holds all three and this filter tests only the note flag.
   *
   * The Status: Blacklisted chip does NOT match it. That chip narrows column A only, so a
   * pool whose blacklisted contacts are still pending shows a non-zero tile here and an empty
   * Active vendors column when the chip is on. The tile is right, the chip is right, and the
   * summary line above the columns now says which column the chips act on.
   */
  const blacklistedPartnersStat = isDemo
    ? partners.filter((p) => p.status === "blacklisted").length
    : partnerships.filter((p) => isPartnershipNotesBlacklisted(p.partnership_notes)).length

  return (
    <AgencyLayout>
      <div className="p-4 md:p-8 max-w-7xl">
        {/* The title keeps at least 24rem (basis-96). When that and the buttons do not fit side by
            side, the buttons wrap below it. */}
        <div className="flex flex-wrap items-start justify-between gap-x-6 mb-6">
          <StageHeader
            icon="◈"
            title="Vendor Pool"
            subtitle="Your curated roster of trusted vendors. View credentials, track legal status, add notes, and manage relationships."
            className="flex-1 basis-96"
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() => setEmailImportSheetOpen(true)}
              variant="outline"
              className="border-border text-foreground hover:bg-white/5 flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              Import vendors
            </Button>
            <Button
              onClick={() => {
                setDiscoverSheetOpen(true)
                if (!marketplaceOpened) setMarketplaceOpened(true)
              }}
              variant="outline"
              className="border-border text-foreground hover:bg-white/5 flex items-center gap-2"
            >
              <Compass className="w-4 h-4" />
              Discover new vendors
            </Button>
            <Button
              onClick={() => {
                setEditingPartner(null)
                setShowAddPartnerModal(true)
              }}
              variant="outline"
              className="border-accent text-accent hover:bg-accent/10 flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              Add vendor
            </Button>
            <Button
              onClick={() => setShowInviteModal(true)}
              className="bg-accent text-accent-foreground hover:bg-accent/90 flex items-center gap-2"
            >
              <UserPlus className="w-4 h-4" />
              Invite vendor
            </Button>
          </div>
        </div>

        {/* Stats Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
          <GlassCard className="p-4">
            <div className="w-8 h-8 rounded-lg bg-accent/10 flex items-center justify-center mb-3">
              <Users className="w-4 h-4 text-accent" />
            </div>
            <div className="font-display font-bold text-2xl text-foreground">{activePartnersStat}</div>
            <div className="font-mono text-2xs text-foreground-muted uppercase tracking-wider mt-1">
              Active vendors
            </div>
          </GlassCard>
          <GlassCard className="p-4">
            <div className="w-8 h-8 rounded-lg bg-accent/10 flex items-center justify-center mb-3">
              <Briefcase className="w-4 h-4 text-accent" />
            </div>
            <div className="font-display font-bold text-2xl text-foreground">{partnersWithActiveEngagementsStat}</div>
            <div className="font-mono text-2xs text-foreground-muted uppercase tracking-wider mt-1">
              Vendors with active engagements
            </div>
          </GlassCard>
          <GlassCard className="p-4">
            <div className="w-8 h-8 rounded-lg bg-red-500/10 flex items-center justify-center mb-3">
              <Ban className="w-4 h-4 text-red-400" />
            </div>
            <div className="font-display font-bold text-2xl text-red-400">{blacklistedPartnersStat}</div>
            {/* "Whole pool" is the ONLY thing added here. The expression is untouched.
                This tile counts blacklisted rows across Active vendors, Invited AND
                Discovered, because `partnerships` holds all three and the filter tests only
                the note flag. The Status: Blacklisted chip below narrows Active vendors ONLY,
                so a pool whose blacklisted contacts are all still pending reads a non-zero
                tile here and an empty Active vendors column with the chip on. Both numbers
                were already right; nothing on screen said they had different scopes. */}
            <div className="font-mono text-2xs text-red-400 uppercase tracking-wider mt-1">Blacklisted (whole pool)</div>
          </GlassCard>
        </div>

        {/* Filters */}
        <GlassCard className="mb-6">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex-1 min-w-[200px]">
              <Input aria-label="Search by company, contact, or email"
                placeholder="Search by company, contact, or email..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="font-mono text-2xs text-foreground-muted">Type:</span>
              <div className="flex gap-1">
                {types.map((type) => (
                  <button
                    key={type}
                    onClick={() => setSelectedType(type)}
                    className={cn(
                      "font-mono text-2xs px-3 py-1.5 rounded-full border transition-colors",
                      selectedType === type
                        ? "border-accent bg-accent/10 text-accent"
                        : "border-border text-foreground/90 hover:border-white/30"
                    )}
                  >
                    {type}
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={() => setShowBookmarkedOnly(!showBookmarkedOnly)}
              className={cn(
                "font-mono text-2xs px-3 py-1.5 rounded-full border transition-colors flex items-center gap-1.5",
                showBookmarkedOnly
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-border text-foreground/90 hover:border-white/30"
              )}
            >
              <Star className="w-3 h-3" /> Bookmarked
            </button>
          </div>

          {/* Status Filter */}
          <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-border">
            <span className="font-mono text-2xs text-foreground-muted mr-2">Status:</span>
            {statusFilters.map((filter) => (
              <button
                key={filter}
                onClick={() => setSelectedStatus(filter)}
                className={cn(
                  "font-mono text-2xs px-2 py-1 rounded border transition-colors flex items-center gap-1",
                  selectedStatus === filter
                    ? filter === "Blacklisted" ? "border-red-500 bg-red-500/10 text-red-400" : "border-accent bg-accent/10 text-accent"
                    : "border-border text-foreground/90 hover:border-white/30"
                )}
              >
                {filter === "Blacklisted" && <Ban className="w-3 h-3" />}
                {filter}
              </button>
            ))}
          </div>

          {/* Legal Status Filter */}
          <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-border">
            <span className="font-mono text-2xs text-foreground-muted mr-2">Legal Status:</span>
            {legalFilters.map((filter) => (
              <button
                key={filter}
                onClick={() => setSelectedLegal(filter)}
                className={cn(
                  "font-mono text-2xs px-2 py-1 rounded border transition-colors flex items-center gap-1",
                  selectedLegal === filter
                    ? "border-accent bg-accent/10 text-accent"
                    : "border-border text-foreground/90 hover:border-white/30"
                )}
              >
                {(filter === "NDA Signed" || filter === "Services agreement signed") && <Shield className="w-3 h-3" />}
                {filter}
              </button>
            ))}
          </div>

          {/* Discipline Filter */}
          <div className="flex flex-wrap gap-2 mt-4 pt-4 border-t border-border">
            <span className="font-mono text-2xs text-foreground-muted mr-2">Discipline:</span>
            {dynamicDisciplineFilters.map((discipline) => (
              <button
                key={discipline}
                onClick={() => setSelectedDiscipline(discipline)}
                className={cn(
                  "font-mono text-2xs px-2 py-1 rounded border transition-colors",
                  selectedDiscipline === discipline
                    ? "border-accent bg-accent/10 text-accent"
                    : "border-border text-foreground/90 hover:border-white/30"
                )}
              >
                {discipline}
              </button>
            ))}
          </div>

          {/* Business Criteria Filter */}
          <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-border">
            <span className="font-mono text-2xs text-foreground-muted mr-2">Designations:</span>
            {DESIGNATION_KEYS.map((key) => (
              <div key={key} className="inline-flex items-center gap-1">
                <button
                  onClick={() => toggleDesignationFilter(key)}
                  className={cn(
                    "font-mono text-2xs px-2 py-1 rounded border transition-colors",
                    selectedDesignationFilters.includes(key)
                      ? "border-accent bg-accent/10 text-accent"
                      : "border-border text-foreground/90 hover:border-white/30"
                  )}
                >
                  {DESIGNATION_LABELS[key]}
                </button>
                <HelpTerm term={key} theme="dark" className="text-2xs text-foreground-muted/60">
                  ?
                </HelpTerm>
              </div>
            ))}
          </div>

          {/* Expertise (migration 125). Directly after Designations, same chip markup: a vendor
              must carry every selected term. Unlike the rows around it, it narrows all three columns.
              Terms are your team's own words, added from Add vendor, a card or a vendor profile.
              With no terms yet the row says where to add one; before 125 is applied it never
              renders. */}
          {expertise.available && (
            <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-border">
              <span className="font-mono text-2xs text-foreground-muted mr-2">Expertise:</span>
              {expertise.tags.length === 0 && (
                <span className="font-mono text-2xs text-foreground/90">
                  No expertise yet. Add one from any vendor card below, or from a vendor profile.
                </span>
              )}
              {expertise.tags.map((t: ExpertiseTag) => (
                <button
                  key={t.id}
                  onClick={() => toggleExpertiseFilter(t.id)}
                  className={cn(
                    "font-mono text-2xs px-2 py-1 rounded border transition-colors",
                    activeExpertiseFilters.includes(t.id)
                      ? "border-accent bg-accent/10 text-accent"
                      : "border-border text-foreground/90 hover:border-white/30"
                  )}
                >
                  {t.label}
                </button>
              ))}
              {expertise.isAdmin && expertise.tags.length > 0 && (
                <button
                  onClick={() => setExpertiseManageOpen(true)}
                  className="font-mono text-2xs text-foreground-muted hover:text-accent underline-offset-2 hover:underline ml-1"
                >
                  Rename, merge or delete
                </button>
              )}
              <span className="font-mono text-2xs text-foreground-muted/70 ml-1">
                Private to your organization
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-border">
            <span className="font-mono text-2xs text-foreground-muted mr-2">Insurance:</span>
            {INSURANCE_KEYS.map((key) => (
              <div key={key} className="inline-flex items-center gap-1">
                <button
                  onClick={() => toggleInsuranceFilter(key)}
                  className={cn(
                    "font-mono text-2xs px-2 py-1 rounded border transition-colors",
                    selectedInsuranceFilters.includes(key)
                      ? "border-accent bg-accent/10 text-accent"
                      : "border-border text-foreground/90 hover:border-white/30"
                  )}
                >
                  {INSURANCE_LABELS[key]}
                </button>
                <HelpTerm term={key} theme="dark" className="text-2xs text-foreground-muted/60">
                  ?
                </HelpTerm>
              </div>
            ))}
          </div>

          {/* A3: "Worked with client". Sixth row, after Insurance, identical chip markup to the
              five above it. The only filter here derived from history rather than from what a
              vendor declares about itself, which the label says out loud. Renders only when
              there is real award history to filter by - an agency with none sees nothing rather
              than an empty control. */}
          {clientHistory.options.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-border">
              <span className="font-mono text-2xs text-foreground-muted mr-2">Worked with client:</span>
              <button
                onClick={() => setSelectedClientKey("All")}
                className={cn(
                  "font-mono text-2xs px-2 py-1 rounded border transition-colors",
                  selectedClientKey === "All"
                    ? "border-accent bg-accent/10 text-accent"
                    : "border-border text-foreground/90 hover:border-white/30"
                )}
              >
                All
              </button>
              {clientHistory.options.map((option) => (
                <button
                  key={option.key}
                  onClick={() => setSelectedClientKey(option.key)}
                  className={cn(
                    "font-mono text-2xs px-2 py-1 rounded border transition-colors",
                    selectedClientKey === option.key
                      ? "border-accent bg-accent/10 text-accent"
                      : "border-border text-foreground/90 hover:border-white/30"
                  )}
                >
                  {option.label} ({option.vendorCount})
                </button>
              ))}
              <span className="font-mono text-2xs text-foreground-muted/70 ml-1">
                From awarded work only
              </span>
            </div>
          )}

          {/* M4: "Connected to colleague". EIGHTH row, identical chip markup to the seven above
              it. ONE row, not three: leading a project, contributing to it and owning the
              relationship are different EVIDENCE for the same question and they nest, so the
              distinction lives on each result card instead - see "Connected through" below.

              Renders only when there is more than one person on the team, or when the one
              person has at least one connected vendor. A solo agency with no award history
              would otherwise get an eighth control whose only chip is themselves and whose
              only answer is nothing. */}
          {(colleagueConnections.colleagues.length > 1 ||
            colleagueConnections.colleagues.some((c) => c.vendorCount > 0)) && (
            <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-border">
              <span className="font-mono text-2xs text-foreground-muted mr-2">Connected to colleague:</span>
              <button
                onClick={() => setSelectedColleagueId("All")}
                className={cn(
                  "font-mono text-2xs px-2 py-1 rounded border transition-colors",
                  selectedColleagueId === "All"
                    ? "border-accent bg-accent/10 text-accent"
                    : "border-border text-foreground/90 hover:border-white/30"
                )}
              >
                All
              </button>
              {colleagueConnections.colleagues.map((c) => (
                <button
                  key={c.userId}
                  onClick={() => setSelectedColleagueId(c.userId)}
                  className={cn(
                    "font-mono text-2xs px-2 py-1 rounded border transition-colors",
                    selectedColleagueId === c.userId
                      ? "border-accent bg-accent/10 text-accent"
                      : "border-border text-foreground/90 hover:border-white/30"
                  )}
                >
                  {c.name}
                  {c.isYou ? " (you)" : ""} ({c.vendorCount})
                </button>
              ))}
              <span className="font-mono text-2xs text-foreground-muted/70 ml-1">
                Point person, contributor, or relationship owner
              </span>
            </div>
          )}
        </GlassCard>

        {(allNetworkRows.length > 0 || partners.length > 0 || invitedRows.length > 0 || discoveredRows.length > 0) && (
          <div className="mb-6 space-y-1">
            {/*
              WHAT THIS LINE COUNTS, AND WHY IT NAMES EACH COLUMN.

              It used to read "Showing N results" above a THREE column layout while counting
              ONE of them. On 2026-09-14 the live page read "Showing 5 results - 5 in network
              (of 5)" with 32 rows underneath it: 5 in Active vendors, 16 in Invited, 11 in
              Discovered. Every number was arithmetically right for what it counted. The page
              simply never said what that was, so the only reading available to a producer was
              that 27 rows had gone missing.

              NO ARITHMETIC CHANGED HERE. Each number below is the same expression that was
              already rendering; what is new is that each one now carries the name of the
              column it counts, and the two columns that were never summarised at all now are.

              The pair is "shown of total" per column, so a narrowed column shows its own
              denominator rather than borrowing the page's.
            */}
            <p className="font-mono text-2xs text-foreground-muted">
              Active vendors {filteredNetworkRows.length} of {allNetworkRows.length}
              {" · "}Invited {filteredInvitedRows.length} of {invitedRows.length}
              {" · "}Not invited yet {filteredDiscoveredRows.length} of {discoveredRows.length}
              {/*
                Demo only. `partners` is emptied on the production branch of the load effect
                (setPartners([]) above), so this clause never renders against real data and
                `filteredPartners` is always 0 there. It is kept because the demo site is the
                only place the discovery list exists.
              */}
              {partners.length > 0 && (
                <span>
                  {" · "}Discovery {filteredPartners.length} of {partners.length}
                </span>
              )}
            </p>
            {/*
              THE SCOPE OF THE CONTROLS, SAID OUT LOUD.

              Of the filter rows above this line, only Expertise narrows all three columns. Every
              other one narrows Active vendors ONLY: filteredInvitedRows and
              filteredDiscoveredRows read the search box and the Expertise selection and
              nothing else. Choosing Status: Blacklisted empties
              Active vendors down to the blacklisted subset and leaves Invited and Discovered
              exactly as they were, which reads as a broken filter unless the page says which
              column it acts on.

              Same house pattern as the "From awarded work only" and "Point person,
              contributor, or relationship owner" hints on the chip rows above.
            */}
            <p className="font-mono text-2xs text-foreground-muted/70">
              {expertise.available && expertise.tags.length > 0
                ? "Search and Expertise narrow all three columns. The other filters narrow Active vendors."
                : "Filters narrow Active vendors. Search narrows all three columns."}
            </p>
          </div>
        )}

        {resendMsg && <p className="text-xs text-accent mb-4">{resendMsg}</p>}
        {expertiseSaveMsg && (
          <p className="text-xs text-amber-300 mb-4">
            {expertiseSaveMsg}{" "}
            <button type="button" onClick={() => setExpertiseSaveMsg(null)} className="underline">
              Dismiss
            </button>
          </p>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
          {/* Column A - Active Partners. Filter chips (Status/Legal/Discipline/Designations/
              Insurance) above apply to this column only. Expertise and the search bar apply to
              all three columns. */}
          <div className="rounded-xl border border-border bg-card p-5 flex flex-col">
            <div className="flex items-center justify-between mb-1">
              <h2 className="font-display font-bold text-sm text-foreground">Active vendors</h2>
              <span className="font-mono text-2xs text-foreground-muted">{filteredNetworkRows.length}</span>
            </div>
            <p className="text-xs text-foreground-muted mb-4">
              {inactiveNetworkCount > 0
                ? `Vendors you can send RFPs to and collaborate with directly. ${inactiveNetworkCount} ${inactiveNetworkCount === 1 ? "vendor here is" : "vendors here are"} suspended or terminated, tagged below, and cannot be sent RFPs from your pool.`
                : "Vendors you can send RFPs to and collaborate with directly."}
            </p>
            <div className="space-y-2 md:overflow-y-auto md:max-h-[600px] md:pr-1">
              {filteredNetworkRows.length === 0 ? (
                  /* Which sentence is true depends on whether anything is narrowing the list.
                     Six controls can, so the predicate is named rather than inlined - see
                     lib/agency-empty-copy.ts for why. */
                  <p className="text-sm text-foreground-muted">
                    {selectedColleague
                      ? poolColleagueEmpty(
                          selectedColleague.name,
                          selectedColleague.isYou,
                          selectedColleague.vendorCount
                        )
                      : anyFilterActive(
                            searchQuery,
                            selectedClientKey,
                            selectedType,
                            selectedStatus,
                            selectedLegal,
                            selectedDiscipline,
                            activeExpertiseFilters.join(",")
                          )
                        ? POOL_NETWORK_EMPTY.filtered
                        : POOL_NETWORK_EMPTY.empty}
                  </p>
                ) : (
                    filteredNetworkRows.map((row) => {
                  if (row.mode === "demo") {
                    const { inv, partner } = row
                    const bl = partner?.status === "blacklisted"
                    const pending = inv.status === "pending"
                    const eff = demoInvitationEffectiveStatus(inv, partner)
                    const showActiveUi = eff === "Active" || eff === "New"
                    const title = inv.partnerName || inv.partnerEmail
                    const subLine = pending
                      ? `Invited ${new Date(inv.invitedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
                      : `Active since ${new Date(inv.acceptedAt || inv.invitedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
                    return (
                      <div
                        key={inv.id}
                        className={cn(
                          "flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white/5 p-3",
                          bl
                            ? "border-red-500/30"
                            : pending
                              ? "border-amber-500/25"
                              : showActiveUi
                                ? "border-success/25"
                                : "border-border",
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={cn(
                              "w-8 h-8 rounded-full flex items-center justify-center shrink-0",
                              bl
                                ? "bg-red-500/20"
                                : pending
                                  ? "bg-amber-500/20"
                                  : showActiveUi
                                    ? "bg-success/20"
                                    : "bg-white/10",
                            )}
                          >
                            <Building2
                              className={cn(
                                "w-4 h-4",
                                bl ? "text-red-400" : pending ? "text-amber-400" : showActiveUi ? "text-success" : "text-foreground-muted",
                              )}
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="font-medium text-foreground truncate">{title}</div>
                            <div className="font-mono text-2xs text-foreground-muted">{subLine}</div>
                            {partner && (
                              <div className="font-mono text-2xs mt-1 text-foreground-muted">
                                {partner.ndaSigned ? (
                                  <span className="text-success">NDA on file</span>
                                ) : (
                                  <span className="text-amber-300">NDA pending</span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={cn(
                              "font-mono text-2xs px-2 py-1 rounded-full",
                              bl
                                ? "bg-red-500/10 text-red-400"
                                : pending
                                  ? "bg-amber-500/10 text-amber-400"
                                  : eff === "New"
                                    ? "bg-accent/10 text-accent"
                                    : "bg-success/10 text-success",
                            )}
                          >
                            {eff}
                          </span>
                        </div>
                      </div>
                    )
                  }
                  const p = row.p
                  const bl = isPartnershipNotesBlacklisted(p.partnership_notes)
                  // A pending row cannot reach this column any more - partnershipPoolColumn()
                  // sends it to Invited or Discovered - but the flag is kept so the amber
                  // treatment below stays correct if that ever changes.
                  const pending = p.status === "pending"
                  const isActive = p.status === "active" && !bl
                  const isNew = partnershipIsNew(p)
                  const title = p.partnerCompany || p.partnerName || p.partnerEmail
                  // Only two dates are real here: when they accepted, and when the contact
                  // entered the pool. Nothing invents an "active since" out of an invitation.
                  // A suspended or terminated row must not read "Active since": it is not active, and
                  // that sentence was the card's only statement of state besides the pill.
                  const acceptedLabel = p.acceptedAt
                    ? new Date(p.acceptedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
                    : null
                  const subLine = p.status === "suspended"
                    ? `Suspended${acceptedLabel ? `. Partnered since ${acceptedLabel}` : ""}`
                    : p.status === "terminated"
                      ? `Terminated${acceptedLabel ? `. Partnered since ${acceptedLabel}` : ""}`
                      : acceptedLabel
                        ? `Active since ${acceptedLabel}`
                        : `Added ${new Date(p.partnershipCreatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
                  const badgeLabel = bl
                    ? "Blacklisted"
                    : pending
                      ? "Pending"
                      : p.status === "suspended"
                        ? "Suspended"
                        : p.status === "terminated"
                          ? "Terminated"
                          : isNew
                            ? "New"
                            : "Active"
                  return (
                    <div
                      key={p.id}
                      className={cn(
                        "flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white/5 p-3",
                        bl
                          ? "border-red-500/30"
                          : pending
                            ? "border-amber-500/25"
                            : isActive
                              ? "border-success/25"
                              : p.status === "suspended"
                                ? "border-amber-500/25"
                                : p.status === "terminated"
                                  ? "border-red-500/25"
                                  : "border-border",
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={cn(
                            "w-8 h-8 rounded-full flex items-center justify-center shrink-0 overflow-hidden",
                            !p.partnerLogoUrl
                              ? bl
                                ? "bg-red-500/20"
                                : pending
                                  ? "bg-amber-500/20"
                                  : isActive
                                    ? "bg-success/20"
                                    : "bg-white/10"
                              : "bg-white/10",
                          )}
                        >
                          {p.partnerLogoUrl ? (
                            <img src={p.partnerLogoUrl} alt={p.partnerCompany || p.partnerName || "Vendor"} className="w-full h-full object-cover" />
                          ) : (
                            <Building2
                              className={cn(
                                "w-4 h-4",
                                bl ? "text-red-400" : pending ? "text-amber-400" : isActive ? "text-success" : "text-foreground-muted",
                              )}
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-medium text-foreground truncate">{title}</div>
                          <div className="font-mono text-2xs text-foreground-muted">{subLine}</div>
                          <div className="font-mono text-2xs mt-1">
                            {p.ndaConfirmedAt ? (
                              <span className="text-success">
                                NDA signed{" "}
                                {new Date(p.ndaConfirmedAt).toLocaleDateString("en-US", {
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric",
                                })}
                              </span>
                            ) : (
                              <span className="text-amber-300">NDA pending</span>
                            )}
                            {p.msaConfirmedAt ? (
                              <span className="text-success ml-2">Services agreement signed</span>
                            ) : (
                              <span className="text-foreground-muted ml-2">Services agreement open</span>
                            )}
                          </div>
                          {/* M4: WHY THIS COLLEAGUE IS CONNECTED TO THIS VENDOR.
                              The evidence lives here, in the RESULT, rather than in the filter
                              block, because "led it", "contributed to it" and "owns the
                              relationship" are nested answers to one question, and a reader can
                              only judge them against a named vendor. A vendor may have several
                              reasons and every one of them is shown.

                              OWNING AND WORKING READ DIFFERENTLY ON PURPOSE. "Owns the vendor
                              relationship" shares no wording with "Point person on X" or
                              "Contributor on X" - somebody can own a relationship having led
                              nothing in a year, and blurring the two would let an ownership tag
                              be read as delivery experience.

                              A CLOSED LEAD ROW IS SHOWN, AND MARKED. It carries "until <date>"
                              from describeColleagueEvidence() and renders muted here. Chris DID
                              work with that vendor; the history table exists to remember it. It
                              is neither dropped nor dressed up as current. */}
                          {colleagueVendorEvidence && selectedColleague && (
                            <div className="mt-1.5 border-l-2 border-accent/40 pl-2">
                              <div className="font-mono text-2xs text-foreground-muted">
                                Connected through {selectedColleague.isYou ? "you" : selectedColleague.name}
                              </div>
                              {sortColleagueEvidence(colleagueVendorEvidence[p.id] ?? []).map((ev, i) => (
                                <div
                                  key={`${ev.kind}-${ev.kind === "owner" ? "owner" : ev.projectId}-${i}`}
                                  className={cn(
                                    "font-mono text-2xs",
                                    evidenceIsCurrent(ev) ? "text-foreground/90" : "text-foreground-muted/70",
                                  )}
                                >
                                  {describeColleagueEvidence(ev)}
                                </div>
                              ))}
                            </div>
                          )}
                          {renderExpertiseLine(p.id, title)}
                        </div>
                      </div>
                      {/* ITEM 2. Was `flex items-center gap-2 shrink-0`. This card lives in a
                          md:grid-cols-3 column, so it is roughly a third of the content width,
                          and this group carries View profile plus the CONFIRM group plus the
                          status pill - well over 400px that shrink-0 forbade from shrinking OR
                          wrapping. The parent list is md:overflow-y-auto, and per CSS a
                          non-visible overflow on one axis forces the other axis to compute as
                          auto, so the excess produced a horizontal scrollbar inside the card
                          rather than simply spilling. Allowing the group to wrap removes the
                          overflow at source; ml-auto keeps it right-aligned on its own line. */}
                      <div className="flex flex-wrap items-center justify-end gap-2 min-w-0 ml-auto">
                        {p.partnerId && !bl && (
                          <Link
                            href={`/agency/pool/${encodeURIComponent(p.partnerId)}`}
                            className="inline-flex items-center gap-1 font-mono text-2xs text-accent hover:underline px-2 py-1 rounded-md border border-accent/30 hover:bg-accent/10"
                          >
                            View profile
                            <ChevronRight className="w-3 h-3" />
                          </Link>
                        )}
                        {/* Q4. These two are not duplicates - they are the NDA control and the
                            MSA control, and an Active vendor with neither document confirmed
                            correctly gets both. They READ as duplicates because they were two
                            same-size, same-variant outline pills whose labels differed only by
                            a three-letter acronym buried mid-string ("Confirm NDA Signed" /
                            "Confirm MSA Signed"), sitting in a flex-wrap row that stacks them
                            directly on top of each other at narrow widths.

                            Fixed by making them read as two members of one document group
                            rather than two competing actions: a shared bordered group with the
                            acronym leading each label, so the differing word is the first thing
                            read rather than the middle one, at roughly half the previous width.
                            The labels are whole words now, so the group wraps where the card is
                            narrow; it used to run off the left edge of the card. */}
                        {isActive && !bl && (!p.ndaConfirmedAt || !p.msaConfirmedAt) && (
                          <div className="flex flex-wrap items-center gap-1 rounded-md border border-border/60 p-0.5">
                            <span className="font-mono text-2xs uppercase tracking-wider text-foreground-muted px-1.5">
                              Confirm
                            </span>
                            {!p.ndaConfirmedAt && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={confirmingNdaFor === p.id}
                                onClick={() => handleConfirmNdaSigned(p.id)}
                                aria-label={`Confirm the NDA has been signed by ${title}`}
                                className="h-6 px-2 border-success/40 text-success hover:bg-success/10"
                              >
                                {confirmingNdaFor === p.id ? "Saving..." : "NDA signed"}
                              </Button>
                            )}
                            {!p.msaConfirmedAt && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={confirmingMsaFor === p.id}
                                onClick={() => handleConfirmMsaSigned(p.id)}
                                aria-label={`Confirm the services agreement has been signed by ${title}`}
                                /* ITEM 7b. Was border-sky-500/40 text-sky-300, a literal with no
                                   token behind it. The design language sanctions success,
                                   warning, destructive and accent; there is no blue token. This
                                   is a secondary neutral action, so it takes the ruled secondary
                                   treatment - outlined, neutral fill. It also raises contrast
                                   against the success-green NDA control beside it, which is the
                                   confusion 7a reports. */
                                className="h-6 px-2 border-border text-foreground [@media(hover:hover)]:hover:bg-white/10"
                              >
                                {confirmingMsaFor === p.id ? "Saving..." : "Services agreement signed"}
                              </Button>
                            )}
                          </div>
                        )}
                        {/* Relationship acts. Suspend = pause, Terminate = ending, Reinstate = back to
                            active. Offered by status: an active row can be paused or ended, a
                            suspended row can be reinstated or ended, a terminated row can be
                            reinstated only if it was ever accepted (a vendor's declined invitation
                            also reads 'terminated' and is not a relationship to reinstate; the
                            route enforces the same rule and is the authority). */}
                        {p.status === "active" && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => { setRelationshipError(null); setRelationshipTarget({ row: p, act: "suspend" }) }}
                              aria-label={`Suspend your partnership with ${title}`}
                              className="h-6 px-2"
                            >
                              Suspend
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive-outline"
                              onClick={() => { setRelationshipError(null); setRelationshipTarget({ row: p, act: "terminate" }) }}
                              aria-label={`Terminate your partnership with ${title}`}
                              className="h-6 px-2"
                            >
                              Terminate
                            </Button>
                          </>
                        )}
                        {p.status === "suspended" && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => { setRelationshipError(null); setRelationshipTarget({ row: p, act: "reinstate" }) }}
                              aria-label={`Reinstate your partnership with ${title}`}
                              className="h-6 px-2"
                            >
                              Reinstate
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive-outline"
                              onClick={() => { setRelationshipError(null); setRelationshipTarget({ row: p, act: "terminate" }) }}
                              aria-label={`Terminate your partnership with ${title}`}
                              className="h-6 px-2"
                            >
                              Terminate
                            </Button>
                          </>
                        )}
                        {p.status === "terminated" && p.acceptedAt && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => { setRelationshipError(null); setRelationshipTarget({ row: p, act: "reinstate" }) }}
                            aria-label={`Reinstate your partnership with ${title}`}
                            className="h-6 px-2"
                          >
                            Reinstate
                          </Button>
                        )}
                        <span
                          className={cn(
                            "font-mono text-2xs px-2 py-1 rounded-full whitespace-nowrap shrink-0",
                            bl
                              ? "bg-red-500/10 text-red-400"
                              : pending
                                ? "bg-amber-500/10 text-amber-400"
                                : isNew
                                  ? "bg-accent/10 text-accent"
                                  : p.status === "active"
                                    ? "bg-success/10 text-success"
                                    : p.status === "suspended"
                                      ? "bg-amber-500/10 text-amber-400"
                                      : p.status === "terminated"
                                        ? "bg-red-500/10 text-red-400"
                                        : "bg-white/10 text-foreground-muted",
                          )}
                        >
                          {badgeLabel}
                        </span>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>

          {/* Column B - Invited */}
          <div className="rounded-xl border border-border bg-card p-5 flex flex-col">
              <div className="flex items-center justify-between mb-1">
                <h2 className="font-display font-bold text-sm text-foreground">Invited</h2>
                <span className="font-mono text-2xs text-foreground-muted">{filteredInvitedRows.length}</span>
              </div>
              <p className="text-xs text-foreground-muted mb-4">
                Contacts who have been sent an invitation to join your vendor network.
              </p>
              <div className="space-y-2 md:overflow-y-auto md:max-h-[600px] md:pr-1">
              {filteredInvitedRows.length === 0 ? (
                /* This list narrows on the search box and the Expertise selection only, so those
                   two are the whole predicate here. */
                <p className="text-sm text-foreground-muted">
                  {activeExpertiseFilters.length > 0
                    ? POOL_INVITED_EMPTY.filteredByExpertise
                    : anyFilterActive(searchQuery)
                      ? POOL_INVITED_EMPTY.filtered
                      : POOL_INVITED_EMPTY.empty}
                </p>
              ) : (
                  filteredInvitedRows.map((row) => (
                    <div
                      key={row.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-white/[0.03] p-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-display font-bold text-sm text-foreground truncate">
                            {/* A contact who has claimed a login stays in Invited until they
                                accept, so this column now sees rows that DO have a profile
                                behind them. Prefer that name over the bare email. */}
                            {row.partnerCompany || row.partnerName || row.vendorName || row.partnerEmail}
                          </span>
                          <span className="font-mono text-2xs uppercase tracking-wider px-2 py-0.5 rounded-full border border-amber-400/40 bg-amber-400/10 text-amber-300">
                            Invited
                          </span>
                          {row.poolStatus === "domain_match_flagged" && (
                            <span
                              className="font-mono text-2xs uppercase tracking-wider px-2 py-0.5 rounded-full border border-amber-400/40 bg-amber-400/10 text-amber-300"
                              title={
                                row.domainMatchProfile
                                  ? `Shares an email domain with an existing profile: ${
                                      row.domainMatchProfile.company_name || row.domainMatchProfile.full_name || "an existing profile"
                                    }. Review before treating as a new vendor.`
                                  : "Shares an email domain with an existing profile. Review before treating as a new vendor."
                              }
                            >
                              Domain Match - Review
                            </span>
                          )}
                          {row.poolStatus === "already_on_ligament" && (
                            <span
                              className="font-mono text-2xs uppercase tracking-wider px-2 py-0.5 rounded-full border border-border bg-white/5 text-foreground-muted"
                              title="This contact's email already matches a Ligament account."
                            >
                              Already on Ligament
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-2xs text-foreground-muted mt-1 truncate">
                          {row.partnerEmail}
                        </div>
                        <InvitationSendLine state={sendStateFrom(row.invitationSentAt)} send={() => sendPoolInvitation(row)} />
                        {renderExpertiseLine(row.id, row.partnerCompany || row.partnerName || row.vendorName || row.partnerEmail)}
                      </div>
                      {/* A claimed contact now stays in this column until they accept, so the
                          profile they DO have needs a way in. The tier the page shows is decided
                          server-side by /api/agency/pool/[partnerId]. */}
                      {row.partnerId && (
                        <Link
                          href={`/agency/pool/${encodeURIComponent(row.partnerId)}`}
                          className="inline-flex items-center gap-1 font-mono text-2xs text-accent hover:underline px-2 py-1 rounded-md border border-accent/30 hover:bg-accent/10 shrink-0"
                        >
                          View profile
                          <ChevronRight className="w-3 h-3" />
                        </Link>
                      )}
                    </div>
                  ))
              )}
              </div>
          </div>

          {/* Column C - Discovered */}
          <div className="rounded-xl border border-border bg-card p-5 flex flex-col">
              <div className="flex items-center justify-between mb-1">
                <h2 className="font-display font-bold text-sm text-foreground">Not invited yet</h2>
                <span className="font-mono text-2xs text-foreground-muted">{filteredDiscoveredRows.length}</span>
              </div>
              <p className="text-xs text-foreground-muted mb-4">
                Contacts added to your pool who have not been invited to join your network yet.
              </p>
              <div className="space-y-2 md:overflow-y-auto md:max-h-[600px] md:pr-1">
              {filteredDiscoveredRows.length === 0 ? (
                /* Same as Invited: the search box and the Expertise selection only. */
                <p className="text-sm text-foreground-muted">
                  {activeExpertiseFilters.length > 0
                    ? POOL_DISCOVERED_EMPTY.filteredByExpertise
                    : anyFilterActive(searchQuery)
                      ? POOL_DISCOVERED_EMPTY.filtered
                      : POOL_DISCOVERED_EMPTY.empty}
                </p>
              ) : (
                  filteredDiscoveredRows.map((row) => (
                    <div
                      key={row.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-white/[0.03] p-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-display font-bold text-sm text-foreground truncate">
                            {row.partnerCompany || row.partnerName || row.companyName || row.contactName || row.vendorName || row.partnerEmail}
                          </span>
                          <span className="font-mono text-2xs uppercase tracking-wider px-2 py-0.5 rounded-full border border-border text-foreground-muted">
                            Not Yet Invited
                          </span>
                          {row.poolStatus === "domain_match_flagged" && (
                            <span
                              className="font-mono text-2xs uppercase tracking-wider px-2 py-0.5 rounded-full border border-amber-400/40 bg-amber-400/10 text-amber-300"
                              title={
                                row.domainMatchProfile
                                  ? `Shares an email domain with an existing profile: ${
                                      row.domainMatchProfile.company_name || row.domainMatchProfile.full_name || "an existing profile"
                                    }. Review before inviting.`
                                  : "Shares an email domain with an existing profile. Review before inviting."
                              }
                            >
                              Domain Match - Review
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-2xs text-foreground-muted mt-1 truncate">
                          {row.companyName && row.contactName ? `${row.contactName} · ` : ""}
                          {row.partnerEmail}
                          <span> · Added {formatDateTime(row.partnershipCreatedAt)}</span>
                        </div>
                        {renderExpertiseLine(
                          row.id,
                          row.partnerCompany || row.partnerName || row.companyName || row.contactName || row.vendorName || row.partnerEmail
                        )}
                      </div>
                      {/* ITEM 2. Same class as the Active card's control row: two full-size
                          buttons held at shrink-0 inside a one-third-width column. Checked at
                          the other pipeline states rather than tuning the fix to one row. */}
                      <div className="flex flex-wrap items-center justify-end gap-2 min-w-0 ml-auto">
                        {row.partnerId && (
                          <Link
                            href={`/agency/pool/${encodeURIComponent(row.partnerId)}`}
                            className="inline-flex items-center gap-1 font-mono text-2xs text-accent hover:underline px-2 py-1 rounded-md border border-accent/30 hover:bg-accent/10 shrink-0"
                          >
                            View profile
                            <ChevronRight className="w-3 h-3" />
                          </Link>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          disabled={resendingEmail === row.partnerEmail}
                          onClick={() => handleSendInvitation(row)}
                          className="bg-accent text-accent-foreground hover:bg-accent/90"
                        >
                          {resendingEmail === row.partnerEmail ? "Sending..." : "Send Invitation"}
                        </Button>
                        <Button
                          type="button"
                          variant="destructive-outline"
                          size="sm"
                          disabled={removingId === row.id}
                          onClick={() => setPartnershipToRemove(row)}
                        >
                          {removingId === row.id ? "Removing..." : "Remove"}
                        </Button>
                      </div>
                    </div>
                  ))
              )}
              </div>
          </div>
        </div>

        {/* REMOVED CONTACTS. The archive, and the reason it exists.
            Removal is not deletion - migration 063 created 'removed' precisely so the row
            and its bid history survive - but until this section existed there was no way to
            see a removed contact again from anywhere in the product, because GET
            /api/partnerships filters them out of every pool column. "Removed" and "deleted"
            were therefore the same thing to the only person who might want one back. The
            closure ruling settled the same principle for RFP requests: a closed request
            stays findable.

            IT CHANGES NO COUNT ON THIS PAGE. `removedRows` is loaded separately and is never
            merged into `partnerships`, which is what every stat tile, section count and the
            "Showing N results" line are derived from. This section carries its own count and
            it is the length of the list directly beneath it.

            SEARCH DOES NOT NARROW IT. The search box drives filteredNetworkRows,
            filteredInvitedRows and filteredDiscoveredRows; this list is deliberately outside
            that set, so the count in the header cannot drift from the rows below it while a
            query is typed. The archive is small by nature and reads in full.

            NOTHING HERE PUTS A VENDOR STRAIGHT BACK. "Invite again" opens the ordinary invite form
            with the address filled in, for a former vendor: one with an account, or who once
            accepted (owner decision C, 2026-12-22). They rejoin when they accept. A contact who was
            never a vendor comes back through Add vendor, as before. */}
        {removedRows.length > 0 && (
          <div className="rounded-xl border border-border bg-card p-5 mb-8">
            <button
              type="button"
              onClick={() => setRemovedOpen((v) => !v)}
              className="flex items-center justify-between w-full text-left"
            >
              <div className="min-w-0">
                <h2 className="font-display font-bold text-sm text-foreground">Removed contacts</h2>
                <p className="text-xs text-foreground-muted mt-1">
                  Kept on record and hidden from the pool. They cannot be sent RFPs. A former vendor rejoins when they accept a new invitation.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 ml-4">
                <span className="font-mono text-2xs text-foreground-muted">{removedRows.length}</span>
                <ChevronRight
                  className={cn("w-4 h-4 text-foreground-muted transition-transform", removedOpen && "rotate-90")}
                />
              </div>
            </button>
            {removedOpen && (
              <div className="space-y-2 mt-4 md:overflow-y-auto md:max-h-[400px] md:pr-1">
                {removedRows.map((row) => (
                  <div
                    key={row.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-white/[0.03] p-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-display font-bold text-sm text-foreground truncate">
                          {row.partnerCompany || row.partnerName || row.companyName || row.contactName || row.vendorName || row.partnerEmail}
                        </span>
                        <span className="font-mono text-2xs uppercase tracking-wider px-2 py-0.5 rounded-full border border-border text-foreground-muted">
                          {partnershipStateLabel(row)}
                        </span>
                      </div>
                      <div className="font-mono text-2xs text-foreground-muted mt-1 truncate">
                        {row.partnerEmail}
                        <span> · Added {formatDateTime(row.partnershipCreatedAt)}</span>
                      </div>
                    </div>
                    {(row.partnerId || row.acceptedAt) && row.partnerEmail && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0 ml-auto"
                        onClick={() => {
                          setInviteEmail(row.partnerEmail || "")
                          setInviteMessage("")
                          setShowInviteModal(true)
                        }}
                      >
                        Invite again
                      </Button>
                    )}
                    {row.partnerId && (
                      <Link
                        href={`/agency/pool/${encodeURIComponent(row.partnerId)}`}
                        className="inline-flex items-center gap-1 font-mono text-2xs text-accent hover:underline px-2 py-1 rounded-md border border-accent/30 hover:bg-accent/10 shrink-0"
                      >
                        View profile
                        <ChevronRight className="w-3 h-3" />
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Discovery grid */}
        {partners.length > 0 ? (
          <>
            <h3 className="font-display font-bold text-lg text-foreground mb-4">Discovery</h3>
            {filteredPartners.length === 0 ? (
              <GlassCard className="p-8 text-center col-span-full mb-6">
                <p className="text-foreground-muted">No vendors match your filters.</p>
              </GlassCard>
            ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
            {filteredPartners.map((partner) => (
            <GlassCard
              key={partner.id}
              className={cn(
                "relative overflow-hidden cursor-pointer transition-colors",
                partner.status === "blacklisted"
                  ? "border-red-500/30 hover:border-red-500/50 bg-red-500/5"
                  : "hover:border-accent/30"
              )}
              onClick={() => setSelectedPartner(partner)}
            >
              {/* Blacklist Badge */}
              {partner.status === "blacklisted" && (
                <div className="absolute top-0 left-0 right-0 bg-red-500/20 border-b border-red-500/30 px-4 py-1.5 flex items-center gap-2">
                  <Ban className="w-3 h-3 text-red-400" />
                  <span className="font-mono text-2xs text-red-400 uppercase">Blacklisted</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className={cn(
                "absolute right-4 flex items-center gap-1 z-10",
                partner.status === "blacklisted" ? "top-10" : "top-4"
              )}>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    handleEditPartner(partner)
                  }}
                  className="w-8 h-8 rounded-full flex items-center justify-center transition-colors bg-white/5 text-foreground/90 hover:text-accent hover:bg-accent/10"
                  title="Edit vendor"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleBookmark(partner.id)
                  }}
                  className={cn(
                    "w-8 h-8 rounded-full flex items-center justify-center transition-colors",
                    partner.bookmarked
                      ? "bg-accent/20 text-accent"
                      : "bg-white/5 text-foreground/90 hover:text-accent"
                  )}
                  title="Bookmark vendor"
                >
                  <Star className={cn("w-4 h-4", partner.bookmarked && "fill-current")} />
                </button>
              </div>

              {/* Header */}
              <div className={cn("flex items-start gap-3 mb-3 pr-10", partner.status === "blacklisted" && "mt-6")}>
                <div className={cn(
                  "w-12 h-12 rounded-lg flex items-center justify-center shrink-0",
                  partner.status === "blacklisted" ? "bg-red-500/10" : "bg-accent/10"
                )}>
                  {partner.type === "agency" && <Building2 className={cn("w-5 h-5", partner.status === "blacklisted" ? "text-red-400" : "text-accent")} />}
                  {partner.type === "freelancer" && <User className={cn("w-5 h-5", partner.status === "blacklisted" ? "text-red-400" : "text-accent")} />}
                  {partner.type === "production" && <Video className={cn("w-5 h-5", partner.status === "blacklisted" ? "text-red-400" : "text-accent")} />}
                </div>
                <div className="min-w-0">
                  <div className="font-display font-bold text-foreground truncate">{partner.name}</div>
                  <div className={cn("font-mono text-2xs", partner.status === "blacklisted" ? "text-red-400" : "text-accent")}>{partner.discipline}</div>
                </div>
              </div>

              {/* Info */}
              <div className="space-y-1.5 mb-3">
                <div className="flex items-center gap-2 text-foreground-muted">
                  <MapPin className="w-3 h-3" />
                  <span className="font-mono text-2xs">{partner.location}</span>
                </div>
                <div className="flex items-center gap-2 text-foreground-muted">
                  <Briefcase className="w-3 h-3" />
                  <span className="font-mono text-2xs">{partner.rate} rate</span>
                </div>
                {partner.rating && (
                  <div className="flex items-center gap-2 text-foreground-muted">
                    <Star className="w-3 h-3 fill-accent text-accent" />
                    <span className="font-mono text-2xs">{partner.rating} rating</span>
                  </div>
                )}
              </div>

              {/* Tags */}
              <div className="flex flex-wrap gap-1 mb-3">
                {partner.tags.slice(0, 3).map((tag) => (
                  <span key={tag} className="font-mono text-2xs px-2 py-0.5 rounded-full bg-white/5 text-foreground-muted">
                    {tag}
                  </span>
                ))}
                {partner.tags.length > 3 && (
                  <span className="font-mono text-2xs px-2 py-0.5 rounded-full bg-white/5 text-foreground-muted">
                    +{partner.tags.length - 3}
                  </span>
                )}
              </div>

              {/* Legal Status */}
              <div className="flex gap-2 pt-3 border-t border-border">
                <div className={cn(
                  "flex items-center gap-1 font-mono text-2xs px-2 py-1 rounded",
                  partner.ndaSigned ? "bg-success/10 text-success" : "bg-white/5 text-foreground-muted"
                )}>
                  <Shield className="w-3 h-3" />
                  NDA
                </div>
                <div className={cn(
                  "flex items-center gap-1 font-mono text-2xs px-2 py-1 rounded",
                  partner.msaApproved ? "bg-success/10 text-success" : "bg-white/5 text-foreground-muted"
                )}>
                  <Shield className="w-3 h-3" />
                  MSA
                </div>
</div>
            </GlassCard>
          ))}
          </div>
            )}
          </>
        ) : !hasNetworkSource ? (
          <GlassCard className="p-12 text-center mb-6">
            <div className="w-16 h-16 rounded-full bg-accent/10 flex items-center justify-center mx-auto mb-4">
              <UserPlus className="w-8 h-8 text-accent" />
            </div>
            <h3 className="font-display font-bold text-xl text-foreground mb-2">
              Build Your Vendor Network
            </h3>
            <p className="text-foreground-muted max-w-md mx-auto mb-6">
              Start by adding vendors to your pool. You can manually add vendors or invite them via email to join your network.
            </p>
            <div className="flex items-center justify-center gap-3">
              <Button
                onClick={() => {
                  setEditingPartner(null)
                  setShowAddPartnerModal(true)
                }}
                className="bg-accent text-accent-foreground hover:bg-accent/90"
              >
                <Plus className="w-4 h-4 mr-2" />
                Add Vendors
              </Button>
              <Button
                variant="outline"
                onClick={() => setShowInviteModal(true)}
                className="border-accent text-accent hover:bg-accent/10"
              >
                <UserPlus className="w-4 h-4 mr-2" />
                Invite via Email
              </Button>
            </div>
          </GlassCard>
        ) : null}


        {/* Access Requests Alert */}
        {accessRequests.length > 0 && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-4 mb-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-amber-500/20 flex items-center justify-center">
                <UserPlus className="w-5 h-5 text-amber-400" />
              </div>
              <div className="flex-1">
                <h3 className="font-display font-bold text-foreground">
                  {accessRequests.length} Vendor Request{accessRequests.length > 1 ? 's' : ''} Pending
                </h3>
                <p className="font-mono text-xs text-foreground-muted">
                  Vendors are requesting to join your network
                </p>
              </div>
            </div>
            
            <div className="mt-4 space-y-2">
              {accessRequests.map(request => (
                <div key={request.id} className="flex items-center justify-between bg-white/5 rounded-lg p-3">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-amber-500/20 flex items-center justify-center">
                      <User className="w-4 h-4 text-amber-400" />
                    </div>
                    <div>
                      <div className="font-medium text-foreground">{request.partnerCompany || request.partnerName || request.partnerEmail}</div>
                      <div className="font-mono text-2xs text-foreground-muted">
                        {request.requestMessage ? `"${request.requestMessage.slice(0, 50)}${request.requestMessage.length > 50 ? '...' : ''}"` : 'No message provided'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button 
                      size="sm"
                      variant="outline"
                      onClick={() => handleDeclineRequest(request.id)}
                      disabled={processingRequest === request.id}
                      className="border-red-500/30 text-red-400 hover:bg-red-500/10"
                    >
                      <X className="w-4 h-4" />
                    </Button>
                    <Button 
                      size="sm" 
                      onClick={() => handleApproveRequest(request.id)}
                      disabled={processingRequest === request.id}
                      className="bg-accent text-accent-foreground hover:bg-accent/90"
                    >
                      <CheckCircle className="w-4 h-4 mr-1" />
                      Approve
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        
        {/* Partner Detail Modal */}
        {selectedPartner && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setSelectedPartner(null)}>
            <GlassCard className="w-full max-w-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
              <div className="flex items-start justify-between mb-6">
                <div className="flex items-start gap-4">
                  <div className={cn(
                    "w-16 h-16 rounded-lg flex items-center justify-center shrink-0",
                    selectedPartner.status === "blacklisted" ? "bg-red-500/10" : "bg-accent/10"
                  )}>
                    {selectedPartner.type === "agency" && <Building2 className={cn("w-7 h-7", selectedPartner.status === "blacklisted" ? "text-red-400" : "text-accent")} />}
                    {selectedPartner.type === "freelancer" && <User className={cn("w-7 h-7", selectedPartner.status === "blacklisted" ? "text-red-400" : "text-accent")} />}
                    {selectedPartner.type === "production" && <Video className={cn("w-7 h-7", selectedPartner.status === "blacklisted" ? "text-red-400" : "text-accent")} />}
                  </div>
                  <div>
                    <h2 className="font-display font-bold text-2xl text-foreground">{selectedPartner.name}</h2>
                    <p className={cn("font-mono text-sm", selectedPartner.status === "blacklisted" ? "text-red-400" : "text-accent")}>{selectedPartner.discipline}</p>
                  </div>
                </div>
                <button onClick={() => setSelectedPartner(null)} className="text-foreground hover:text-accent">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Contact Info */}
              <div className="grid grid-cols-2 gap-4 mb-6">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-foreground-muted" />
                  <a href={`mailto:${selectedPartner.email}`} className="font-mono text-sm text-accent hover:underline">{selectedPartner.email}</a>
                </div>
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-foreground-muted" />
                  <span className="font-mono text-sm text-foreground">{selectedPartner.location}</span>
                </div>
                {selectedPartner.website && (
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-foreground-muted" />
                    <a href={`https://${selectedPartner.website}`} target="_blank" rel="noopener noreferrer" className="font-mono text-sm text-accent hover:underline flex items-center gap-1">
                      {selectedPartner.website}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-foreground-muted" />
                  <span className="font-mono text-sm text-foreground">Joined {selectedPartner.joinedDate}</span>
                </div>
              </div>

              {/* Experience */}
              <div className="mb-6">
                <h3 className="font-mono text-2xs uppercase text-foreground-muted mb-2">Experience</h3>
                <p className="text-foreground">{selectedPartner.experience}</p>
              </div>

              {/* Credentials */}
              {selectedPartner.credentials.length > 0 && (
                <div className="mb-6">
                  <h3 className="font-mono text-2xs uppercase text-foreground-muted mb-2">Credentials</h3>
                  <div className="flex flex-wrap gap-2">
                    {selectedPartner.credentials.map((cred) => (
                      <span key={cred} className="font-mono text-xs px-3 py-1 rounded-full bg-accent/10 text-accent flex items-center gap-1">
                        <Award className="w-3 h-3" />
                        {cred}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Past Projects */}
              {selectedPartner.pastProjects.length > 0 && (
                <div className="mb-6">
                  <h3 className="font-mono text-2xs uppercase text-foreground-muted mb-2">Past Projects</h3>
                  <div className="space-y-2">
                    {selectedPartner.pastProjects.map((project, i) => (
                      <div key={i} className="flex items-center justify-between p-3 rounded-lg bg-white/5">
                        <div>
                          <div className="font-medium text-foreground">{project.projectName}</div>
                          <div className="font-mono text-xs text-foreground-muted">{project.date} • {project.budget}</div>
                        </div>
                        <div className="flex items-center gap-1">
                          <Star className="w-4 h-4 fill-accent text-accent" />
                          <span className="font-mono text-sm text-foreground">{project.rating}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Action Buttons */}
              {/* THE "REMOVE FROM POOL" CONTROL IS GONE, AND THE REASON IS THAT ARCHIVE AND
                  REMOVE ARE THE SAME ACT.

                  It was disabled rather than removed by the previous session, as a visible
                  placeholder for a ruling. The ruling came back "keep the control, make it
                  ARCHIVE rather than delete", and asking what archive would actually WRITE
                  answers the question differently: partnerships.status already carries
                  'removed', and migration 063 created that value in these words - "lets an
                  agency hide a Discovered/Invited row from the pool without deleting the row
                  outright, since it may carry associated rfp_magic_tokens or bid history worth
                  keeping for audit". That IS archive. An Archive button would PATCH the same
                  column on the same table to the same value, and the row would then be hidden
                  by the same two .neq('status','removed') clauses in GET /api/partnerships. It
                  would be a second name for the Remove control in the Discovered list, not a
                  second state. Two buttons doing one thing is worse than one button.

                  NOTHING IS LOST BY DELETING IT, because it never worked. It called
                  DELETE /api/partnerships, which returns 501: public.partnerships has no DELETE
                  policy in any migration through 099, so RLS matched zero rows for every caller
                  including the owning agency. No capability is removed here, only a control
                  that could not act and a confirmation dialog nothing could open.

                  >>> THE GAP THIS LEAVES VISIBLE IS A DIFFERENT GAP FROM THE ONE THE DISABLED
                  >>> BUTTON WAS MARKING. There is no agency-side control anywhere in this
                  product that ENDS a relationship with an ACTIVE vendor. Nothing in app/ writes
                  'suspended' or 'terminated' from the agency side; only the vendor does
                  (app/partner/network/page.tsx:456, and the decline branch). 'removed' is the
                  wrong value for that act - it is the archive for a contact you never worked
                  with, and applying it to an active vendor silently blanks that vendor's own
                  payments page, because /api/partner/payments:77 requires status='active'.
                  Suspend and terminate are the values that exist for ending a live
                  relationship, and neither has a control. That is the next piece of work, and
                  it is a product ruling, not a build task. See
                  docs/vendor-removal-report.md section 2. */}
              <div className="flex items-center justify-end gap-4 pt-4 mt-4 border-t border-border">
                <Button
                  onClick={() => setSelectedPartner(null)}
                  className="bg-accent text-accent-foreground hover:bg-accent/90"
                >
                  Close
                </Button>
              </div>
            </GlassCard>
          </div>
        )}
        
        {/* Remove from pool confirmation (inline row action).
            THE COPY DESCRIBES WHAT THE PATCH ACTUALLY DOES. It sets status='removed', which
            GET /api/partnerships filters out of the agency's pool entirely (:95 and :129).
            The row survives with its rfp_magic_tokens and bid history; what ends is the
            agency's view of it. "This action cannot be undone" was the old second sentence
            and it is dropped rather than softened: it is true only because nothing restores
            a removed row today, and it read as if the record were destroyed. The sentence
            that replaced it says the record is kept AND that this page will not bring it
            back, which is the same warning without the false implication. */}
        <Dialog open={!!partnershipToRemove} onOpenChange={(open) => {
          if (!open) setPartnershipToRemove(null)
        }}>
          <DialogContent className="bg-card border-border text-foreground">
            <DialogHeader>
              <DialogTitle className="font-display">Remove from pool?</DialogTitle>
              <DialogDescription className="text-foreground-muted">
                Remove <span className="font-semibold text-foreground">{partnershipToRemove?.partnerEmail}</span> from your pool? They stop appearing in your pool and you will not be able to send them RFPs. Their record and any bid history are kept, but nothing on this page adds them back.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setPartnershipToRemove(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  if (partnershipToRemove) handleRemovePartnership(partnershipToRemove)
                  setPartnershipToRemove(null)
                }}
              >
                Remove
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Suspend / terminate / reinstate confirmation. Sits on the Dialog overlay, so
            bg-card is opaque enough here (the modal rule in CLAUDE.md). The copy comes from
            lib/relationship-copy.ts and describes only what the code does today. */}
        <Dialog open={!!relationshipTarget} onOpenChange={(open) => {
          if (!open && !relationshipBusy) { setRelationshipTarget(null); setRelationshipError(null) }
        }}>
          <DialogContent className="bg-card border-border text-foreground">
            {relationshipTarget && (() => {
              const { row, act } = relationshipTarget
              const copy = RELATIONSHIP_ACT_COPY[act]
              const name = row.partnerCompany || row.partnerName || row.partnerEmail
              return (
                <>
                  <DialogHeader>
                    <DialogTitle className="font-display">{copy.title(name)}</DialogTitle>
                    <DialogDescription asChild>
                      <div className="space-y-2 text-foreground-muted">
                        {copy.body(name).map((para) => (
                          <p key={para}>{para}</p>
                        ))}
                      </div>
                    </DialogDescription>
                  </DialogHeader>
                  {relationshipError && (
                    <p role="alert" className="text-sm text-red-400">{relationshipError}</p>
                  )}
                  <DialogFooter className="gap-2">
                    <Button
                      variant="outline"
                      disabled={relationshipBusy}
                      onClick={() => { setRelationshipTarget(null); setRelationshipError(null) }}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant={copy.destructive ? "destructive" : "default"}
                      disabled={relationshipBusy}
                      onClick={handleRelationshipAct}
                    >
                      {relationshipBusy ? copy.pendingLabel : copy.confirmLabel}
                    </Button>
                  </DialogFooter>
                </>
              )
            })()}
          </DialogContent>
        </Dialog>

        {/* Invite Partner Modal */}
        {showInviteModal && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setShowInviteModal(false)}>
            <GlassCard className="w-full max-w-md" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-accent/10 flex items-center justify-center">
                    <UserPlus className="w-5 h-5 text-accent" />
                  </div>
                  <div>
                    <h2 className="font-display font-bold text-xl text-foreground">Invite vendor</h2>
                    <p className="font-mono text-xs text-foreground-muted">Send an invitation to join your network</p>
                  </div>
                </div>
                <button onClick={() => setShowInviteModal(false)} className="text-foreground hover:text-accent">
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="space-y-4">
                <div>
                  <label className="font-mono text-2xs text-foreground-muted uppercase tracking-wider block mb-2">
                    Vendor Email *
                  </label>
                  <Input aria-label="Vendor Email"
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="vendor@company.com"
                    className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                  />
                </div>
                
                <div>
                  <label className="font-mono text-2xs text-foreground-muted uppercase tracking-wider block mb-2">
                    Invitation Message (Optional)
                  </label>
                  <Textarea aria-label="Invitation Message (Optional)"
                    value={inviteMessage}
                    onChange={(e) => setInviteMessage(e.target.value)}
                    placeholder="We'd love to have you join our vendor network for upcoming projects..."
                    rows={3}
                    className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50 resize-none"
                  />
                </div>
                
                <div className="bg-blue-500/10 border border-blue-500/20 rounded-lg p-3">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-blue-400 mt-0.5 flex-shrink-0" />
                    <div className="text-xs text-blue-300">
                      <p className="font-medium mb-1">Invitation Process:</p>
                      <ol className="list-decimal list-inside space-y-0.5 text-blue-400">
                        <li>Vendor receives email invitation</li>
                        <li>Vendor accepts and creates account</li>
                        <li>You confirm to complete the connection</li>
                      </ol>
                    </div>
                  </div>
                </div>
                
                <div className="flex gap-3 pt-2">
                  <Button
                    variant="outline"
                    onClick={() => setShowInviteModal(false)}
                    className="flex-1 border-border text-foreground hover:bg-white/5"
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={handleInvitePartner}
                    disabled={!inviteEmail.trim() || isInviting}
                    className="flex-1 bg-accent text-accent-foreground hover:bg-accent/90"
                  >
                    {isInviting ? (
                      <>Sending...</>
                    ) : (
                      <>
                        <Send className="w-4 h-4 mr-2" />
                        Send Invitation
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </GlassCard>
          </div>
        )}
        
        {/* Add/Edit Partner Modal */}
        {showAddPartnerModal && (
          <AddEditPartnerModal
            partner={editingPartner}
            onSave={editingPartner?.id ? handleUpdatePartner : handleAddPartner}
            saving={addPartnerSaving}
            error={addPartnerError}
            expertiseTags={expertise.available && !isDemo ? expertise.tags : null}
            onClose={() => {
              setShowAddPartnerModal(false)
              setEditingPartner(null)
              setAddPartnerError(null)
            }}
          />
        )}

        {/* Migration 125: edit one pool row's expertise, and the admin rename, merge and delete. */}
        <ExpertiseEditDialog
          target={expertiseEditTarget}
          expertise={expertise}
          onClose={() => setExpertiseEditTarget(null)}
          onSaved={() => void reloadExpertise()}
        />
        {expertise.isAdmin && (
          <ExpertiseManageDialog
            open={expertiseManageOpen}
            expertise={expertise}
            onClose={() => setExpertiseManageOpen(false)}
            onChanged={() => void reloadExpertise()}
          />
        )}
        
        {/* Success/Error Modal */}
        {successModal.show && (
          <div 
            className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[70] flex items-center justify-center p-4"
            onClick={() => setSuccessModal({ show: false, title: '', message: '' })}
          >
            <GlassCard 
              className="w-full max-w-md"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center gap-4 mb-4">
                <div className={cn(
                  "w-12 h-12 rounded-full flex items-center justify-center",
                  successModal.title.includes('Unable') 
                    ? "bg-red-500/10" 
                    : "bg-success/10"
                )}>
                  {successModal.title.includes('Unable') ? (
                    <AlertCircle className="w-6 h-6 text-red-400" />
                  ) : (
                    <CheckCircle className="w-6 h-6 text-success" />
                  )}
                </div>
                <div>
                  <h2 className="font-display font-bold text-xl text-foreground">
                    {successModal.title}
                  </h2>
                  {successModal.email && (
                    <p className="font-mono text-xs text-foreground-muted">
                      {successModal.email}
                    </p>
                  )}
                </div>
              </div>
              
              <p className="text-foreground-secondary mb-6 leading-relaxed">
                {successModal.message}
              </p>
              
              <div className="flex justify-end">
                <Button
                  onClick={() => setSuccessModal({ show: false, title: '', message: '' })}
                  className="bg-accent text-accent-foreground hover:bg-accent/90"
                >
                  Got it
                </Button>
              </div>
            </GlassCard>
          </div>
        )}
      </div>

      <Sheet open={discoverSheetOpen} onOpenChange={setDiscoverSheetOpen} modal={false}>
        <SheetContent
          side="right"
          overlay={false}
          onInteractOutside={(e) => e.preventDefault()}
          className="w-full sm:max-w-[480px] overflow-y-auto"
        >
          <SheetHeader>
            <SheetTitle>Discover new vendors</SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-4">
            {marketplaceOpened && <MarketplaceContent compact excludePartnerIds={activePartnerIds} />}
          </div>
        </SheetContent>
      </Sheet>

      <PartnerImportSheet
        open={emailImportSheetOpen}
        onOpenChange={setEmailImportSheetOpen}
        onImported={loadPartnerships}
        existingStatusByEmail={existingStatusByEmail}
      />
    </AgencyLayout>
  )
}

export default function PartnerPoolPage() {
  return (
    <Suspense fallback={null}>
      <PartnerPoolPageInner />
    </Suspense>
  )
}

// Add/Edit Partner Modal Component
function AddEditPartnerModal({
  partner,
  onSave,
  onClose,
  saving,
  error,
  expertiseTags,
}: {
  partner: Partial<Partner> | null
  onSave: (data: PoolContactFormData, expertise: ExpertiseSelection) => void
  onClose: () => void
  saving?: boolean
  error?: string | null
  /** Migration 125 vocabulary; null hides the Expertise section (demo, or 125 not applied). */
  expertiseTags?: ExpertiseTag[] | null
}) {
  const [expertiseSelection, setExpertiseSelection] = useState<ExpertiseSelection>(EMPTY_EXPERTISE_SELECTION)
  // Editing only ever applies to a demo fixture (see handleUpdatePartner) - its single
  // `name` field is split across companyName/contactName here for editing convenience,
  // with companyName taking the value since that's what the pool cards display.
  const [formData, setFormData] = useState<PoolContactFormData>({
    companyName: partner?.name || "",
    contactName: "",
    email: partner?.email || "",
    phone: "",
    website: partner?.website || "",
    notes: "",
  })

  const isEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())
  const canSave = Boolean(formData.companyName.trim() || formData.contactName.trim()) && isEmailValid

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={onClose}>
      <GlassCard className="w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-accent/10 flex items-center justify-center">
              {partner?.id ? <Pencil className="w-5 h-5 text-accent" /> : <Plus className="w-5 h-5 text-accent" />}
            </div>
            <div>
              <h2 className="font-display font-bold text-xl text-foreground">
                {partner?.id ? "Edit Vendor" : "Add Vendor"}
              </h2>
              <p className="font-mono text-xs text-foreground-muted">
                {partner?.id ? "Update vendor information" : "Manually add a vendor to your pool"}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-foreground hover:text-accent">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-6">
          <div>
            <h3 className="font-mono text-2xs uppercase text-foreground-muted mb-3 flex items-center gap-2">
              <User className="w-3 h-3" /> Basic Information
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2">
                <label className="font-mono text-2xs text-foreground-muted uppercase tracking-wider block mb-2">
                  Company Name
                </label>
                <Input aria-label="Company Name"
                  value={formData.companyName}
                  onChange={(e) => setFormData(prev => ({ ...prev, companyName: e.target.value }))}
                  placeholder="e.g., Studio X Productions"
                  className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                />
              </div>
              <div className="col-span-2">
                <label className="font-mono text-2xs text-foreground-muted uppercase tracking-wider block mb-2">
                  Contact Name
                </label>
                <Input aria-label="Contact Name"
                  value={formData.contactName}
                  onChange={(e) => setFormData(prev => ({ ...prev, contactName: e.target.value }))}
                  placeholder="e.g., Jamie Rivera"
                  className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                />
              </div>
            </div>
          </div>

          <div>
            <h3 className="font-mono text-2xs uppercase text-foreground-muted mb-3 flex items-center gap-2">
              <Mail className="w-3 h-3" /> Contact Information
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2">
                <label className="font-mono text-2xs text-foreground-muted uppercase tracking-wider block mb-2">
                  Email *
                </label>
                <Input aria-label="Email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))}
                  placeholder="contact@vendor.com"
                  className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                />
              </div>
              <div>
                <label className="font-mono text-2xs text-foreground-muted uppercase tracking-wider block mb-2">
                  Phone
                </label>
                <Input aria-label="Phone"
                  value={formData.phone}
                  onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))}
                  placeholder="(555) 123-4567"
                  className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                />
              </div>
              <div>
                <label className="font-mono text-2xs text-foreground-muted uppercase tracking-wider block mb-2">
                  Website
                </label>
                <Input aria-label="Website"
                  value={formData.website}
                  onChange={(e) => setFormData(prev => ({ ...prev, website: e.target.value }))}
                  placeholder="www.vendor.com"
                  className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                />
              </div>
            </div>
          </div>

          <div>
            <h3 className="font-mono text-2xs uppercase text-foreground-muted mb-3">Notes</h3>
            <Textarea
              value={formData.notes}
              onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
              placeholder="Anything worth remembering about this contact..."
              rows={3}
              className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50 resize-none"
            />
          </div>

          {expertiseTags && !partner?.id && (
            <div>
              <h3 className="font-mono text-2xs uppercase text-foreground-muted mb-1">Expertise</h3>
              <p className="text-xs text-foreground-muted mb-3">
                What this vendor is good at, in your team&apos;s words. Only your organization sees these.
              </p>
              <ExpertisePicker tags={expertiseTags} value={expertiseSelection} onChange={setExpertiseSelection} disabled={saving} />
            </div>
          )}

          {error && <p className="text-xs text-red-400">{error}</p>}

          <div className="flex gap-3 pt-4 border-t border-border">
            <Button
              variant="outline"
              onClick={onClose}
              className="flex-1 border-border text-foreground hover:bg-white/5"
            >
              Cancel
            </Button>
            <Button
              onClick={() => onSave(formData, expertiseSelection)}
              disabled={!canSave || saving}
              className="flex-1 bg-accent text-accent-foreground hover:bg-accent/90"
            >
              {saving ? "Saving..." : partner?.id ? "Update Vendor" : "Add Vendor"}
            </Button>
          </div>
        </div>
      </GlassCard>
    </div>
  )
}
