"use client"

import { useEffect, useState, useRef, useCallback, useMemo } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { PartnerChrome } from "@/components/partner-layout"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { CurrencyInput } from "@/components/ui/currency-input"
import { cn, normalizeMeetingUrlForHref, formatSubmittedAt, formatRelativeTime } from "@/lib/utils"
import { sayError } from "@/lib/say-error"
import { sendUpload, uploadAccept, uploadHint } from "@/lib/upload-rules"
import { getDeadlineUrgency } from "@/lib/deadline-urgency"
import { buildBidTimeline } from "@/lib/bid-timeline"
import { displayFilenameFromBlobUrl, isVercelBlobStorageUrl } from "@/lib/vercel-blob-url"
import { isDemoMode } from "@/lib/demo-data"
import { createClient } from "@/lib/supabase/client"
import { getBidStatusColor, getBidStatusLabel } from "@/lib/bid-status"
import {
  DESIGNATION_KEYS,
  DESIGNATION_LABELS,
  INSURANCE_KEYS,
  INSURANCE_LABELS,
  type BusinessCriteriaHolds,
  type DesignationHolds,
  type DesignationKey,
  type InsuranceHolds,
  type InsuranceKey,
  type BusinessCriteriaAcknowledgments,
  normalizeBusinessCriteriaRequired,
  withBusinessCriteriaDefaults,
  hasExplicitPriorityData,
  normalizeAcknowledgments,
  emptyAcknowledgments,
  getDesignationPriority,
  getInsurancePriority,
  getCoiPriority,
  computeRequirementCompliance,
} from "@/lib/business-criteria"
import { BusinessCriteriaRequirementBlock } from "@/components/business-criteria-requirement-block"
import { BidFormCollapsibleSection } from "@/components/bid-form-collapsible-section"
import { BidBudgetCategories } from "@/components/bid-budget-categories"
import { BidProposalSectionsEditor } from "@/components/bid-proposal-sections"
import { isBiddingClosed, BIDDING_CLOSED_VENDOR_MESSAGE, BIDDING_CLOSED_BADGE } from "@/lib/bid-close"
import { isRfpClosureStatus, type RfpClosureStatus } from "@/lib/rfp-closure"
import { closureVendorNotice } from "@/lib/rfp-closure-copy"
import {
  buildProposalSectionsForSave,
  normalizeProposalSections,
  type ProposalSections,
} from "@/lib/proposal-sections"
import {
  buildBudgetLinesForSave,
  categoriesSummaryLabel,
  countCategoryCompleteness,
  draftEnteredKeys,
  draftGrandTotal,
  emptyBudgetDraft,
  normalizeBudgetLines,
  readCategoriesFromMasterRfpJson,
  seedBudgetDraft,
  type BudgetDraft,
} from "@/lib/budget-categories"
import {
  getTermsReadiness,
  getCriteriaSummaryLabel,
  getAttachmentsSummaryLabel,
  computeReadinessLabel,
} from "@/lib/bid-form-readiness"
import {
  BUDGET_CURRENCY_OPTIONS,
  TIMELINE_UNIT_OPTIONS,
  currencySymbolFor,
  parseBudgetProposal,
  parseTimelineProposal,
  buildBudgetProposalForSave,
  buildTimelineProposalForSave,
  isBudgetValidForSubmit,
  isTimelineValidForSubmit,
} from "@/lib/rfp-response-fields"
import {
  emptyTermsDisclosure,
  withTermsDisclosureDefaults,
  validateTermsDisclosure,
  mergeLegacyPaymentTermsIntoDisclosure,
  isTermsDisclosureStarted,
  type TermsDisclosure,
  type TermsDisclosureValidationError,
} from "@/lib/terms-disclosure"
import { readOwnProfile } from "@/lib/own-profile"
import { TermsDisclosureSection } from "@/components/terms-disclosure-section"
import { HelpTerm } from "@/components/help-term"
import {
  Loader2,
  FileText,
  Building2,
  Calendar,
  Send,
  Upload,
  CheckCircle,
  Trash2,
  Plus,
  Link as LinkIcon,
  CalendarDays,
  ExternalLink,
  Download,
} from "lucide-react"

/** Readable text on white cards (defaults are transparent / light in dark theme). */
const fieldClass =
  "border-vendor-border bg-vendor-surface text-vendor-foreground placeholder:text-vendor-muted/70 shadow-sm focus-visible:ring-vendor-foreground/30 focus-visible:border-vendor-foreground"
const textareaClass = cn(fieldClass, "min-h-[140px]")
const inputClass = fieldClass

/** Shadcn outline uses bg-background (#0C3535); pairing with text-vendor-foreground made label text invisible on partner light pages. */
const btnOutlineLight =
  "border-vendor-border !bg-vendor-surface text-vendor-foreground shadow-sm hover:!bg-vendor-background hover:text-vendor-foreground"
const btnPrimaryDark =
  "!bg-vendor-foreground !text-white hover:!bg-vendor-foreground/90 font-display font-bold border-transparent"

type InboxRow = {
  /** P2-4. Undefined before migration 076, which reads as false: bidding stays open. */
  close_bidding_at_deadline?: boolean | null
  id: string
  lead_org_id: string
  scope_item_id: string
  scope_item_name: string
  scope_item_description: string | null
  estimated_budget?: string | null
  timeline: string | null
  master_rfp_json: Record<string, unknown> | null
  agency_company_name: string
  agency_meeting_url?: string | null
  status: string
  created_at: string
  awarded_at?: string | null
  response_deadline?: string | null
  partner_intent?: "will_respond" | "has_questions" | "requesting_call" | null
  intent_set_at?: string | null
  nda_gate_enforced?: boolean
  nda_confirmed_at?: string | null
  client_name?: string | null
  require_terms_disclosure?: boolean
}

type AttachmentTag =
  | "work_example"
  | "capabilities_overview"
  | "proposal"
  | "timeline"
  | "budget"
  | "other"

const TAG_OPTIONS: { value: AttachmentTag; label: string }[] = [
  { value: "work_example", label: "Work Example" },
  { value: "capabilities_overview", label: "Capabilities Overview" },
  { value: "proposal", label: "Proposal" },
  { value: "timeline", label: "Timeline" },
  { value: "budget", label: "Budget" },
  { value: "other", label: "Other" },
]

function labelForTag(tag: AttachmentTag, otherLabel: string): string {
  if (tag === "other") return otherLabel.trim()
  return TAG_OPTIONS.find((o) => o.value === tag)?.label || tag
}

function externalLinkLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return "Link"
  }
}

type SavedAttachment = { type: string; label: string; url: string }
type PartnerIntent = "will_respond" | "has_questions" | "requesting_call"

type DraftAttachment = {
  id: string
  tag: AttachmentTag
  otherLabel: string
  source: "url" | "file"
  urlInput: string
  storedUrl: string | null
  fileName: string | null
}

function newDraft(): DraftAttachment {
  return {
    id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `d-${Date.now()}-${Math.random()}`,
    tag: "work_example",
    otherLabel: "",
    source: "url",
    urlInput: "",
    storedUrl: null,
    fileName: null,
  }
}

/** Partner uploads use Vercel Blob — treat as file rows, never show raw URL in UI. */
function isLikelyPrivateBlobUrl(url: string): boolean {
  try {
    const h = new URL(url.trim()).hostname.toLowerCase()
    return h.includes("blob.vercel-storage.com") || h.includes("vercel-storage.com")
  } catch {
    return false
  }
}

function displayNameFromBlobPath(url: string): string {
  try {
    const seg = decodeURIComponent(new URL(url).pathname.split("/").pop() || "")
    const withoutTs = seg.replace(/^\d+-/, "")
    return withoutTs || "Uploaded file"
  } catch {
    return "Uploaded file"
  }
}

function savedToDrafts(saved: SavedAttachment[]): DraftAttachment[] {
  return saved.map((a) => {
    const tag = (ALLOWED.has(a.type as AttachmentTag) ? a.type : "proposal") as AttachmentTag
    const url = a.url.trim()
    if (isLikelyPrivateBlobUrl(url)) {
      return {
        id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `d-${Date.now()}-${Math.random()}`,
        tag,
        otherLabel: tag === "other" ? a.label : "",
        source: "file" as const,
        urlInput: "",
        storedUrl: url,
        fileName: displayNameFromBlobPath(url),
      }
    }
    return {
      id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `d-${Date.now()}-${Math.random()}`,
      tag,
      otherLabel: tag === "other" ? a.label : "",
      source: "url" as const,
      urlInput: url,
      storedUrl: url,
      fileName: null,
    }
  })
}

const ALLOWED = new Set(TAG_OPTIONS.map((t) => t.value))

type ResponseRow = {
  id: string
  proposal_text: string
  budget_proposal: string
  timeline_proposal: string
  payment_terms?: Record<string, unknown> | null
  terms_disclosure?: unknown
  attachments: SavedAttachment[] | null
  business_criteria_responses?: unknown
  /** P2-1. Optional: absent before migration 072, and absent on every bid to an RFP that
   *  defines no categories. Read through normalizeBudgetLines, never directly. */
  budget_lines?: unknown
  /** P2-2. Absent before migration 076 and on every prose-only bid. */
  proposal_sections?: unknown
  /** Absent on rows written before migration 071 - always read through normalizeAcknowledgments. */
  business_criteria_acknowledgments?: unknown
  status: string
  agency_feedback?: string | null
  feedback_updated_at?: string | null
  submitted_at?: string | null
  updated_at: string
}

type ResponseVersion = {
  id: string
  response_id: string
  version_number: number
  proposal_text: string
  /** TEXT JSON string or object from PostgREST/jsonb depending on column type */
  budget_proposal: string | Record<string, unknown> | null
  timeline_proposal: string | Record<string, unknown> | null
  attachments: SavedAttachment[] | null
  status_at_submission: string
  submitted_at: string
  change_notes?: string | null
}

/** API may return JSON string-of-string; unwrap up to twice, then read amount/currency. */
function parseVersionBudgetFields(val: unknown): { amount?: number; currency?: string } | null {
  try {
    let v: unknown = val
    if (typeof v === "string") v = JSON.parse(v)
    if (typeof v === "string") v = JSON.parse(v)
    return v as { amount?: number; currency?: string } | null
  } catch {
    return null
  }
}

function parseVersionTimelineFields(val: unknown): { duration?: number; unit?: string } | null {
  try {
    let v: unknown = val
    if (typeof v === "string") v = JSON.parse(v)
    if (typeof v === "string") v = JSON.parse(v)
    return v as { duration?: number; unit?: string } | null
  } catch {
    return null
  }
}

function draftsToPayload(drafts: DraftAttachment[]): SavedAttachment[] {
  const out: SavedAttachment[] = []
  for (const d of drafts) {
    const url = (d.storedUrl || d.urlInput).trim()
    if (!url) continue
    const tag = d.tag
    const label = labelForTag(tag, d.otherLabel)
    if (tag === "other" && !d.otherLabel.trim()) continue
    out.push({ type: tag, label, url })
  }
  return out.slice(0, 6)
}

function parsePaymentTerms(raw: unknown): {
  deposit_required_pct: string
  payment_schedule_preference: string
  preferred_currency: string
  additional_notes: string
} {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const depositRaw = source.deposit_required_pct
  const depositValue =
    typeof depositRaw === "number" && Number.isFinite(depositRaw)
      ? String(depositRaw)
      : typeof depositRaw === "string"
        ? depositRaw
        : ""
  return {
    deposit_required_pct: depositValue,
    payment_schedule_preference: String(source.payment_schedule_preference ?? "").trim(),
    preferred_currency: (String(source.preferred_currency ?? "").trim().toUpperCase() || "USD"),
    additional_notes: String(source.additional_notes ?? "").trim(),
  }
}

/** F1 preflight line: sentence-case, no em dash, Oxford comma for 3+ items. */
function joinWithOxfordComma(parts: string[]): string {
  if (parts.length === 0) return ""
  if (parts.length === 1) return parts[0]
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`
}

function partnerIntentLabel(intent: PartnerIntent): string {
  if (intent === "will_respond") return "I plan to respond"
  if (intent === "has_questions") return "I have questions"
  return "Request a call"
}

function formatDeadlineDate(value?: string | null): string | null {
  if (!value) return null
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  })
}

/**
 * The vendor's copy of the RFP (lib/rfp-vendor-copy.ts allow-list). Step C (leak #8): no client
 * name, programme budget or other scope lines are rendered from it; the client name, when the
 * agency shows it, is `inbox.client_name` (client_name_released) and the vendor's own line is the
 * scope section above.
 */
function MasterRfpSections({ json }: { json: Record<string, unknown> | null }) {
  if (!json || typeof json !== "object") {
    return <p className="text-sm text-vendor-muted">The agency did not add a full request to this one. Read the scope above.</p>
  }
  const projectName = typeof json.projectName === "string" ? json.projectName : ""
  const overview = typeof json.overview === "string" ? json.overview : ""
  const objectives = Array.isArray(json.objectives) ? json.objectives.filter((x) => typeof x === "string") : []
  const timeline = typeof json.timeline === "string" ? json.timeline : ""
  const requiredCriteria = normalizeBusinessCriteriaRequired(json.business_criteria_required)
  const requiredDesignationKeys = DESIGNATION_KEYS.filter((key) => requiredCriteria.designations[key] === true)
  const requiredInsuranceKeys = INSURANCE_KEYS.filter((key) => requiredCriteria.insurance[key]?.required === true)
  const hasRequiredCriteria =
    requiredDesignationKeys.length > 0 || requiredInsuranceKeys.length > 0 || requiredCriteria.insurance.coi_on_file

  return (
    <div className="space-y-6 text-sm text-vendor-foreground">
      <div>
        <h4 className="font-display font-bold text-vendor-foreground mb-1">Project</h4>
        <p>{projectName || "-"}</p>
      </div>
      {overview && (
        <div>
          <h4 className="font-display font-bold text-vendor-foreground mb-1">Overview</h4>
          <p className="leading-relaxed whitespace-pre-wrap">{overview}</p>
        </div>
      )}
      {objectives.length > 0 && (
        <div>
          <h4 className="font-display font-bold text-vendor-foreground mb-2">Objectives</h4>
          <ul className="list-disc list-inside space-y-1">
            {objectives.map((o, i) => (
              <li key={i}>{o}</li>
            ))}
          </ul>
        </div>
      )}
      {timeline && (
        <div className="flex gap-2 items-start">
          <Calendar className="w-4 h-4 text-vendor-muted/70 mt-0.5 shrink-0" />
          <div>
            <div className="font-mono text-2xs uppercase text-vendor-muted">Timeline (master)</div>
            <div>{timeline}</div>
          </div>
        </div>
      )}
      {hasRequiredCriteria && (
        <div>
          <h4 className="font-display font-bold text-vendor-foreground mb-2">Business criteria required</h4>
          {requiredDesignationKeys.length > 0 && (
            <ul className="list-disc list-inside space-y-1">
              {requiredDesignationKeys.map((key) => (
                <li key={key}>{DESIGNATION_LABELS[key]}</li>
              ))}
            </ul>
          )}
          {requiredInsuranceKeys.length > 0 && (
            <ul className="list-disc list-inside space-y-1 mt-1">
              {requiredInsuranceKeys.map((key) => {
                const minimum = requiredCriteria.insurance[key]?.minimum
                return (
                  <li key={key}>
                    {INSURANCE_LABELS[key]}
                    {minimum ? ` (minimum ${minimum})` : ""}
                  </li>
                )
              })}
            </ul>
          )}
          {requiredCriteria.insurance.coi_on_file && (
            <p className="mt-1">Certificate of insurance on file</p>
          )}
          {requiredCriteria.notes.trim() && (
            <p className="text-vendor-muted-strong mt-2 whitespace-pre-wrap">{requiredCriteria.notes}</p>
          )}
        </div>
      )}
    </div>
  )
}

const demoInbox: InboxRow = {
  id: "1",
  lead_org_id: "demo",
  scope_item_id: "s1",
  scope_item_name: "Video production",
  scope_item_description: "Full production for social and broadcast cutdowns.",
  estimated_budget: "$85k–$110k",
  timeline: "12 weeks from kickoff",
  agency_company_name: "LIGAMENT (demo)",
  status: "new",
  created_at: new Date().toISOString(),
  master_rfp_json: {
    projectName: "Sports Creator Series",
    overview: "Documentary-style creator content for a national sports narrative.",
    objectives: ["Grow audience among 18–34", "Deliver platform-native cuts"],
    timeline: "6 months rolling",
  },
}

export default function PartnerRfpDetailPage() {
  const params = useParams()
  const router = useRouter()
  const id = typeof params?.id === "string" ? params.id : ""
  const isDemo = isDemoMode()
  const demoIds = ["1", "2", "3"]
  const isDemoDetail = isDemo && demoIds.includes(id)

  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({})

  const [loading, setLoading] = useState(!isDemoDetail)
  const [error, setError] = useState<string | null>(null)
  const [inbox, setInbox] = useState<InboxRow | null>(
    isDemoDetail ? { ...demoInbox, id } : null
  )
  const [existing, setExisting] = useState<ResponseRow | null>(null)

  const [proposalText, setProposalText] = useState("")
  const [budgetAmount, setBudgetAmount] = useState("")
  const [budgetDraft, setBudgetDraft] = useState<BudgetDraft>({})
  const [proposalSections, setProposalSections] = useState<ProposalSections>({})
  const [budgetCurrency, setBudgetCurrency] = useState<string>("USD")
  const [budgetCurrencyOther, setBudgetCurrencyOther] = useState("")
  const [budgetLegacyHint, setBudgetLegacyHint] = useState<string | null>(null)
  const [timelineDuration, setTimelineDuration] = useState("")
  const [timelineUnit, setTimelineUnit] = useState<"Days" | "Weeks" | "Months">("Weeks")
  const [timelineLegacyHint, setTimelineLegacyHint] = useState<string | null>(null)
  const [termsDisclosure, setTermsDisclosure] = useState<TermsDisclosure>(emptyTermsDisclosure())
  const [termsErrors, setTermsErrors] = useState<TermsDisclosureValidationError[]>([])
  const [saveTermsAsDefault, setSaveTermsAsDefault] = useState(true)
  const [defaultTermsFromProfile, setDefaultTermsFromProfile] = useState<TermsDisclosure | null>(null)
  const [defaultTermsLoaded, setDefaultTermsLoaded] = useState(false)
  const [termsHydrated, setTermsHydrated] = useState(false)
  const [draftAttachments, setDraftAttachments] = useState<DraftAttachment[]>([])
  const [businessCriteriaResponses, setBusinessCriteriaResponses] = useState<BusinessCriteriaHolds>(
    withBusinessCriteriaDefaults(null)
  )
  const [businessCriteriaAcknowledgments, setBusinessCriteriaAcknowledgments] =
    useState<BusinessCriteriaAcknowledgments>(emptyAcknowledgments())
  /** Vendor's saved profile holds, fetched once for a fresh (no prior response) bid - powers the "Confirmed from your profile" badge. Portal path only; guest has no profile. */
  const [profileCriteriaHolds, setProfileCriteriaHolds] = useState<BusinessCriteriaHolds | null>(null)
  const [uploadingId, setUploadingId] = useState<string | null>(null)
  const [savingKind, setSavingKind] = useState<null | "draft" | "submitted">(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [bidSubmittedModalOpen, setBidSubmittedModalOpen] = useState(false)
  const [bidSubmittedModalIsRevision, setBidSubmittedModalIsRevision] = useState(false)
  const [versions, setVersions] = useState<ResponseVersion[]>([])
  const [historyOpen, setHistoryOpen] = useState(true)
  const [changeNotes, setChangeNotes] = useState("")
  const [activeTab, setActiveTab] = useState<"status" | "rfp" | "bid">("bid")
  const [partnerIntent, setPartnerIntent] = useState<PartnerIntent | null>(null)
  const [isSavingIntent, setIsSavingIntent] = useState(false)
  const [intentError, setIntentError] = useState<string | null>(null)
  const [ndaGateBlocked, setNdaGateBlocked] = useState(false)
  const [ndaNotifyBusy, setNdaNotifyBusy] = useState(false)
  const [ndaNotifyMessage, setNdaNotifyMessage] = useState<string | null>(null)

  /** F1: controlled open/closed state for the four collapsible bid-form sections - no
   *  persistence, every page load defaults everything open. */
  const [openSections, setOpenSections] = useState<Record<"bidResponse" | "attachments" | "terms" | "criteria", boolean>>({
    bidResponse: true,
    attachments: true,
    terms: true,
    criteria: true,
  })
  const toggleSection = useCallback((key: "bidResponse" | "attachments" | "terms" | "criteria") => {
    setOpenSections((s) => ({ ...s, [key]: !s[key] }))
  }, [])

  /** F1 autosave (portal only): a ref, not state, so a genuine user edit can be recorded
   *  without an extra render or racing the effect that reads it. Set to true inside every
   *  state-mutating handler a real user interaction calls - never inferred from a bare
   *  effect watching form state, which would risk firing on server-fetched hydration. */
  const formTouchedRef = useRef(false)
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [autosaveStatus, setAutosaveStatus] = useState<{
    state: "idle" | "pending" | "saved" | "unsaved"
    savedAt: string | null
  }>({ state: "idle", savedAt: null })

  const updateDraft = useCallback((draftId: string, patch: Partial<DraftAttachment>) => {
    formTouchedRef.current = true
    setDraftAttachments((prev) => prev.map((d) => (d.id === draftId ? { ...d, ...patch } : d)))
  }, [])

  const removeDraft = useCallback((draftId: string) => {
    formTouchedRef.current = true
    setDraftAttachments((prev) => prev.filter((d) => d.id !== draftId))
  }, [])

  const addDraft = useCallback(() => {
    formTouchedRef.current = true
    setDraftAttachments((prev) => (prev.length >= 6 ? prev : [...prev, newDraft()]))
  }, [])

  const updateBusinessCriteriaDesignation = (key: DesignationKey, patch: Partial<DesignationHolds>) => {
    formTouchedRef.current = true
    setBusinessCriteriaResponses((prev) => ({
      ...prev,
      designations: { ...prev.designations, [key]: { ...prev.designations[key], ...patch } },
    }))
  }

  const updateBusinessCriteriaInsurance = (key: InsuranceKey, patch: Partial<InsuranceHolds>) => {
    formTouchedRef.current = true
    setBusinessCriteriaResponses((prev) => ({
      ...prev,
      insurance: { ...prev.insurance, [key]: { ...prev.insurance[key], ...patch } },
    }))
  }

  const updateBusinessCriteriaCoi = (coi_on_file: boolean) => {
    formTouchedRef.current = true
    setBusinessCriteriaResponses((prev) => ({
      ...prev,
      insurance: { ...prev.insurance, coi_on_file },
    }))
  }

  const setBusinessCriteriaAcknowledgment = (
    kind: "designation" | "insurance" | "coi",
    key: string | null,
    reason: string | null
  ) => {
    formTouchedRef.current = true
    setBusinessCriteriaAcknowledgments((prev) => {
      const next: BusinessCriteriaAcknowledgments = {
        designations: { ...prev.designations },
        insurance: { ...prev.insurance },
        coi: prev.coi,
      }
      if (kind === "coi") {
        next.coi = reason == null ? undefined : { status: "cannot_meet", reason }
      } else if (kind === "designation" && key) {
        const d = next.designations as Record<string, { status: "cannot_meet"; reason: string }>
        if (reason == null) delete d[key]
        else d[key] = { status: "cannot_meet", reason }
      } else if (kind === "insurance" && key) {
        const i = next.insurance as Record<string, { status: "cannot_meet"; reason: string }>
        if (reason == null) delete i[key]
        else i[key] = { status: "cannot_meet", reason }
      }
      return next
    })
  }

  const confirmAllRequiredCriteria = () => {
    formTouchedRef.current = true
    const req = requiredCriteria
    setBusinessCriteriaResponses((prev) => {
      const designations = { ...prev.designations }
      for (const key of DESIGNATION_KEYS) {
        if (req.designations[key] === true && getDesignationPriority(req, key) === "required") {
          designations[key] = { ...designations[key], holds: true }
        }
      }
      const insurance = { ...prev.insurance }
      for (const key of INSURANCE_KEYS) {
        if (req.insurance[key]?.required === true && getInsurancePriority(req, key) === "required") {
          insurance[key] = { ...insurance[key], has_coverage: true }
        }
      }
      if (req.insurance.coi_on_file === true && getCoiPriority(req) === "required") {
        insurance.coi_on_file = true
      }
      return { ...prev, designations, insurance }
    })
    setBusinessCriteriaAcknowledgments(emptyAcknowledgments())
  }

  useEffect(() => {
    if (isDemoDetail) {
      setLoading(false)
      return
    }
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      setTermsHydrated(false)
      try {
        const res = await fetch(`/api/partner/rfps/${id}`, { cache: "no-store", credentials: "same-origin" })
        const data = await res.json().catch(() => ({}))
        if (res.status === 403 && data?.error === "nda_required") {
          if (!cancelled) {
            const blockedInbox = (data?.inbox || {}) as Partial<InboxRow>
            setInbox({
              id,
              lead_org_id: "",
              scope_item_id: "",
              scope_item_name: blockedInbox.scope_item_name || "Confidential RFP",
              scope_item_description: null,
              estimated_budget: null,
              timeline: null,
              master_rfp_json: (blockedInbox.master_rfp_json || {}) as Record<string, unknown>,
              agency_company_name: blockedInbox.agency_company_name || "Lead agency",
              status: "new",
              created_at: new Date().toISOString(),
              nda_gate_enforced: true,
              nda_confirmed_at: null,
            })
            setNdaGateBlocked(true)
            setError(null)
          }
          return
        }
        if (!res.ok) throw new Error((data?.error as string) || "Could not load RFP")
        if (!cancelled) {
          setNdaGateBlocked(false)
          setInbox(data.inbox as InboxRow)
          setPartnerIntent(((data.inbox as InboxRow)?.partner_intent as PartnerIntent | null) || null)
          const r = data.response as ResponseRow | null
          const versionRows = (data.versions || []) as ResponseVersion[]
          setVersions(versionRows)
          if (r) {
            setExisting(r)
            setProposalText(r.proposal_text || "")
            const bp = parseBudgetProposal(r.budget_proposal || "")
            setBudgetAmount(bp.amount)
            setBudgetCurrency(bp.currency)
            setBudgetCurrencyOther(bp.customOther)
            setBudgetLegacyHint(bp.legacyHint)
            const tp = parseTimelineProposal(r.timeline_proposal || "")
            setTimelineDuration(tp.duration)
            setTimelineUnit(tp.unit)
            setTimelineLegacyHint(tp.legacyHint)
            const att = Array.isArray(r.attachments) ? r.attachments : []
            setDraftAttachments(att.length > 0 ? savedToDrafts(att as SavedAttachment[]) : [])
            setBusinessCriteriaResponses(withBusinessCriteriaDefaults(r.business_criteria_responses))
            setBusinessCriteriaAcknowledgments(normalizeAcknowledgments(r.business_criteria_acknowledgments))
            setProposalSections(normalizeProposalSections(r.proposal_sections))
            setBudgetDraft(
              seedBudgetDraft(
                readCategoriesFromMasterRfpJson((data.inbox as InboxRow)?.master_rfp_json),
                normalizeBudgetLines(r.budget_lines)
              )
            )
          } else {
            setExisting(null)
            setProposalText("")
            setBudgetAmount("")
            setBudgetCurrency("USD")
            setBudgetCurrencyOther("")
            setBudgetLegacyHint(null)
            setTimelineDuration("")
            setTimelineUnit("Weeks")
            setTimelineLegacyHint(null)
            setDraftAttachments([])
            setProposalSections({})
            setBudgetDraft(emptyBudgetDraft(readCategoriesFromMasterRfpJson((data.inbox as InboxRow)?.master_rfp_json)))
            setBusinessCriteriaAcknowledgments(emptyAcknowledgments())
            setVersions([])

            // Profile prefill (S4-1, portal path only - guest has no profile). A fresh bid
            // (no prior response on this RFP) seeds from the vendor's saved business
            // criteria; profileCriteriaHolds is kept alongside so the UI can badge which
            // fields came from the profile vs. were typed fresh.
            try {
              const supabase = createClient()
              const { data: auth } = await supabase.auth.getUser()
              if (auth?.user && !cancelled) {
                const { data: profileRow } = await supabase
                  .from("profiles")
                  .select("business_criteria")
                  .eq("id", auth.user.id)
                  .maybeSingle()
                const prefill = withBusinessCriteriaDefaults(profileRow?.business_criteria ?? null)
                if (!cancelled) {
                  setProfileCriteriaHolds(prefill)
                  setBusinessCriteriaResponses(prefill)
                }
              } else if (!cancelled) {
                setBusinessCriteriaResponses(withBusinessCriteriaDefaults(null))
              }
            } catch (prefillErr) {
              console.error("[partner/rfps] profile business_criteria prefill failed", prefillErr)
              if (!cancelled) setBusinessCriteriaResponses(withBusinessCriteriaDefaults(null))
            }
          }
        }
      } catch (e) {
        console.error("[partner/rfps] initial GET /api/partner/rfps/[id] failed", {
          inboxId: id,
          message: e instanceof Error ? e.message : String(e),
        })
        if (!cancelled) setError(sayError(e, "Failed to load"))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [id, isDemoDetail])

  /** Signed-in partner's saved default terms ("handle compliance once") - fetched once per
   *  mount, independent of which RFP is open, via the browser client per this repo's
   *  preferred data-fetching pattern. */
  useEffect(() => {
    if (isDemoDetail) {
      setDefaultTermsLoaded(true)
      return
    }
    let cancelled = false
    ;(async () => {
      try {
        const supabase = createClient()
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (!user) return
        const { data: profile } = await readOwnProfile<{ default_terms: unknown }>(supabase, user.id, "default_terms")
        if (!cancelled && profile?.default_terms) {
          setDefaultTermsFromProfile(withTermsDisclosureDefaults(profile.default_terms))
        }
      } catch (e) {
        console.error("[partner/rfps] default_terms fetch failed", { message: e instanceof Error ? e.message : String(e) })
      } finally {
        if (!cancelled) setDefaultTermsLoaded(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isDemoDetail])

  /** Prefills the terms disclosure form once both this RFP's existing bid (if any) and the
   *  partner's saved defaults have loaded. Existing bid data wins; otherwise falls back to
   *  saved defaults, with a legacy payment_terms.deposit_required_pct merged in so editing a
   *  pre-feature bid doesn't ask the vendor to retype data they already gave. Runs once per
   *  RFP (termsHydrated resets on id change above) so it never clobbers in-progress edits. */
  useEffect(() => {
    if (loading || termsHydrated) return
    if (isDemoDetail) {
      setTermsHydrated(true)
      return
    }
    if (!defaultTermsLoaded) return
    if (existing?.terms_disclosure) {
      setTermsDisclosure(withTermsDisclosureDefaults(existing.terms_disclosure))
      setSaveTermsAsDefault(!defaultTermsFromProfile)
    } else {
      const legacyDepositRaw = existing ? parsePaymentTerms(existing.payment_terms).deposit_required_pct : ""
      const legacyDeposit = legacyDepositRaw.trim() !== "" ? Number(legacyDepositRaw) : null
      const base = defaultTermsFromProfile || emptyTermsDisclosure()
      setTermsDisclosure(
        Number.isFinite(legacyDeposit)
          ? mergeLegacyPaymentTermsIntoDisclosure(base, { deposit_required_pct: legacyDeposit })
          : base
      )
      setSaveTermsAsDefault(!defaultTermsFromProfile)
    }
    setTermsHydrated(true)
  }, [loading, isDemoDetail, existing, defaultTermsFromProfile, defaultTermsLoaded, termsHydrated])

  /** No separate awarded-state Submission History branch — it lives under Status & Feedback. Open that tab for terminal outcomes so history is visible (default tab is My Bid).
   *
   *  R1: only on the TRANSITION into a terminal status, not on every render that observes one.
   *  Previously a vendor viewing an awarded bid could not stay on any other tab, because every
   *  refetch re-read the same "awarded" and pulled them back. Now the outcome opens the tab the
   *  moment it lands, then leaves them alone. */
  const terminalStatusHandledRef = useRef<string | null>(null)
  useEffect(() => {
    if (loading || isDemoDetail) return
    const st = existing?.status
    if (st !== "awarded" && st !== "declined") return
    const marker = `${id}:${st}`
    if (terminalStatusHandledRef.current === marker) return
    terminalStatusHandledRef.current = marker
    setActiveTab("status")
  }, [loading, isDemoDetail, existing?.status, id])

  /** Session + `profiles.role === partner` only — no subscription / plan checks. */
  const ensurePartnerAuth = useCallback(async (): Promise<boolean> => {
    if (isDemoDetail) return true
    const supabase = createClient()
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser()
    if (authErr) {
      console.error("[partner/rfps] ensurePartnerAuth getUser failed", { message: authErr.message })
      setSubmitError("Could not verify session. Try signing in again.")
      return false
    }
    if (!user) {
      const returnPath =
        typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/partner/rfps"
      router.push(`/auth/login?redirect=${encodeURIComponent(returnPath)}`)
      return false
    }
    const { data: profile, error: profileErr } = await supabase.from("profiles").select("role, active_role").eq("id", user.id).maybeSingle()
    if (profileErr) {
      console.error("[partner/rfps] ensurePartnerAuth profile select failed", {
        userId: user.id,
        message: profileErr.message,
        code: profileErr.code,
      })
      setSubmitError("Could not verify your account. Try again.")
      return false
    }
    const isPartner = profile?.role === "partner" || profile?.active_role === "partner"
    if (!isPartner) {
      setSubmitError("Only vendor accounts can send a bid. Your bid was not sent. Switch to your vendor account, or sign in with it.")
      return false
    }
    return true
  }, [isDemoDetail, router])

  /**
   * R1: picks the DEFAULT tab, once per RFP, and never again.
   *
   * This effect used to call setActiveTab unconditionally on every run, with `inbox` and
   * `existing?.status` in its dependency list. `inbox` is a fresh object on every refetch, and
   * `existing.status` changes the moment a draft is first saved - so a vendor typing on My Bid
   * was thrown back to Status & Feedback by their own autosave. Deterministically, in fact: an
   * unanswered RFP has currentStatus "new", which is not in the submitted list, so
   * shouldDefaultToStatus is true; the first autosave flips existing from null to a row and
   * re-runs the effect, which then reasserts "status" over whatever tab the vendor was on.
   *
   * A default is a starting position, not an invariant to re-impose. It is applied once per
   * RFP id (not once per mount - the App Router reuses this component when navigating between
   * two RFPs, so a ref alone would leave the second one on the first one's tab), and after that
   * the tab moves only when the vendor moves it.
   */
  const tabDefaultAppliedForRef = useRef<string | null>(null)
  useEffect(() => {
    if (loading || !inbox) return
    if (tabDefaultAppliedForRef.current === id) return
    tabDefaultAppliedForRef.current = id
    const currentStatus =
      existing?.status || (inbox.status === "bid_submitted" ? "submitted" : inbox.status)
    const shouldDefaultToStatus =
      !!existing?.agency_feedback ||
      (Boolean(currentStatus) && !["submitted", "bid_submitted", "draft"].includes(currentStatus))
    // A request nobody has answered opens on the request itself. "Current status: New" told a
    // first-time vendor nothing, and nothing on that tab said how to bid.
    const unanswered = !existing && ["new", "viewed"].includes(currentStatus)
    setActiveTab(unanswered ? "rfp" : shouldDefaultToStatus ? "status" : "bid")
  }, [loading, inbox, existing?.agency_feedback, existing?.status, inbox?.status, id])

  /** P2-1. Empty for every RFP that defines no categories, and for every RFP at all before
   *  migration 072 - in which case every budget surface below behaves exactly as it did
   *  before this feature existed. Declared here, above save(), so the submit path and the
   *  render path read the same list. */
  const budgetCategories = useMemo(
    () => readCategoriesFromMasterRfpJson(inbox?.master_rfp_json),
    [inbox]
  )
  const hasBudgetCategories = budgetCategories.length > 0
  // P2-4. False for every RFP that did not opt in, every RFP with no deadline, and every RFP at
  // all before migration 076 - which is today's behavior exactly.
  const biddingClosed = isBiddingClosed({
    close_bidding_at_deadline: inbox?.close_bidding_at_deadline,
    response_deadline: inbox?.response_deadline,
  })
  const budgetCategoryTotal = draftGrandTotal(budgetCategories, budgetDraft)
  const budgetCategoryCompleteness = countCategoryCompleteness(budgetCategories, draftEnteredKeys(budgetDraft))

  const save = async (
    status: "draft" | "submitted",
    opts?: { silent?: boolean; keepStatus?: boolean }
  ): Promise<boolean> => {
    const silent = opts?.silent === true
    if (!silent) {
      setSubmitError(null)
      setSuccessMsg(null)
    }
    if (isDemoDetail) {
      if (status === "submitted") {
        const inboxStatus = inbox?.status ?? "new"
        const pre = existing?.status || (inboxStatus === "bid_submitted" ? "submitted" : inboxStatus)
        setBidSubmittedModalIsRevision(["under_review", "shortlisted", "meeting_requested"].includes(pre))
        setBidSubmittedModalOpen(true)
      } else if (!silent) {
        setSuccessMsg("Demo mode - draft not saved.")
      }
      return true
    }
    if (biddingClosed) {
      if (!silent) setSubmitError(BIDDING_CLOSED_VENDOR_MESSAGE)
      return false
    }
    const authOk = await ensurePartnerAuth()
    if (!authOk) return false

    // One source per number (P2-1): with categories defined, the stored budget_proposal total
    // IS the sum of the categories. There is never a second editable total that could disagree
    // with the breakdown beneath it. Without categories this is untouched, exactly as today.
    const budget_proposal = buildBudgetProposalForSave(
      hasBudgetCategories ? String(budgetCategoryTotal) : budgetAmount,
      budgetCurrency,
      budgetCurrencyOther,
      hasBudgetCategories ? null : budgetLegacyHint
    )
    const budget_lines = buildBudgetLinesForSave(budgetCategories, budgetDraft, budgetCurrency)
    const timeline_proposal = buildTimelineProposalForSave(
      timelineDuration,
      timelineUnit,
      timelineLegacyHint
    )

    if (status === "submitted") {
      if (!proposalText.trim()) {
        setOpenSections((s) => ({ ...s, bidResponse: true }))
        if (!silent) setSubmitError("Proposal text is required to submit.")
        return false
      }
      // Category completeness is checked BEFORE the total, because "one category is blank" is
      // a more useful thing to be told than "your total is 0". An honest 0 in a category is a
      // complete answer (the container test) - only an empty field is incomplete.
      if (hasBudgetCategories && budgetCategoryCompleteness.open > 0) {
        setOpenSections((s) => ({ ...s, bidResponse: true }))
        if (!silent) {
          setSubmitError(
            `Budget: ${budgetCategoryCompleteness.open} of ${budgetCategoryCompleteness.total} categories still need a number. Enter 0 for anything that genuinely costs nothing.`
          )
        }
        return false
      }
      if (!isBudgetValidForSubmit(budget_proposal)) {
        setOpenSections((s) => ({ ...s, bidResponse: true }))
        if (!silent) {
          setSubmitError(
            hasBudgetCategories
              ? "Budget: your category subtotals add up to nothing. At least one category needs a real amount."
              : "Budget: enter a positive amount, choose a currency, and if you pick Other, specify the currency or region."
          )
        }
        return false
      }
      if (!isTimelineValidForSubmit(timeline_proposal)) {
        setOpenSections((s) => ({ ...s, bidResponse: true }))
        if (!silent) setSubmitError("Timeline: enter a positive duration and choose Days, Weeks, or Months.")
        return false
      }
    }

    const termsRequired = inbox?.require_terms_disclosure === true
    // Drafts never block on terms completeness (matches proposal/budget/timeline above,
    // which are also submitted-only checks) - only final submission enforces the
    // requirement, and only when this RFP actually requires disclosure.
    const termsValidation = validateTermsDisclosure(termsDisclosure, status === "submitted" && termsRequired)
    if (status === "submitted" && !termsValidation.ok) {
      setTermsErrors(termsValidation.errors)
      setOpenSections((s) => ({ ...s, terms: true }))
      if (!silent) setSubmitError("Please complete the required term disclosures before submitting.")
      return false
    }
    setTermsErrors([])
    const terms_disclosure =
      status === "submitted"
        ? (termsValidation as { ok: true; value: TermsDisclosure | null }).value
        : isTermsDisclosureStarted(termsDisclosure)
          ? termsDisclosure
          : null

    setSavingKind(status)
    try {
      const attachments = draftsToPayload(draftAttachments)
      const hasAcknowledgments =
        Object.keys(businessCriteriaAcknowledgments.designations || {}).length > 0 ||
        Object.keys(businessCriteriaAcknowledgments.insurance || {}).length > 0 ||
        businessCriteriaAcknowledgments.coi != null
      const payload = {
        proposal_text: proposalText,
        budget_proposal,
        timeline_proposal,
        terms_disclosure,
        attachments,
        business_criteria_responses: businessCriteriaResponses,
        // Write guard (P2-1): only sent when this RFP actually uses categories and the vendor
        // answered at least one, so requests shaped like today's never carry this key and the
        // API never has to touch a column migration 072 may not have created yet.
        ...(budget_lines ? { budget_lines } : {}),
        // Write guard (P2-2): only sent when the vendor actually wrote a guided section.
        ...(() => {
          const sections = buildProposalSectionsForSave(proposalSections)
          return sections ? { proposal_sections: sections } : {}
        })(),
        // Write guard (S4-1): only sent when the vendor actually recorded a cannot-meet
        // reason, so requests shaped like today's never carry this key.
        ...(hasAcknowledgments ? { business_criteria_acknowledgments: businessCriteriaAcknowledgments } : {}),
        // 121 (S1): the autosave sends no status, so a content save never changes the bid's
        // status (it used to post "draft" and demote a shortlisted bid within two seconds).
        ...(opts?.keepStatus ? {} : { status }),
        change_notes: changeNotes,
      }
      const res = await fetch(`/api/partner/rfps/${id}/response`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.error || "Failed to save your bid")
      }
      if (data.response) {
        const row = data.response as ResponseRow
        const vRes = await fetch(`/api/partner/rfps/${id}`, { cache: "no-store", credentials: "same-origin" })
        const vData = await vRes.json().catch(() => ({}))
        if (vRes.ok) {
          setVersions((vData.versions || []) as ResponseVersion[])
        } else {
          console.error("[partner/rfps] refetch versions after save failed", {
            inboxId: id,
            status: vRes.status,
            error: (vData as { error?: string }).error,
          })
        }
        if (status === "submitted") setChangeNotes("")
        setExisting(row)
        const bp = parseBudgetProposal(row.budget_proposal || "")
        setBudgetAmount(bp.amount)
        setBudgetCurrency(bp.currency)
        setBudgetCurrencyOther(bp.customOther)
        setBudgetLegacyHint(bp.legacyHint)
        const tp = parseTimelineProposal(row.timeline_proposal || "")
        setTimelineDuration(tp.duration)
        setTimelineUnit(tp.unit)
        setTimelineLegacyHint(tp.legacyHint)
        if (row.terms_disclosure) setTermsDisclosure(withTermsDisclosureDefaults(row.terms_disclosure))
        const att = Array.isArray(row.attachments) ? row.attachments : []
        setDraftAttachments(att.length > 0 ? savedToDrafts(att as SavedAttachment[]) : [])
      }
      if (status === "submitted") {
        const inboxStatus = inbox?.status ?? "new"
        const preSubmitStatus =
          existing?.status || (inboxStatus === "bid_submitted" ? "submitted" : inboxStatus)
        if (!silent) {
          setBidSubmittedModalIsRevision(
            ["under_review", "shortlisted", "meeting_requested"].includes(preSubmitStatus)
          )
          setBidSubmittedModalOpen(true)
        }
        if (saveTermsAsDefault && terms_disclosure) {
          try {
            const supabase = createClient()
            const {
              data: { user },
            } = await supabase.auth.getUser()
            if (user) {
              const { error: defaultTermsErr } = await supabase
                .from("profiles")
                .update({ default_terms: terms_disclosure })
                .eq("id", user.id)
              if (defaultTermsErr) {
                console.error("[partner/rfps] save default_terms failed", { message: defaultTermsErr.message })
              } else {
                setDefaultTermsFromProfile(withTermsDisclosureDefaults(terms_disclosure))
              }
            }
          } catch (e) {
            console.error("[partner/rfps] save default_terms failed", { message: e instanceof Error ? e.message : String(e) })
          }
        }
      } else if (!silent) {
        setSuccessMsg("Draft saved. You can return anytime to finish and submit.")
      }
      if (status === "submitted" && inbox) {
        // 121 (S1): the server keeps an agency status (shortlisted, meeting requested) on a
        // resubmission, so show what it saved rather than assuming "submitted".
        const savedStatus = (data.response as ResponseRow | undefined)?.status || "submitted"
        if (savedStatus === "submitted") setInbox({ ...inbox, status: "bid_submitted" })
        setExisting((prev) => (prev ? { ...prev, status: savedStatus } : prev))
      }
      return true
    } catch (e) {
      console.error("[partner/rfps] save error:", e)
      if (!silent) setSubmitError(sayError(e, "Save failed. Check your connection and try again."))
      return false
    } finally {
      setSavingKind(null)
    }
  }

  // F1 autosave (portal only): null-safe duplicate of the canEdit computation below - needed
  // because hooks must be declared before the loading/error early returns further down, at
  // which point `inbox` may still be null. Mirrors the same status list; intentional
  // duplication of a pure boolean check (same pattern as the criteria compliance duplication),
  // not a second source of truth.
  const currentStatusForAutosave = existing?.status || (inbox?.status === "bid_submitted" ? "submitted" : inbox?.status)
  const canEditForAutosave =
    isDemoDetail ||
    (!!currentStatusForAutosave &&
      ["submitted", "under_review", "shortlisted", "meeting_requested", "draft", "new", "viewed", "bid_submitted", "feedback_received"].includes(
        currentStatusForAutosave
      ))

  useEffect(() => {
    if (!canEditForAutosave || isDemoDetail || biddingClosed) return
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current)
    if (formTouchedRef.current) {
      setAutosaveStatus((prev) => (prev.state === "pending" ? prev : { state: "pending", savedAt: prev.savedAt }))
    }
    autosaveTimerRef.current = setTimeout(() => {
      if (!formTouchedRef.current) return
      if (savingKind !== null) return // suspended while a manual save/submit is already in flight
      formTouchedRef.current = false
      void save("draft", { silent: true, keepStatus: true }).then((ok) => {
        setAutosaveStatus((prev) => ({
          state: ok ? "saved" : "unsaved",
          savedAt: ok ? new Date().toISOString() : prev.savedAt,
        }))
      })
    }, 2000)
    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    proposalText,
    budgetAmount,
    budgetCurrency,
    budgetCurrencyOther,
    timelineDuration,
    timelineUnit,
    termsDisclosure,
    businessCriteriaResponses,
    businessCriteriaAcknowledgments,
    draftAttachments,
    changeNotes,
    savingKind,
    canEditForAutosave,
    isDemoDetail,
  ])

  const onFileForDraft = async (draftId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) {
      return
    }
    formTouchedRef.current = true
    const authOk = await ensurePartnerAuth()
    if (!authOk) return
    setUploadingId(draftId)
    setSubmitError(null)
    try {
      const sent = await sendUpload<{ url: string; filename?: string }>("/api/partner/rfp-bid/upload", file, "document", { inboxId: id })
      if (!sent.ok) throw new Error(sent.message)
      const result = sent.data
      updateDraft(draftId, {
        storedUrl: result.url as string,
        fileName: (result.filename as string) || file.name,
        urlInput: "",
        source: "file",
      })
    } catch (err) {
      console.error("[partner/rfps] rfp-bid upload failed", {
        inboxId: id,
        draftId,
        message: err instanceof Error ? err.message : String(err),
      })
      setSubmitError(sayError(err, "Upload failed"))
    } finally {
      setUploadingId(null)
      const ref = fileRefs.current[draftId]
      if (ref) ref.value = ""
    }
  }

  if (loading) {
    return (
      <PartnerChrome>
        <div className="max-w-4xl mx-auto py-16 flex flex-col items-center gap-3">
          <Loader2 className="w-8 h-8 animate-spin text-vendor-foreground" />
          <p className="font-mono text-sm text-vendor-muted-strong">Loading RFP…</p>
        </div>
      </PartnerChrome>
    )
  }

  if (error || !inbox) {
    return (
      <PartnerChrome>
        <div className="max-w-4xl mx-auto py-8">
          <Link href="/partner/rfps" className="font-mono text-xs text-vendor-muted hover:text-vendor-foreground mb-6 inline-block">
            ← Back to Open RFPs
          </Link>
          <div className="bg-vendor-surface rounded-xl border border-red-200 p-8 text-red-800">{error || "Not found"}</div>
        </div>
      </PartnerChrome>
    )
  }

  if (ndaGateBlocked && inbox) {
    const ndaLink =
      ((inbox.master_rfp_json || {}) as Record<string, unknown>)?.nda_link?.toString?.() || ""
    return (
      <PartnerChrome>
        <div className="max-w-3xl mx-auto py-8 space-y-5">
          <Link href="/partner/rfps" className="font-mono text-xs text-vendor-muted hover:text-vendor-foreground inline-flex items-center gap-1">
            ← Back to Open RFPs
          </Link>
          <div className="bg-vendor-surface rounded-xl border border-amber-200 p-6">
            <h1 className="font-display font-bold text-2xl text-vendor-foreground">This request needs a signed non-disclosure agreement (NDA)</h1>
            <p className="mt-3 text-sm text-vendor-foreground">
              Sign the NDA document and notify {inbox.agency_company_name || "the agency"} when complete. They will confirm and unlock your access.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Button
                type="button"
                onClick={async () => {
                  setNdaNotifyBusy(true)
                  setNdaNotifyMessage(null)
                  try {
                    const res = await fetch(`/api/partner/rfps/${id}/nda-notify`, { method: "POST" })
                    const payload = await res.json().catch(() => ({}))
                    if (!res.ok) throw new Error(payload?.error || "Failed to notify agency")
                    setNdaNotifyMessage("Agency notified. You'll receive an email when your access is confirmed.")
                  } catch (notifyError) {
                    setNdaNotifyMessage(
                      sayError(notifyError, "Could not notify agency right now.")
                    )
                  } finally {
                    setNdaNotifyBusy(false)
                  }
                }}
                disabled={ndaNotifyBusy}
                className="bg-vendor-foreground text-white hover:bg-vendor-foreground/90"
              >
                {ndaNotifyBusy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
                I have signed the NDA - notify the agency
              </Button>
              {ndaLink && (
                <Button variant="vendor-outline" asChild>
                  <a href={ndaLink} target="_blank" rel="noreferrer noopener">
                    View NDA
                  </a>
                </Button>
              )}
            </div>
            {ndaNotifyMessage && <p className="mt-4 text-sm text-vendor-foreground">{ndaNotifyMessage}</p>}
          </div>
        </div>
      </PartnerChrome>
    )
  }

  const sentAt = new Date(inbox.created_at).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })

  const currentStatus = existing?.status || (inbox.status === "bid_submitted" ? "submitted" : inbox.status)
  const showIntentSection = ["pending", "new", "under_review"].includes(currentStatus)
  const canEdit =
    isDemoDetail ||
    ["submitted", "under_review", "shortlisted", "meeting_requested", "draft", "new", "viewed", "bid_submitted", "feedback_received"].includes(
      currentStatus
    )
  const feedbackUpdatedAt = existing?.feedback_updated_at ? new Date(existing.feedback_updated_at).toLocaleString() : null
  const activityTimeline = buildBidTimeline({
    rfpSentAt: inbox.created_at,
    submittedAt: existing?.submitted_at ?? null,
    feedbackAt: existing?.agency_feedback ? existing.feedback_updated_at ?? null : null,
    awardedAt: inbox.awarded_at ?? null,
  })
  const responseDeadlineLabel = formatDeadlineDate(inbox.response_deadline)
  const deadlineStateLabel = biddingClosed ? BIDDING_CLOSED_BADGE : null
  /** Migration 099's two closure statuses, or null. Read off the INBOX row, never
   *  off the response: closure only ever lands on a row that has no response.
   *
   *  TYPED AS THE UNION RATHER THAN string, so closureVendorNotice() below is reached with
   *  the value the guard already proved rather than with a cast. */
  const rfpClosureState: RfpClosureStatus | null = isRfpClosureStatus(inbox.status) ? inbox.status : null
  const responseDeadlineUrgency = getDeadlineUrgency(inbox.response_deadline)

  const requiredCriteria = normalizeBusinessCriteriaRequired(
    (inbox.master_rfp_json as Record<string, unknown> | null)?.business_criteria_required
  )
  const requiredDesignationKeysForBid = DESIGNATION_KEYS.filter((key) => requiredCriteria.designations[key] === true)
  const requiredInsuranceKeysForBid = INSURANCE_KEYS.filter((key) => requiredCriteria.insurance[key]?.required === true)
  const hasRequiredCriteriaForBid =
    requiredDesignationKeysForBid.length > 0 || requiredInsuranceKeysForBid.length > 0 || requiredCriteria.insurance.coi_on_file
  // F1: the old "Required by this agency" wrapper (terms + tiered criteria sharing one heading)
  // is dismantled - Terms and Business criteria are now separate BidFormCollapsibleSection
  // instances (see the "bid" tab render below). hasCriteriaTierData mirrors
  // hasExplicitPriorityData(requiredCriteria), the same check BusinessCriteriaRequirementBlock
  // makes internally, so the tiered-vs-legacy branch below never disagrees with the component's
  // own null-render behavior.
  const termsRequired = inbox.require_terms_disclosure === true
  const hasCriteriaTierData = hasExplicitPriorityData(requiredCriteria)

  // F1: page-level compliance call - same pure function BusinessCriteriaRequirementBlock calls
  // internally to render its own "N of M required confirmed" line, so the collapsed-header
  // summary can never disagree with it (intentional duplication of a pure/deterministic call).
  const compliance = computeRequirementCompliance(requiredCriteria, businessCriteriaResponses, businessCriteriaAcknowledgments, {
    designations: DESIGNATION_LABELS,
    insurance: INSURANCE_LABELS,
  })
  const criteriaSummaryLabel = getCriteriaSummaryLabel(
    compliance.hasTierData,
    compliance.requiredTotalCount,
    compliance.requiredConfirmedCount
  )
  // Legacy (untiered) business-criteria confirmation count - driven by the exact same state
  // (businessCriteriaResponses, requiredDesignationKeysForBid, requiredInsuranceKeysForBid)
  // already powering the legacy block's checkboxes below, not a new data source.
  const legacyDesignationConfirmed = requiredDesignationKeysForBid.filter((k) => businessCriteriaResponses.designations[k].holds).length
  const legacyInsuranceConfirmed = requiredInsuranceKeysForBid.filter((k) => businessCriteriaResponses.insurance[k].has_coverage).length
  const legacyCoiRequired = requiredCriteria.insurance.coi_on_file === true
  const legacyCoiConfirmed = legacyCoiRequired && businessCriteriaResponses.insurance.coi_on_file ? 1 : 0
  const legacyCriteriaTotal = requiredDesignationKeysForBid.length + requiredInsuranceKeysForBid.length + (legacyCoiRequired ? 1 : 0)
  const legacyCriteriaConfirmed = legacyDesignationConfirmed + legacyInsuranceConfirmed + legacyCoiConfirmed
  const legacyCriteriaSummaryLabel = getCriteriaSummaryLabel(true, legacyCriteriaTotal, legacyCriteriaConfirmed)
  const criteriaOpenCount = hasCriteriaTierData
    ? compliance.requiredTotalCount - compliance.requiredConfirmedCount
    : hasRequiredCriteriaForBid
      ? legacyCriteriaTotal - legacyCriteriaConfirmed
      : 0

  const termsReadiness = getTermsReadiness(termsDisclosure, termsRequired)
  const proposalMissingForReadiness = !proposalText.trim()
  const budgetInvalidForReadiness = !isBudgetValidForSubmit(
    buildBudgetProposalForSave(
      hasBudgetCategories ? String(budgetCategoryTotal) : budgetAmount,
      budgetCurrency,
      budgetCurrencyOther,
      hasBudgetCategories ? null : budgetLegacyHint
    )
  )
  const timelineInvalidForReadiness = !isTimelineValidForSubmit(
    buildTimelineProposalForSave(timelineDuration, timelineUnit, timelineLegacyHint)
  )
  const readiness = computeReadinessLabel(
    proposalMissingForReadiness ? 1 : 0,
    // With categories, the total is derived, so an invalid total is always a symptom of an
    // incomplete category - counting both would report the same gap twice.
    hasBudgetCategories ? 0 : budgetInvalidForReadiness ? 1 : 0,
    budgetCategoryCompleteness.open,
    timelineInvalidForReadiness ? 1 : 0,
    termsRequired && !termsReadiness.satisfied ? 1 : 0,
    criteriaOpenCount
  )

  const preflightParts = [hasBudgetCategories ? "a proposal, a budget by category, and a timeline" : "a proposal, budget, and timeline"]
  if (termsRequired) preflightParts.push("term disclosures")
  if (hasCriteriaTierData || hasRequiredCriteriaForBid) preflightParts.push("certification details for designations you claim")
  const preflightLine = `This bid needs ${joinWithOxfordComma(preflightParts)}.`

  const autosaveStatusLine =
    autosaveStatus.state === "saved" && autosaveStatus.savedAt
      ? `Saved ${formatRelativeTime(autosaveStatus.savedAt)}`
      : autosaveStatus.state === "pending" || autosaveStatus.state === "unsaved"
        ? "Unsaved changes"
        : null

  const updatePartnerIntent = async (nextIntent: PartnerIntent) => {
    if (isDemoDetail) {
      setPartnerIntent(nextIntent)
      return
    }
    const prevIntent = partnerIntent
    setIntentError(null)
    setPartnerIntent(nextIntent)
    setIsSavingIntent(true)
    try {
      const res = await fetch(`/api/partner/rfps/${id}/intent`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ partner_intent: nextIntent }),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error((payload?.error as string) || "Failed to update intent")
      }
      const updatedInbox = payload?.inbox as { partner_intent?: PartnerIntent | null; intent_set_at?: string | null } | undefined
      if (updatedInbox) {
        setPartnerIntent(updatedInbox.partner_intent || null)
        setInbox((prev) =>
          prev
            ? {
                ...prev,
                partner_intent: updatedInbox.partner_intent || null,
                intent_set_at: updatedInbox.intent_set_at || null,
              }
            : prev
        )
      }
    } catch (e) {
      setPartnerIntent(prevIntent)
      setIntentError(sayError(e, "Failed to update intent"))
    } finally {
      setIsSavingIntent(false)
    }
  }

  return (
    <PartnerChrome>
      <div className={cn("max-w-4xl mx-auto space-y-6", activeTab === "bid" && canEdit ? "pb-28" : "pb-16")}>
        <Link href="/partner/rfps" className="font-mono text-xs text-vendor-muted hover:text-vendor-foreground inline-flex items-center gap-1">
          ← Back to Open RFPs
        </Link>

        <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
            <div>
              <p className="font-mono text-2xs uppercase text-vendor-muted mb-1">Request for proposal (RFP)</p>
              <h1 className="font-display font-bold text-2xl text-vendor-foreground">{inbox.scope_item_name}</h1>
              <p className="text-sm text-vendor-muted-strong mt-2 flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <Building2 className="w-4 h-4" />
                  {inbox.agency_company_name}
                </span>
                {inbox.client_name && (
                  <>
                    <span className="text-vendor-muted/70">·</span>
                    <span className="text-vendor-muted-strong">Client: {inbox.client_name}</span>
                  </>
                )}
                <span className="text-vendor-muted/70">·</span>
                <span>Sent {sentAt}</span>
              </p>
            </div>
            <span
              className={cn(
                "font-mono text-2xs px-2 py-1 rounded-full uppercase inline-flex items-center gap-1",
                getBidStatusColor(currentStatus)
              )}
            >
              {currentStatus === "meeting_requested" && <CalendarDays className="w-3 h-3" />}
              {getBidStatusLabel(currentStatus, "partner")}
            </span>
          </div>
          {responseDeadlineLabel && currentStatus !== "awarded" && currentStatus !== "declined" && (
            <div
              className={cn(
                "mb-4 rounded-lg border px-3 py-2 text-sm font-mono inline-flex items-center gap-2",
                responseDeadlineUrgency === "amber" && "border-amber-300 bg-amber-50 text-amber-900",
                responseDeadlineUrgency === "red" && "border-red-300 bg-red-50 text-red-800",
                responseDeadlineUrgency === "none" && "border-vendor-border bg-vendor-background text-vendor-foreground"
              )}
            >
              Respond by {responseDeadlineLabel}
              {/* P2-4: one deadline chip, one state. A closed RFP says closed rather than
                  "past due", which would imply a vendor could still act on it. */}
              {deadlineStateLabel
                ? ` (${deadlineStateLabel.toLowerCase()})`
                : responseDeadlineUrgency === "red" && " (past due)"}
            </div>
          )}
          {inbox.scope_item_description && (
            <p className="text-sm text-vendor-foreground leading-relaxed border-t border-vendor-border/50 pt-4">{inbox.scope_item_description}</p>
          )}
          {(inbox.estimated_budget || inbox.timeline) && (
            <div className="grid sm:grid-cols-2 gap-4 mt-4 pt-4 border-t border-vendor-border/50">
              {inbox.estimated_budget && (
                <div>
                  {/* Step C: the budget the agency released for this line (D2), never its internal estimate. */}
                  <div className="font-mono text-2xs uppercase text-vendor-muted">Budget</div>
                  <div className="text-vendor-foreground font-medium">{inbox.estimated_budget}</div>
                </div>
              )}
              {inbox.timeline && (
                <div>
                  <div className="font-mono text-2xs uppercase text-vendor-muted">Timeline</div>
                  <div className="text-vendor-foreground font-medium">{inbox.timeline}</div>
                </div>
              )}
            </div>
          )}
          <div
            className="mt-5 pt-4 border-t border-vendor-border/50 -mx-6 px-6 pb-4 border-b border-vendor-border"
            role="tablist"
            aria-label="RFP sections"
          >
            <div className="flex w-full gap-2 sm:gap-3">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "status"}
                onClick={() => setActiveTab("status")}
                className={cn(
                  "flex-1 min-w-0 inline-flex items-center justify-center rounded-md py-2.5 px-2 sm:px-3 text-sm font-semibold transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vendor-foreground focus-visible:ring-offset-2",
                  activeTab === "status"
                    ? "bg-vendor-foreground text-white border border-vendor-foreground"
                    : "bg-vendor-surface text-vendor-foreground border border-vendor-border hover:bg-gray-100"
                )}
              >
                Status & Feedback
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "rfp"}
                onClick={() => setActiveTab("rfp")}
                className={cn(
                  "flex-1 min-w-0 inline-flex items-center justify-center rounded-md py-2.5 px-2 sm:px-3 text-sm font-semibold transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vendor-foreground focus-visible:ring-offset-2",
                  activeTab === "rfp"
                    ? "bg-vendor-foreground text-white border border-vendor-foreground"
                    : "bg-vendor-surface text-vendor-foreground border border-vendor-border hover:bg-gray-100"
                )}
              >
                RFP Details
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "bid"}
                onClick={() => setActiveTab("bid")}
                className={cn(
                  "flex-1 min-w-0 inline-flex items-center justify-center rounded-md py-2.5 px-2 sm:px-3 text-sm font-semibold transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vendor-foreground focus-visible:ring-offset-2",
                  activeTab === "bid"
                    ? "bg-vendor-foreground text-white border border-vendor-foreground"
                    : "bg-vendor-surface text-vendor-foreground border border-vendor-border hover:bg-gray-100"
                )}
              >
                My Bid
              </button>
            </div>
            {activeTab !== "bid" && canEdit && !biddingClosed && (!existing || existing.status === "draft") && (
              <Button type="button" className="mt-3 w-full bg-vendor-foreground text-white hover:bg-vendor-foreground/90" onClick={() => setActiveTab("bid")}>
                {existing ? "Finish your bid" : "Write your bid"}
              </Button>
            )}
            {currentStatus === "awarded" && (
              <Button asChild className="mt-3 w-full bg-vendor-foreground text-white hover:bg-vendor-foreground/90">
                <Link href="/partner/projects">Go to your projects</Link>
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-6">
          {activeTab === "status" ? (
            <>
              <div className="bg-vendor-surface rounded-xl border border-vendor-border p-5">
                <div className="font-mono text-2xs uppercase text-vendor-muted mb-2">Current status</div>
                <span
                  className={cn(
                    "font-mono text-xs px-3 py-1 rounded-full uppercase inline-flex items-center gap-1",
                    getBidStatusColor(currentStatus)
                  )}
                >
                  {currentStatus === "meeting_requested" && <CalendarDays className="w-3 h-3" />}
                  {getBidStatusLabel(currentStatus, "partner")}
                </span>
              </div>

              {activityTimeline.length > 0 && (
                <div className="bg-vendor-surface rounded-xl border border-vendor-border p-5">
                  <div className="font-mono text-2xs uppercase text-vendor-muted mb-3">Activity</div>
                  <ul className="space-y-2">
                    {activityTimeline.map((entry, i) => (
                      <li key={i} className="flex items-center gap-2 text-sm text-vendor-foreground">
                        <span className="w-1.5 h-1.5 rounded-full bg-vendor-foreground/60 shrink-0" />
                        <span className="font-medium">{entry.label}</span>
                        <span className="font-mono text-2xs text-vendor-muted">{formatSubmittedAt(entry.iso)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {existing?.agency_feedback && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-5">
                  <h3 className="font-display font-bold text-vendor-foreground">Feedback from agency</h3>
                  <p className="text-sm text-vendor-foreground whitespace-pre-wrap mt-2">{existing.agency_feedback}</p>
                  {feedbackUpdatedAt && <p className="font-mono text-2xs text-vendor-muted mt-2">Updated {feedbackUpdatedAt}</p>}
                </div>
              )}
              {currentStatus === "under_review" && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-amber-900">
                  The agency has requested changes to your bid. Review their feedback below and resubmit when ready.
                </div>
              )}
              {currentStatus === "meeting_requested" && (
                <div className="bg-cyan-50 border border-cyan-200 rounded-xl p-4">
                  <h3 className="font-display font-bold text-cyan-900">Your lead agency has requested a meeting</h3>
                  {inbox.agency_meeting_url ? (
                    <div className="mt-3">
                      <Button className="bg-cyan-600 hover:bg-cyan-600/90 text-white" asChild>
                        <a href={normalizeMeetingUrlForHref(inbox.agency_meeting_url)} target="_blank" rel="noopener noreferrer">
                          <CalendarDays className="w-4 h-4 mr-2" />
                          Schedule meeting
                        </a>
                      </Button>
                    </div>
                  ) : (
                    <p className="text-sm text-cyan-900 mt-2">The agency will be in touch to schedule a meeting.</p>
                  )}
                </div>
              )}
              {currentStatus === "awarded" && (
                <div className="bg-success/15 border border-success/30 rounded-xl p-4 text-success font-medium">
                  Congratulations! Your bid has been awarded.
                </div>
              )}
              {currentStatus === "declined" && (
                <div className="bg-gray-100 border border-vendor-border rounded-xl p-4 text-vendor-foreground">This bid was declined.</div>
              )}
              {/*
                THE CLOSURE EXPLANATION, ON THE TAB A CLOSED ROW ACTUALLY OPENS ON.

                Every other terminal outcome on this tab already says what it means in a
                sentence - awarded, declined, changes requested, meeting requested - and the
                two statuses migration 099 added were the only ones that did not. They had
                a chip and nothing else, because the sentence lived on My Bid, and
                `shouldDefaultToStatus` sends a closed or not_selected row HERE.

                IT MATTERS MORE NOW THAN IT DID YESTERDAY. The bell row and the closure
                email both deep-link to this page (lib/notification-routing.ts and
                app/api/agency/rfp-closure/route.ts). Before that, the only way in was the
                vendor's own Closed tab, where they had just read the status to get here.
                Now the click arrives cold and the first thing it must do is say which of
                the two things happened.

                SAME SENTENCE AS THE MY BID BANNER, FROM THE SAME FUNCTION. Two hand-copied
                versions of a message whose entire job is not to read as a rejection is two
                chances for one of them to drift into reading as one.
              */}
              {rfpClosureState && (
                <div className="bg-vendor-surface border border-vendor-border rounded-xl p-4 text-sm text-vendor-foreground">
                  {closureVendorNotice(rfpClosureState, inbox.agency_company_name || "")}
                </div>
              )}

              <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
                <button
                  type="button"
                  className="w-full flex items-center justify-between text-vendor-foreground"
                  onClick={() => setHistoryOpen((prev) => !prev)}
                >
                  <h3 className="font-display font-bold text-lg text-vendor-foreground">Submission history</h3>
                  <span className="text-sm text-vendor-muted-strong">{historyOpen ? "Hide" : "Show"}</span>
                </button>
                {historyOpen && (
                  <div className="mt-4 space-y-3">
                    {versions.length === 0 ? (
                      <p className="text-sm text-vendor-muted-strong">No previous submissions.</p>
                    ) : (
                      versions.map((v) => {
                        const isOriginal = v.version_number === 1
                        const preview =
                          (v.proposal_text || "").length > 100 ? `${v.proposal_text.slice(0, 100)}…` : v.proposal_text || "-"
                        const versionAttachments = Array.isArray(v.attachments) ? v.attachments : []
                        const budgetObj = parseVersionBudgetFields(v.budget_proposal)
                        const timelineObj = parseVersionTimelineFields(v.timeline_proposal)
                        return (
                          <div key={v.id} className="rounded-lg border border-vendor-border bg-vendor-background p-4">
                            <div className="flex items-center justify-between gap-3">
                              <div className="font-display font-bold text-vendor-foreground text-base">
                                V{v.version_number} {isOriginal ? "- Original" : ""}
                              </div>
                              <div className="font-mono text-2xs text-vendor-muted">
                                {new Date(v.submitted_at).toLocaleString()}
                              </div>
                            </div>
                            <div className="grid sm:grid-cols-2 gap-3 mt-3 text-sm">
                              <div>
                                <div className="font-mono text-2xs uppercase text-vendor-muted">Budget</div>
                                <div className="text-vendor-foreground">
                                  {budgetObj?.amount != null && budgetObj?.currency
                                    ? `${Number(budgetObj.amount).toLocaleString("en-US")} ${budgetObj.currency}`
                                    : "-"}
                                </div>
                              </div>
                              <div>
                                <div className="font-mono text-2xs uppercase text-vendor-muted">Timeline</div>
                                <div className="text-vendor-foreground">
                                  {timelineObj?.duration != null && timelineObj?.unit
                                    ? `${timelineObj.duration} ${timelineObj.unit}`
                                    : "-"}
                                </div>
                              </div>
                            </div>
                            <p className="text-sm text-vendor-foreground mt-3 whitespace-pre-wrap">{preview || "-"}</p>
                            <div className="mt-3">
                              <div className="font-mono text-2xs uppercase text-vendor-muted mb-2">Attachments</div>
                              {versionAttachments.length === 0 ? (
                                <p className="text-sm text-vendor-muted font-mono text-2xs">No attachments</p>
                              ) : (
                                <ul className="space-y-2">
                                  {versionAttachments.map((att, i) => {
                                    const isBlob = isVercelBlobStorageUrl(att.url)
                                    const displayName = isBlob
                                      ? displayFilenameFromBlobUrl(att.url)
                                      : externalLinkLabel(att.url)
                                    const downloadHref = isBlob
                                      ? `/api/partner/blob-download?url=${encodeURIComponent(att.url)}`
                                      : null
                                    return (
                                      <li
                                        key={`${att.url}-${i}`}
                                        className="flex flex-wrap items-center gap-2 sm:gap-3 text-sm border border-vendor-border rounded-lg p-3 bg-vendor-surface"
                                      >
                                        <span className="font-mono text-2xs px-2 py-0.5 rounded bg-gray-100 text-vendor-muted-strong shrink-0">
                                          {att.label}
                                        </span>
                                        <span className="text-vendor-foreground min-w-0 flex-1 truncate" title={displayName}>
                                          {displayName}
                                        </span>
                                        {isBlob && downloadHref ? (
                                          <Button variant="outline" size="sm" className={cn(btnOutlineLight, "shrink-0 h-8")} asChild>
                                            <a href={downloadHref}>
                                              <Download className="w-3.5 h-3.5 mr-1.5" />
                                              Download
                                            </a>
                                          </Button>
                                        ) : (
                                          <Button variant="outline" size="sm" className={cn(btnOutlineLight, "shrink-0 h-8")} asChild>
                                            <a href={att.url} target="_blank" rel="noopener noreferrer">
                                              <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
                                              Open
                                            </a>
                                          </Button>
                                        )}
                                      </li>
                                    )
                                  })}
                                </ul>
                              )}
                            </div>
                            {v.change_notes && (
                              <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-2">
                                <div className="font-mono text-2xs uppercase text-amber-800">Change notes</div>
                                <p className="text-sm text-amber-900 whitespace-pre-wrap">{v.change_notes}</p>
                              </div>
                            )}
                          </div>
                        )
                      })
                    )}
                  </div>
                )}
              </div>
            </>
          ) : activeTab === "rfp" ? (
            <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
              <div className="flex items-center gap-2 mb-4">
                <FileText className="w-5 h-5 text-vendor-foreground" />
                <h2 className="font-display font-bold text-lg text-vendor-foreground">Full request</h2>
              </div>
              <MasterRfpSections json={inbox.master_rfp_json} />
            </div>
          ) : (
            <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          {showIntentSection && (
            <div className="mb-6 rounded-xl border border-vendor-border bg-vendor-background/70 p-4">
              <div className="flex items-center justify-between gap-3 mb-3">
                <h3 className="font-display font-bold text-sm text-vendor-foreground">Response intent</h3>
                {partnerIntent && (
                  <span className="font-mono text-2xs text-vendor-muted uppercase tracking-wide">
                    {partnerIntentLabel(partnerIntent as PartnerIntent)}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {([
                  { id: "will_respond" as const, label: "I plan to respond" },
                  { id: "has_questions" as const, label: "I have questions" },
                  { id: "requesting_call" as const, label: "Request a call" },
                ] as const).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={cn(
                      "rounded-md border px-3 py-1.5 text-xs font-mono transition-colors",
                      partnerIntent === option.id
                        ? "border-vendor-foreground bg-vendor-foreground/10 text-vendor-foreground"
                        : "border-vendor-border bg-vendor-surface text-vendor-foreground hover:bg-gray-100"
                    )}
                    onClick={() => void updatePartnerIntent(option.id)}
                    disabled={isSavingIntent}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              {intentError && (
                <p className="mt-3 text-xs text-red-700">{intentError}</p>
              )}
            </div>
          )}
          {/*
            R7 / PHASE 5. THE CLOSED REQUEST BANNER.

            WHY IT COMES FIRST, BEFORE biddingClosed. The two states can coexist
            - a request whose deadline passed with close_bidding_at_deadline on
            AND which the agency then closed - and the agency's decision is the
            more specific and more recent fact. A deadline message on a request
            that has been closed would be true and beside the point.

            WHY IT EXISTS AT ALL. The bid form already vanishes on a closed row,
            because the canEdit allow-lists do not contain either closure status.
            That is correct and it is also SILENT: a vendor arriving here from
            their Closed tab would find a page with no form and no explanation,
            which reads as a fault rather than as a state. This says which of the
            two things happened, in the same words the email used.
          */}
          {rfpClosureState ? (
            <p className="text-xs text-vendor-muted-strong bg-vendor-background border border-vendor-border rounded-md px-3 py-2 mb-4">
              {closureVendorNotice(rfpClosureState, inbox.agency_company_name || "")}
            </p>
          ) : biddingClosed ? (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-100 rounded-md px-3 py-2 mb-4">
              {BIDDING_CLOSED_VENDOR_MESSAGE}
            </p>
          ) : (
            <p className="text-xs text-vendor-muted-strong mb-4">{preflightLine}</p>
          )}

          {successMsg && (
            <div
              role="status"
              className="mb-4 flex items-start gap-3 text-success bg-success/15 border-2 border-success/30 rounded-xl px-4 py-3 text-sm shadow-sm"
            >
              <CheckCircle className="w-5 h-5 shrink-0 text-success mt-0.5" />
              <span className="leading-relaxed font-medium">{successMsg}</span>
            </div>
          )}
          {submitError && (
            <div className="mb-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{submitError}</div>
          )}

          {canEdit ? (
          <div className="space-y-4">
            <BidFormCollapsibleSection
              title="Your bid response"
              summary={
                hasBudgetCategories
                  ? categoriesSummaryLabel(budgetCategoryCompleteness.total, budgetCategoryCompleteness.complete)
                  : undefined
              }
              open={openSections.bidResponse}
              onToggle={() => toggleSection("bidResponse")}
              theme="light"
            >
            <p className="text-sm text-vendor-muted-strong">
              Submit your proposal below. You can save a draft and return later. You may update and re-submit while this bid is submitted, under review, shortlisted, or meeting requested.
            </p>
            <div>
              <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">Proposal *</label>
              <Textarea aria-label="Proposal"
                value={proposalText}
                onChange={(e) => {
                  formTouchedRef.current = true
                  setProposalText(e.target.value)
                }}
                placeholder="Your pitch, approach, and how you’ll deliver this scope…"
                className={textareaClass}
                disabled={!canEdit}
              />
            </div>
            {/* P2-2. Optional and skippable - deliberately absent from the readiness count. */}
            <BidProposalSectionsEditor
              value={proposalSections}
              onChange={(next) => {
                formTouchedRef.current = true
                setProposalSections(next)
              }}
              theme="light"
              disabled={!canEdit}
            />
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">Budget proposal *</label>
                <div className="flex flex-wrap gap-2 items-center">
                  {hasBudgetCategories ? (
                    /* One source per number: with categories defined this is the sum of them,
                       displayed and never editable, so the total and the breakdown can never
                       disagree. Without categories the input below is untouched. */
                    <div
                      className={cn(
                        inputClass,
                        "min-w-[120px] flex-1 sm:max-w-[200px] h-10 rounded-md flex items-center px-3 font-mono text-sm bg-gray-100"
                      )}
                      aria-readonly="true"
                    >
                      {currencySymbolFor(budgetCurrency)}
                      {budgetCategoryTotal.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                    </div>
                  ) : (
                    <CurrencyInput
                      aria-label="Your price"
                      value={budgetAmount}
                      onChange={(raw) => {
                        formTouchedRef.current = true
                        setBudgetAmount(raw)
                        if (budgetLegacyHint) setBudgetLegacyHint(null)
                      }}
                      currencySymbol={currencySymbolFor(budgetCurrency)}
                      placeholder={`${currencySymbolFor(budgetCurrency)}0`}
                      className={cn(inputClass, "min-w-[120px] flex-1 sm:max-w-[200px]")}
                      disabled={!canEdit}
                    />
                  )}
                  <select
                    aria-label="Currency"
                    value={budgetCurrency}
                    onChange={(e) => {
                      formTouchedRef.current = true
                      setBudgetCurrency(e.target.value)
                      if (budgetLegacyHint) setBudgetLegacyHint(null)
                    }}
                    disabled={!canEdit}
                    className={cn(inputClass, "h-10 rounded-md text-sm w-[min(100%,140px)]")}
                  >
                    {BUDGET_CURRENCY_OPTIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                {budgetCurrency === "Other" && (
                  <Input
                    aria-label="Other currency"
                    value={budgetCurrencyOther}
                    onChange={(e) => {
                      formTouchedRef.current = true
                      setBudgetCurrencyOther(e.target.value)
                    }}
                    placeholder="Specify currency (e.g. CHF, INR)"
                    className={cn(inputClass, "mt-2")}
                    disabled={!canEdit}
                  />
                )}
                {hasBudgetCategories && (
                  <p className="font-mono text-2xs text-vendor-muted mt-2">Added up from your categories below.</p>
                )}
                {!hasBudgetCategories && budgetLegacyHint && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-100 rounded-md px-2 py-1.5 mt-2">
                    Previous value (edit above to replace): <span className="font-mono">{budgetLegacyHint}</span>
                  </p>
                )}
              </div>
              <div>
                <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">Timeline proposal *</label>
                <div className="flex flex-wrap gap-2 items-center">
                  <Input aria-label="Timeline proposal"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    value={timelineDuration}
                    onChange={(e) => {
                      formTouchedRef.current = true
                      setTimelineDuration(e.target.value)
                      if (timelineLegacyHint) setTimelineLegacyHint(null)
                    }}
                    placeholder="Duration"
                    className={cn(inputClass, "min-w-[100px] flex-1 sm:max-w-[160px]")}
                    disabled={!canEdit}
                  />
                  <select
                    aria-label="Days, weeks or months"
                    value={timelineUnit}
                    onChange={(e) => {
                      formTouchedRef.current = true
                      setTimelineUnit(e.target.value as "Days" | "Weeks" | "Months")
                      if (timelineLegacyHint) setTimelineLegacyHint(null)
                    }}
                    disabled={!canEdit}
                    className={cn(inputClass, "h-10 rounded-md text-sm w-[min(100%,140px)]")}
                  >
                    {TIMELINE_UNIT_OPTIONS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
                {timelineLegacyHint && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-100 rounded-md px-2 py-1.5 mt-2">
                    Previous value (edit above to replace): <span className="font-mono">{timelineLegacyHint}</span>
                  </p>
                )}
              </div>
            </div>
            {/* P2-1. Renders nothing when this RFP defines no categories. */}
            <BidBudgetCategories
              categories={budgetCategories}
              draft={budgetDraft}
              onChange={(next) => {
                formTouchedRef.current = true
                setBudgetDraft(next)
              }}
              currency={budgetCurrency}
              theme="light"
              disabled={!canEdit}
            />
            </BidFormCollapsibleSection>

            <BidFormCollapsibleSection
              title="Attachments"
              summary={getAttachmentsSummaryLabel(draftAttachments.length)}
              open={openSections.attachments}
              onToggle={() => toggleSection("attachments")}
              theme="light"
            >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-vendor-muted-strong">Up to 6 - link or file (PDF, PPTX, DOCX) per row.</p>
              {canEdit && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={btnOutlineLight}
                  disabled={draftAttachments.length >= 6}
                  onClick={() => addDraft()}
                >
                  <Plus className="w-4 h-4 mr-1" />
                  Add attachment
                </Button>
              )}
            </div>

            {draftAttachments.length === 0 && (
              <p className="text-sm text-vendor-muted">No attachments yet. Add one to include portfolio links or documents.</p>
            )}

            <div className="space-y-4">
                {draftAttachments.map((d) => (
                  <div key={d.id} className="rounded-lg border border-vendor-border bg-vendor-surface p-4 space-y-3">
                    <div className="flex flex-wrap gap-3 items-start justify-between">
                      <div className="flex flex-wrap gap-2 items-center flex-1 min-w-[200px]">
                        <label className="font-mono text-2xs text-vendor-muted uppercase shrink-0">Label</label>
                        <select aria-label="Label"
                          value={d.tag}
                          onChange={(e) =>
                            updateDraft(d.id, { tag: e.target.value as AttachmentTag, otherLabel: e.target.value === "other" ? d.otherLabel : "" })
                          }
                          disabled={!canEdit}
                          className={cn(inputClass, "h-9 rounded-md text-sm max-w-[220px]")}
                        >
                          {TAG_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                        {d.tag === "other" && (
                          <Input
                            aria-label="Name for this file"
                            value={d.otherLabel}
                            onChange={(e) => updateDraft(d.id, { otherLabel: e.target.value })}
                            placeholder="Describe this attachment"
                            className={cn(inputClass, "flex-1 min-w-[160px]")}
                            disabled={!canEdit}
                          />
                        )}
                      </div>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => removeDraft(d.id)}
                          className="text-vendor-muted hover:text-red-600 p-1"
                          aria-label="Remove attachment"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          updateDraft(d.id, {
                            source: "url",
                            fileName: null,
                            storedUrl: d.source === "file" ? null : d.storedUrl,
                          })
                        }}
                        disabled={!canEdit}
                        className={cn(
                          "font-mono text-xs px-3 py-1.5 rounded-lg border transition-colors bg-vendor-surface",
                          d.source === "url"
                            ? "border-vendor-foreground bg-vendor-foreground/10 text-vendor-foreground font-medium"
                            : "border-vendor-border text-vendor-foreground"
                        )}
                      >
                        <LinkIcon className="w-3.5 h-3.5 inline mr-1" />
                        Paste URL
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          updateDraft(d.id, { source: "file", urlInput: "", storedUrl: null })
                        }}
                        disabled={!canEdit}
                        className={cn(
                          "font-mono text-xs px-3 py-1.5 rounded-lg border transition-colors bg-vendor-surface",
                          d.source === "file"
                            ? "border-vendor-foreground bg-vendor-foreground/10 text-vendor-foreground font-medium"
                            : "border-vendor-border text-vendor-foreground"
                        )}
                      >
                        <Upload className="w-3.5 h-3.5 inline mr-1" />
                        Upload file
                      </button>
                    </div>

                    {d.source === "url" && (
                      <div>
                        <label className="block font-mono text-2xs text-vendor-muted uppercase mb-1">URL</label>
                        <Input aria-label="URL"
                          value={d.urlInput}
                          onChange={(e) => updateDraft(d.id, { urlInput: e.target.value, storedUrl: null })}
                          placeholder="https://…"
                          className={inputClass}
                          disabled={!canEdit}
                        />
                      </div>
                    )}

                    {d.source === "file" && (
                      <div>
                        <input
                          id={`partner-rfp-file-${d.id}`}
                          ref={(el) => {
                            fileRefs.current[d.id] = el
                          }}
                          type="file"
                          accept={uploadAccept("document")}
                          className="sr-only"
                          onChange={(e) => void onFileForDraft(d.id, e)}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          className={btnOutlineLight}
                          disabled={!canEdit || uploadingId === d.id}
                          onClick={() => {
                            const refEl = fileRefs.current[d.id]
                            const byId =
                              typeof document !== "undefined"
                                ? (document.getElementById(`partner-rfp-file-${d.id}`) as HTMLInputElement | null)
                                : null
                            ;(refEl ?? byId)?.click()
                          }}
                        >
                          {uploadingId === d.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <>
                              <Upload className="w-4 h-4 mr-2" />
                              Choose file
                            </>
                          )}
                        </Button>
                        <p className="mt-1.5 text-xs text-vendor-muted">{uploadHint("document")}</p>
                        {d.storedUrl && d.source === "file" && (
                          <span className="mt-1.5 inline-flex items-center gap-2 text-sm text-success">
                            <CheckCircle className="w-4 h-4 shrink-0 text-success" aria-hidden />
                            <span>
                              <span className="font-medium text-vendor-foreground">{d.fileName || "Uploaded file"}</span>
                              <span className="text-vendor-muted-strong ml-1.5">Uploaded</span>
                            </span>
                          </span>
                        )}
                      </div>
                    )}

                    {d.storedUrl && d.source === "url" && !isLikelyPrivateBlobUrl(d.storedUrl) && (
                      <p className="font-mono text-2xs text-vendor-muted-strong">
                        Saved link:{" "}
                        <a href={d.storedUrl} target="_blank" rel="noopener noreferrer" className="text-blue-700 break-all">
                          {d.storedUrl}
                        </a>
                      </p>
                    )}
                    {d.storedUrl && d.source === "url" && isLikelyPrivateBlobUrl(d.storedUrl) && (
                      <div className="flex items-center gap-2 text-sm text-success mt-1">
                        <CheckCircle className="w-4 h-4 shrink-0 text-success" aria-hidden />
                        <span>
                          <span className="font-medium text-vendor-foreground">
                            {d.fileName || displayNameFromBlobPath(d.storedUrl)}
                          </span>
                          <span className="text-vendor-muted-strong ml-1.5">Uploaded</span>
                        </span>
                      </div>
                    )}
                  </div>
                ))}
            </div>
            </BidFormCollapsibleSection>

            <BidFormCollapsibleSection
              title="Terms"
              summary={termsReadiness.label}
              open={openSections.terms}
              onToggle={() => toggleSection("terms")}
              theme="light"
            >
            {termsErrors.length > 0 && (
              <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                Complete the required term disclosures below.
              </div>
            )}
            <TermsDisclosureSection
              value={termsDisclosure}
              onChange={(next) => {
                formTouchedRef.current = true
                setTermsDisclosure(next)
              }}
              required={termsRequired}
              theme="light"
              errors={termsErrors}
              disabled={!canEdit}
              showSaveDefaultOption
              saveAsDefault={saveTermsAsDefault}
              onSaveAsDefaultChange={setSaveTermsAsDefault}
              forceExpanded
            />
            </BidFormCollapsibleSection>

            {/* S4-1: RFPs with explicit requirement-tier data get the new required/preferred
                block (renders required-then-preferred internally); RFPs authored before tiers
                existed (hasExplicitPriorityData false) fall through to the legacy untiered
                block below, unchanged. */}
            {hasCriteriaTierData && (
              <BidFormCollapsibleSection
                title="Business criteria"
                summary={criteriaSummaryLabel}
                open={openSections.criteria}
                onToggle={() => toggleSection("criteria")}
                theme="light"
              >
              <BusinessCriteriaRequirementBlock
                required={requiredCriteria}
                responses={businessCriteriaResponses}
                acknowledgments={businessCriteriaAcknowledgments}
                onUpdateDesignation={updateBusinessCriteriaDesignation}
                onUpdateInsurance={updateBusinessCriteriaInsurance}
                onUpdateCoi={updateBusinessCriteriaCoi}
                onSetAcknowledgment={setBusinessCriteriaAcknowledgment}
                onConfirmAll={confirmAllRequiredCriteria}
                canEdit={canEdit}
                profileHolds={profileCriteriaHolds}
                hideTitle
              />
              </BidFormCollapsibleSection>
            )}

            {hasRequiredCriteriaForBid && !hasCriteriaTierData && (
              <BidFormCollapsibleSection
                title="Business criteria"
                summary={legacyCriteriaSummaryLabel}
                open={openSections.criteria}
                onToggle={() => toggleSection("criteria")}
                theme="light"
              >
              <p className="text-xs text-vendor-muted-strong">
                This RFP requires confirmation of the following. Confirm what applies to your company.
              </p>
              {requiredCriteria.notes.trim() && (
                <p className="text-xs text-vendor-muted-strong whitespace-pre-wrap">{requiredCriteria.notes}</p>
              )}

              {requiredDesignationKeysForBid.length > 0 && (
                <div className="space-y-3">
                  {requiredDesignationKeysForBid.map((key) => {
                    const designation = businessCriteriaResponses.designations[key]
                    return (
                      <div key={key} className="rounded-lg border border-vendor-border bg-vendor-surface p-3">
                        <label className="flex items-start gap-3 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={designation.holds}
                            disabled={!canEdit}
                            onChange={(e) => updateBusinessCriteriaDesignation(key, { holds: e.target.checked })}
                            className="mt-0.5 w-4 h-4 rounded border-vendor-border"
                          />
                          <HelpTerm term={key} theme="light" className="font-display font-bold text-sm text-vendor-foreground">
                            {DESIGNATION_LABELS[key]}
                          </HelpTerm>
                        </label>
                        {designation.holds && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 pl-7">
                            <Input
                              value={designation.certifying_body || ""}
                              onChange={(e) =>
                                updateBusinessCriteriaDesignation(key, { certifying_body: e.target.value || null })
                              }
                              placeholder="Certifying body (e.g. NMSDC, WBENC)"
                              className={inputClass}
                              disabled={!canEdit || designation.self_certified}
                            />
                            <Input
                              value={designation.certification_number || ""}
                              onChange={(e) =>
                                updateBusinessCriteriaDesignation(key, {
                                  certification_number: e.target.value || null,
                                })
                              }
                              placeholder="Certification number"
                              className={inputClass}
                              disabled={!canEdit || designation.self_certified}
                            />
                            <label className="flex items-center gap-2 sm:col-span-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={designation.self_certified}
                                disabled={!canEdit}
                                onChange={(e) =>
                                  updateBusinessCriteriaDesignation(key, {
                                    self_certified: e.target.checked,
                                    ...(e.target.checked
                                      ? { certifying_body: null, certification_number: null }
                                      : {}),
                                  })
                                }
                                className="w-4 h-4 rounded border-vendor-border"
                              />
                              <span className="text-sm text-vendor-foreground">Self-certified (no third-party certification)</span>
                            </label>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}

              {requiredInsuranceKeysForBid.length > 0 && (
                <div className="space-y-3">
                  {requiredInsuranceKeysForBid.map((key) => {
                    const coverage = businessCriteriaResponses.insurance[key]
                    const minimum = requiredCriteria.insurance[key]?.minimum
                    return (
                      <div
                        key={key}
                        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 p-3 rounded-lg border border-vendor-border bg-vendor-surface"
                      >
                        <label className="flex items-center gap-3 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={coverage.has_coverage}
                            disabled={!canEdit}
                            onChange={(e) => updateBusinessCriteriaInsurance(key, { has_coverage: e.target.checked })}
                            className="w-4 h-4 rounded border-vendor-border"
                          />
                          <span className="font-display font-bold text-sm text-vendor-foreground">
                            <HelpTerm term={key} theme="light">{INSURANCE_LABELS[key]}</HelpTerm>
                            {minimum ? ` (min. ${minimum})` : ""}
                          </span>
                        </label>
                        <Input
                          value={coverage.limit || ""}
                          onChange={(e) => updateBusinessCriteriaInsurance(key, { limit: e.target.value || null })}
                          placeholder="Your limit, e.g. $1M/$2M"
                          disabled={!canEdit}
                          aria-label={`${INSURANCE_LABELS[key]}: your limit`}
                          className={cn(inputClass, "w-full sm:w-44 shrink-0")}
                        />
                      </div>
                    )
                  })}
                </div>
              )}

              {requiredCriteria.insurance.coi_on_file && (
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={businessCriteriaResponses.insurance.coi_on_file}
                    disabled={!canEdit}
                    onChange={(e) => updateBusinessCriteriaCoi(e.target.checked)}
                    className="w-4 h-4 rounded border-vendor-border"
                  />
                  <span className="text-sm text-vendor-foreground">
                    <HelpTerm term="coi" theme="light">Certificate of insurance</HelpTerm> on file
                  </span>
                </label>
              )}
              </BidFormCollapsibleSection>
            )}
          </div>
          ) : (
            (() => {
              const budgetObj = parseVersionBudgetFields(
                existing?.budget_proposal ?? buildBudgetProposalForSave(budgetAmount, budgetCurrency, budgetCurrencyOther, budgetLegacyHint)
              )
              const timelineObj = parseVersionTimelineFields(
                existing?.timeline_proposal ?? buildTimelineProposalForSave(timelineDuration, timelineUnit, timelineLegacyHint)
              )
              return (
                <div className="rounded-lg border border-vendor-border bg-vendor-background p-4 space-y-3">
                  <div>
                    <div className="font-mono text-2xs uppercase text-vendor-muted">Proposal</div>
                    <p className="text-sm text-vendor-foreground whitespace-pre-wrap mt-1">{proposalText || "-"}</p>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3 mt-3 text-sm">
                    <div>
                      <div className="font-mono text-2xs uppercase text-vendor-muted">Budget</div>
                      <div className="text-vendor-foreground">
                        {budgetObj?.amount != null && budgetObj?.currency
                          ? `${Number(budgetObj.amount).toLocaleString("en-US")} ${budgetObj.currency}`
                          : "-"}
                      </div>
                    </div>
                    <div>
                      <div className="font-mono text-2xs uppercase text-vendor-muted">Timeline</div>
                      <div className="text-vendor-foreground">
                        {timelineObj?.duration != null && timelineObj?.unit
                          ? `${timelineObj.duration} ${timelineObj.unit}`
                          : "-"}
                      </div>
                    </div>
                  </div>
                  <p className="text-sm text-vendor-foreground">This bid is read-only in its current state.</p>
                </div>
              )
            })()
          )}

          {canEdit ? (
            <div className="flex flex-wrap justify-end gap-3 mt-8 pt-6 border-t border-vendor-border">
              {canEdit && (
                <div className="w-full">
                  <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                    Change notes (optional)
                  </label>
                  <Textarea aria-label="Change notes (optional)"
                    value={changeNotes}
                    onChange={(e) => {
                      formTouchedRef.current = true
                      setChangeNotes(e.target.value)
                    }}
                    placeholder="Briefly describe what you updated in this version..."
                    className={cn(fieldClass, "min-h-[90px]")}
                    disabled={savingKind !== null}
                  />
                </div>
              )}
              {/* No wrapping <form> on this page; type=&quot;button&quot; avoids accidental document submit if a parent ever adds a form. */}
              <Button
                type="button"
                variant="outline"
                className={btnOutlineLight}
                disabled={savingKind !== null}
                onClick={() => {
                  void save("draft")
                }}
              >
                {savingKind === "draft" ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Saving…
                  </>
                ) : (
                  "Save draft"
                )}
              </Button>
              <Button
                type="button"
                variant="default"
                className={btnPrimaryDark}
                disabled={savingKind !== null}
                onClick={() => {
                  void save("submitted")
                }}
              >
                {savingKind === "submitted" ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Submitting…
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4 mr-2" />
                    {["under_review", "shortlisted", "meeting_requested"].includes(currentStatus)
                      ? "Resubmit with Changes"
                      : "Submit response"}
                  </>
                )}
              </Button>
            </div>
          ) : null}
            </div>
          )}
        </div>
      </div>

      {bidSubmittedModalOpen ? (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-4"
          role="presentation"
          onClick={() => setBidSubmittedModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="bid-submitted-title"
            className="w-full max-w-md rounded-xl border-2 border-success/30 bg-vendor-surface p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-center mb-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-success/15 border border-success/30">
                <CheckCircle className="h-8 w-8 text-success" aria-hidden />
              </div>
            </div>
            <h2 id="bid-submitted-title" className="font-display text-center text-xl font-bold text-vendor-foreground">
              Bid Submitted Successfully
            </h2>
            <p className="mt-3 text-center text-sm text-vendor-foreground leading-relaxed">
              {bidSubmittedModalIsRevision ? (
                "Your updated bid has been submitted."
              ) : (
                <>
                  The agency can read your bid now. You will get an email when they decide, and you can
                  change the bid until then under My Bids.
                </>
              )}
            </p>
            {isDemoDetail ? (
              <p className="mt-2 text-center text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Demo mode - this response was not saved to the server.
              </p>
            ) : null}
            <Button
              type="button"
              className="mt-6 w-full bg-vendor-foreground text-white hover:bg-vendor-foreground/90"
              onClick={() => setBidSubmittedModalOpen(false)}
            >
              Got it
            </Button>
          </div>
        </div>
      ) : null}

      {/* F1 sticky readiness bar - only while the editable bid form itself is showing (the
          "bid" tab, canEdit). Buttons call the exact same save() handlers as the buttons at
          the bottom of the form - no second code path. */}
      {activeTab === "bid" && canEdit ? (
        <div
          className="fixed bottom-0 left-0 right-0 z-40 border-t border-vendor-border bg-vendor-surface/95 backdrop-blur"
          style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        >
          <div className="max-w-4xl mx-auto px-6 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              {/* P2-4: a closed RFP is a gate, not an open item. The readiness count still
                  renders, because a vendor looking at a closed form should still be able to
                  see what their draft was missing. */}
              <p className="font-mono text-xs text-vendor-foreground">
                {biddingClosed ? "Bidding closed" : readiness.label}
              </p>
              {biddingClosed ? (
                <p className="font-mono text-2xs text-vendor-muted-strong mt-0.5">{readiness.label}</p>
              ) : (
                autosaveStatusLine && (
                  <p className="font-mono text-2xs text-vendor-muted-strong mt-0.5">{autosaveStatusLine}</p>
                )
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={btnOutlineLight}
                disabled={savingKind !== null || biddingClosed}
                onClick={() => {
                  void save("draft")
                }}
              >
                {savingKind === "draft" ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save draft"}
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                className={btnPrimaryDark}
                disabled={savingKind !== null || biddingClosed}
                onClick={() => {
                  void save("submitted")
                }}
              >
                {savingKind === "submitted" ? <Loader2 className="w-4 h-4 animate-spin" /> : "Submit"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </PartnerChrome>
  )
}
