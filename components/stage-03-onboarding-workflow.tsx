"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { StageHeader } from "@/components/stage-header"
import { GlassCard, GlassCardHeader } from "@/components/glass-card"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useSelectedProject } from "@/contexts/selected-project-context"
import { isAgencyDocument, isClientScopedDocument } from "@/lib/library-documents"
import { usePaidUser } from "@/contexts/paid-user-context"
import { EmptyState } from "@/components/empty-state"
import { createClient } from "@/lib/supabase/client"
import { cn, normalizeMeetingUrlForHref } from "@/lib/utils"
import { sayError } from "@/lib/say-error"
import { sendUpload, uploadAccept, uploadHint } from "@/lib/upload-rules"
import { isDemoMode } from "@/lib/demo-data"
import { Loader2, Send, Link2, Upload, Plus, Trash2, CheckCircle } from "lucide-react"

type OnboardingPartnerRow = {
  assignmentId: string | null
  partnershipId: string
  status: string
  source: "assignment" | "awarded_bid"
  // Renamed from `partner` by Greg's 079 ruling: an organization, not a partner, and
  // contact_* belongs to its primary contact.
  vendor_org: {
    id: string | null
    name: string | null
    contact_name: string | null
    contact_email: string | null
  } | null
  scopeLabel: string | null
}

function partnerOptionKey(p: OnboardingPartnerRow): string {
  return p.assignmentId ? `a:${p.assignmentId}` : `p:${p.partnershipId}`
}

type LibraryRow = {
  /** ITEM 3. Null for an agency document, set for a client-scoped one. */
  client_id?: string | null
  id: string
  section: string
  kind: string
  label: string
  source_type: string
  external_url: string | null
  blob_url: string | null
  file_name: string | null
  updated_at: string
}

type ProjectAttach = { localId: string; label: string; urlInput: string; storedUrl: string | null; source: "url" | "file" }

type MsaAgreement = {
  id: string
  partnership_id: string
  status: string
  document_url: string | null
  signed_at: string | null
  created_at: string
}

function newAttach(): ProjectAttach {
  return {
    localId: typeof crypto !== "undefined" ? crypto.randomUUID() : `a-${Date.now()}`,
    label: "",
    urlInput: "",
    storedUrl: null,
    source: "url",
  }
}

function libraryUrl(row: LibraryRow): string {
  if (row.source_type === "url" && row.external_url) return row.external_url
  return row.blob_url || ""
}

function msaStatusBadge(status: string) {
  const s = status.toLowerCase()
  const base = "font-mono text-2xs uppercase tracking-wider px-2 py-0.5 rounded-full border"
  if (s === "signed") return cn(base, "border-success/50 bg-success/15 text-success")
  if (s === "sent") return cn(base, "border-amber-500/50 bg-amber-500/15 text-amber-200")
  if (s === "expired") return cn(base, "border-red-500/50 bg-red-500/15 text-red-200")
  return cn(base, "border-border bg-white/5 text-foreground-muted")
}

export function Stage03OnboardingWorkflow() {
  const { checkFeatureAccess } = usePaidUser()
  const searchParams = useSearchParams()
  const qProjectId = searchParams.get("projectId")
  const missedProjectRefreshRef = useRef(false)
  const { selectedProject, setSelectedProject, projects, refreshProjects, isLoadingProjects } = useSelectedProject()
  const [onboardingPartners, setOnboardingPartners] = useState<OnboardingPartnerRow[]>([])
  const [library, setLibrary] = useState<LibraryRow[]>([])
  /** Name of the client behind this project, when it has one. Null means no client group. */
  const [libraryClientName, setLibraryClientName] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadLib, setLoadLib] = useState(false)
  const [partnerSelectionKey, setPartnerSelectionKey] = useState("")
  const [selectedLibIds, setSelectedLibIds] = useState<string[]>([])
  const [projectItems, setProjectItems] = useState<ProjectAttach[]>([])
  const [kickoffType, setKickoffType] = useState<"calendly" | "availability" | "none">("none")
  const [kickoffUrl, setKickoffUrl] = useState("")
  const [kickoffAvailability, setKickoffAvailability] = useState("")
  const [customMessage, setCustomMessage] = useState("")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [uploadingAttach, setUploadingAttach] = useState<string | null>(null)
  const attachFileInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const [onboardingSentModalOpen, setOnboardingSentModalOpen] = useState(false)
  const [onboardingEmailSent, setOnboardingEmailSent] = useState(true)
  const [meetingUrlProfile, setMeetingUrlProfile] = useState<string | null>(null)
  const [agreements, setAgreements] = useState<MsaAgreement[]>([])
  const [docUrlDraft, setDocUrlDraft] = useState<Record<string, string>>({})
  const [savingMsa, setSavingMsa] = useState<string | null>(null)
  const [msaError, setMsaError] = useState<string | null>(null)

  useEffect(() => {
    missedProjectRefreshRef.current = false
  }, [qProjectId])

  useEffect(() => {
    const pid = qProjectId?.trim()
    if (!pid || isDemoMode()) return
    const match = projects.find((p) => p.id === pid)
    if (match && selectedProject?.id !== pid) {
      setSelectedProject(match)
    }
  }, [qProjectId, projects, selectedProject?.id, setSelectedProject])

  useEffect(() => {
    const pid = qProjectId?.trim()
    if (!pid || isDemoMode()) return
    if (projects.some((p) => p.id === pid)) return
    if (missedProjectRefreshRef.current) return
    missedProjectRefreshRef.current = true
    void refreshProjects()
  }, [qProjectId, projects, refreshProjects])

  const loadOnboardingPartners = useCallback(async () => {
    if (!selectedProject?.id) return
    setLoading(true)
    try {
      const res = await fetch(`/api/projects/${selectedProject.id}/onboarding-partners`, {
        credentials: "same-origin",
      })
      if (!res.ok) {
        const bodyText = await res.text().catch(() => "")
        console.error("[onboarding] onboarding-partners fetch failed", {
          projectId: selectedProject.id,
          status: res.status,
          bodyPreview: bodyText.slice(0, 500),
        })
        return
      }
      const data = await res.json().catch(() => ({}))
      const rows = (data.partners || []) as OnboardingPartnerRow[]
      setOnboardingPartners(rows)
      const awarded = rows.find((a) => a.status === "awarded")
      const first = awarded || rows[0]
      if (first) {
        setPartnerSelectionKey(partnerOptionKey(first))
      } else {
        setPartnerSelectionKey("")
      }
    } finally {
      setLoading(false)
    }
  }, [selectedProject?.id])

  /**
   * ITEM 3. Onboarding is a do-the-work surface: it must offer agency documents plus THIS
   * project's client's documents, and nothing belonging to any other client. That is a
   * correctness requirement, not a preference.
   *
   * Scoping is done server-side by project_id, through the one shared query in
   * lib/library-documents.ts, because client_id lives on the project and this component only
   * has selectedProject.id. A project with a typed client name and no client_id - which is all
   * six live projects - resolves to agency documents only, with no client group rendered.
   */
  const refreshLibrary = useCallback(async () => {
    if (!selectedProject?.id) {
      setLibrary([])
      setLibraryClientName(null)
      return
    }
    setLoadLib(true)
    try {
      const res = await fetch(
        `/api/agency/library-documents?project_id=${encodeURIComponent(selectedProject.id)}`,
        { credentials: "same-origin" }
      )
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setLibrary((data.documents || []) as LibraryRow[])
        setLibraryClientName((data.clientName as string | null) ?? null)
      } else {
        console.error("[onboarding] library-documents fetch failed", {
          status: res.status,
          error: (data as { error?: string }).error,
        })
      }
    } finally {
      setLoadLib(false)
    }
  }, [selectedProject?.id])

  useEffect(() => {
    if (!selectedProject?.id) return
    void loadOnboardingPartners()
  }, [selectedProject?.id, loadOnboardingPartners])

  useEffect(() => {
    void refreshLibrary()
  }, [refreshLibrary])

  useEffect(() => {
    ;(async () => {
      const supabase = createClient()
      const {
        data: { user },
        error: authErr,
      } = await supabase.auth.getUser()
      if (authErr) {
        console.error("[onboarding] profiles meeting_url: auth.getUser failed", {
          message: authErr.message,
        })
        return
      }
      const uid = user?.id || ""
      if (!uid) return
      const { data, error } = await supabase.from("profiles").select("meeting_url").eq("id", uid).maybeSingle()
      if (error) {
        console.error("[onboarding] profiles meeting_url select failed", {
          userId: uid,
          message: error.message,
          code: error.code,
        })
        return
      }
      if (data?.meeting_url) {
        setMeetingUrlProfile(data.meeting_url)
        setKickoffUrl((u) => u || data.meeting_url || "")
      }
    })()
  }, [])

  useEffect(() => {
    if (kickoffType === "calendly" && meetingUrlProfile && !kickoffUrl) {
      setKickoffUrl(meetingUrlProfile)
    }
  }, [kickoffType, meetingUrlProfile, kickoffUrl])

  const selectedPartnerRow = useMemo(
    () => onboardingPartners.find((p) => partnerOptionKey(p) === partnerSelectionKey),
    [onboardingPartners, partnerSelectionKey]
  )

  const latestAgreementByPartnership = useMemo(() => {
    const map = new Map<string, MsaAgreement>()
    const sorted = [...agreements].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )
    for (const agreement of sorted) {
      if (!map.has(agreement.partnership_id)) {
        map.set(agreement.partnership_id, agreement)
      }
    }
    return map
  }, [agreements])

  const partnershipId = selectedPartnerRow?.partnershipId
  const assignmentIdForSend = selectedPartnerRow?.assignmentId ?? ""
  const selectedPartnerAgreement = partnershipId ? latestAgreementByPartnership.get(partnershipId) : undefined

  // Partitioned through the one shared predicate. Client documents are written under section
  // 'agency' (the live CHECK allows nothing else), so section alone cannot separate them.
  const agencyDocs = useMemo(
    () => library.filter((d) => d.section === "agency" && isAgencyDocument(d)),
    [library]
  )
  const templateDocs = useMemo(
    () => library.filter((d) => d.section === "templates" && isAgencyDocument(d)),
    [library]
  )
  const clientDocs = useMemo(() => library.filter((d) => isClientScopedDocument(d)), [library])

  const toggleLib = (id: string) => {
    setSelectedLibIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const triggerAttachFilePicker = (localId: string) => {
    const open = () => {
      const el =
        attachFileInputRefs.current[localId] ??
        (typeof document !== "undefined"
          ? (document.getElementById(`onboarding-attach-file-${localId}`) as HTMLInputElement | null)
          : null)
      el?.click()
    }
    requestAnimationFrame(() => requestAnimationFrame(open))
  }

  const uploadForAttach = async (localId: string, file: File) => {
    setUploadingAttach(localId)
    setError(null)
    try {
      const sent = await sendUpload<{ url: string }>("/api/upload", file, "document", { folder: "onboarding-project" })
      if (!sent.ok) throw new Error(sent.message)
      const data = sent.data
      setProjectItems((prev) =>
        prev.map((p) =>
          p.localId === localId
            ? { ...p, storedUrl: data.url as string, urlInput: "", source: "file" }
            : p
        )
      )
    } catch (e) {
      console.error("[onboarding] /api/upload failed", {
        localId,
        message: e instanceof Error ? e.message : String(e),
      })
      setError(sayError(e, "Upload failed"))
    } finally {
      setUploadingAttach(null)
    }
  }

  const loadMsaAgreements = useCallback(async () => {
    setMsaError(null)
    try {
      const res = await fetch("/api/agency/msa", { credentials: "same-origin" })
      const data = (await res.json().catch(() => ({}))) as { agreements?: MsaAgreement[]; error?: string }
      if (!res.ok) {
        throw new Error(data.error || "The services agreements could not be loaded")
      }
      setAgreements(data.agreements || [])
    } catch (e) {
      const message = sayError(e, "The services agreements could not be loaded")
      setMsaError(message)
    }
  }, [])

  useEffect(() => {
    void loadMsaAgreements()
  }, [loadMsaAgreements])

  const createMsa = async (targetPartnershipId: string) => {
    setSavingMsa(targetPartnershipId)
    setMsaError(null)
    try {
      const res = await fetch("/api/agency/msa", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ partnership_id: targetPartnershipId }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(data.error || "The services agreement could not be started. Nothing was saved")
      await loadMsaAgreements()
    } catch (e) {
      setMsaError(sayError(e, "The services agreement could not be started. Nothing was saved"))
    } finally {
      setSavingMsa(null)
    }
  }

  const patchMsa = async (id: string, patch: Record<string, unknown>) => {
    setSavingMsa(id)
    setMsaError(null)
    try {
      const res = await fetch("/api/agency/msa", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(data.error || "The services agreement could not be changed. Nothing was saved")
      await loadMsaAgreements()
    } catch (e) {
      setMsaError(sayError(e, "The services agreement could not be changed. Nothing was saved"))
    } finally {
      setSavingMsa(null)
    }
  }

  const saveDocumentUrl = async (agreement: MsaAgreement) => {
    const url = (docUrlDraft[agreement.id] ?? agreement.document_url ?? "").trim()
    await patchMsa(agreement.id, { document_url: url || null })
  }

  const handleSaveSend = async () => {
    setError(null)
    if (!checkFeatureAccess("onboarding package send")) return
    if (!selectedProject?.id || !partnershipId) {
      setError("Select a vendor assignment.")
      return
    }

    const docs: { documentRole: "agency_doc" | "project_doc" | "template"; libraryDocumentId: string | null; label: string; url: string }[] = []

    /**
     * THREE SILENT DROPS, NOW VISIBLE.
     *
     * Each of the three `continue` statements below used to discard an attachment without
     * telling the user or the server. That is the shape behind the three sends on
     * 2026-08-18 that produced a package with zero documents, a success message, and a real
     * email to the vendor saying the documents were ready.
     *
     * WHAT QUALIFIES AS VALID IS UNCHANGED. The predicate deciding whether a document
     * enters `docs` is byte-for-byte the same. What changes is that a discard is now named
     * and reported instead of vanishing.
     *
     * One distinction is made, and it is deliberate rather than cosmetic. A project row
     * with NEITHER a label NOR a url is an untouched placeholder from "Add item": the user
     * never filled it in, the route treats it the same way, and blocking on it would make
     * an empty row impossible to ignore. It is logged and skipped. A row with exactly ONE
     * of the two is a real attachment that was lost, and it stops the send.
     */
    const lost: string[] = []
    const placeholders: string[] = []

    for (const id of selectedLibIds) {
      const row = library.find((l) => l.id === id)
      if (!row) {
        // DROP A. The id is selected but no longer in `library`. `library` is reloaded
        // whenever selectedProject changes; `selectedLibIds` is not cleared until after a
        // successful send, so a selection made under one project survives into the next,
        // where this lookup misses. The checkbox renders unchecked, so nothing on screen
        // contradicts the belief that a document is attached.
        lost.push("a library document that is not in this project's library")
        console.warn("[onboarding] library selection dropped: id not present in loaded library", {
          libraryDocumentId: id,
          projectId: selectedProject?.id ?? null,
          libraryCount: library.length,
        })
        continue
      }
      const u = libraryUrl(row)
      if (!u) {
        // DROP B. The row exists but yields no address: libraryUrl() returns external_url
        // only when source_type === "url" and external_url is set, otherwise blob_url, so
        // this fires on a library row carrying neither a stored file nor an external link.
        lost.push(`"${row.label}" (no file or link on record)`)
        console.warn("[onboarding] library selection dropped: row has no url", {
          libraryDocumentId: row.id,
          label: row.label,
          sourceType: row.source_type,
        })
        continue
      }
      const role: "agency_doc" | "template" = row.section === "agency" ? "agency_doc" : "template"
      docs.push({
        documentRole: role,
        libraryDocumentId: row.id,
        label: row.label,
        url: u,
      })
    }

    for (const p of projectItems) {
      const raw = p.source === "file" ? (p.storedUrl || "").trim() : p.urlInput.trim()
      const hasLabel = Boolean(p.label.trim())
      if (!hasLabel || !raw) {
        // DROP C. `raw` is storedUrl when the row is in file mode and urlInput when it is in
        // url mode. It is empty while an upload is still in flight (uploadForAttach sets
        // storedUrl only on success), after an upload failure, and on a row where the user
        // typed one field and not the other. Note the Send button's guard is
        // `disabled={sending || !partnershipId}` and does NOT include uploadingAttach, so
        // the in-flight case is reachable by clicking Send during an upload.
        if (!hasLabel && !raw) {
          placeholders.push(p.localId)
          console.warn("[onboarding] project attachment skipped: empty placeholder row", {
            localId: p.localId,
          })
          continue
        }
        lost.push(
          hasLabel
            ? `"${p.label.trim()}" (no file or link yet${p.source === "file" ? ", the upload may still be running" : ""})`
            : "an unnamed project document"
        )
        console.warn("[onboarding] project attachment dropped: incomplete row", {
          localId: p.localId,
          hasLabel,
          source: p.source,
          hasStoredUrl: Boolean(p.storedUrl),
          hasUrlInput: Boolean(p.urlInput.trim()),
          uploadInFlight: uploadingAttach === p.localId,
        })
        continue
      }
      const url = normalizeMeetingUrlForHref(raw) || raw
      docs.push({
        documentRole: "project_doc",
        libraryDocumentId: null,
        label: p.label.trim(),
        url,
      })
    }

    if (placeholders.length > 0) {
      console.info("[onboarding] empty attachment rows ignored", { count: placeholders.length })
    }

    if (lost.length > 0) {
      setError(
        `These attachments are not ready to send: ${lost.join(", ")}. ` +
          "Wait for any upload to finish, re-attach anything missing, or remove the row, then send again."
      )
      return
    }

    const projectCount = docs.filter((d) => d.documentRole === "project_doc").length
    if (projectCount > 10) {
      setError("Maximum 10 project documents.")
      return
    }

    setSending(true)
    try {
      const onboardingUrl = `/api/projects/${selectedProject.id}/onboarding-packages`
      const res = await fetch(onboardingUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          partnershipId,
          assignmentId: assignmentIdForSend || undefined,
          kickoffType,
          kickoffUrl:
            kickoffType === "calendly" ? normalizeMeetingUrlForHref(kickoffUrl.trim()) || kickoffUrl.trim() : "",
          kickoffAvailability: kickoffType === "availability" ? kickoffAvailability : "",
          customMessage,
          documents: docs,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = (data?.error as string) || `Save failed (${res.status})`
        console.error("[onboarding] POST onboarding-packages failed", {
          projectId: selectedProject.id,
          partnershipId,
          assignmentId: assignmentIdForSend,
          status: res.status,
          error: msg,
        })
        setError(msg)
        return
      }
      setOnboardingEmailSent(data?.email_sent !== false)
      setOnboardingSentModalOpen(true)
      setSelectedLibIds([])
      setProjectItems([])
      setCustomMessage("")
    } catch (e) {
      console.error("[onboarding] POST onboarding-packages threw", {
        projectId: selectedProject.id,
        partnershipId,
        assignmentId: assignmentIdForSend,
        message: e instanceof Error ? e.message : String(e),
      })
      setError(sayError(e, "Request failed"))
    } finally {
      setSending(false)
    }
  }

  if (isLoadingProjects) {
    return (
      <div className="pt-4 md:p-8 max-w-6xl">
        <StageHeader
          step="onboarding"
          title="Onboarding + Ways of Working"
          subtitle="Build onboarding packages from your document library and send to assigned vendors."
          aiPowered={false}
        />
        <div className="flex items-center gap-2 text-foreground-muted py-12">
          <Loader2 className="w-5 h-5 animate-spin" />
          Loading project…
        </div>
      </div>
    )
  }

  if (!selectedProject) {
    if (projects.length > 0) {
      return (
        <div className="pt-4 md:p-8 max-w-6xl">
          <StageHeader
            step="onboarding"
            title="Onboarding + Ways of Working"
            subtitle="Build onboarding packages from your document library and send to assigned vendors."
            aiPowered={false}
          />
          <div className="flex items-center gap-2 text-foreground-muted py-12">
            <Loader2 className="w-5 h-5 animate-spin" />
            Loading project…
          </div>
        </div>
      )
    }
    return (
      <div className="pt-4 md:p-8 max-w-6xl">
        <StageHeader
          step="onboarding"
          title="Onboarding + Ways of Working"
          subtitle="Build onboarding packages from your document library and send to assigned vendors."
          aiPowered={false}
        />
        <EmptyState
          title="Nothing to send yet"
          description={`After you award a job, this is where you send the vendor what they need to start, such as the contract and the statement of work.${projects.length ? " Choose a project above." : ""}`}
          icon="onboarding"
        />
      </div>
    )
  }

  return (
    <div className="pt-4 md:p-8 max-w-6xl">
      <StageHeader
        step="onboarding"
        title="Onboarding + Ways of Working"
        subtitle="Select agency library documents, add project files or links, set kickoff preferences, and send to a vendor."
        aiPowered={false}
      />

      {loading ? (
        <div className="flex items-center gap-2 text-foreground-muted py-12">
          <Loader2 className="w-5 h-5 animate-spin" />
          Loading…
        </div>
      ) : onboardingPartners.length === 0 ? (
        <EmptyState
          title="No awarded vendor on this project yet"
          description="Onboarding starts when you award a bid on this project. Award one in Bid Management and the vendor appears here."
          icon="onboarding"
        />
      ) : (
        <div className="space-y-6 mt-6">
          <GlassCard className="p-6 space-y-4">
            <GlassCardHeader title="Vendor" description="Choose who this package is for. Vendors you have awarded work to on this project are listed." />
            <div className="space-y-2">
              <Label>Vendor</Label>
              <Select value={partnerSelectionKey} onValueChange={setPartnerSelectionKey}>
                <SelectTrigger aria-label="Vendor" className="w-full min-w-0 bg-white/5 border-border [&>span]:truncate">
                  <SelectValue placeholder="Select vendor" />
                </SelectTrigger>
                <SelectContent>
                  {onboardingPartners.map((a) => {
                    const name =
                      a.vendor_org?.name?.trim() ||
                      a.vendor_org?.contact_name?.trim() ||
                      a.vendor_org?.contact_email?.trim() ||
                      "Vendor"
                    const scope = a.scopeLabel ? ` · ${a.scopeLabel}` : ""
                    const src = a.source === "awarded_bid" ? "awarded bid" : a.status
                    return (
                      <SelectItem key={partnerOptionKey(a)} value={partnerOptionKey(a)}>
                        {name} ({src}){scope}
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </div>
          </GlassCard>

          {/* ITEM 3. Rendered only when this project resolves a client AND that client has
              documents. A project with a typed client name and no client_id renders no heading
              at all, which is exactly today's behavior for every live project. */}
          {libraryClientName && clientDocs.length > 0 && (
            <GlassCard className="p-6 space-y-4">
              <GlassCardHeader
                title={`${libraryClientName} documents`}
                description="Attached to this client's profile. Only this client's documents appear here."
              />
              <div className="space-y-2">
                {clientDocs.map((d) => {
                  const u = libraryUrl(d)
                  const disabled = !u
                  return (
                    <label
                      key={d.id}
                      className={cn(
                        "flex items-start gap-3 rounded-lg border border-border/60 p-3",
                        disabled && "opacity-50"
                      )}
                    >
                      <Checkbox
                        checked={selectedLibIds.includes(d.id)}
                        onCheckedChange={() => !disabled && toggleLib(d.id)}
                        disabled={disabled}
                      />
                      <div className="min-w-0">
                        <div className="text-sm text-foreground">{d.label}</div>
                        <div className="font-mono text-2xs text-foreground-muted">
                          {disabled ? "No file or link on this document" : d.source_type === "url" ? "Link" : "File"}
                        </div>
                      </div>
                    </label>
                  )
                })}
              </div>
            </GlassCard>
          )}

          <GlassCard className="p-6 space-y-4">
            <GlassCardHeader
              title="Agency documents"
              description="From your library: non-disclosure agreement (NDA), services agreement, statement of work. Add missing files under Master Documents."
            />
            {loadLib ? (
              <Loader2 className="w-5 h-5 animate-spin text-accent" />
            ) : agencyDocs.length === 0 ? (
              <p className="text-sm text-foreground-muted font-mono">
                No agreements in your library yet. Add them under Master Documents.
              </p>
            ) : (
              <div className="space-y-2">
                {agencyDocs.map((d) => {
                  const u = libraryUrl(d)
                  const disabled = !u
                  return (
                    <label
                      key={d.id}
                      className={cn(
                        "flex items-start gap-3 rounded-lg border border-border/60 p-3",
                        disabled && "opacity-50"
                      )}
                    >
                      <Checkbox
                        checked={selectedLibIds.includes(d.id)}
                        onCheckedChange={() => !disabled && toggleLib(d.id)}
                        disabled={disabled}
                      />
                      <div>
                        <div className="font-display font-semibold text-foreground">{d.label}</div>
                        <div className="font-mono text-2xs text-foreground-muted uppercase">{d.kind}</div>
                        {!u && <div className="text-xs text-amber-400 mt-1">No file or URL on record</div>}
                      </div>
                    </label>
                  )
                })}
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <GlassCardHeader
              title="Templates (optional)"
              description="Include key templates from your library in this package."
            />
            {templateDocs.length === 0 ? (
              <p className="text-sm text-foreground-muted font-mono">No templates in your library yet. Add them under Master Documents.</p>
            ) : (
              <div className="space-y-2">
                {templateDocs.map((d) => {
                  const u = libraryUrl(d)
                  const disabled = !u
                  return (
                    <label
                      key={d.id}
                      className={cn(
                        "flex items-start gap-3 rounded-lg border border-border/60 p-3",
                        disabled && "opacity-50"
                      )}
                    >
                      <Checkbox
                        checked={selectedLibIds.includes(d.id)}
                        onCheckedChange={() => !disabled && toggleLib(d.id)}
                        disabled={disabled}
                      />
                      <div>
                        <div className="font-display font-semibold text-foreground">{d.label}</div>
                        <div className="font-mono text-2xs text-foreground-muted">{d.kind}</div>
                      </div>
                    </label>
                  )
                })}
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <GlassCardHeader
              title="Project documents"
              description="Up to 10 items. Paste a link, or upload a PDF or Word file."
            />
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-border/60"
                disabled={projectItems.length >= 10}
                onClick={() => setProjectItems((prev) => [...prev, newAttach()])}
              >
                <Plus className="w-4 h-4 mr-1" />
                Add item
              </Button>
            </div>
            <div className="space-y-4">
              {projectItems.map((p) => (
                <div key={p.localId} className="rounded-lg border border-border/60 p-4 space-y-3 bg-white/5">
                  <div className="flex justify-between gap-2">
                    <Input
                      placeholder="Label (e.g. Creative Brief)"
                      value={p.label}
                      onChange={(e) =>
                        setProjectItems((prev) =>
                          prev.map((x) => (x.localId === p.localId ? { ...x, label: e.target.value } : x))
                        )
                      }
                      className="bg-white/5 border-border max-w-md"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setProjectItems((prev) => prev.filter((x) => x.localId !== p.localId))}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={p.source === "url" ? "default" : "outline"}
                      className={p.source === "url" ? "bg-accent text-accent-foreground" : "border-border/60"}
                      onClick={() =>
                        setProjectItems((prev) =>
                          prev.map((x) => (x.localId === p.localId ? { ...x, source: "url" } : x))
                        )
                      }
                    >
                      <Link2 className="w-3.5 h-3.5 mr-1" />
                      URL
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={p.source === "file" ? "default" : "outline"}
                      className={p.source === "file" ? "bg-accent text-accent-foreground" : "border-border/60"}
                      onClick={() => {
                        setProjectItems((prev) =>
                          prev.map((x) => {
                            if (x.localId !== p.localId) return x
                            if (x.source === "url") {
                              return { ...x, source: "file", urlInput: "", storedUrl: null }
                            }
                            return { ...x, source: "file" }
                          })
                        )
                        triggerAttachFilePicker(p.localId)
                      }}
                    >
                      <Upload className="w-3.5 h-3.5 mr-1" />
                      Upload
                    </Button>
                  </div>
                  {p.source === "url" ? (
                    <Input aria-label="Web address"
                      placeholder="https://…"
                      value={p.urlInput}
                      onChange={(e) =>
                        setProjectItems((prev) =>
                          prev.map((x) => (x.localId === p.localId ? { ...x, urlInput: e.target.value } : x))
                        )
                      }
                      className="bg-white/5 border-border"
                    />
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        id={`onboarding-attach-file-${p.localId}`}
                        ref={(el) => {
                          attachFileInputRefs.current[p.localId] = el
                        }}
                        type="file"
                        accept={uploadAccept("document")}
                        className="sr-only"
                        aria-label="Choose project document file"
                        disabled={uploadingAttach === p.localId}
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) void uploadForAttach(p.localId, f)
                          e.target.value = ""
                        }}
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="border-border/60 text-foreground"
                        disabled={uploadingAttach === p.localId}
                        onClick={() => triggerAttachFilePicker(p.localId)}
                      >
                        {uploadingAttach === p.localId ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <>
                            <Upload className="w-3.5 h-3.5 mr-1" />
                            Choose file
                          </>
                        )}
                      </Button>
                      {p.storedUrl && (
                        <span className="text-xs text-success font-mono inline-flex items-center gap-1">
                          <CheckCircle className="w-3.5 h-3.5" aria-hidden />
                          Uploaded
                        </span>
                      )}
                      <p className="basis-full text-2xs text-foreground-muted">{uploadHint("document")}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <GlassCardHeader title="Kickoff meeting" />
            <RadioGroup
              value={kickoffType}
              onValueChange={(v) => setKickoffType(v as typeof kickoffType)}
              className="space-y-3"
            >
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="calendly" id="k-cal" />
                <Label htmlFor="k-cal">Send Calendly link</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="availability" id="k-av" />
                <Label htmlFor="k-av">Share my availability</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="none" id="k-no" />
                <Label htmlFor="k-no">Skip for now</Label>
              </div>
            </RadioGroup>
            {kickoffType === "calendly" && (
              <div>
                <Label className="text-xs font-mono text-foreground-muted">Calendly or scheduling URL</Label>
                <Input aria-label="Calendly or scheduling URL"
                  value={kickoffUrl}
                  onChange={(e) => setKickoffUrl(e.target.value)}
                  placeholder="https://calendly.com/…"
                  className="mt-1 bg-white/5 border-border"
                />
              </div>
            )}
            {kickoffType === "availability" && (
              <Textarea
                value={kickoffAvailability}
                onChange={(e) => setKickoffAvailability(e.target.value)}
                placeholder="Enter your available times…"
                className="min-h-[100px] bg-white/5 border-border"
              />
            )}
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <Label className="text-xs font-mono text-foreground-muted">Optional message</Label>
            <Textarea aria-label="Optional message"
              value={customMessage}
              onChange={(e) => setCustomMessage(e.target.value)}
              className="bg-white/5 border-border min-h-[80px]"
            />
            <Button
              className="bg-accent text-accent-foreground"
              disabled={sending || !partnershipId}
              onClick={() => void handleSaveSend()}
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Send className="w-4 h-4 mr-2" />}
              Save &amp; send
            </Button>
            {error && <p className="text-sm text-red-400 font-mono">{error}</p>}
          </GlassCard>

          {selectedPartnerRow ? (
            <GlassCard className="p-6 space-y-4">
              <GlassCardHeader
                title="Services agreement"
                description="Record whether this vendor has signed your services agreement."
              />
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-display font-bold text-base text-foreground">
                    {(selectedPartnerRow.vendor_org?.name || "").trim() ||
                      (selectedPartnerRow.vendor_org?.contact_name || "").trim() ||
                      (selectedPartnerRow.vendor_org?.contact_email || "").trim() ||
                      "Vendor"}
                  </div>
                  <div className="font-mono text-2xs text-foreground-muted mt-1">Partnership</div>
                </div>
                <span className={msaStatusBadge(selectedPartnerAgreement?.status || "pending")}>
                  {selectedPartnerAgreement?.status || "pending"}
                </span>
              </div>

              {!selectedPartnerAgreement ? (
                <Button
                  size="sm"
                  className="w-full"
                  disabled={savingMsa === selectedPartnerRow.partnershipId}
                  onClick={() => createMsa(selectedPartnerRow.partnershipId)}
                >
                  {savingMsa === selectedPartnerRow.partnershipId ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    "Start tracking it"
                  )}
                </Button>
              ) : (
                <>
                  <div className="space-y-2">
                    <label className="font-mono text-2xs uppercase text-foreground-muted">Document URL</label>
                    <div className="flex gap-2">
                      <input aria-label="Document URL"
                        className="flex-1 rounded-lg border border-border bg-white/5 px-3 py-2 text-sm text-foreground"
                        placeholder="https://…"
                        value={docUrlDraft[selectedPartnerAgreement.id] ?? selectedPartnerAgreement.document_url ?? ""}
                        onChange={(e) =>
                          setDocUrlDraft((prev) => ({ ...prev, [selectedPartnerAgreement.id]: e.target.value }))
                        }
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={savingMsa === selectedPartnerAgreement.id}
                        onClick={() => saveDocumentUrl(selectedPartnerAgreement)}
                      >
                        Save
                      </Button>
                    </div>
                    {selectedPartnerAgreement.document_url ? (
                      <a
                        href={selectedPartnerAgreement.document_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
                      >
                        Open document
                      </a>
                    ) : null}
                  </div>

                  {selectedPartnerAgreement.signed_at ? (
                    <p className="font-mono text-2xs text-foreground-muted">
                      Signed {new Date(selectedPartnerAgreement.signed_at).toLocaleDateString()}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap gap-2">
                    {selectedPartnerAgreement.status === "pending" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={savingMsa === selectedPartnerAgreement.id}
                        onClick={() => patchMsa(selectedPartnerAgreement.id, { status: "sent" })}
                      >
                        Mark sent
                      </Button>
                    )}
                    {selectedPartnerAgreement.status === "sent" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={savingMsa === selectedPartnerAgreement.id}
                        onClick={() => patchMsa(selectedPartnerAgreement.id, { status: "signed" })}
                      >
                        Mark signed
                      </Button>
                    )}
                    {selectedPartnerAgreement.status !== "expired" && selectedPartnerAgreement.status !== "pending" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-foreground/90 hover:text-foreground"
                        disabled={savingMsa === selectedPartnerAgreement.id}
                        onClick={() => patchMsa(selectedPartnerAgreement.id, { status: "expired" })}
                      >
                        Mark expired
                      </Button>
                    )}
                    {selectedPartnerAgreement.status === "expired" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={savingMsa === selectedPartnerAgreement.id}
                        onClick={() => patchMsa(selectedPartnerAgreement.id, { status: "pending" })}
                      >
                        Reset to pending
                      </Button>
                    )}
                  </div>
                </>
              )}
              {msaError ? (
                <p className="text-xs text-red-400 font-mono">{msaError}</p>
              ) : null}
            </GlassCard>
          ) : null}
        </div>
      )}

      {onboardingSentModalOpen ? (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
          role="presentation"
          onClick={() => setOnboardingSentModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="onboarding-sent-title"
            className="w-full max-w-md rounded-xl border border-border bg-background p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-center mb-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-success/15 border border-success/40">
                <CheckCircle className="h-7 w-7 text-success" aria-hidden />
              </div>
            </div>
            <h2 id="onboarding-sent-title" className="font-display text-center text-lg font-bold text-foreground">
              {onboardingEmailSent ? "Onboarding package sent" : "Onboarding package saved, email not sent"}
            </h2>
            <p className="mt-3 text-center text-sm text-foreground/90">
              {onboardingEmailSent
                ? "Your vendor was emailed and can open"
                : "The email did not go out. Contact your vendor directly and ask them to open"}{" "}
              Onboarding in Ligament to
              continue.
            </p>
            <Button
              type="button"
              className="mt-6 w-full bg-accent text-accent-foreground"
              onClick={() => setOnboardingSentModalOpen(false)}
            >
              Got it
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
