"use client"

import { useState, useRef, useEffect } from "react"
import { PartnerLayout } from "@/components/partner-layout"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
import { sayError } from "@/lib/say-error"
import { sendUpload, uploadAccept, uploadHint } from "@/lib/upload-rules"
import { isDemoMode } from "@/lib/demo-data"
import { Loader2 } from "lucide-react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import {
  DESIGNATION_KEYS,
  DESIGNATION_LABELS,
  INSURANCE_KEYS,
  INSURANCE_LABELS,
  type BusinessCriteriaHolds,
  type DesignationHolds,
  type InsuranceHolds,
  emptyBusinessCriteriaHolds,
  withBusinessCriteriaDefaults,
} from "@/lib/business-criteria"
import { HelpTerm } from "@/components/help-term"
import { readLegalDetails, saveLegalDetails } from "@/lib/legal-details"

export default function PartnerLegalPage() {
  const isDemo = isDemoMode()
  const router = useRouter()
  const [profileId, setProfileId] = useState("")
  const [uploadingCertificate, setUploadingCertificate] = useState(false)
  const [savingEntityInfo, setSavingEntityInfo] = useState(false)
  const [entityInfoMsg, setEntityInfoMsg] = useState<string | null>(null)
  const certificateInputRef = useRef<HTMLInputElement>(null)
  const [entityInfo, setEntityInfo] = useState(isDemo ? {
    legalName: "Sample Production Studio LLC",
    entityType: "llc",
    ein: "XX-XXXXXXX",
    address: "1234 Studio Way, Los Angeles, CA 90028",
    stateOfIncorporation: "California",
  } : {
    legalName: "",
    entityType: "",
    ein: "",
    address: "",
    stateOfIncorporation: "",
  })
  
  const [entityInfoLoaded, setEntityInfoLoaded] = useState(isDemo)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [coiSaved, setCoiSaved] = useState(false)
  const [businessCriteria, setBusinessCriteria] = useState<BusinessCriteriaHolds>(emptyBusinessCriteriaHolds())
  const certificateUrl = businessCriteria.insurance.coi_document_url
  const [savingBusinessCriteria, setSavingBusinessCriteria] = useState(false)
  const [savedBusinessCriteria, setSavedBusinessCriteria] = useState(false)
  const [businessCriteriaMsg, setBusinessCriteriaMsg] = useState<string | null>(null)

  useEffect(() => {
    if (isDemo) return
    const ensurePartnerAuth = async () => {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) {
        router.push("/auth/login?redirect=%2Fpartner%2Flegal")
        return
      }
      const { data: profile } = await supabase.from("profiles").select("role, active_role").eq("id", user.id).maybeSingle()
      const isPartner = profile?.role === "partner" || profile?.active_role === "partner"
      if (!isPartner) {
        router.push("/partner")
        return
      }

      const [{ data }, legal] = await Promise.all([
        supabase.from("profiles").select("id, business_criteria").eq("id", user.id).maybeSingle(),
        readLegalDetails(supabase, user.id),
      ])
      setProfileId(data?.id || user.id)
      // Empty boxes after a failed read would look like "nothing saved", and saving them would erase what is there.
      if (legal.error) {
        console.error("[partner/legal] legal details not read", legal.error.code)
        setEntityInfoMsg("Your entity information could not be loaded. Reload the page before you change it.")
      } else {
        setEntityInfoLoaded(true)
      }
      if (legal.data) {
        setEntityInfo({
          legalName: legal.data.legal_entity_name || "",
          entityType: legal.data.legal_entity_type || "",
          ein: legal.data.legal_ein || "",
          address: legal.data.legal_address || "",
          stateOfIncorporation: legal.data.legal_state_of_incorporation || "",
        })
      }
      const loadedCriteria = withBusinessCriteriaDefaults((data as { business_criteria?: unknown } | null)?.business_criteria)
      setBusinessCriteria(loadedCriteria)
    }
    ensurePartnerAuth()
  }, [isDemo, router])

  const updateDesignation = (key: (typeof DESIGNATION_KEYS)[number], patch: Partial<DesignationHolds>) => {
    setBusinessCriteria((prev) => ({
      ...prev,
      designations: {
        ...prev.designations,
        [key]: { ...prev.designations[key], ...patch },
      },
    }))
  }

  const updateCompanyFacts = (patch: Partial<BusinessCriteriaHolds["company_facts"]>) => {
    setBusinessCriteria((prev) => ({
      ...prev,
      company_facts: { ...prev.company_facts, ...patch },
    }))
  }

  const updateInsurance = (key: (typeof INSURANCE_KEYS)[number], patch: Partial<InsuranceHolds>) => {
    setBusinessCriteria((prev) => ({
      ...prev,
      insurance: {
        ...prev.insurance,
        [key]: { ...prev.insurance[key], ...patch },
      },
    }))
  }

  const updateCoiOnFile = (coi_on_file: boolean) => {
    setBusinessCriteria((prev) => ({
      ...prev,
      insurance: { ...prev.insurance, coi_on_file },
    }))
  }

  const saveBusinessCriteria = async () => {
    setBusinessCriteriaMsg(null)
    setSavedBusinessCriteria(false)
    if (isDemo) {
      setBusinessCriteriaMsg("Demo mode - business criteria is not persisted.")
      return
    }
    setSavingBusinessCriteria(true)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) {
        router.push("/auth/login?redirect=%2Fpartner%2Flegal")
        return
      }
      const target = profileId || user.id
      const { error } = await supabase
        .from("profiles")
        .update({
          business_criteria: businessCriteria,
          updated_at: new Date().toISOString(),
        })
        .eq("id", target)
      if (error) throw error
      setBusinessCriteriaMsg("Business criteria saved.")
      setSavedBusinessCriteria(true)
      setTimeout(() => setSavedBusinessCriteria(false), 2500)
    } catch (error) {
      setBusinessCriteriaMsg(sayError(error, "Failed to save business criteria."))
    } finally {
      setSavingBusinessCriteria(false)
    }
  }
  /**
   * Uploads through /api/partner/documents/upload (sanitizes the filename before building the
   * blob pathname, unlike the generic /api/upload route), then saves the URL and
   * coi_on_file=true onto profiles.business_criteria in the same action, so the checklist
   * survives a reload.
   */
  const handleCoiUpload = async (file: File) => {
    setUploadingCertificate(true)
    setUploadError(null)
    setCoiSaved(false)

    let url = ""
    try {
      const sent = await sendUpload<{ url?: string }>("/api/partner/documents/upload", file, "document", { docId: "coi" })
      if (!sent.ok) throw new Error(sent.message)
      url = String(sent.data.url || "")
      if (!url) {
        throw new Error("Upload succeeded but no file URL was returned")
      }
    } catch (error) {
      console.error("COI upload error:", error)
      setUploadError(sayError(error, "Upload failed. Please try again."))
      setUploadingCertificate(false)
      return
    }

    const updatedCriteria: BusinessCriteriaHolds = {
      ...businessCriteria,
      insurance: { ...businessCriteria.insurance, coi_on_file: true, coi_document_url: url },
    }
    setBusinessCriteria(updatedCriteria)
    if (isDemo) {
      setUploadingCertificate(false)
      return
    }

    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) {
        throw new Error("Could not confirm your session")
      }
      const target = profileId || user.id
      const { error } = await supabase
        .from("profiles")
        .update({ business_criteria: updatedCriteria, updated_at: new Date().toISOString() })
        .eq("id", target)
      if (error) throw error
      setCoiSaved(true)
      setTimeout(() => setCoiSaved(false), 2500)
    } catch (error) {
      console.error("COI auto-save error:", error)
      setUploadError(
        "Your file uploaded, but saving it to your profile failed. Click Save business criteria below to finish."
      )
    } finally {
      setUploadingCertificate(false)
    }
  }

  const saveEntityInfo = async () => {
    setEntityInfoMsg(null)
    if (isDemo) {
      setEntityInfoMsg("Demo mode - entity information is not persisted.")
      return
    }
    setSavingEntityInfo(true)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) {
        router.push("/auth/login?redirect=%2Fpartner%2Flegal")
        return
      }
      const { error } = await saveLegalDetails(supabase, user.id, {
        legal_entity_name: entityInfo.legalName.trim() || null,
        legal_entity_type: entityInfo.entityType.trim() || null,
        legal_ein: entityInfo.ein.trim() || null,
        legal_address: entityInfo.address.trim() || null,
        legal_state_of_incorporation: entityInfo.stateOfIncorporation.trim() || null,
      })
      if (error) throw error
      setEntityInfoMsg("Entity information saved.")
    } catch (error) {
      setEntityInfoMsg(sayError(error, "Failed to save entity information."))
    } finally {
      setSavingEntityInfo(false)
    }
  }
  
  return (
    <PartnerLayout>
      <div className="max-w-4xl mx-auto space-y-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="font-display font-bold text-3xl text-vendor-foreground">Legal & Compliance</h1>
            <p className="text-vendor-muted-strong mt-1">
              Your company's legal details, insurance, and the criteria agencies ask about.
            </p>
          </div>
        </div>
        
        {uploadError && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700">
            {uploadError}
          </div>
        )}
        
        {/* Entity Information */}
        <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          <h2 className="font-display font-bold text-lg text-vendor-foreground mb-6">Entity information</h2>
          
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div>
              <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                Legal Entity Name
              </label>
              <Input aria-label="Legal Entity Name"
                value={entityInfo.legalName}
                onChange={(e) => setEntityInfo(prev => ({ ...prev, legalName: e.target.value }))}
                className="border-vendor-border text-vendor-foreground placeholder:text-vendor-muted"
              />
            </div>
            
            <div>
              <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                Entity Type
              </label>
              <select
                aria-label="Entity type"
                value={entityInfo.entityType}
                onChange={(e) => setEntityInfo(prev => ({ ...prev, entityType: e.target.value }))}
                className="w-full h-10 px-3 rounded-md border border-vendor-border bg-vendor-surface text-sm text-vendor-foreground"
              >
                <option value="">Choose one</option>
                <option value="llc">LLC</option>
                <option value="corporation">Corporation (C-Corp)</option>
                <option value="s_corp">S-Corporation</option>
                <option value="partnership">Partnership</option>
                <option value="sole_prop">Sole Proprietorship</option>
              </select>
            </div>
            
            <div>
              <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                Employer identification number (EIN)
              </label>
              <Input aria-label="EIN"
                value={entityInfo.ein}
                onChange={(e) => setEntityInfo(prev => ({ ...prev, ein: e.target.value }))}
                className="border-vendor-border text-vendor-foreground placeholder:text-vendor-muted"
                placeholder="XX-XXXXXXX"
              />
            </div>
            
            <div>
              <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                State of Incorporation
              </label>
              <Input aria-label="State of Incorporation"
                value={entityInfo.stateOfIncorporation}
                onChange={(e) => setEntityInfo(prev => ({ ...prev, stateOfIncorporation: e.target.value }))}
                className="border-vendor-border text-vendor-foreground placeholder:text-vendor-muted"
              />
            </div>
            
            <div className="sm:col-span-2">
              <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                Business Address
              </label>
              <Input aria-label="Business Address"
                value={entityInfo.address}
                onChange={(e) => setEntityInfo(prev => ({ ...prev, address: e.target.value }))}
                className="border-vendor-border text-vendor-foreground placeholder:text-vendor-muted"
              />
            </div>
          </div>
          
          <div className="flex justify-end mt-6">
            <Button
              onClick={saveEntityInfo}
              disabled={savingEntityInfo || !entityInfoLoaded}
              className="bg-vendor-foreground text-white hover:bg-vendor-foreground/90"
            >
              {savingEntityInfo ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              Save entity info
            </Button>
          </div>
          {entityInfoMsg ? <p className="text-xs text-vendor-muted-strong mt-3">{entityInfoMsg}</p> : null}
        </div>

        {/* The one document kept here. Agencies collect their own agreements during onboarding. */}
        <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <h2 className="font-display font-bold text-lg text-vendor-foreground">
                <HelpTerm term="coi" theme="light">Certificate of insurance</HelpTerm>
              </h2>
              <p className="text-sm text-vendor-muted-strong mt-1">
                {certificateUrl
                  ? "Your certificate is saved. Only you can open it here; agencies see that you have one."
                  : "Upload the certificate your insurance broker issued. Only you can open it here; agencies see that you have one."}
              </p>
              <p className="text-xs text-vendor-muted mt-1">{uploadHint("document")}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {coiSaved && <span className="text-xs font-medium text-success">Saved</span>}
              {certificateUrl && (
                <Button asChild variant="vendor-outline" size="sm">
                  <a href={`/api/partner/blob-download?url=${encodeURIComponent(certificateUrl)}`}>Download</a>
                </Button>
              )}
              <input
                type="file"
                ref={certificateInputRef}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ""
                  if (file) handleCoiUpload(file)
                }}
                accept={uploadAccept("document")}
                className="sr-only"
                tabIndex={-1}
                aria-label="Certificate of insurance file"
              />
              <Button
                size="sm"
                onClick={() => certificateInputRef.current?.click()}
                disabled={uploadingCertificate}
                className="bg-vendor-foreground hover:bg-vendor-foreground/90 text-white"
              >
                {uploadingCertificate ? (
                  <>
                    <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />
                    Uploading...
                  </>
                ) : certificateUrl ? (
                  "Replace"
                ) : (
                  "Upload"
                )}
              </Button>
            </div>
          </div>
        </div>

        {/* Business Criteria: shared header + save action governs both cards below */}
        <div className="space-y-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div>
              <h2 className="font-display font-bold text-xl text-vendor-foreground">Business criteria</h2>
              <p className="text-sm text-vendor-muted-strong mt-1">
                Diversity designations, company facts, and insurance coverage used for procurement requirements.
              </p>
            </div>
            <Button
              onClick={saveBusinessCriteria}
              disabled={savingBusinessCriteria}
              className={cn(
                "shrink-0 min-w-[190px]",
                savedBusinessCriteria ? "bg-success hover:bg-success text-accent-foreground" : "bg-vendor-foreground hover:bg-vendor-foreground/90 text-white"
              )}
            >
              {savingBusinessCriteria ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              {savingBusinessCriteria ? "Saving..." : savedBusinessCriteria ? "Saved" : "Save business criteria"}
            </Button>
          </div>
          {businessCriteriaMsg ? <p className="text-xs text-vendor-muted-strong">{businessCriteriaMsg}</p> : null}

          {/* Business Designations & Company Facts */}
          <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          <h3 className="font-display font-bold text-lg text-vendor-foreground mb-2">Business designations & company facts</h3>
          <p className="text-sm text-vendor-muted-strong mb-6">
            Diversity and ownership designations, plus company facts agencies use for procurement requirements.
          </p>

          <div className="space-y-3 mb-8">
            {DESIGNATION_KEYS.map((key) => {
              const designation = businessCriteria.designations[key]
              return (
                <div key={key} className="rounded-lg border border-vendor-border p-4">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <Checkbox
                      checked={designation.holds}
                      onCheckedChange={(checked) => updateDesignation(key, { holds: checked === true })}
                      className="mt-0.5 border-vendor-border data-[state=checked]:bg-accent data-[state=checked]:border-accent"
                    />
                    <HelpTerm term={key} theme="light" className="font-display font-bold text-sm text-vendor-foreground">
                      {DESIGNATION_LABELS[key]}
                    </HelpTerm>
                  </label>
                  {designation.holds && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3 pl-7">
                      <div>
                        <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                          Certifying Body
                        </label>
                        <Input aria-label="Certifying Body"
                          value={designation.certifying_body || ""}
                          onChange={(e) => updateDesignation(key, { certifying_body: e.target.value || null })}
                          placeholder="e.g. NMSDC, WBENC, NGLCC"
                          className="border-vendor-border text-vendor-foreground placeholder:text-vendor-muted"
                          disabled={designation.self_certified}
                        />
                      </div>
                      <div>
                        <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                          Certification Number
                        </label>
                        <Input aria-label="Certification Number"
                          value={designation.certification_number || ""}
                          onChange={(e) => updateDesignation(key, { certification_number: e.target.value || null })}
                          className="border-vendor-border text-vendor-foreground placeholder:text-vendor-muted"
                          disabled={designation.self_certified}
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <Checkbox
                            checked={designation.self_certified}
                            onCheckedChange={(checked) =>
                              updateDesignation(key, {
                                self_certified: checked === true,
                                ...(checked === true ? { certifying_body: null, certification_number: null } : {}),
                              })
                            }
                            className="border-vendor-border data-[state=checked]:bg-accent data-[state=checked]:border-accent"
                          />
                          <span className="text-sm text-vendor-foreground">Self-certified (no third-party certification)</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                Years in Business
              </label>
              <Input aria-label="Years in Business"
                type="number"
                value={businessCriteria.company_facts.years_in_business ?? ""}
                onChange={(e) => {
                  const raw = e.target.value
                  updateCompanyFacts({ years_in_business: raw === "" ? null : Number(raw) })
                }}
                className="border-vendor-border text-vendor-foreground placeholder:text-vendor-muted"
              />
            </div>
            <div>
              <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                Union Signatory
              </label>
              <Input aria-label="Union Signatory"
                value={businessCriteria.company_facts.union_signatory}
                onChange={(e) => updateCompanyFacts({ union_signatory: e.target.value })}
                placeholder="e.g. SAG-AFTRA, IATSE"
                className="border-vendor-border text-vendor-foreground placeholder:text-vendor-muted"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                Sustainability Approach
              </label>
              <Textarea aria-label="Sustainability Approach"
                value={businessCriteria.company_facts.sustainability_approach}
                onChange={(e) => updateCompanyFacts({ sustainability_approach: e.target.value })}
                className="min-h-[90px] border-vendor-border text-vendor-foreground placeholder:text-vendor-muted"
                placeholder="Describe your sustainability practices."
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-mono text-2xs text-vendor-muted uppercase tracking-wider mb-2">
                Workforce Diversity Summary
              </label>
              <Textarea aria-label="Workforce Diversity Summary"
                value={businessCriteria.company_facts.workforce_diversity_summary}
                onChange={(e) => updateCompanyFacts({ workforce_diversity_summary: e.target.value })}
                className="min-h-[90px] border-vendor-border text-vendor-foreground placeholder:text-vendor-muted"
                placeholder="Describe your team's diversity."
              />
            </div>
          </div>
          </div>

          {/* Insurance Requirements */}
          <div className="bg-vendor-surface rounded-xl border border-vendor-border p-6">
          <h3 className="font-display font-bold text-lg text-vendor-foreground mb-1">Insurance requirements</h3>
          <p className="text-sm text-vendor-muted-strong mb-4">
            Confirm the insurance coverages your company carries, with limits, for project eligibility.
          </p>

          <div className="space-y-3">
            {INSURANCE_KEYS.map((key) => {
              const coverage = businessCriteria.insurance[key]
              return (
                <div
                  key={key}
                  className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 p-3 rounded-lg bg-vendor-background border border-vendor-border"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Checkbox
                      aria-label={INSURANCE_LABELS[key]}
                      checked={coverage.has_coverage}
                      onCheckedChange={(checked) => updateInsurance(key, { has_coverage: checked === true })}
                      className="border-vendor-border data-[state=checked]:bg-accent data-[state=checked]:border-accent"
                    />
                    <HelpTerm term={key} theme="light" className="font-display font-bold text-sm text-vendor-foreground text-left">
                      {INSURANCE_LABELS[key]}
                    </HelpTerm>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <Input
                      aria-label={`${INSURANCE_LABELS[key]}: your limit`}
                      value={coverage.limit || ""}
                      onChange={(e) => {
                        const value = e.target.value
                        updateInsurance(key, {
                          limit: value || null,
                          ...(value.trim() ? { has_coverage: true } : {}),
                        })
                      }}
                      placeholder="e.g. $1M/$2M"
                      className="border-vendor-border text-vendor-foreground placeholder:text-vendor-muted w-36"
                    />
                    <span
                      className={cn(
                        "font-mono text-2xs px-2 py-0.5 rounded-full",
                        coverage.has_coverage ? "bg-success/15 text-success" : "bg-gray-100 text-vendor-muted-strong"
                      )}
                    >
                      {coverage.has_coverage ? "Covered" : "Not Covered"}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="mt-4 pt-4 border-t border-vendor-border">
            <label className="flex items-center gap-3 cursor-pointer">
              <Checkbox
                checked={businessCriteria.insurance.coi_on_file}
                onCheckedChange={(checked) => updateCoiOnFile(checked === true)}
                className="border-vendor-border data-[state=checked]:bg-accent data-[state=checked]:border-accent"
              />
              <span className="text-sm text-vendor-foreground">
                <HelpTerm term="coi" theme="light">Certificate of insurance</HelpTerm> on file
              </span>
            </label>
            <p className="text-xs text-vendor-muted mt-2 pl-7">
              A Certificate of Insurance is the standard proof-of-coverage document issued by your insurance broker.
              Checking this confirms you can provide a current certificate on request.
            </p>
          </div>
          </div>
        </div>
      </div>
    </PartnerLayout>
  )
}
