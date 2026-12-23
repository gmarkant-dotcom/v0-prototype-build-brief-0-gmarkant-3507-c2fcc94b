"use client"

import { Suspense, useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { AlertTriangle, ArrowRight } from "lucide-react"
import { AuthCard } from "@/components/auth-card"
import { ResendConfirmation } from "@/components/resend-confirmation"
import { Button } from "@/components/ui/button"
import { readJourney, withJourney } from "@/lib/auth-journey"

/**
 * A link from an email that did not work. The reason is a word from /auth/callback, never text from the
 * address bar, so nobody can put their own message on this page.
 */
function AuthErrorContent() {
  const searchParams = useSearchParams()
  const journey = readJourney(searchParams)
  const reason = searchParams.get("reason")
  const recovering = searchParams.get("flow") === "recovery"
  const router = useRouter()

  // A confirmation email that was sent again brings its proof after the #, where the server cannot see it.
  // The address is confirmed by then. The proof itself is dropped: they sign in with their password.
  const signIn = withJourney("/auth/login", journey, { confirmed: "1" })
  useEffect(() => {
    const after = new URLSearchParams(window.location.hash.slice(1))
    if (after.get("access_token") && after.get("type") === "signup") router.replace(signIn)
  }, [router, signIn])

  const title = reason === "expired" ? "This link has expired" : reason === "browser" ? "Open the link in the same browser" : "This link did not work"
  const text = recovering
    ? "Your password has not changed. Ask for a new link, and open it in this same browser."
    : reason === "expired"
      ? "Confirmation links work once and for a limited time. If you have opened it before, your address may already be confirmed: try signing in. If not, we can send you a new link."
      : "The link may be incomplete. Try the button in the email again, sign in if you have done this before, or ask for a new link."

  const button = "w-full min-h-11 bg-accent text-accent-foreground hover:bg-accent/90 font-mono"

  return (
    <AuthCard title={title} icon={<AlertTriangle className="w-8 h-8" aria-hidden="true" />}>
      <p className="text-foreground-muted mb-6 text-sm leading-relaxed">{text}</p>
      <div className="flex flex-col gap-3">
        {recovering ? (
          <Button asChild className={button}>
            <Link href={withJourney("/auth/forgot-password", journey)}>
              Ask for a new link
              <ArrowRight className="w-4 h-4 ml-2" />
            </Link>
          </Button>
        ) : (
          <>
            <Button asChild className={button}>
              <Link href={withJourney("/auth/login", journey)}>
                Sign in
                <ArrowRight className="w-4 h-4 ml-2" />
              </Link>
            </Button>
            <ResendConfirmation journey={journey} />
          </>
        )}
        <Link href="/contact" className="mt-2 text-xs text-foreground-muted hover:text-foreground underline">
          Write to us
        </Link>
      </div>
    </AuthCard>
  )
}

export default function AuthErrorPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-background flex items-center justify-center">
          <div className="animate-pulse text-foreground-muted">Loading...</div>
        </div>
      }
    >
      <AuthErrorContent />
    </Suspense>
  )
}
