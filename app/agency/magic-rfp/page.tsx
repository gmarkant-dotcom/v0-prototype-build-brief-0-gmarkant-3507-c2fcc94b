"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { AgencyLayout } from "@/components/agency-layout"
import { InlineProjectSelector } from "@/components/agency-project-selector"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { GlassCard, GlassCardHeader } from "@/components/glass-card"
import { Spinner } from "@/components/ui/spinner"
import { ReferenceMaterialsInput, type ReferenceMaterial } from "@/components/reference-materials-input"
import {
  RfpOutputTemplate,
  type OutputTemplateMode,
  type TemplateStyle,
  type OutputFormat,
  type SensitivityOptions,
  type UploadedTemplate,
} from "@/components/rfp-output-template"
import { useSelectedProject } from "@/contexts/selected-project-context"
import { usePaidUser } from "@/contexts/paid-user-context"
import { createClient } from "@/lib/supabase/client"
import { isDemoMode } from "@/lib/demo-data"
import { lightningNotEmailed, linkWorksUntil } from "@/lib/email-outcome-copy"
import { readTextStream } from "@/lib/read-text-stream"
import { cn } from "@/lib/utils"
import { sayError } from "@/lib/say-error"
import { sendUpload, uploadAccept, uploadHint } from "@/lib/upload-rules"
import { AlertTriangle, Zap, Plus, Trash2, Check, X, FolderOpen, Copy, Send, ChevronDown, ChevronUp, Upload, Sparkles } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import {
  type BusinessCriteriaRequired,
  type DesignationKey,
  type InsuranceKey,
  type InsuranceRequirement,
  type RequirementPriority,
  normalizeBusinessCriteriaRequired,
} from "@/lib/business-criteria"
import { BusinessCriteriaEditor } from "@/components/business-criteria-editor"
import { summarizeRequirementTiers } from "@/lib/business-criteria"
import { BudgetCategoryEditor } from "@/components/budget-category-editor"
import { ClientSelector, type ClientSelection } from "@/components/client-selector"
import { clientDocumentToReferenceMaterial } from "@/lib/client-attach"
import { persistProjectClientLink } from "@/lib/client-project-link"
import { hasClientDefaults, type ClientProfile } from "@/lib/clients"
import type { ClientDocument } from "@/components/client-documents-panel"
import { EvaluationCriteriaEditor } from "@/components/evaluation-criteria-editor"
import { BidFormCollapsibleSection } from "@/components/bid-form-collapsible-section"
import { HelpTerm } from "@/components/help-term"
import {
  RELEASE_BUDGET_HINT,
  RELEASE_BUDGET_LABEL,
  RELEASE_BUDGET_NO_FIGURE,
  SHOW_CLIENT_TO_VENDORS_HINT,
} from "@/lib/rfp-record-copy"
import { MAX_RFP_EVALUATION_CRITERIA, type RfpEvaluationCriterion } from "@/lib/rfp-evaluation-criteria"
import { type BudgetCategory } from "@/lib/budget-categories"
import { ClientVisibilitySwitch } from "@/components/rfp-client-visibility-control"
import { VendorTextWarnings } from "@/components/vendor-text-warnings"
import { AgencyRfpMagicLinkInvite } from "@/components/agency-rfp-magic-link-invite"
import {
  criteriaAndCategoryVendorTextFields,
  lineVendorTextFields,
  parseCriteriaOrCategoryField,
  sharedVendorTextFields,
} from "@/lib/rfp-vendor-text-check"

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** OV-A field ids for the one line a Lightning send has (its name and its brief). */
const LIGHTNING_LINE_KEY = "lightning"

type BriefData = {
  projectName: string
  clientName: string
  scopeDescription: string
  budgetRange: string
  timeline: string
}

/** What lib/project-mapper.ts shows for a project without a client. Not a name to send anybody. */
const NO_CLIENT = "Client TBD"

const EMPTY_BRIEF: BriefData = {
  projectName: "",
  clientName: "",
  scopeDescription: "",
  budgetRange: "",
  timeline: "",
}

type CheckResult = { is_existing_partner: boolean; has_pending_invite: boolean; has_expired_invite: boolean } | null

type RecipientRow = {
  id: string
  email: string
  name: string
  checking: boolean
  checkResult: CheckResult
  sendStatus: "idle" | "sending" | "sent" | "error"
}

function newRecipientRow(): RecipientRow {
  return {
    id: crypto.randomUUID(),
    email: "",
    name: "",
    checking: false,
    checkResult: null,
    sendStatus: "idle",
  }
}

type SendResult = {
  email: string
  name: string
  success: boolean
  token?: string
  error?: string
  /** G1: true when the recipient already had a Ligament account and this invitation was
   *  also attached into their portal inbox, not just sent as a bearer link in email. */
  attached?: boolean
  /** False when the invitation was saved but Resend did not accept the email. */
  emailSent?: boolean
  expiresAt?: string | null
}

function formatDateOnly(raw: string | null | undefined): string | null {
  if (!raw) return null
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
}

function MagicRfpContent() {
  const { selectedProject, setSelectedProject, projects, isLoadingProjects } = useSelectedProject()
  const { checkFeatureAccess } = usePaidUser()
  const isDemo = isDemoMode()

  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [brief, setBrief] = useState<BriefData>(EMPTY_BRIEF)
  const [loadingProjectData, setLoadingProjectData] = useState(false)
  const [referenceMaterials, setReferenceMaterials] = useState<ReferenceMaterial[]>([])
  const [agencyId, setAgencyId] = useState<string | null>(null)
  const [hasUsedSelectedProject, setHasUsedSelectedProject] = useState(false)

  // Step 1: Advanced Options (collapsed by default)
  const [advancedOptionsOpen, setAdvancedOptionsOpen] = useState(false)

  // Step 1: Additional Business Criteria (collapsed by default)
  const [businessCriteriaOpen, setBusinessCriteriaOpen] = useState(false)
  // P2-1: posted to /api/agency/rfp/magic-link, which write-guards it against migration 072
  // not being applied yet. Empty means this RFP uses no budget categories.
  const [budgetCategories, setBudgetCategories] = useState<BudgetCategory[]>([])
  const [budgetCategoriesOpen, setBudgetCategoriesOpen] = useState(false)
  // A2 client profile selection at the start of this flow. Per A0's flag, rfp_magic_tokens has
  // NO client column - this flow's client is derived from its project - so the selection here is
  // in-flow only: it pre-fills criteria and attaches documents, and does not persist a client
  // independently of the project. Logged as an open question.
  const [clientSelection, setClientSelection] = useState<ClientSelection>({ clientId: null, clientName: "" })
  const [appliedClientName, setAppliedClientName] = useState<string | null>(null)
  const [clientSeedMaterials, setClientSeedMaterials] = useState<ReferenceMaterial[]>([])
  const [closeBiddingAtDeadline, setCloseBiddingAtDeadline] = useState(false)
  const [evaluationCriteria, setEvaluationCriteria] = useState<RfpEvaluationCriterion[]>([])

  /** A2: starting points only. Documents merge into the reference materials list idempotently
   *  (keyed on URL), defaults pre-fill both criteria blocks as fully editable values, and
   *  nothing here writes back to the profile. */
  const applyClientProfile = (profile: ClientProfile, documents: ClientDocument[]) => {
    // ITEM 1. Same link the wizard writes. A0 flagged that rfp_magic_tokens has no client column
    // and derives its client through project_id - which is exactly why the link belongs on the
    // PROJECT. Writing it here makes the magic-link flow's client selection persist without any
    // token column, and without changing magic-link persistence.
    void persistProjectClientLink(selectedProject?.id, profile.id).then((r) => {
      if (!r.ok) console.error("[magic-rfp] could not link project to client profile", r.error)
    })
    setClientSeedMaterials(
      documents.map(clientDocumentToReferenceMaterial).filter((m): m is ReferenceMaterial => m != null)
    )
    if (profile.default_business_criteria) setBusinessCriteriaRequired(profile.default_business_criteria)
    if (profile.default_evaluation_criteria.length > 0) setEvaluationCriteria(profile.default_evaluation_criteria)
    setAppliedClientName(hasClientDefaults(profile) ? profile.name : null)
  }
  const [evaluationCriteriaOpen, setEvaluationCriteriaOpen] = useState(false)
  const [businessCriteriaRequired, setBusinessCriteriaRequired] = useState<BusinessCriteriaRequired>(
    normalizeBusinessCriteriaRequired(null)
  )

  // Step 1: Require term disclosures with bids (wizard-level, applies to every recipient)
  const [requireTermsDisclosure, setRequireTermsDisclosure] = useState(true)
  const [responseDeadlineDate, setResponseDeadlineDate] = useState("")
  // Migration 118 (D3, D2): stored on each send's RFP record. Both default off.
  const [showClientToVendors, setShowClientToVendors] = useState(false)
  const [releaseBudget, setReleaseBudget] = useState(false)

  const updateRequiredDesignation = (key: DesignationKey, required: boolean) => {
    setBusinessCriteriaRequired((prev) => {
      const designations = { ...prev.designations }
      const designationPriority = { ...prev.designationPriority }
      if (required) {
        designations[key] = true
        // New requirement tiers default to preferred (S4-1 spec) - the agency opts a
        // criterion up to required explicitly via the priority toggle.
        if (!designationPriority[key]) designationPriority[key] = "preferred"
      } else {
        delete designations[key]
        delete designationPriority[key]
      }
      return { ...prev, designations, designationPriority }
    })
  }

  const updateDesignationPriority = (key: DesignationKey, priority: RequirementPriority) => {
    setBusinessCriteriaRequired((prev) => ({
      ...prev,
      designationPriority: { ...prev.designationPriority, [key]: priority },
    }))
  }

  const updateRequiredInsurance = (key: InsuranceKey, patch: Partial<InsuranceRequirement>) => {
    setBusinessCriteriaRequired((prev) => {
      const current = prev.insurance[key] || { required: false, minimum: null }
      const insurance = { ...prev.insurance, [key]: { ...current, ...patch } }
      const insurancePriority = { ...prev.insurancePriority }
      if (patch.required === true && !insurancePriority[key]) insurancePriority[key] = "preferred"
      if (patch.required === false) delete insurancePriority[key]
      return { ...prev, insurance, insurancePriority }
    })
  }

  const updateInsurancePriority = (key: InsuranceKey, priority: RequirementPriority) => {
    setBusinessCriteriaRequired((prev) => ({
      ...prev,
      insurancePriority: { ...prev.insurancePriority, [key]: priority },
    }))
  }

  const updateRequiredCoi = (required: boolean) => {
    setBusinessCriteriaRequired((prev) => ({
      ...prev,
      insurance: { ...prev.insurance, coi_on_file: required },
      coiPriority: required ? prev.coiPriority || "preferred" : undefined,
    }))
  }

  const updateCoiPriority = (priority: RequirementPriority) => {
    setBusinessCriteriaRequired((prev) => ({ ...prev, coiPriority: priority }))
  }

  const updateRequiredNotes = (notes: string) => {
    setBusinessCriteriaRequired((prev) => ({ ...prev, notes }))
  }

  // Subsection 1 — Client Brief: import or AI-structure the Scope Description text
  const [briefImportedMessage, setBriefImportedMessage] = useState(false)
  const [isUploadingBrief, setIsUploadingBrief] = useState(false)
  const [briefUploadError, setBriefUploadError] = useState<string | null>(null)
  const [isGeneratingBrief, setIsGeneratingBrief] = useState(false)
  const [briefGenerateError, setBriefGenerateError] = useState<string | null>(null)
  const briefFileInputRef = useRef<HTMLInputElement>(null)

  // Subsection 2 — Output Template
  const [templateMode, setTemplateMode] = useState<OutputTemplateMode>("upload")
  const [templateStyle, setTemplateStyle] = useState<TemplateStyle>("formal")
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("section")
  const [sensitivity, setSensitivity] = useState<SensitivityOptions>({
    scrubBrand: false,
    scrubBudget: false,
    scrubStrategy: false,
    scrubTimeline: false,
  })
  const [uploadedTemplate, setUploadedTemplate] = useState<UploadedTemplate>(null)
  const [generatedTemplateText, setGeneratedTemplateText] = useState("")
  const [isTemplateReady, setIsTemplateReady] = useState(false)
  const [isUploadingTemplate, setIsUploadingTemplate] = useState(false)
  const [templateUploadError, setTemplateUploadError] = useState<string | null>(null)
  const [templateExtractWarning, setTemplateExtractWarning] = useState<string | null>(null)
  const [isGeneratingTemplate, setIsGeneratingTemplate] = useState(false)
  const [templateGenerateError, setTemplateGenerateError] = useState<string | null>(null)

  const [recipients, setRecipients] = useState<RecipientRow[]>([newRecipientRow()])
  const [sending, setSending] = useState(false)
  const [sendResults, setSendResults] = useState<SendResult[]>([])
  const [copyLabel, setCopyLabel] = useState("Copy all links")

  const debounceTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  // On load: check for a prefill handed off from the RFP Broadcast Step 1 "Send as
  // Send by guest link" button, then clear it so it doesn't leak into later visits.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("magic_rfp_prefill")
      if (raw) {
        const parsed = JSON.parse(raw)
        setBrief((prev) => ({
          ...prev,
          projectName: parsed.projectName || prev.projectName,
          clientName: parsed.clientName || prev.clientName,
          scopeDescription: parsed.scopeDescription || prev.scopeDescription,
          timeline: parsed.timeline || prev.timeline,
        }))
        sessionStorage.removeItem("magic_rfp_prefill")
      }
    } catch {
      // ignore malformed/unavailable sessionStorage
    }
  }, [])

  useEffect(() => {
    return () => {
      Object.values(debounceTimers.current).forEach((t) => clearTimeout(t))
    }
  }, [])

  useEffect(() => {
    const supabase = createClient()
    supabase.auth.getUser().then(({ data: { user } }) => setAgencyId(user?.id ?? null))
  }, [])

  // The project's overall budget is never read here: the budget box goes to the vendor when "release
  // budget" is on, so it holds only what someone typed (owner ruling 2026-12-22). A figure typed for
  // one project is cleared when another is selected.
  const useSelectedProjectData = async (opts: { keepTypedBudget: boolean }) => {
    if (!selectedProject?.id) return
    setLoadingProjectData(true)
    try {
      const supabase = createClient()
      const { data } = await supabase
        .from("projects")
        .select("id, name, client_name, description, start_date, end_date")
        .eq("id", selectedProject.id)
        .maybeSingle()

      const dateRange = data
        ? [formatDateOnly(data.start_date as string | null), formatDateOnly(data.end_date as string | null)]
            .filter(Boolean)
            .join(" – ")
        : ""

      setBrief((prev) => ({
        projectName: (data?.name as string) || selectedProject.name || "",
        clientName: (data?.client_name as string) || (selectedProject.client === NO_CLIENT ? "" : selectedProject.client) || "",
        scopeDescription: (data?.description as string) || "",
        budgetRange: opts.keepTypedBudget ? prev.budgetRange : "",
        timeline: dateRange,
      }))
    } finally {
      setLoadingProjectData(false)
    }
  }

  // Re-populate the brief automatically when the project is switched via the dropdown,
  // but only if "Use Selected Project" was already clicked once for this session.
  useEffect(() => {
    if (hasUsedSelectedProject && selectedProject?.id) {
      void useSelectedProjectData({ keepTypedBudget: false })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProject?.id])

  // The project is already chosen at the top of the page, so its name and client are filled in. Only a
  // field that is empty, or still holds what this put there for the project before, is touched. The
  // description and the dates wait for "Use Selected Project": they are the agency's own notes until then.
  const prefilled = useRef({ projectName: "", clientName: "" })
  const onFirstStep = step === 1
  useEffect(() => {
    if (!onFirstStep || !selectedProject?.id) return
    const before = prefilled.current
    const now = { projectName: selectedProject.name || "", clientName: selectedProject.client === NO_CLIENT ? "" : selectedProject.client || "" }
    prefilled.current = now
    setBrief((prev) => ({
      ...prev,
      projectName: !prev.projectName || prev.projectName === before.projectName ? now.projectName : prev.projectName,
      clientName: !prev.clientName || prev.clientName === before.clientName ? now.clientName : prev.clientName,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProject?.id, onFirstStep])

  const handleBriefFileSelect = async (file: File) => {
    if (!checkFeatureAccess("file uploads")) {
      setBriefUploadError("Your agency does not have access to uploads yet, so the file was not added. The Plan and access page says why.")
      return
    }
    setBriefUploadError(null)
    setIsUploadingBrief(true)
    try {
      const read = await sendUpload<{ text?: string }>("/api/documents/extract-text", file, "text")
      if (!read.ok) throw new Error(read.message)
      const payload = read.data
      setBrief((prev) => ({ ...prev, scopeDescription: (payload.text || "").toString() }))
      setBriefImportedMessage(true)
    } catch (err) {
      setBriefUploadError(sayError(err, "Brief import failed"))
    } finally {
      setIsUploadingBrief(false)
    }
  }

  const generateStructuredBrief = async () => {
    setBriefGenerateError(null)
    const sourceText = brief.scopeDescription.trim()
    if (!sourceText) {
      setBriefGenerateError("Add a scope description first - AI needs that text to work from.")
      return
    }
    if (!checkFeatureAccess("AI brief structuring")) {
      setBriefGenerateError("Your agency does not have access to this yet, so nothing was written. The Plan and access page says why.")
      return
    }
    setIsGeneratingBrief(true)
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 125_000)
    try {
      const res = await fetch("/api/ai/rfp-output-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          briefText: sourceText,
          templateStyle: "formal",
          outputFormat: "section",
          sensitivity: {},
        }),
      })
      if (!res.ok) {
        const errorText = await res.text().catch(() => "")
        let payload: Record<string, unknown> = {}
        try {
          payload = JSON.parse(errorText) as Record<string, unknown>
        } catch {
          payload = {}
        }
        throw new Error(typeof payload.error === "string" ? payload.error : "Failed to write it")
      }
      if (!res.body) throw new Error("No stream body returned from template route")

      const text = await readTextStream(res.body, (fullText) => {
        setBrief((prev) => ({ ...prev, scopeDescription: fullText }))
      })
      if (!text.trim()) {
        throw new Error("Failed to write it")
      }
      setBriefImportedMessage(true)
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        setBriefGenerateError("Writing the brief took too long and was stopped. Try again, or write it yourself.")
      } else {
        setBriefGenerateError(sayError(e, "Brief generation failed"))
      }
    } finally {
      clearTimeout(timeoutId)
      setIsGeneratingBrief(false)
    }
  }

  const handleTemplateFileSelect = async (file: File) => {
    if (!checkFeatureAccess("file uploads")) {
      setTemplateUploadError("Your agency does not have access to uploads yet, so the file was not added. The Plan and access page says why.")
      return
    }
    setTemplateUploadError(null)
    setTemplateExtractWarning(null)
    setIsUploadingTemplate(true)
    try {
      const read = await sendUpload<{ text?: string; warning?: string | null }>("/api/documents/extract-text", file, "text")
      if (!read.ok) throw new Error(read.message)
      const extractPayload = read.data

      setUploadedTemplate({ name: file.name, url: "" })
      const warning = typeof extractPayload?.warning === "string" ? extractPayload.warning : null
      setTemplateExtractWarning(warning)
      setGeneratedTemplateText((extractPayload.text || "").toString())
      setTemplateMode("upload")
    } catch (err) {
      setTemplateUploadError(sayError(err, "Template processing failed"))
      setTemplateExtractWarning(null)
      setUploadedTemplate(null)
      setGeneratedTemplateText("")
    } finally {
      setIsUploadingTemplate(false)
    }
  }

  const handleRemoveUploadedTemplate = () => {
    setUploadedTemplate(null)
    setGeneratedTemplateText("")
    setTemplateUploadError(null)
    setTemplateExtractWarning(null)
  }

  const handleSensitivityChange = (key: keyof SensitivityOptions, value: boolean) => {
    setSensitivity((prev) => ({ ...prev, [key]: value }))
  }

  const generateOutputTemplate = async () => {
    setTemplateGenerateError(null)
    const sourceText = brief.scopeDescription.trim()
    if (!sourceText) {
      setTemplateGenerateError("Add a scope description above first - AI needs that text to infer structure.")
      return
    }
    if (!checkFeatureAccess("AI output template")) {
      setTemplateGenerateError("Your agency does not have access to this yet, so nothing was written. The Plan and access page says why.")
      return
    }
    setIsTemplateReady(false)
    setIsGeneratingTemplate(true)
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 125_000)
    try {
      setGeneratedTemplateText("")
      setUploadedTemplate(null)
      setTemplateExtractWarning(null)
      setTemplateUploadError(null)

      const res = await fetch("/api/ai/rfp-output-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          briefText: sourceText,
          templateStyle,
          outputFormat,
          sensitivity,
        }),
      })
      if (!res.ok) {
        const errorText = await res.text().catch(() => "")
        let payload: Record<string, unknown> = {}
        try {
          payload = JSON.parse(errorText) as Record<string, unknown>
        } catch {
          payload = {}
        }
        throw new Error(typeof payload.error === "string" ? payload.error : "Failed to write it")
      }
      if (!res.body) throw new Error("No stream body returned from template route")

      const text = await readTextStream(res.body, (fullText) => setGeneratedTemplateText(fullText))
      if (!text.trim()) {
        throw new Error("Failed to write it")
      }
      setIsTemplateReady(true)
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        setTemplateGenerateError("Writing the layout took too long and was stopped. Try again, or upload your own.")
      } else {
        setTemplateGenerateError(sayError(e, "Template generation failed"))
      }
    } finally {
      clearTimeout(timeoutId)
      setIsGeneratingTemplate(false)
    }
  }

  const briefValid =
    brief.projectName.trim().length > 0 &&
    brief.clientName.trim().length > 0 &&
    brief.scopeDescription.trim().length > 0
  // The budget is optional: empty means none is shared, and the form says so.
  const budgetEntered = brief.budgetRange.trim().length > 0

  const handleEmailChange = (id: string, email: string) => {
    setRecipients((prev) => prev.map((r) => (r.id === id ? { ...r, email, checkResult: null } : r)))

    if (debounceTimers.current[id]) clearTimeout(debounceTimers.current[id])
    const trimmed = email.trim().toLowerCase()
    if (!trimmed || !EMAIL_RE.test(trimmed)) return

    setRecipients((prev) => prev.map((r) => (r.id === id ? { ...r, checking: true } : r)))
    debounceTimers.current[id] = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ check_email: trimmed })
        if (selectedProject?.id) params.set("project_id", selectedProject.id)
        const res = await fetch(`/api/agency/rfp/magic-link?${params.toString()}`, { cache: "no-store" })
        const data = await res.json().catch(() => ({}))
        setRecipients((prev) =>
          prev.map((r) =>
            r.id === id
              ? {
                  ...r,
                  checking: false,
                  checkResult: res.ok
                    ? {
                        is_existing_partner: Boolean(data.is_existing_partner),
                        has_pending_invite: Boolean(data.has_pending_invite),
                        has_expired_invite: Boolean(data.has_expired_invite),
                      }
                    : null,
                }
              : r
          )
        )
      } catch {
        setRecipients((prev) => prev.map((r) => (r.id === id ? { ...r, checking: false } : r)))
      }
    }, 500)
  }

  const addRecipient = () => setRecipients((prev) => [...prev, newRecipientRow()])
  const removeRecipient = (id: string) =>
    setRecipients((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev))

  const recipientsValid =
    recipients.length > 0 && recipients.every((r) => EMAIL_RE.test(r.email.trim().toLowerCase()))

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  /** OV-A: an accepted vendor-safe rewrite goes back into the brief field it came from. */
  const applyVendorText = (field: string, text: string) => {
    if (field === `line.${LIGHTNING_LINE_KEY}.name`) setBrief((prev) => ({ ...prev, projectName: text }))
    else if (field === `line.${LIGHTNING_LINE_KEY}.description`) setBrief((prev) => ({ ...prev, scopeDescription: text }))
    const g4 = parseCriteriaOrCategoryField(field)
    if (g4?.kind === "category") {
      setBudgetCategories((prev) =>
        prev.map((c) => (c.key === g4.key ? (g4.part === "name" ? { ...c, name: text } : { ...c, note: text.trim() ? text : null }) : c))
      )
    } else if (g4?.kind === "criteria_notes") {
      setBusinessCriteriaRequired((prev) => ({ ...prev, notes: text }))
    } else if (g4?.kind === "insurance_minimum") {
      setBusinessCriteriaRequired((prev) => {
        const row = prev.insurance[g4.key]
        return row ? { ...prev, insurance: { ...prev.insurance, [g4.key]: { ...row, minimum: text } } } : prev
      })
    }
  }

  const sendLightningRfps = async () => {
    setSending(true)
    // Same conversion app/agency/page.tsx's standard wizard already applies - end of the
    // chosen day, local time, serialized to an ISO instant.
    const responseDeadline =
      responseDeadlineDate.trim().length > 0
        ? new Date(`${responseDeadlineDate.trim()}T23:59:59`).toISOString()
        : null
    const results: SendResult[] = []
    for (let i = 0; i < recipients.length; i++) {
      const r = recipients[i]
      setRecipients((prev) => prev.map((x) => (x.id === r.id ? { ...x, sendStatus: "sending" } : x)))
      try {
        const res = await fetch("/api/agency/rfp/magic-link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vendor_email: r.email.trim().toLowerCase(),
            vendor_name: r.name.trim() || undefined,
            project_id: selectedProject?.id ?? null,
            scope_item_name: brief.projectName,
            scope_item_description: brief.scopeDescription,
            reference_materials: referenceMaterials,
            business_criteria_required: businessCriteriaRequired,
            budget_categories: budgetCategories,
            evaluation_criteria: evaluationCriteria,
            close_bidding_at_deadline: closeBiddingAtDeadline,
            require_terms_disclosure: requireTermsDisclosure,
            response_deadline: responseDeadline,
            show_client_to_vendors: showClientToVendors,
            release_budget: releaseBudget,
            estimated_budget: brief.budgetRange.trim().slice(0, 200) || undefined,
            output_template_config: {
              mode: templateMode,
              templateStyle,
              outputFormat,
              sensitivity,
              uploadedTemplate,
              generatedTemplate: generatedTemplateText,
            },
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          results.push({ email: r.email, name: r.name, success: false, error: sayError(data?.error, "Failed to send the invitation") })
          setRecipients((prev) => prev.map((x) => (x.id === r.id ? { ...x, sendStatus: "error" } : x)))
        } else {
          results.push({ email: r.email, name: r.name, success: true, token: data.token, attached: data.attached === true, emailSent: data.email_sent === true, expiresAt: typeof data.expires_at === "string" ? data.expires_at : null })
          setRecipients((prev) => prev.map((x) => (x.id === r.id ? { ...x, sendStatus: "sent" } : x)))
        }
      } catch {
        results.push({ email: r.email, name: r.name, success: false, error: "Network error - please try again" })
        setRecipients((prev) => prev.map((x) => (x.id === r.id ? { ...x, sendStatus: "error" } : x)))
      }
      if (i < recipients.length - 1) await sleep(100)
    }
    if (referenceMaterials.length > 0 && results.some((r) => r.success)) {
      await saveReferenceMaterialsToLibrary(referenceMaterials)
    }
    setSendResults(results)
    setSending(false)
    setStep(3)
  }

  const saveReferenceMaterialsToLibrary = async (materials: ReferenceMaterial[]) => {
    // ITEM 1 (0.6 consequence). This loop copies every reference material onto the AGENCY shelf
    // with client_id null. Once a selected client's documents flow into reference materials,
    // that would republish a client-scoped file as an agency-wide one - and item 3 then has to
    // show it on every other client's picker, because agency documents are always shown. It
    // would also duplicate a row on every re-broadcast, which it already did before client
    // profiles existed. Skipping URLs the library already holds fixes both.
    let existingUrls = new Set<string>()
    try {
      const res = await fetch("/api/agency/library-documents", { credentials: "same-origin", cache: "no-store" })
      if (res.ok) {
        const data = await res.json().catch(() => ({}))
        for (const row of (data.documents || []) as Record<string, unknown>[]) {
          const url = (row.external_url as string | null) || (row.blob_url as string | null)
          if (url) existingUrls.add(url)
        }
      }
    } catch {
      // A failed lookup means we cannot prove a duplicate. Fall through and save as before -
      // an extra agency row is recoverable, a missing one is a lost reference material.
      existingUrls = new Set<string>()
    }
    for (const material of materials) {
      if (existingUrls.has(material.url)) continue
      try {
        await fetch("/api/agency/library-documents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            section: "agency",
            kind: "other",
            label: material.label,
            source_type: material.type === "link" ? "url" : "file",
            external_url: material.type === "link" ? material.url : null,
            blob_url: material.type === "file" ? material.url : null,
            file_name: material.type === "file" ? material.label : null,
          }),
        })
      } catch (err) {
        console.error("Failed to save reference material to library:", material.label, err)
      }
    }
  }

  const copyAllLinks = async () => {
    const links = sendResults
      .filter((r) => r.success && r.token)
      .map((r) => `https://withligament.com/rfp/respond/${r.token}`)
      .join("\n")
    try {
      await navigator.clipboard.writeText(links)
      setCopyLabel("Copied!")
      setTimeout(() => setCopyLabel("Copy all links"), 2000)
    } catch {
      setCopyLabel("Copy failed")
      setTimeout(() => setCopyLabel("Copy all links"), 2000)
    }
  }

  const sendAnotherRound = () => {
    setBrief(EMPTY_BRIEF)
    setRecipients([newRecipientRow()])
    setSendResults([])
    setCopyLabel("Copy all links")
    setStep(1)
  }

  return (
      <div className="p-4 md:p-8 max-w-3xl">
        {!isDemo && (
          <InlineProjectSelector
            selectedProject={selectedProject}
            projects={projects}
            isLoadingProjects={isLoadingProjects}
            onSelect={setSelectedProject}
          />
        )}

        <div className="mb-8">
          <div className="flex items-center gap-3 mb-3">
            <span className="w-10 h-10 rounded-lg bg-accent/10 border border-accent/30 flex items-center justify-center shrink-0">
              <Zap className="w-5 h-5 text-accent" />
            </span>
            <h1 className="font-display font-black text-4xl md:text-5xl text-foreground leading-tight">
              Send by guest link
            </h1>
          </div>
          <p className="font-sans text-sm text-foreground-muted max-w-2xl leading-relaxed">
            Write a short request for proposal (RFP) and send any vendor a private link to it. They can read it and bid without an account.
          </p>
        </div>

        {/* Step indicator */}
        <div className="flex flex-wrap items-center gap-2 mb-8">
          {([1, 2, 3] as const).map((n) => (
            <div key={n} className="flex items-center gap-2">
              <span
                className={cn(
                  "w-7 h-7 rounded-full flex items-center justify-center font-mono text-xs shrink-0",
                  step === n
                    ? "bg-accent text-accent-foreground"
                    : step > n
                      ? "bg-accent/20 text-accent"
                      : "bg-white/5 text-foreground-muted"
                )}
              >
                {step > n ? <Check className="w-3.5 h-3.5" /> : n}
              </span>
              <span className={cn("font-mono text-xs", step === n ? "text-foreground" : "text-foreground-muted")}>
                {n === 1 ? "Project Brief" : n === 2 ? "Add Recipients" : "Confirmation"}
              </span>
              {n < 3 && <span className="w-6 h-px bg-border mx-1" />}
            </div>
          ))}
        </div>

        {/* STEP 1: Project Brief */}
        {step === 1 && (
          <div className="space-y-6">
            <GlassCard>
              <GlassCardHeader
                label="Step 1"
                title="Project brief"
                description="The essentials - this is what recipients will see when they open their invitation."
              />

              <div className="flex justify-end -mt-2 mb-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!selectedProject?.id || loadingProjectData}
                  onClick={() => {
                    setHasUsedSelectedProject(true)
                    void useSelectedProjectData({ keepTypedBudget: true })
                  }}
                  className="border-border text-foreground-muted hover:bg-white/5 flex items-center gap-2"
                >
                  {loadingProjectData ? <Spinner className="size-3.5" /> : <FolderOpen className="w-3.5 h-3.5" />}
                  Use Selected Project
                </Button>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="font-mono text-2xs text-foreground-muted uppercase block mb-2">
                    Project name
                  </label>
                  <Input aria-label="Project name"
                    value={brief.projectName}
                    onChange={(e) => setBrief((prev) => ({ ...prev, projectName: e.target.value }))}
                    placeholder="Q3 Brand Campaign"
                    className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                  />
                </div>
                <div>
                  <label className="font-mono text-2xs text-foreground-muted uppercase block mb-2">
                    Client name
                  </label>
                  <Input aria-label="Client name"
                    value={brief.clientName}
                    onChange={(e) => setBrief((prev) => ({ ...prev, clientName: e.target.value }))}
                    placeholder="Client Inc."
                    className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                  />
                </div>
                <div>
                  <label className="font-mono text-2xs text-foreground-muted uppercase block mb-2">
                    Scope description
                  </label>
                  {briefImportedMessage && (
                    <p className="font-mono text-2xs text-teal-300 mb-2">
                      Brief imported - review and edit below
                    </p>
                  )}
                  <Textarea
                    rows={4}
                    value={brief.scopeDescription}
                    onChange={(e) => {
                      setBriefImportedMessage(false)
                      setBrief((prev) => ({ ...prev, scopeDescription: e.target.value }))
                    }}
                    placeholder="Describe what you need done"
                    className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                  />
                </div>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="font-mono text-2xs text-foreground-muted uppercase block mb-2">
                      Budget range <span className="text-foreground-muted/60 normal-case">(optional)</span>
                    </label>
                    <Input aria-label="Budget range"
                      value={brief.budgetRange}
                      onChange={(e) => setBrief((prev) => ({ ...prev, budgetRange: e.target.value }))}
                      placeholder="$50,000 – $100,000"
                      className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                    />
                  </div>
                  <div>
                    <label className="font-mono text-2xs text-foreground-muted uppercase block mb-2">
                      Timeline <span className="text-foreground-muted/60 normal-case">(optional)</span>
                    </label>
                    <Input aria-label="Timeline"
                      value={brief.timeline}
                      onChange={(e) => setBrief((prev) => ({ ...prev, timeline: e.target.value }))}
                      placeholder="e.g. Q3 2026, 8 weeks"
                      className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                    />
                  </div>
                </div>

                <div className="rounded-lg border border-border/40 bg-white/5">
                  <button
                    type="button"
                    onClick={() => setAdvancedOptionsOpen((v) => !v)}
                    className="w-full flex items-center justify-between px-4 py-3 text-left"
                  >
                    <div>
                      <div className="font-display font-bold text-sm text-foreground">Advanced Options</div>
                      <p className="font-mono text-2xs text-foreground-muted mt-0.5">
                        Structure your brief and format the output vendors receive.
                      </p>
                    </div>
                    {advancedOptionsOpen ? (
                      <ChevronUp className="w-4 h-4 text-foreground-muted shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-foreground-muted shrink-0" />
                    )}
                  </button>
                  {advancedOptionsOpen && (
                    <div className="px-4 pb-4 border-t border-border/30 pt-4 space-y-5">
                      {/* Subsection 1: Client Brief */}
                      <div>
                        <div className="font-display font-bold text-sm text-foreground">Client Brief</div>
                        <p className="font-mono text-2xs text-foreground-muted mt-0.5 mb-3">
                          Help structure your brief. {uploadHint("text")}
                        </p>

                        <input
                          ref={briefFileInputRef}
                          type="file"
                          accept={uploadAccept("text")}
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0]
                            e.target.value = ""
                            if (file) void handleBriefFileSelect(file)
                          }}
                        />

                        <div className="grid sm:grid-cols-2 gap-3">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={isUploadingBrief}
                            onClick={() => briefFileInputRef.current?.click()}
                            className="border-border text-foreground-muted hover:bg-white/5 flex items-center justify-center gap-2"
                          >
                            {isUploadingBrief ? <Spinner className="size-3.5" /> : <Upload className="w-3.5 h-3.5" />}
                            {isUploadingBrief ? "Reading…" : "Upload Client Brief"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={isGeneratingBrief}
                            onClick={() => void generateStructuredBrief()}
                            className="border-border text-foreground-muted hover:bg-white/5 flex items-center justify-center gap-2"
                          >
                            {isGeneratingBrief ? <Spinner className="size-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
                            {isGeneratingBrief ? "Generating…" : "Generate with AI"}
                          </Button>
                        </div>
                        {briefUploadError && <p className="text-xs text-red-400 mt-2">{briefUploadError}</p>}
                        {briefGenerateError && <p className="text-xs text-red-400 mt-2">{briefGenerateError}</p>}
                      </div>

                      <div className="border-t border-border/30" />

                      {/* Subsection 2: Output Template */}
                      <div>
                        <div className="font-display font-bold text-sm text-foreground">Output Template</div>
                        <p className="font-mono text-2xs text-foreground-muted mt-0.5 mb-3">
                          Format the RFP vendors receive
                        </p>
                        <RfpOutputTemplate
                          mode={templateMode}
                          onModeChange={setTemplateMode}
                          uploadedTemplate={uploadedTemplate}
                          onFileSelect={(file) => void handleTemplateFileSelect(file)}
                          onRemoveUploadedTemplate={handleRemoveUploadedTemplate}
                          isUploadingTemplate={isUploadingTemplate}
                          uploadError={templateUploadError}
                          extractWarning={templateExtractWarning}
                          templateStyle={templateStyle}
                          onTemplateStyleChange={setTemplateStyle}
                          sensitivity={sensitivity}
                          onSensitivityChange={handleSensitivityChange}
                          outputFormat={outputFormat}
                          onOutputFormatChange={setOutputFormat}
                          isGenerating={isGeneratingTemplate}
                          onGenerate={() => void generateOutputTemplate()}
                          generateError={templateGenerateError}
                          generatedTemplateText={generatedTemplateText}
                          isTemplateReady={isTemplateReady}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-border/40 bg-white/5">
                  <button
                    type="button"
                    onClick={() => setBusinessCriteriaOpen((v) => !v)}
                    className="w-full flex items-center justify-between px-4 py-3 text-left"
                  >
                    <div>
                      <div className="font-display font-bold text-sm text-foreground">Additional business criteria</div>
                      {/* ITEM 4: same shared tier-derived summary as the wizard header and the
                          client profile page, so all three read identically for one RFP. */}
                      <p className="font-mono text-2xs text-foreground-muted mt-0.5">
                        {summarizeRequirementTiers(businessCriteriaRequired)}
                      </p>
                    </div>
                    {businessCriteriaOpen ? (
                      <ChevronUp className="w-4 h-4 text-foreground-muted shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-foreground-muted shrink-0" />
                    )}
                  </button>
                  {businessCriteriaOpen && (
                    <div className="px-4 pb-4 border-t border-border/30 pt-4">
                      <BusinessCriteriaEditor
                        value={businessCriteriaRequired}
                        onChangeDesignation={updateRequiredDesignation}
                        onChangeDesignationPriority={updateDesignationPriority}
                        onChangeInsurance={updateRequiredInsurance}
                        onChangeInsurancePriority={updateInsurancePriority}
                        onChangeCoi={updateRequiredCoi}
                        onChangeCoiPriority={updateCoiPriority}
                        onChangeNotes={updateRequiredNotes}
                      />
                    </div>
                  )}
                </div>

                {/* Q1: these two were hand-rolled accordions when P2-1 and P2-3 added them two
                    days ago - ad-hoc variants of a component that already existed. Converted to
                    the shared wrapper, which also gives them a real aria-expanded header for
                    free. The two NATIVE accordions above (Advanced Options, Additional business
                    criteria) keep their own mechanism and are not wrapped: nesting two collapse
                    layers would be worse than an inconsistency.

                    They stay default CLOSED, unlike the wizard step's sections. On this page
                    they sit in a dense settings column beside two accordions that are also
                    closed, and every one of them is optional - opening them all by default
                    would bury the brief this page exists to write. Logged as a deliberate
                    divergence from F1's default-open rule. */}
                <BidFormCollapsibleSection
                  title="Budget categories"
                  summary={
                    budgetCategories.length > 0
                      ? `${budgetCategories.length} defined`
                      : "None - vendors bid one total"
                  }
                  open={budgetCategoriesOpen}
                  onToggle={() => setBudgetCategoriesOpen((o) => !o)}
                  theme="dark"
                >
                  <BudgetCategoryEditor value={budgetCategories} onChange={setBudgetCategories} />
                </BidFormCollapsibleSection>

                <BidFormCollapsibleSection
                  title="Evaluation criteria"
                  summary={
                    evaluationCriteria.length > 0
                      ? `${evaluationCriteria.length} of ${MAX_RFP_EVALUATION_CRITERIA}`
                      : "Standard criteria"
                  }
                  open={evaluationCriteriaOpen}
                  onToggle={() => setEvaluationCriteriaOpen((o) => !o)}
                  theme="dark"
                >
                  <EvaluationCriteriaEditor value={evaluationCriteria} onChange={setEvaluationCriteria} />
                </BidFormCollapsibleSection>

                <div className="p-4 rounded-lg border border-border bg-white/5 space-y-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <Checkbox
                      checked={requireTermsDisclosure}
                      onCheckedChange={(v) => setRequireTermsDisclosure(v === true)}
                      className="border-border"
                    />
                    <span className="font-mono text-xs text-foreground">Require term disclosures with bids</span>
                  </label>
                  <p className="font-mono text-2xs text-foreground-muted">
                    Vendors state payment, cancellation, IP, and rate-validity terms up front.
                  </p>
                </div>

                <div className="p-4 rounded-lg border border-border bg-white/5 space-y-3">
                  <div className="space-y-2">
                    {/* B3: the same control as each RFP on /agency/bids; here it is a choice sent with the RFP. */}
                    <ClientVisibilitySwitch
                      visible={showClientToVendors}
                      onToggle={() => setShowClientToVendors((v) => !v)}
                      clientName={brief.clientName || clientSelection.clientName || selectedProject?.client || null}
                    />
                    <p className="font-mono text-2xs text-foreground-muted">{SHOW_CLIENT_TO_VENDORS_HINT}</p>
                  </div>
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <Checkbox
                        checked={releaseBudget}
                        onCheckedChange={(v) => setReleaseBudget(v === true)}
                        className="border-border"
                      />
                      <span className="font-mono text-xs text-foreground">{RELEASE_BUDGET_LABEL}</span>
                    </label>
                    <p className="font-mono text-2xs text-foreground-muted">{RELEASE_BUDGET_HINT}</p>
                    {releaseBudget && !budgetEntered && (
                      <p role="status" className="font-mono text-2xs text-amber-300">{RELEASE_BUDGET_NO_FIGURE}</p>
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-lg border border-border bg-white/5 space-y-2">
                  <label className="font-mono text-2xs text-foreground-muted uppercase block">
                    Response Deadline
                  </label>
                  <Input aria-label="Response Deadline"
                    type="date"
                    value={responseDeadlineDate}
                    onChange={(e) => setResponseDeadlineDate(e.target.value)}
                    className="bg-white/5 border-border text-foreground"
                  />
                  <p className="font-mono text-2xs text-foreground-muted">
                    Optional. If set, vendors will see &quot;Respond by&quot; on this RFP.
                  </p>
                  <label className="flex items-center gap-2 cursor-pointer pt-2">
                    <Checkbox
                      checked={closeBiddingAtDeadline}
                      onCheckedChange={(v) => setCloseBiddingAtDeadline(v === true)}
                      disabled={!responseDeadlineDate.trim()}
                      className="border-border"
                    />
                    <span className="font-mono text-xs text-foreground">
                      <HelpTerm term="close_bidding_at_deadline">Close bidding at deadline</HelpTerm>
                    </span>
                  </label>
                  <p className="font-mono text-2xs text-foreground-muted">
                    {responseDeadlineDate.trim()
                      ? "Off by default. Left off, vendors can still submit after the deadline and you decide what to accept."
                      : "Set a deadline above to use this."}
                  </p>
                </div>

                {/* A2: select-or-create the client at the start, so its documents join the
                    reference materials below and its defaults pre-fill the criteria blocks.
                    Typing a name stays first-class. */}
                <div className="p-4 rounded-lg border border-border bg-white/5 space-y-3">
                  <ClientSelector
                    projectId={selectedProject?.id ?? null}
                    value={clientSelection}
                    onChange={(next) => {
                      if (clientSelection.clientId && !next.clientId) {
                        void persistProjectClientLink(selectedProject?.id, null)
                      }
                      setClientSelection(next)
                    }}
                    onProfileApplied={applyClientProfile}
                  />
                  {appliedClientName && (
                    <p className="font-mono text-2xs text-success">
                      {appliedClientName} defaults applied below. Everything stays editable, and
                      editing it never changes the profile.
                    </p>
                  )}
                </div>

                <ReferenceMaterialsInput
                  projectId={selectedProject?.id ?? null}
                  agencyId={agencyId ?? ""}
                  onChange={setReferenceMaterials}
                  seedMaterials={clientSeedMaterials}
                />
              </div>
            </GlassCard>

            <div className="flex justify-end">
              <Button
                disabled={!briefValid}
                onClick={() => setStep(2)}
                className="bg-accent text-accent-foreground hover:bg-accent/90 px-8"
              >
                Continue to Recipients
              </Button>
            </div>
          </div>
        )}

        {/* STEP 2: Add Recipients */}
        {step === 2 && (
          <div className="space-y-6">
            <GlassCard>
              <GlassCardHeader
                label="Step 2"
                title="Add recipients"
                description="Every recipient gets their own link and needs no Ligament account to bid. It works until the bid date, and for at least 72 hours."
              />

              <div className="space-y-3">
                {recipients.map((r) => (
                  <div key={r.id} className="flex items-start gap-2">
                    <div className="flex-1">
                      <Input
                        type="email"
                        value={r.email}
                        onChange={(e) => handleEmailChange(r.id, e.target.value)}
                        placeholder="vendor@company.com"
                        className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                      />
                      {(r.checking || r.checkResult) && (
                        <p className="font-mono text-2xs mt-1.5">
                          {r.checking ? (
                            <span className="text-foreground-muted">Checking…</span>
                          ) : r.checkResult?.has_pending_invite ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">
                              Active invitation exists - resend refreshes its expiry
                            </span>
                          ) : r.checkResult?.has_expired_invite ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-white/10 text-foreground-muted">
                              Previous link expired - a new one will be sent
                            </span>
                          ) : r.checkResult?.is_existing_partner ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-300">
                              In your vendor pool
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-white/10 text-foreground-muted">
                              New vendor
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                    <div className="flex-1">
                      <Input
                        value={r.name}
                        onChange={(e) =>
                          setRecipients((prev) => prev.map((x) => (x.id === r.id ? { ...x, name: e.target.value } : x)))
                        }
                        placeholder="Vendor name (optional)"
                        className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={recipients.length <= 1}
                      onClick={() => removeRecipient(r.id)}
                      className="text-foreground-muted hover:text-red-400 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                ))}
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addRecipient}
                className="mt-4 border-border text-foreground-muted hover:bg-white/5 flex items-center gap-2"
              >
                <Plus className="w-3.5 h-3.5" />
                Add recipient
              </Button>
            </GlassCard>

            {/* OV-A: warn at send, never block. A Lightning brief is its one line's own text, so
                figures in it are flagged only while the budget is not shown to vendors. The project name is
                warned about but edited on the project, so it is not offered for a rewrite here.
                G4: the budget categories and requirements set on this page are shared text. */}
            <VendorTextWarnings
              projectId={selectedProject?.id ?? null}
              onApply={applyVendorText}
              canApply={(field) => field.startsWith("line.") || parseCriteriaOrCategoryField(field) !== null}
              input={{
                clientHidden: !showClientToVendors,
                clientNames: [brief.clientName, clientSelection.clientName, selectedProject?.client],
                fields: [
                  ...sharedVendorTextFields({ projectName: selectedProject?.name ?? "" }),
                  ...criteriaAndCategoryVendorTextFields({
                    budget_categories: budgetCategories,
                    business_criteria_required: businessCriteriaRequired,
                  }),
                  ...lineVendorTextFields({
                    key: LIGHTNING_LINE_KEY,
                    name: brief.projectName,
                    description: brief.scopeDescription,
                    budgetReleased: releaseBudget && budgetEntered,
                  }),
                ],
              }}
            />

            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(1)} className="border-border text-foreground hover:bg-white/5">
                Back
              </Button>
              <Button
                disabled={!recipientsValid || sending}
                onClick={() => void sendLightningRfps()}
                className="bg-accent text-accent-foreground hover:bg-accent/90 px-8 flex items-center gap-2"
              >
                {sending ? (
                  <>
                    <Spinner className="size-4" /> Sending…
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" /> Send the guest links
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {/* STEP 3: Confirmation */}
        {step === 3 && (
          <div className="space-y-6">
            <GlassCard>
              <GlassCardHeader
                label="Step 3"
                title="Confirmation"
                description="Here's how each invitation went."
              />
              <div className="space-y-2">
                {sendResults.map((r, i) => (
                  <div
                    key={`${r.email}-${i}`}
                    className={cn(
                      "flex items-start gap-3 p-3 rounded-lg border",
                      !r.success
                        ? "border-red-500/25 bg-red-500/[0.04]"
                        : r.emailSent
                          ? "border-teal-500/25 bg-teal-500/[0.04]"
                          : "border-amber-500/30 bg-amber-500/10"
                    )}
                  >
                    <span
                      className={cn(
                        "w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5",
                        !r.success ? "bg-red-500/20" : r.emailSent ? "bg-teal-500/20" : "bg-amber-500/20"
                      )}
                    >
                      {!r.success ? (
                        <X className="w-3.5 h-3.5 text-red-400" />
                      ) : r.emailSent ? (
                        <Check className="w-3.5 h-3.5 text-teal-300" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="font-display font-bold text-sm text-foreground truncate">
                        {r.name ? `${r.name} · ${r.email}` : r.email}
                      </div>
                      <div
                        className={cn(
                          "font-mono text-2xs",
                          !r.success ? "text-red-400" : r.emailSent ? "text-teal-300" : "text-amber-200"
                        )}
                      >
                        {!r.success
                          ? r.error || "Failed to send invitation"
                          : !r.emailSent
                            ? lightningNotEmailed(r.attached === true, r.expiresAt)
                            : r.attached
                              ? "Invitation sent. It is also in their Ligament inbox."
                              : `Invitation sent. ${r.expiresAt ? linkWorksUntil(r.expiresAt) : ""}`}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </GlassCard>

            <div className="flex flex-wrap items-center gap-3">
              <Button asChild className="bg-accent text-accent-foreground hover:bg-accent/90">
                <Link href="/agency/bids">Open Bid Management</Link>
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={sendAnotherRound}
                className="border-border text-foreground hover:bg-white/5"
              >
                Send another round
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!sendResults.some((r) => r.success && r.token)}
                onClick={() => void copyAllLinks()}
                className="border-border text-foreground-muted hover:bg-white/5 flex items-center gap-2"
              >
                <Copy className="w-3.5 h-3.5" />
                {copyLabel}
              </Button>
            </div>
          </div>
        )}

        {step !== 2 && selectedProject?.id && (
          <AgencyRfpMagicLinkInvite key={`${selectedProject.id}-${step}`} projectId={selectedProject.id} listOnly />
        )}
      </div>
  )
}

export default function MagicRfpPage() {
  return (
    <AgencyLayout>
      <MagicRfpContent />
    </AgencyLayout>
  )
}
