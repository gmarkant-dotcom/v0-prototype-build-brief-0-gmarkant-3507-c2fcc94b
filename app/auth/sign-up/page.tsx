"use client"

import { Suspense, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { createClient } from "@/lib/supabase/client"
import { ALREADY_HAS_ACCOUNT, signUpProblem } from "@/lib/auth-copy"
import { readJourney, withJourney } from "@/lib/auth-journey"
import { confirmationWasSent } from "@/components/resend-confirmation"
import { companyNameForSignup, normalizeCompanyName } from "@/lib/company-identity"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { LigamentLogo } from "@/components/ligament-logo"
import { HolographicBlobs } from "@/components/holographic-blobs"
import { Eye, EyeOff, ArrowRight, Building2, Users } from "lucide-react"
import { cn } from "@/lib/utils"

type UserRole = "agency" | "partner"
type Field = "fullName" | "companyName" | "companyLinkedin" | "email" | "password" | "terms" | "form"

const FIELD_ORDER: Field[] = ["fullName", "companyName", "companyLinkedin", "email", "password", "terms", "form"]
const LABEL = "block font-mono text-2xs text-foreground-muted uppercase tracking-wider mb-2"
const INPUT = "bg-white/5 border-border/30 text-foreground placeholder:text-foreground-muted/50"

/** People leave out "https://". Null when it is not a web address at all. */
function webAddress(typed: string): string | null {
  const text = typed.trim()
  if (!text) return ""
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    return url.hostname.includes(".") ? url.toString() : null
  } catch {
    return null
  }
}

export default function SignUpPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-background flex items-center justify-center">
          <div className="animate-pulse text-foreground-muted">Loading...</div>
        </div>
      }
    >
      <SignUpContent />
    </Suspense>
  )
}

function SignUpContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const journey = readJourney(searchParams)
  const { invite: inviteToken, email: prefillEmail, scope: scopeName, agency: agencyName } = journey
  const inviteType = journey.invite_type.toLowerCase()
  const ndaRequired = journey.nda === "required"
  // Both the guest-bid magic link and the pool "Send/Resend Invitation" email prefill an
  // email and always mean "this person is a partner" - same existing-account check and
  // role/step defaulting apply to either source.
  const sourceParam = journey.source.toLowerCase()
  const isMagicLinkSource = sourceParam === "magic_link" || sourceParam === "pool_resend"
  const hasRfpInviteContext = inviteToken.length > 0
  const hasPartnershipInviteContext = inviteType === "partnership"
  const hasInviteContext = hasRfpInviteContext || hasPartnershipInviteContext

  const [step, setStep] = useState<1 | 2>(1)
  const [checkingExistingAccount, setCheckingExistingAccount] = useState(isMagicLinkSource && Boolean(prefillEmail))
  const [role, setRole] = useState<UserRole | null>(null)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [fullName, setFullName] = useState("")
  const [companyName, setCompanyName] = useState("")
  const [companyLinkedin, setCompanyLinkedin] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false)
  // The invitation goes along whichever way the person turns.
  const signInWithPrefill = withJourney("/auth/login", journey)
  const signInHref = withJourney("/auth/login", { ...journey, email: email.trim().toLowerCase() || journey.email })

  useEffect(() => {
    if (!hasInviteContext) return
    setRole("partner")
    setStep(2)
  }, [hasInviteContext])

  useEffect(() => {
    if (!isMagicLinkSource) return
    setRole("partner")
    setStep(2)
  }, [isMagicLinkSource])

  useEffect(() => {
    if (prefillEmail) setEmail(prefillEmail)
  }, [prefillEmail])

  useEffect(() => {
    if (!isMagicLinkSource || !prefillEmail) {
      setCheckingExistingAccount(false)
      return
    }
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`/api/auth/check-email?email=${encodeURIComponent(prefillEmail)}`)
        const data = await res.json().catch(() => ({}))
        if (!cancelled && data?.exists) {
          router.replace(signInWithPrefill)
          return
        }
      } catch {
        // Fall through to the normal sign-up form if the check fails.
      } finally {
        if (!cancelled) setCheckingExistingAccount(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isMagicLinkSource, prefillEmail, signInWithPrefill, router])

  const inviteBannerText = useMemo(() => {
    if (!hasInviteContext) return ""
    if (hasPartnershipInviteContext) {
      return "An agency has invited you to join its vendors on Ligament."
    }
    if (agencyName && scopeName) {
      return `${agencyName} is asking for your bid on ${scopeName}.`
    }
    return "An agency is asking for your bid."
  }, [agencyName, hasInviteContext, hasPartnershipInviteContext, scopeName])

  /** Shows each problem beside its field and takes the person to the first one. What they typed stays. */
  const show = (found: Partial<Record<Field, string>>) => {
    setErrors(found)
    const first = FIELD_ORDER.find((f) => found[f])
    if (first) document.getElementById(`signup-${first}`)?.focus()
  }
  const clear = (field: Field) => setErrors((now) => (now[field] || now.form ? { ...now, [field]: undefined, form: undefined } : now))
  const describe = (field: Field) => ({
    id: `signup-${field}`,
    "aria-invalid": Boolean(errors[field]),
    "aria-describedby": errors[field] ? `signup-${field}-error` : undefined,
  })
  const problem = (field: Field) =>
    errors[field] ? (
      <p id={`signup-${field}-error`} role="alert" className="mt-1.5 text-sm text-red-400">
        {errors[field]}
        {errors[field] === ALREADY_HAS_ACCOUNT && (
          <>
            {" "}
            <Link href={signInHref} className="underline text-accent">
              Sign in instead
            </Link>
          </>
        )}
      </p>
    ) : null

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (loading) return
    const found: Partial<Record<Field, string>> = {}
    // WHITESPACE DEFEATS HTML `required`. A single space in the company field satisfies the
    // browser and then normalises to null, which is the exact input that sends
    // handle_new_user() down its fallback chain to the email local part - the mechanism
    // behind the live organization named "icloud". Checking the NORMALISED value is what
    // makes the attribute mean what it looks like it means.
    if (!normalizeCompanyName(companyName)) found.companyName = "Enter the name of your company. If you work alone, your own name is fine."
    if (!normalizeCompanyName(fullName)) found.fullName = "Enter your full name."
    const linkedin = webAddress(companyLinkedin)
    if (linkedin === null) found.companyLinkedin = "This is not a web address. Correct it, or leave it empty."
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) found.email = "Enter your email address, like you@company.com."
    if (password.length < 8) found.password = "Use at least 8 characters."
    if (!acceptedTerms || !acceptedPrivacy) found.terms = "Tick both boxes to create your account."
    show(found)
    if (Object.keys(found).length > 0) return

    setLoading(true)

    const supabase = createClient()

    // Use the current origin for redirect - this ensures it always points to the live deployment
    // The whole journey goes into the link, because it may be opened in another browser or on a phone.
    const address = email.trim().toLowerCase()
    const redirectUrl = `${window.location.origin}${withJourney("/auth/callback", journey, { email: address, source: "" })}`

    const asked = supabase.auth.signUp({
      email: address,
      password,
      options: {
        emailRedirectTo: redirectUrl,
        data: {
          full_name: fullName,
          // TRIMMED HERE, AND THIS IS THE ROOT CAUSE OF THE ONE DRIFTED ROW. This metadata
          // is read twice by handle_new_user(): organizations.name goes through
          // NULLIF(btrim(...), '') and profiles.company_name is a bare
          // COALESCE(raw_user_meta_data->>'company_name', '') with no btrim at all
          // (migration 079, PHASE 12; PHASE 2's backfill has the same asymmetry). So a
          // trailing space typed on this form survived in exactly one of the two columns,
          // which is why one live organization's mirror is one byte longer than its name.
          // Normalising at the source closes it for every future signup without touching
          // the trigger. The SQL asymmetry itself is reported rather than migrated.
          // NEVER "". An empty company_name is what sends handle_new_user() (079 PHASE 12)
          // down its chain to the EMAIL LOCAL PART, and that step is a live defect: there
          // is an organization in production named "icloud" and three named "71", "63" and
          // "64". companyNameForSignup() is the same chain with the email step removed and
          // 'Untitled organization' kept as the last resort - a name that reads as unset,
          // which its owner will rename, rather than one that reads as an answer, which
          // nobody ever does.
          //
          // It also still TRIMS, through the same normalizeCompanyName() this line used
          // before. That closes the Caro trailing-space drift: 079 writes organizations.name
          // through NULLIF(btrim(...), '') and profiles.company_name as a bare COALESCE with
          // no btrim, so an untrimmed value survived in exactly one of the two columns.
          //
          // IT IS NOT A BOUNDARY, and the report says so. This call is made client-side with
          // the anon key, so a crafted request can send no metadata at all and land on the
          // trigger's email branch regardless. Only the trigger closes that. This closes
          // every account created through the product, which is where the live rows came from.
          company_name: companyNameForSignup({ companyName, fullName }),
          company_linkedin_url: linkedin || null,
          role: (hasRfpInviteContext || hasPartnershipInviteContext) ? 'partner' : role,
          terms_accepted_at: new Date().toISOString(),
          privacy_accepted_at: new Date().toISOString(),
        },
      },
    })

    const { data: signUpData, error: signUpError } = await asked.catch((err: unknown) => ({
      data: null,
      error: { status: 0, message: err instanceof Error ? err.message : "" },
    }))
    if (signUpError) {
      const { field, text } = signUpProblem(signUpError)
      show({ [field]: text })
      setLoading(false)
      return
    }

    // The authentication service answers "made" for an address that already has an account, without identities.
    if (signUpData?.user && signUpData.user.identities?.length === 0) {
      show({ email: ALREADY_HAS_ACCOUNT })
      setLoading(false)
      return
    }

    confirmationWasSent()
    const side = hasInviteContext ? "partner" : (role ?? "partner")
    router.push(withJourney("/auth/sign-up-success", journey, { email: address, role: side }))
  }

  if (checkingExistingAccount) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-pulse text-foreground-muted">Loading...</div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center relative overflow-hidden">
      <HolographicBlobs />

      <div className="w-full max-w-md mx-4 py-8 relative z-10">
        {/* Logo */}
        <div className="flex justify-center mb-8">
          <Link href="/">
            <LigamentLogo size="md" variant="primary" />
          </Link>
        </div>

        {/* Sign Up Card */}
        <div className="bg-white/5 backdrop-blur-xl border border-border/30 rounded-lg p-8">
          {step === 1 ? (
            <>
              <div className="text-center mb-8">
                <h1 className="font-display font-black text-2xl text-foreground mb-2">
                  Create your account
                </h1>
                <p className="text-foreground-muted text-sm">
                  Which one are you?
                </p>
              </div>

              <div className="space-y-4">
                <button
                  onClick={() => {
                    setRole("agency")
                    setStep(2)
                  }}
                  className={cn(
                    "w-full p-4 rounded-xl border text-left transition-all",
                    "bg-white/5 border-border/30 hover:border-accent/50 hover:bg-accent/5"
                  )}
                >
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-lg bg-accent/20 flex items-center justify-center shrink-0">
                      <Building2 className="w-6 h-6 text-accent" />
                    </div>
                    <div>
                      <div className="font-display font-bold text-foreground mb-1">
                        Agency
                      </div>
                      <p className="text-sm text-foreground-muted">
                        We run client projects and hire vendors for parts of the work.
                      </p>
                    </div>
                  </div>
                </button>

                <button
                  onClick={() => {
                    setRole("partner")
                    setStep(2)
                  }}
                  className={cn(
                    "w-full p-4 rounded-xl border text-left transition-all",
                    "bg-white/5 border-border/30 hover:border-purple-500/50 hover:bg-purple-500/5"
                  )}
                >
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-lg bg-purple-500/20 flex items-center justify-center shrink-0">
                      <Users className="w-6 h-6 text-purple-400" />
                    </div>
                    <div>
                      <div className="font-display font-bold text-foreground mb-1">
                        Vendor or freelancer
                      </div>
                      <p className="text-sm text-foreground-muted">
                        We do work for agencies and send them bids. Free.
                      </p>
                    </div>
                  </div>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="text-center mb-8">
                <div className="flex items-center justify-center gap-2 mb-2">
                  <span className={cn(
                    "font-mono text-2xs px-2 py-0.5 rounded-full border capitalize",
                    role === "agency"
                      ? "bg-accent/10 text-accent border-accent/30"
                      : "bg-purple-500/10 text-purple-400 border-purple-500/30"
                  )}>
                    {role === "agency" ? "Agency" : "Vendor"}
                  </span>
                </div>
                <h1 className="font-display font-black text-2xl text-foreground mb-2">
                  {hasInviteContext || isMagicLinkSource ? "Create your free vendor account" : role === "agency" ? "Create your agency account" : "Create your free vendor account"}
                </h1>
                <p className="text-foreground-muted text-sm">
                  {role === "agency"
                    ? "A person reviews each new agency, normally within one business day."
                    : "It takes about a minute."}
                </p>
              </div>

              {hasInviteContext && (
                <div className="mb-4 rounded-lg border border-accent/30 bg-accent/10 p-3">
                  <p className="text-sm text-foreground">{inviteBannerText}</p>
                  {ndaRequired && (
                    <p className="mt-2 text-xs text-foreground-muted">
                      It is confidential: you will be asked for a signed non-disclosure agreement (NDA) before it opens.
                    </p>
                  )}
                </div>
              )}
              {/* noValidate: the page says what is wrong beside the field, in its own words. */}
              <form onSubmit={handleSignUp} noValidate className="space-y-4">
                <div>
                  <label htmlFor="signup-fullName" className={LABEL}>
                    Full Name
                  </label>
                  <Input
                    {...describe("fullName")}
                    type="text"
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value)
                      clear("fullName")
                    }}
                    placeholder="Jane Smith"
                    className={INPUT}
                  />
                  {problem("fullName")}
                </div>

                <div>
                  <label htmlFor="signup-companyName" className={LABEL}>
                    Company Name
                  </label>
                  <Input
                    {...describe("companyName")}
                    type="text"
                    autoComplete="organization"
                    value={companyName}
                    onChange={(e) => {
                      setCompanyName(e.target.value)
                      clear("companyName")
                    }}
                    placeholder="Your company"
                    className={INPUT}
                  />
                  {problem("companyName")}
                </div>
                <div>
                  <label htmlFor="signup-companyLinkedin" className={LABEL}>
                    Company LinkedIn page (optional)
                  </label>
                  <Input
                    {...describe("companyLinkedin")}
                    type="text"
                    inputMode="url"
                    autoCapitalize="none"
                    value={companyLinkedin}
                    onChange={(e) => {
                      setCompanyLinkedin(e.target.value)
                      clear("companyLinkedin")
                    }}
                    placeholder="linkedin.com/company/your-company"
                    className={INPUT}
                  />
                  {problem("companyLinkedin")}
                </div>

                <div>
                  <label htmlFor="signup-email" className={LABEL}>
                    Email Address
                  </label>
                  <Input
                    {...describe("email")}
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      clear("email")
                    }}
                    placeholder="you@company.com"
                    readOnly={Boolean(prefillEmail) && (hasInviteContext || isMagicLinkSource)}
                    className={INPUT}
                  />
                  {prefillEmail && (hasInviteContext || isMagicLinkSource) && (
                    <p className="mt-1.5 text-xs text-foreground-muted">This is the address you were invited with.</p>
                  )}
                  {problem("email")}
                </div>

                <div>
                  <label htmlFor="signup-password" className={LABEL}>
                    Password
                  </label>
                  <div className="relative">
                    <Input
                      {...describe("password")}
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value)
                        clear("password")
                      }}
                      placeholder="At least 8 characters"
                      className={cn(INPUT, "pr-11")}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-1 top-1/2 -translate-y-1/2 p-2 text-foreground/90 hover:text-foreground"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {problem("password")}
                </div>

                {/* Legal Agreements */}
                <div className="space-y-3 pt-2">
                  <div className="p-4 bg-white/5 rounded-lg border border-border/30">
                    <div className="font-mono text-2xs text-foreground-muted uppercase tracking-wider mb-3">
                      Agreements
                    </div>

                    <div className="space-y-3">
                      <div className="flex items-start gap-3">
                        <Checkbox
                          id="signup-terms"
                          aria-invalid={Boolean(errors.terms)}
                          aria-describedby={errors.terms ? "signup-terms-error" : undefined}
                          checked={acceptedTerms}
                          onCheckedChange={(checked) => {
                            setAcceptedTerms(checked === true)
                            clear("terms")
                          }}
                          className="mt-1 border-border/50 data-[state=checked]:bg-accent data-[state=checked]:border-accent"
                        />
                        <label htmlFor="signup-terms" className="text-sm text-foreground-secondary leading-relaxed cursor-pointer">
                          I have read and agree to the{" "}
                          <Link
                            href="/terms"
                            target="_blank"
                            className="text-accent hover:underline"
                          >
                            Terms of Service
                          </Link>
                          {role === "agency" ? (
                            <span className="text-foreground-muted">
                              , including my responsibilities as a Lead Agency for managing vendor relationships,
                              payment obligations, and compliance with applicable contractor laws.
                            </span>
                          ) : (
                            <span className="text-foreground-muted">
                              , including my responsibilities as an independent contractor, confidentiality obligations,
                              and delivery commitments.
                            </span>
                          )}
                        </label>
                      </div>

                      <div className="flex items-start gap-3">
                        <Checkbox
                          id="signup-privacy"
                          checked={acceptedPrivacy}
                          onCheckedChange={(checked) => {
                            setAcceptedPrivacy(checked === true)
                            clear("terms")
                          }}
                          className="mt-1 border-border/50 data-[state=checked]:bg-accent data-[state=checked]:border-accent"
                        />
                        <label htmlFor="signup-privacy" className="text-sm text-foreground-secondary leading-relaxed cursor-pointer">
                          I have read and agree to the{" "}
                          <Link
                            href="/privacy"
                            target="_blank"
                            className="text-accent hover:underline"
                          >
                            Privacy Policy
                          </Link>
                          {role === "agency" ? (
                            <span className="text-foreground-muted">
                              , including how my company and vendor data will be collected, used, and shared
                              to facilitate vendor orchestration.
                            </span>
                          ) : (
                            <span className="text-foreground-muted">
                              , including how my profile, capabilities, and project data will be shared with
                              Lead Agencies I engage with.
                            </span>
                          )}
                        </label>
                      </div>
                    </div>
                    {problem("terms")}
                  </div>

                  <p className="text-2xs text-foreground-muted text-center leading-relaxed">
                    By creating an account, you acknowledge that you are authorized to accept these terms
                    on behalf of your organization.
                  </p>
                </div>

                {errors.form && (
                  <div id="signup-form" tabIndex={-1} role="alert" className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-sm text-red-400">
                    {errors.form}
                  </div>
                )}

                <div className="flex gap-3">
                  {/* Somebody who was invited answers as a vendor, so there is nothing to choose again. */}
                  {!hasInviteContext && !isMagicLinkSource && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setStep(1)}
                      className="min-h-11 border-border/50 text-foreground hover:text-foreground"
                    >
                      Back
                    </Button>
                  )}
                  <Button
                    type="submit"
                    disabled={loading}
                    className="flex-1 min-h-11 bg-accent text-accent-foreground hover:bg-accent/90 font-mono"
                  >
                    {loading ? "Creating your account..." : "Create your account"}
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </Button>
                </div>
              </form>
            </>
          )}

          <div className="mt-6 text-center">
            <p className="text-sm text-foreground-muted">
              Already have an account?{" "}
              <Link href={signInHref} className="text-accent hover:underline">
                Sign in
              </Link>
            </p>
          </div>
        </div>

        {/* Footer links */}
        <div className="mt-6 text-center">
          <Link href="/" className="text-sm text-foreground/90 hover:text-foreground">
            Back to home
          </Link>
        </div>
      </div>
    </div>
  )
}
