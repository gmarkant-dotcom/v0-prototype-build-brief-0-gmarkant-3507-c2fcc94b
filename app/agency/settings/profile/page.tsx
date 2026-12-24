"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { AgencyShell } from "@/components/agency-layout"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Checkbox } from "@/components/ui/checkbox"
import { createClient } from "@/lib/supabase/client"
import { saveCompanyIdentity } from "@/lib/company-identity"
import { Camera, Loader2 } from "lucide-react"
import { isDemoMode } from "@/lib/demo-data"
import {
  DESIGNATION_KEYS,
  DESIGNATION_LABELS,
  type BusinessCriteriaHolds,
  type DesignationHolds,
  emptyBusinessCriteriaHolds,
  withBusinessCriteriaDefaults,
} from "@/lib/business-criteria"
import { HelpTerm } from "@/components/help-term"
import { sendUpload, uploadAccept, uploadHint } from "@/lib/upload-rules"
import { sayError } from "@/lib/say-error"
import { readOwnProfile } from "@/lib/own-profile"

const disciplines = [
  "Video Production",
  "Photography",
  "Motion Design",
  "Social Media",
  "Copywriting",
  "Public Relations",
  "Event Production",
  "Audio Production",
  "Brand Design",
  "Talent Relations",
  "Media Planning",
  "Strategy",
]

const capabilities = [
  "Documentary",
  "Commercial",
  "Sports Content",
  "Creator Content",
  "Social First",
  "Long Form",
  "Short Form",
  "Live Events",
  "Podcasts",
  "Editorial",
  "Branded Content",
  "UGC",
]

type ProfileState = {
  id: string
  full_name: string
  email: string
  company_name: string
  company_website: string
  company_linkedin_url: string
  default_nda_url: string
  bio: string
  location: string
  agency_type: string
  avatar_url: string
  company_logo_url: string
  meeting_url: string
  is_discoverable: boolean
  payment_terms: string
  payment_terms_custom: string
}

export default function AgencyProfileSettingsPage() {
  const router = useRouter()
  const isDemo = isDemoMode()
  const fileRef = useRef<HTMLInputElement>(null)
  const locationInputRef = useRef<HTMLInputElement>(null)
  const autocompleteRef = useRef<any>(null)

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [primaryDiscipline, setPrimaryDiscipline] = useState(disciplines[0])
  const [showCustomDiscipline, setShowCustomDiscipline] = useState(false)
  const [customDisciplineInput, setCustomDisciplineInput] = useState("")
  const [customDisciplines, setCustomDisciplines] = useState<string[]>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("agencyCustomDisciplines")
      return saved ? JSON.parse(saved) : []
    }
    return []
  })
  const [selectedCapabilities, setSelectedCapabilities] = useState<string[]>([])
  const [customCapability, setCustomCapability] = useState("")
  const [customCapabilities, setCustomCapabilities] = useState<string[]>([])
  const allDisciplines = [...disciplines, ...customDisciplines]
  const [form, setForm] = useState<ProfileState>({
    id: "",
    full_name: "",
    email: "",
    company_name: "",
    company_website: "",
    company_linkedin_url: "",
    default_nda_url: "",
    bio: "",
    location: "",
    agency_type: "",
    avatar_url: "",
    company_logo_url: "",
    meeting_url: "",
    is_discoverable: false,
    payment_terms: "net_30",
    payment_terms_custom: "",
  })
  const [businessCriteria, setBusinessCriteria] = useState<BusinessCriteriaHolds>(emptyBusinessCriteriaHolds())

  useEffect(() => {
    const load = async () => {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) {
        router.push("/auth/login?redirect=%2Fagency%2Fsettings%2Fprofile")
        return
      }
      const { data: profile } = await readOwnProfile<Omit<ProfileState, "is_discoverable"> & { is_discoverable: boolean | null; business_criteria?: unknown }>(
        supabase,
        user.id,
        "id, full_name, company_name, company_website, company_linkedin_url, default_nda_url, is_discoverable, bio, location, agency_type, avatar_url, company_logo_url, meeting_url, payment_terms, payment_terms_custom, business_criteria"
      )
      if (!profile) {
        setLoading(false)
        return
      }
      setForm({
        id: profile.id,
        full_name: profile.full_name || "",
        email: user.email || "",
        company_name: profile.company_name || profile.full_name || "",
        company_website: (profile as { company_website?: string | null }).company_website || "",
        company_linkedin_url: (profile as any).company_linkedin_url || "",
        default_nda_url: (profile as any).default_nda_url || "",
        bio: profile.bio || "",
        location: profile.location || "",
        agency_type: profile.agency_type || "",
        avatar_url: profile.avatar_url || "",
        company_logo_url: (profile as { company_logo_url?: string | null }).company_logo_url || "",
        meeting_url: profile.meeting_url || "",
        is_discoverable: !!profile.is_discoverable,
        payment_terms: (profile as { payment_terms?: string | null }).payment_terms || "net_30",
        payment_terms_custom: (profile as { payment_terms_custom?: string | null }).payment_terms_custom || "",
      })
      setBusinessCriteria(withBusinessCriteriaDefaults((profile as { business_criteria?: unknown }).business_criteria))
      if (typeof window !== "undefined") {
        const savedDiscipline = localStorage.getItem("agencyPrimaryDiscipline")
        const savedCaps = localStorage.getItem("agencySelectedCapabilities")
        const savedCustomCaps = localStorage.getItem("agencyCustomCapabilities")
        if (savedDiscipline) setPrimaryDiscipline(savedDiscipline)
        if (savedCaps) setSelectedCapabilities(JSON.parse(savedCaps))
        if (savedCustomCaps) setCustomCapabilities(JSON.parse(savedCustomCaps))
      }
      setLoading(false)
    }
    load()
  }, [router])

  const initAutocomplete = () => {
    if (!locationInputRef.current || autocompleteRef.current) return
    if (!window.google?.maps?.places) return

    const autocomplete = new window.google.maps.places.Autocomplete(locationInputRef.current, {
      types: ["(cities)"],
    })
    autocompleteRef.current = autocomplete

    autocomplete.addListener("place_changed", () => {
      const place = autocomplete.getPlace()
      const components = place.address_components || []
      const city =
        components.find((c: any) => c.types.includes("locality"))?.long_name?.trim() || ""
      const state =
        components.find((c: any) => c.types.includes("administrative_area_level_1"))?.long_name?.trim() || ""
      const country = components.find((c: any) => c.types.includes("country"))?.long_name?.trim() || ""
      const parts = [city, state, country].filter(Boolean)
      const formatted = parts.join(", ")
      if (formatted) {
        setForm((p) => ({ ...p, location: formatted }))
        if (locationInputRef.current) {
          locationInputRef.current.value = formatted
        }
      }
    })
  }

  useEffect(() => {
    const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
    if (!apiKey) return

    if (document.getElementById("google-maps-script")) {
      initAutocomplete()
      setTimeout(initAutocomplete, 500)
      return
    }

    const script = document.createElement("script")
    script.id = "google-maps-script"
    script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=places`
    script.async = true
    script.defer = true
    script.onload = () => {
      initAutocomplete()
      setTimeout(initAutocomplete, 500)
    }
    document.head.appendChild(script)

    return () => {
      const ac = autocompleteRef.current
      if (ac && window.google?.maps?.event) {
        window.google.maps.event.clearInstanceListeners(ac)
      }
      autocompleteRef.current = null
    }
  }, [loading])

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

  const saveProfile = async () => {
    setSaving(true)
    setMessage(null)
    if (isDemo) {
      setMessage("Demo mode - profile changes are not persisted.")
      setSaving(false)
      return
    }
    const supabase = createClient()
    // THE COMPANY NAME DOES NOT GO IN THIS PAYLOAD. It is one fact stored in two columns -
    // organizations.name, which every counterparty reads, and profiles.company_name, which
    // mirrors it - and lib/company-identity.ts is the only path that writes either. This
    // form used to write the mirror alone, so a rename here never reached the name vendors
    // actually see. See that file's header for the ruling.
    const result = await saveCompanyIdentity(
      supabase,
      form.id,
      { hasCompanyName: true, companyName: form.company_name, fallbackName: form.full_name },
      {
        company_website: form.company_website || null,
        company_linkedin_url: form.company_linkedin_url || null,
        default_nda_url: form.default_nda_url || null,
        bio: form.bio,
        location: form.location,
        agency_type: form.agency_type,
        company_logo_url: form.company_logo_url || null,
        meeting_url: form.meeting_url || null,
        is_discoverable: form.is_discoverable,
        payment_terms: form.payment_terms || "net_30",
        payment_terms_custom:
          form.payment_terms === "custom" ? form.payment_terms_custom.trim() || null : null,
        business_criteria: businessCriteria,
      }
    )
    if (result.ok && typeof window !== "undefined") {
      localStorage.setItem("agencyPrimaryDiscipline", primaryDiscipline)
      localStorage.setItem("agencySelectedCapabilities", JSON.stringify(selectedCapabilities))
      localStorage.setItem("agencyCustomCapabilities", JSON.stringify(customCapabilities))
    }
    if (result.ok) {
      // Echo the normalized name back into the field. A trailing space typed here is
      // trimmed on write, and leaving the untrimmed string on screen would show the user
      // something the database does not hold.
      setForm((prev) => ({ ...prev, company_name: result.name ?? prev.company_name }))
    }
    setMessage(result.ok ? "Agency profile updated." : result.error)
    setSaving(false)
  }

  const toggleDiscoverable = async (checked: boolean) => {
    setForm((prev) => ({ ...prev, is_discoverable: checked }))
    if (isDemo || !form.id) return
    const supabase = createClient()
    const { error } = await supabase
      .from("profiles")
      .update({ is_discoverable: checked, updated_at: new Date().toISOString() })
      .eq("id", form.id)
    if (error) {
      setMessage(error.message)
      setForm((prev) => ({ ...prev, is_discoverable: !checked }))
      return
    }
    setMessage("Marketplace discoverability updated.")
  }

  const uploadLogo = async (file: File) => {
    setUploadingLogo(true)
    setMessage(null)
    try {
      const sent = await sendUpload<{ url?: string }>("/api/upload", file, "image", { folder: "agency-logos" })
      if (!sent.ok) throw new Error(sent.message)
      setForm((prev) => ({ ...prev, company_logo_url: sent.data.url || prev.company_logo_url }))
      setMessage("Logo uploaded.")
    } catch (error) {
      setMessage(sayError(error, "Failed to upload logo."))
    } finally {
      setUploadingLogo(false)
    }
  }

  if (loading) {
    return (
      <AgencyShell>
        <div className="p-8 flex items-center justify-center text-foreground-muted">Loading profile...</div>
      </AgencyShell>
    )
  }

  const toggleCapability = (cap: string) => {
    setSelectedCapabilities((prev) => (prev.includes(cap) ? prev.filter((c) => c !== cap) : [...prev, cap]))
  }

  const addCustomCapability = () => {
    const value = customCapability.trim()
    if (!value || capabilities.includes(value) || customCapabilities.includes(value)) return
    setCustomCapabilities((prev) => [...prev, value])
    setSelectedCapabilities((prev) => [...prev, value])
    setCustomCapability("")
  }

  const addCustomDiscipline = () => {
    const value = customDisciplineInput.trim()
    if (!value || allDisciplines.includes(value)) return
    const updated = [...customDisciplines, value]
    setCustomDisciplines(updated)
    if (typeof window !== "undefined") {
      localStorage.setItem("agencyCustomDisciplines", JSON.stringify(updated))
    }
    setPrimaryDiscipline(value)
    setCustomDisciplineInput("")
    setShowCustomDiscipline(false)
  }

  const removeCustomCapability = (cap: string) => {
    setCustomCapabilities((prev) => prev.filter((c) => c !== cap))
    setSelectedCapabilities((prev) => prev.filter((c) => c !== cap))
  }

  return (
    <AgencyShell>
      <div className="p-4 md:p-8 max-w-4xl space-y-6">
        <div>
          <h1 className="font-display font-bold text-3xl text-foreground">Agency Profile</h1>
          <p className="text-foreground-muted mt-1">
            Manage your public marketplace profile and company information.
          </p>
        </div>

        <div className="bg-white/5 border border-border/40 rounded-xl p-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
            <div>
              <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Account Full Name</label>
              <Input aria-label="Account Full Name" value={form.full_name} readOnly className="bg-white/10 border-border/50 text-foreground/60 cursor-not-allowed" />
            </div>
            <div>
              <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Account Email</label>
              <Input aria-label="Account Email" value={form.email} readOnly className="bg-white/10 border-border/50 text-foreground/60 cursor-not-allowed" />
            </div>
          </div>
          <div className="flex items-center gap-5">
            <div className="w-20 h-20 rounded-full bg-accent/15 overflow-hidden flex items-center justify-center">
              {form.company_logo_url ? (
                <img src={form.company_logo_url} alt="Agency logo" className="w-full h-full object-cover" />
              ) : (
                <span className="font-display font-bold text-xl text-accent">
                  {(form.company_name || "A")
                    .split(" ")
                    .map((w) => w[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase()}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <input
                type="file"
                ref={fileRef}
                className="sr-only"
                accept={uploadAccept("image")}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ""
                  if (file) uploadLogo(file)
                }}
              />
              <Button variant="outline" className="border-border text-foreground" onClick={() => fileRef.current?.click()}>
                {uploadingLogo ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Camera className="w-4 h-4 mr-2" />}
                Upload logo
              </Button>
              <p className="text-xs text-foreground-muted">{uploadHint("image")}</p>
            </div>
          </div>
        </div>

        <div className="bg-white/5 border border-border/40 rounded-xl p-6 space-y-5">
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Company Name</label>
            <Input aria-label="Company Name"
              value={form.company_name}
              onChange={(e) => setForm((p) => ({ ...p, company_name: e.target.value }))}
              className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
            />
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Company Website</label>
            <Input aria-label="Company Website"
              type="text"
              value={form.company_website}
              onChange={(e) => setForm((p) => ({ ...p, company_website: e.target.value }))}
              placeholder="https://youragency.com"
              className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
            />
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Company LinkedIn URL</label>
            <Input aria-label="Company LinkedIn URL"
              type="url"
              value={form.company_linkedin_url}
              onChange={(e) => setForm((p) => ({ ...p, company_linkedin_url: e.target.value }))}
              placeholder="https://linkedin.com/company/your-company"
              className="bg-white/5 border-border text-foreground"
            />
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Default non-disclosure agreement (NDA) link</label>
            <Input aria-label="Default non-disclosure agreement (NDA) link"
              type="url"
              value={form.default_nda_url}
              onChange={(e) => setForm((p) => ({ ...p, default_nda_url: e.target.value }))}
              placeholder="https://app.docusign.com/templates/..."
              className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
            />
            <p className="text-xs text-foreground-muted mt-1">
              Where vendors sign your NDA. Used when you ask for a signed NDA on a request. You can change it for each request.
            </p>
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Agency Type / Specialization</label>
            <Input aria-label="Agency Type / Specialization"
              value={form.agency_type}
              onChange={(e) => setForm((p) => ({ ...p, agency_type: e.target.value }))}
              placeholder="e.g. Sports Marketing, Production, Brand Strategy"
              className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
            />
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Primary Discipline</label>
            {showCustomDiscipline ? (
              <div className="flex gap-2">
                <Input
                  value={customDisciplineInput}
                  onChange={(e) => setCustomDisciplineInput(e.target.value)}
                  placeholder="Enter custom discipline"
                  className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50 flex-1"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      addCustomDiscipline()
                    }
                  }}
                  autoFocus
                />
                <Button type="button" size="sm" onClick={addCustomDiscipline} className="bg-accent text-accent-foreground hover:bg-accent/90">
                  Add
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setShowCustomDiscipline(false)
                    setCustomDisciplineInput("")
                  }}
                  className="border-border text-foreground hover:bg-white/10"
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <select
                value={primaryDiscipline}
                onChange={(e) => {
                  if (e.target.value === "__custom__") {
                    setShowCustomDiscipline(true)
                    return
                  }
                  setPrimaryDiscipline(e.target.value)
                }}
                /* bg-background AND NOT bg-white/5. Chromium derives the popup surface from
                   the control's own background-color, and bg-white/5 is translucent, so it
                   composites over the browser's WHITE popup surface and comes out white -
                   under text-foreground (#FFFFFF), an unreadable list.
                   --background is #0C3535, flat and opaque. macOS routes the popup through a
                   native AppKit menu and discards both values, so on macOS this class alone
                   changed only the closed control, marginally darker. THE POPUP IS FIXED BY
                   `color-scheme: dark` on :root (app/globals.css), the one property AppKit
                   honours. This class still carries the fix off macOS. Same as e3ae7d3. */
                className="w-full h-10 px-3 rounded-md border border-border bg-background text-sm text-foreground"
              >
                {allDisciplines.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
                <option value="__custom__">+ Add Custom Discipline</option>
              </select>
            )}
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Company Description / Bio</label>
            <Textarea aria-label="Company Description / Bio"
              value={form.bio}
              onChange={(e) => setForm((p) => ({ ...p, bio: e.target.value }))}
              className="min-h-[120px] bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
            />
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Capabilities</label>
            <div className="flex flex-wrap gap-2">
              {capabilities.map((cap) => (
                <button
                  key={cap}
                  type="button"
                  onClick={() => toggleCapability(cap)}
                  className={
                    selectedCapabilities.includes(cap)
                      ? "px-3 py-1.5 rounded-full text-xs border bg-accent text-accent-foreground border-accent"
                      : "px-3 py-1.5 rounded-full text-xs border bg-white/5 text-foreground border-border hover:border-accent/50"
                  }
                >
                  {selectedCapabilities.includes(cap) ? "✓ " : ""}
                  {cap}
                </button>
              ))}
              {customCapabilities.map((cap) => (
                <button
                  key={cap}
                  type="button"
                  onClick={() => removeCustomCapability(cap)}
                  className="px-3 py-1.5 rounded-full text-xs border bg-accent text-accent-foreground border-accent"
                >
                  ✓ {cap} ×
                </button>
              ))}
            </div>
            <div className="flex gap-2 mt-3">
              <Input
                value={customCapability}
                onChange={(e) => setCustomCapability(e.target.value)}
                placeholder="Add custom capability"
                className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
              />
              <Button type="button" variant="outline" className="border-border text-foreground" onClick={addCustomCapability}>
                Add
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Location</label>
              <input aria-label="Location"
                ref={locationInputRef}
                defaultValue={form.location || ""}
                onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))}
                placeholder="Start typing a city..."
                autoComplete="off"
                className="flex h-10 w-full rounded-md border border-border bg-white/5 px-3 py-2 text-sm text-foreground placeholder:text-foreground-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">
              Preferred payment terms
            </label>
            <p className="text-xs text-foreground-muted mb-2">
              Used when a payment schedule is written (Net 30 means payment is due 30 days after the invoice).
            </p>
            <select
              value={form.payment_terms}
              onChange={(e) => setForm((p) => ({ ...p, payment_terms: e.target.value }))}
              /* bg-background, for the popup. Same reason as the discipline select above. */
              className="w-full h-10 px-3 rounded-md border border-border bg-background text-sm text-foreground"
            >
              <option value="net_15">Net 15</option>
              <option value="net_30">Net 30</option>
              <option value="net_45">Net 45</option>
              <option value="custom">Custom</option>
            </select>
            {form.payment_terms === "custom" ? (
              <Input
                value={form.payment_terms_custom}
                onChange={(e) => setForm((p) => ({ ...p, payment_terms_custom: e.target.value }))}
                placeholder="Describe your standard payment terms"
                className="mt-2 bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
              />
            ) : null}
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Scheduling Link</label>
            <Input aria-label="Scheduling Link"
              value={form.meeting_url}
              onChange={(e) => setForm((p) => ({ ...p, meeting_url: e.target.value }))}
              placeholder="https://calendly.com/your-team/intro"
              className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
            />
            <p className="text-xs text-foreground-muted mt-1">
              Paste your Calendly or scheduling link here - vendors will see this when you request a meeting.
            </p>
          </div>
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-foreground font-medium">Make my agency discoverable on the Ligament Marketplace</div>
              <p className="text-xs text-foreground-muted mt-1">
                Discoverable agencies can be found by vendors and other lead agencies on the platform.
              </p>
            </div>
            <Switch checked={form.is_discoverable} onCheckedChange={toggleDiscoverable} />
          </label>
          <div className="pt-2 border-t border-border/40">
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-1">Business Profile</label>
            <p className="text-xs text-foreground-muted mb-4">
              Diversity and ownership designations, plus company facts used for procurement requirements.
            </p>

            <div className="space-y-3 mb-6">
              {DESIGNATION_KEYS.map((key) => {
                const designation = businessCriteria.designations[key]
                return (
                  <div key={key} className="rounded-lg border border-border/40 bg-white/[0.02] p-4">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <Checkbox
                        checked={designation.holds}
                        onCheckedChange={(checked) => updateDesignation(key, { holds: checked === true })}
                        className="mt-0.5"
                      />
                      <HelpTerm term={key} theme="dark" className="font-display font-bold text-sm text-foreground">
                        {DESIGNATION_LABELS[key]}
                      </HelpTerm>
                    </label>
                    {designation.holds && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3 pl-7">
                        <div>
                          <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">
                            Certifying Body
                          </label>
                          <Input aria-label="Certifying Body"
                            value={designation.certifying_body || ""}
                            onChange={(e) => updateDesignation(key, { certifying_body: e.target.value || null })}
                            placeholder="e.g. NMSDC, WBENC, NGLCC"
                            className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                            disabled={designation.self_certified}
                          />
                        </div>
                        <div>
                          <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">
                            Certification Number
                          </label>
                          <Input aria-label="Certification Number"
                            value={designation.certification_number || ""}
                            onChange={(e) => updateDesignation(key, { certification_number: e.target.value || null })}
                            className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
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
                            />
                            <span className="text-sm text-foreground-muted">
                              Self-certified (no third-party certification)
                            </span>
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">
                  Years in Business
                </label>
                <Input aria-label="Years in Business"
                  type="number"
                  value={businessCriteria.company_facts.years_in_business ?? ""}
                  onChange={(e) => {
                    const raw = e.target.value
                    updateCompanyFacts({ years_in_business: raw === "" ? null : Number(raw) })
                  }}
                  className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                />
              </div>
              <div>
                <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">
                  Union Signatory
                </label>
                <Input aria-label="Union Signatory"
                  value={businessCriteria.company_facts.union_signatory}
                  onChange={(e) => updateCompanyFacts({ union_signatory: e.target.value })}
                  placeholder="e.g. SAG-AFTRA, IATSE"
                  className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                />
              </div>
              <div className="md:col-span-2">
                <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">
                  Sustainability Approach
                </label>
                <Textarea aria-label="Sustainability Approach"
                  value={businessCriteria.company_facts.sustainability_approach}
                  onChange={(e) => updateCompanyFacts({ sustainability_approach: e.target.value })}
                  className="min-h-[90px] bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                  placeholder="Describe your sustainability practices."
                />
              </div>
              <div className="md:col-span-2">
                <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">
                  Workforce Diversity Summary
                </label>
                <Textarea aria-label="Workforce Diversity Summary"
                  value={businessCriteria.company_facts.workforce_diversity_summary}
                  onChange={(e) => updateCompanyFacts({ workforce_diversity_summary: e.target.value })}
                  className="min-h-[90px] bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
                  placeholder="Describe your team's diversity."
                />
              </div>
            </div>
          </div>

          {message && <p className="text-sm text-foreground-muted">{message}</p>}
          <div className="flex justify-end">
            <Button onClick={saveProfile} disabled={saving} className="bg-accent text-accent-foreground hover:bg-accent/90">
              {saving ? "Saving..." : "Save Profile"}
            </Button>
          </div>
        </div>
      </div>
    </AgencyShell>
  )
}
// linkedin fix Wed Apr 29 15:30:29 EDT 2026
