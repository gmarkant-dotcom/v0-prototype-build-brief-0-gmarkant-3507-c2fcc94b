import type { Metadata } from "next"
import { cookies } from "next/headers"
import Link from "next/link"
import { AlertTriangle, KeyRound, MailCheck } from "lucide-react"
import { AuthCard } from "@/components/auth-card"
import { Button } from "@/components/ui/button"
import { readJourney, withJourney } from "@/lib/auth-journey"
import { EMAIL_LINK_COOKIE, readEmailLink } from "@/lib/server/email-link"
import { ContinueForm } from "./continue-form"

/**
 * Where a link in a sign-in email opens (app/auth/callback). Opening it has used nothing up: the button does.
 * So a mail program that looks at links before the person does cannot spend the only try.
 */
export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Continue | Ligament", robots: { index: false, follow: false } }

export default async function ContinuePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(await searchParams)) if (typeof value === "string") params.set(key, value)
  const journey = readJourney(params)
  const link = readEmailLink((await cookies()).get(EMAIL_LINK_COOKIE)?.value)
  const recovering = link ? link.type === "recovery" : params.get("flow") === "recovery"

  if (!link) {
    return (
      <AuthCard title="Open the link in the email again" icon={<AlertTriangle className="w-8 h-8" aria-hidden="true" />}>
        <p className="text-foreground-muted mb-6 text-sm leading-relaxed">
          This page was open for more than an hour, was used already, or your browser does not keep cookies. Nothing was changed.
        </p>
        <Button asChild className="w-full min-h-11 bg-accent text-accent-foreground hover:bg-accent/90 font-mono">
          <Link href={withJourney(recovering ? "/auth/forgot-password" : "/auth/login", journey)}>{recovering ? "Ask for a new link" : "Sign in"}</Link>
        </Button>
      </AuthCard>
    )
  }

  const Icon = recovering ? KeyRound : MailCheck
  return (
    <AuthCard title={recovering ? "Choose a new password" : "Confirm your email address"} icon={<Icon className="w-8 h-8" aria-hidden="true" />}>
      <p className="text-foreground-muted mb-6 text-sm leading-relaxed">
        {recovering
          ? "Your old password works until you save a new one. If you did not ask for this, close this page: nothing has changed."
          : "One click, and your address is confirmed."}
      </p>
      <ContinueForm action={withJourney("/auth/callback", journey, recovering ? { flow: "recovery" } : {})} label={recovering ? "Continue" : "Confirm my address"} />
    </AuthCard>
  )
}
