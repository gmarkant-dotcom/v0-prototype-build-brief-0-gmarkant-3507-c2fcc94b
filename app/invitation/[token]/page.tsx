import type { Metadata } from "next"
import type { ReactNode } from "react"
import Link from "next/link"
import { redirect } from "next/navigation"
import { AlertTriangle, Clock, UserRound } from "lucide-react"
import { AuthCard } from "@/components/auth-card"
import { SwitchAccountButton } from "@/components/switch-account-button"
import { Button } from "@/components/ui/button"
import { invitationPath, readJourney, withJourney } from "@/lib/auth-journey"
import { logSafeError } from "@/lib/server/log-safe-error"
import { hasLigamentAccount } from "@/lib/server/account-existence"
import { openInvitationFor, readRequestInvitation, serviceClient, type OpenOutcome, type RequestInvitation } from "@/lib/server/request-invitation"
import { createClient } from "@/lib/supabase/server"
import { formatDate } from "@/lib/utils"

/**
 * WHERE THE BUTTON IN A REQUEST EMAIL LEADS, for everybody. The email cannot know whether the person
 * has an account, is signed in, or is signed in as somebody else, and the agency must not be told, so
 * it is decided here, when the link is opened:
 *
 *   signed in with the invited address   the request itself
 *   signed out                           sign-up or sign-in, carrying the invitation
 *   anything else                        this page, saying what happened and what to do next
 */
export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Your invitation | Ligament", robots: { index: false, follow: false }, referrer: "no-referrer" }

const TEXT = "text-foreground-muted text-sm leading-relaxed mb-6"

function Message({ title, icon, children, action }: { title: string; icon: "warning" | "clock" | "person"; children: ReactNode; action?: ReactNode }) {
  const Icon = icon === "clock" ? Clock : icon === "person" ? UserRound : AlertTriangle
  return (
    <AuthCard title={title} icon={<Icon className="w-8 h-8" aria-hidden="true" />}>
      <div className={TEXT}>{children}</div>
      <div className="space-y-3">{action}</div>
      <p className="mt-6 text-xs text-foreground-muted">
        Still stuck?{" "}
        <Link href="/contact" className="text-accent hover:underline">
          Write to us
        </Link>
      </p>
    </AuthCard>
  )
}

function LinkButton({ href, children, quiet }: { href: string; children: ReactNode; quiet?: boolean }) {
  return (
    <Button
      asChild
      variant={quiet ? "outline" : "default"}
      className={quiet ? "w-full min-h-11 border-border/50 text-foreground hover:text-foreground" : "w-full min-h-11 bg-accent text-accent-foreground hover:bg-accent/90 font-mono"}
    >
      <Link href={href}>{children}</Link>
    </Button>
  )
}

export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params

  let invitation: RequestInvitation | null = null
  let outcome: OpenOutcome | null = null
  let toSignIn = ""
  let broken = false
  try {
    const service = serviceClient()
    if (!service) throw new Error("service configuration missing")
    invitation = await readRequestInvitation(service, token)
    if (invitation) {
      const session = await createClient()
      const {
        data: { user },
      } = await session.auth.getUser()
      if (user) {
        outcome = await openInvitationFor(session, service, user, invitation)
      } else if (!invitation.ended || invitation.claimed) {
        const journey = readJourney(
          new URLSearchParams({
            invite: token,
            email: invitation.invitedEmail,
            agency: invitation.agencyName,
            scope: invitation.requestName,
            nda: invitation.ndaRequired ? "required" : "",
          })
        )
        const known = invitation.claimed || (await hasLigamentAccount(invitation.invitedEmail))
        toSignIn = withJourney(known ? "/auth/login" : "/auth/sign-up", journey)
      }
    }
  } catch (error) {
    console.error("[invitation] could not be opened", logSafeError(error))
    broken = true
  }

  // Outside the try: redirect() works by throwing.
  if (toSignIn) redirect(toSignIn)
  if (outcome?.kind === "open") redirect(outcome.path)

  if (broken || outcome?.kind === "failed") {
    return (
      <Message
        title="We could not open your invitation"
        icon="warning"
        action={
          // A plain link: the page has to be asked for again, not taken from the browser's memory.
          <Button asChild className="w-full min-h-11 bg-accent text-accent-foreground hover:bg-accent/90 font-mono">
            <a href={invitationPath(token)}>Try again</a>
          </Button>
        }
      >
        Something went wrong on our side. Your invitation is safe and nothing has changed. Please try again in a moment.
      </Message>
    )
  }

  if (!invitation) {
    return (
      <Message title="This invitation link does not work" icon="warning" action={<LinkButton href="/auth/login">Sign in</LinkButton>}>
        The link may be incomplete, or a newer email may have replaced it. Please open the button in the newest email from the agency. If you already
        have an account, you can also sign in and find the request there.
      </Message>
    )
  }

  const { agencyName, requestName, invitedEmail } = invitation

  if (outcome?.kind === "other-account") {
    return (
      <Message
        title="This invitation is for another address"
        icon="person"
        action={
          <>
            <SwitchAccountButton returnTo={invitationPath(token)} label="Sign out and continue" />
            <LinkButton href="/partner/rfps" quiet>
              Stay signed in
            </LinkButton>
          </>
        }
      >
        <p className="mb-3">
          {agencyName} sent this request for {requestName} to <strong className="text-foreground break-all">{invitedEmail}</strong>. You are signed in as{" "}
          <strong className="text-foreground break-all">{outcome.signedInAs}</strong>.
        </p>
        <p>To answer it, sign out and continue with the invited address. If you would rather use the account you are in, ask {agencyName} to invite that address.</p>
      </Message>
    )
  }

  if (outcome?.kind === "not-a-vendor") {
    return (
      <Message title="This account cannot answer requests" icon="person" action={<LinkButton href="/agency/dashboard">Go to your account</LinkButton>}>
        {agencyName} invited you to answer a request for {requestName}, but your account belongs to an agency, and requests are answered from a vendor
        account. Ask {agencyName} to send the request to another of your addresses, and create a vendor account with that one.
      </Message>
    )
  }

  if (outcome?.kind === "taken") {
    return (
      <Message title="This invitation has already been used" icon="person" action={<LinkButton href="/partner/rfps">See your requests</LinkButton>}>
        The request from {agencyName} for {requestName} was opened from another company&apos;s account. If that was not you or a colleague, ask {agencyName}{" "}
        to send you a new invitation.
      </Message>
    )
  }

  if (invitation.ended === "closed") {
    return (
      <Message title="This request has closed" icon="clock" action={<LinkButton href="/auth/login">Sign in</LinkButton>}>
        {agencyName} has closed the request for {requestName}, so it is no longer taking bids. There is nothing more for you to do. If you think this is a
        mistake, contact {agencyName}.
      </Message>
    )
  }

  if (invitation.ended === "deadline") {
    return (
      <Message title="Bidding on this request is closed" icon="clock" action={<LinkButton href="/auth/login">Sign in</LinkButton>}>
        {agencyName} asked for bids on {requestName}
        {invitation.deadline ? ` by ${formatDate(invitation.deadline)}` : ""}, and that date has passed. If you still want to bid, ask {agencyName}{" "}
        whether they will take a late one.
      </Message>
    )
  }

  return (
    <Message title="This invitation has expired" icon="clock" action={<LinkButton href="/auth/login">Sign in</LinkButton>}>
      The invitation from {agencyName} to answer a request for {requestName} was open for 30 days and has expired. Ask {agencyName} to send it again: the new
      email will have a link that works.
    </Message>
  )
}
