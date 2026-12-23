"use client"

import { Suspense } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Mail } from "lucide-react"
import { AuthCard } from "@/components/auth-card"
import { ResendConfirmation } from "@/components/resend-confirmation"
import { AGENCY_REVIEW } from "@/lib/agency-review"
import { readJourney, withJourney } from "@/lib/auth-journey"

function SignUpSuccessContent() {
  const params = useSearchParams()
  const journey = readJourney(params)
  const isAgency = params.get("role") === "agency"

  return (
    <AuthCard title="Check your email" icon={<Mail className="w-8 h-8" aria-hidden="true" />}>
      <p className="text-foreground-muted mb-4 leading-relaxed">
        We sent a link to{" "}
        {journey.email ? <strong className="text-foreground break-all">{journey.email}</strong> : "your email address"}. Open it to
        confirm that the address is yours.
      </p>
      <p className="text-foreground-muted mb-6 text-sm leading-relaxed">
        {isAgency
          ? `Then sign in. ${AGENCY_REVIEW.what}`
          : journey.invite || journey.next
            ? "Then you go straight on to the request you were sent."
            : "Then sign in, and your account is ready."}
      </p>

      <div className="p-4 bg-white/5 rounded-lg border border-border/30 mb-5 space-y-3">
        <p className="text-sm text-foreground-secondary">Nothing after a few minutes? Look in your spam folder, or ask for it again.</p>
        <ResendConfirmation journey={journey} email={journey.email || undefined} />
      </div>

      <div className="flex flex-col gap-3 text-sm">
        <Link href={withJourney("/auth/login", journey)} className="text-accent hover:underline">
          I have confirmed it. Sign in
        </Link>
        <Link href={withJourney("/auth/sign-up", { ...journey, email: journey.invite ? journey.email : "" })} className="text-foreground-muted hover:text-foreground">
          Wrong address? Start again
        </Link>
      </div>
    </AuthCard>
  )
}

export default function SignUpSuccessPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background" />}>
      <SignUpSuccessContent />
    </Suspense>
  )
}
