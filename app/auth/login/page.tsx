"use client"

import { useState, Suspense } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { createClient } from "@/lib/supabase/client"
import { isUnconfirmed, signInMessage } from "@/lib/auth-copy"
import { ResendConfirmation } from "@/components/resend-confirmation"
import { journeyDestination, readJourney, withJourney } from "@/lib/auth-journey"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { LigamentLogo } from "@/components/ligament-logo"
import { HolographicBlobs } from "@/components/holographic-blobs"
import { Eye, EyeOff, ArrowRight } from "lucide-react"

function LoginContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const journey = readJourney(searchParams)
  const destination = journeyDestination(journey)
  const justConfirmed = searchParams.get("confirmed") === "1"

  const [email, setEmail] = useState(journey.email)
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The address that signed in with the right password but was never confirmed. */
  const [unconfirmed, setUnconfirmed] = useState("")

  // What the person has typed so far goes with them to the next page.
  const carry = { ...journey, email: email.trim().toLowerCase() || journey.email }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setUnconfirmed("")

    try {
      const supabase = createClient()
      const { data, error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password })

      if (signInError) {
        setError(signInMessage(signInError))
        if (isUnconfirmed(signInError)) setUnconfirmed(email.trim().toLowerCase())
        setLoading(false)
        return
      }

      // Two-step sign-in, when this person has turned it on.
      const { data: factors } = await supabase.auth.mfa.listFactors()
      if (factors?.totp?.some((f) => f.status === "verified")) {
        router.push(withJourney("/auth/mfa-verify", carry))
        return
      }

      if (destination) {
        router.push(destination)
        router.refresh()
        return
      }

      // Nothing in particular: their own portal. A missing profile opens the vendor side.
      let userRole = "partner"
      try {
        const { data: profile } = await supabase.from("profiles").select("role").eq("id", data.user?.id).single()
        if (profile?.role) userRole = profile.role
      } catch {
        // Keep the default.
      }
      router.push(userRole === "agency" ? "/agency/dashboard" : "/partner")
      router.refresh()
    } catch (err) {
      setError(signInMessage({ message: err instanceof Error ? err.message : "" }))
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center relative overflow-hidden">
      <HolographicBlobs />

      <div className="w-full max-w-md mx-4 relative z-10">
        {/* Logo */}
        <div className="flex justify-center mb-8">
          <Link href="/">
            <LigamentLogo size="md" variant="primary" />
          </Link>
        </div>

        {/* Login Card */}
        <div className="bg-white/5 backdrop-blur-xl border border-border/30 rounded-lg p-8">
          <div className="text-center mb-8">
            <h1 className="font-display font-black text-2xl text-foreground mb-2">{justConfirmed ? "Your email is confirmed" : "Welcome Back"}</h1>
            <p className="text-foreground-muted text-sm">
              {justConfirmed ? "Sign in with the password you chose, and we will take you on from here." : "Sign in to your LIGAMENT account"}
            </p>
          </div>
          {journey.invite && (
            <div className="mb-5 rounded-lg border border-accent/30 bg-accent/10 p-3">
              <p className="text-sm text-foreground">
                {journey.agency && journey.scope
                  ? `${journey.agency} has sent you a request for ${journey.scope}. Sign in to open it.`
                  : "A request is waiting for you. Sign in to open it."}
              </p>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="login-email" className="block font-mono text-2xs text-foreground-muted uppercase tracking-wider mb-2">
                Email Address
              </label>
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                required
                className="bg-white/5 border-border/30 text-foreground placeholder:text-foreground-muted/50"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label htmlFor="login-password" className="font-mono text-2xs text-foreground-muted uppercase tracking-wider">
                  Password
                </label>
                <Link
                  href={withJourney("/auth/forgot-password", carry)}
                  className="font-mono text-2xs text-accent hover:text-accent/80 transition-colors"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  required
                  className="bg-white/5 border-border/30 text-foreground placeholder:text-foreground-muted/50 pr-10"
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
            </div>

            {error && (
              <div role="alert" className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-sm text-red-400">
                {error}
              </div>
            )}

            <Button type="submit" disabled={loading} className="w-full bg-accent text-accent-foreground hover:bg-accent/90 font-mono">
              {loading ? "Signing in..." : "Sign In"}
              <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          </form>
          {unconfirmed && (
            <div className="mt-4">
              <ResendConfirmation journey={journey} email={unconfirmed} />
            </div>
          )}

          <div className="mt-6 text-center">
            <p className="text-sm text-foreground-muted">
              Don&apos;t have an account?{" "}
              <Link href={withJourney("/auth/sign-up", carry)} className="text-accent hover:underline">
                Create one
              </Link>
            </p>
          </div>
        </div>

        {/* Footer links */}
        <div className="mt-6 text-center space-y-3">
          <Link href="/" className="text-sm text-foreground/90 hover:text-foreground">
            Back to home
          </Link>
          <div className="flex items-center justify-center gap-3">
            <Link href="/terms" className="text-2xs text-foreground/80 hover:text-foreground transition-colors">
              Terms of Service
            </Link>
            <span className="text-foreground-muted/30">|</span>
            <Link href="/privacy" className="text-2xs text-foreground/80 hover:text-foreground transition-colors">
              Privacy Policy
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-background flex items-center justify-center">
          <div className="animate-pulse text-foreground-muted">Loading...</div>
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  )
}
