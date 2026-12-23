"use client"

import { Suspense, useState } from "react"
import { useSearchParams } from "next/navigation"
import Link from "next/link"
import { sendLinkMessage } from "@/lib/auth-copy"
import { journeyDestination, readJourney, withJourney } from "@/lib/auth-journey"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { LigamentLogo } from "@/components/ligament-logo"
import { HolographicBlobs } from "@/components/holographic-blobs"
import { ArrowRight, ArrowLeft, Mail, CheckCircle } from "lucide-react"

export default function ForgotPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-background flex items-center justify-center">
          <div className="animate-pulse text-foreground-muted">Loading...</div>
        </div>
      }
    >
      <ForgotPasswordContent />
    </Suspense>
  )
}

function ForgotPasswordContent() {
  const journey = readJourney(useSearchParams())
  const [email, setEmail] = useState(journey.email)
  const signInHref = withJourney("/auth/login", { ...journey, email: email.trim().toLowerCase() })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)

    try {
      const supabase = createClient()
      
      // Somebody on their way to an invitation comes back through /auth/callback, the address that
      // sign-up already uses with an invitation on it. Everybody else gets the link as before.
      const address = email.trim().toLowerCase()
      const onTheWay = journeyDestination(journey) !== ""
      const back = withJourney("/auth/reset-password", { ...journey, email: address })
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(address, {
        redirectTo: `${window.location.origin}${onTheWay ? `/auth/callback?${new URLSearchParams({ flow: "recovery", next: back })}` : "/auth/reset-password"}`,
      })

      if (resetError) {
        setError(sendLinkMessage(resetError))
        setLoading(false)
        return
      }

      setSuccess(true)
    } catch (err) {
      setError(sendLinkMessage({ message: err instanceof Error ? err.message : "" }))
    } finally {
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

        {/* Card */}
        <div className="bg-white/5 backdrop-blur-xl border border-border/30 rounded-lg p-8">
          {success ? (
            // Success state
            <div className="text-center">
              <div className="w-16 h-16 bg-accent/20 rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle className="w-8 h-8 text-accent" />
              </div>
              <h1 className="font-display font-black text-2xl text-foreground mb-2">
                Check Your Email
              </h1>
              <p className="text-foreground-muted text-sm mb-6">
                If <span className="text-foreground font-medium break-all">{email}</span> has an account, a link to choose a new password is on its way.
                Open it in this browser.
              </p>
              <p className="text-foreground-muted/60 text-xs mb-6">
                Didn't receive the email? Check your spam folder or try again.
              </p>
              <div className="space-y-3">
                <Button
                  onClick={() => {
                    setSuccess(false)
                    setEmail("")
                  }}
                  variant="outline"
                  className="w-full border-border/30 text-foreground hover:bg-white/5"
                >
                  Try a different email
                </Button>
                <Link href={signInHref}>
                  <Button className="w-full bg-accent text-accent-foreground hover:bg-accent/90 font-mono">
                    <ArrowLeft className="w-4 h-4 mr-2" />
                    Back to sign in
                  </Button>
                </Link>
              </div>
            </div>
          ) : (
            // Form state
            <>
              <div className="text-center mb-8">
                <div className="w-16 h-16 bg-accent/20 rounded-full flex items-center justify-center mx-auto mb-6">
                  <Mail className="w-8 h-8 text-accent" />
                </div>
                <h1 className="font-display font-black text-2xl text-foreground mb-2">
                  Forgot Password?
                </h1>
                <p className="text-foreground-muted text-sm">
                  No worries. Enter your email and we'll send you a reset link.
                </p>
              </div>

              <form onSubmit={handleResetRequest} className="space-y-4">
                <div>
                  <label htmlFor="forgot-email" className="block font-mono text-2xs text-foreground-muted uppercase tracking-wider mb-2">
                    Email Address
                  </label>
                  <Input
                    id="forgot-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    required
                    autoComplete="email"
                    className="bg-white/5 border-border/30 text-foreground placeholder:text-foreground-muted/50"
                  />
                </div>

                {error && (
                  <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-sm text-red-400">
                    {error}
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-accent text-accent-foreground hover:bg-accent/90 font-mono"
                >
                  {loading ? "Sending..." : "Send Reset Link"}
                  <ArrowRight className="w-4 h-4 ml-2" />
                </Button>
              </form>

              <div className="mt-6 text-center">
                <Link 
                  href={signInHref}
                  className="inline-flex items-center text-sm text-foreground/90 hover:text-accent transition-colors"
                >
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back to sign in
                </Link>
              </div>
            </>
          )}
        </div>

        {/* Footer links */}
        <div className="mt-6 text-center space-y-3">
          <Link href="/" className="text-sm text-foreground/90 hover:text-foreground">
            Back to home
          </Link>
          <div className="flex items-center justify-center gap-3">
            <Link
              href="/terms"
              className="text-2xs text-foreground/80 hover:text-foreground transition-colors"
            >
              Terms of Service
            </Link>
            <span className="text-foreground-muted/30">|</span>
            <Link
              href="/privacy"
              className="text-2xs text-foreground/80 hover:text-foreground transition-colors"
            >
              Privacy Policy
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
