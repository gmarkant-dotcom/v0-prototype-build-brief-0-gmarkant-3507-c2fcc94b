"use client"

import Link from "next/link"
import { CheckCircle, ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { LigamentLogo } from "@/components/ligament-logo"
import { AGENCY_REVIEW, LIGAMENT_CONTACT_EMAIL } from "@/lib/agency-review"
import { readJourney, withJourney } from "@/lib/auth-journey"
import { useSearchParams } from "next/navigation"
import { Suspense } from "react"

function ConfirmedContent() {
  const searchParams = useSearchParams()
  const role = searchParams.get("role") || "partner"
  const isAgency = role === "agency"

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="flex justify-center mb-8">
          <Link href="/">
            <LigamentLogo variant="primary" size="md" />
          </Link>
        </div>

        {/* Success Card */}
        <div className="bg-card border border-border rounded-lg p-8 text-center">
          {/* Success Icon */}
          <div className="w-16 h-16 rounded-full bg-[#C8F53C]/10 flex items-center justify-center mx-auto mb-6">
            <CheckCircle className="w-8 h-8 text-[#C8F53C]" />
          </div>

          <h1 className="font-display font-black text-2xl text-foreground mb-3">
            Your email address is confirmed
          </h1>

          <p className="text-foreground-muted mb-8">
            {isAgency ? AGENCY_REVIEW.what : "Your account is ready. Sign in to open the vendor portal."}
          </p>

          <Button asChild className="w-full bg-accent text-accent-foreground hover:bg-accent/90 font-mono">
            <Link href={withJourney("/auth/login", readJourney(searchParams))}>
              Sign in
              <ArrowRight className="w-4 h-4 ml-2" />
            </Link>
          </Button>
        </div>

        {/* Footer */}
        <p className="text-center text-foreground-muted text-xs mt-6">
          Questions? Write to{" "}
          <a href={`mailto:${LIGAMENT_CONTACT_EMAIL}`} className="text-accent hover:underline">
            {LIGAMENT_CONTACT_EMAIL}
          </a>
        </p>
        <div className="mt-3 flex items-center justify-center gap-3">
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
  )
}

export default function EmailConfirmedPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-foreground-muted">Loading...</div>
      </div>
    }>
      <ConfirmedContent />
    </Suspense>
  )
}
