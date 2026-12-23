import { createClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"
import type { User } from "@supabase/supabase-js"
import { journeyDestination, readJourney, withJourney, type AuthJourney } from "@/lib/auth-journey"
import { normalizeCompanyName } from "@/lib/company-identity"
import { resolveCallerWriteOrgId } from "@/lib/entitlements"
import { claimPartnershipInvitesForEmail } from "@/lib/server/claim-partnership-invites"
import { confirmedEmail, serviceClient } from "@/lib/server/request-invitation"

type SessionClient = Awaited<ReturnType<typeof createClient>>

/**
 * Makes sure the person has a profile on the right side, once, when their address is confirmed.
 * handle_new_user() (migration 079) normally made it at sign-up; this covers the cases where it did
 * not. It never grants access: is_paid and demo_access are given by an administrator and nowhere else.
 */
async function syncUserProfile(supabase: SessionClient, user: User): Promise<string> {
  const metadata = user.user_metadata || {}
  // Whoever arrived through an invitation answers as a vendor.
  const hasInviteContext = !!(metadata.invite || metadata.invite_token || metadata.invite_type)
  const role: string = hasInviteContext ? "partner" : metadata.role || "partner"

  const { data: existingProfile } = await supabase.from("profiles").select("id, role, active_role").eq("id", user.id).maybeSingle()

  if (!existingProfile) {
    // Only reached when the trigger did not fire, so there is no organization either: the name is
    // trimmed here and cannot be reconciled with one. Known gap, reported in
    // docs/079-rename-execution-report.md.
    await supabase.from("profiles").insert({
      id: user.id,
      email: user.email,
      full_name: metadata.full_name || "",
      company_name: normalizeCompanyName(metadata.company_name) ?? "",
      company_linkedin_url: metadata.company_linkedin_url || null,
      role,
      active_role: role,
      is_admin: false,
    })
    return role
  }

  // role and active_role move together or not at all: writing one of them left a live account
  // reading as an agency to half the checks and as a vendor to the other half.
  const wrongSide = role === "partner" && (existingProfile.role !== "partner" || existingProfile.active_role !== "partner")
  if (wrongSide || !existingProfile.role) {
    // Migration 113 makes both columns unwritable by a session, so the service role writes them,
    // for the id the confirmation itself returned.
    const writer = serviceClient() ?? supabase
    const { error } = await writer.from("profiles").update({ role, active_role: role }).eq("id", user.id)
    if (error) console.error("[auth/callback] role correction failed", { userId: user.id, code: error.code })
  }
  if (metadata.company_linkedin_url) {
    await supabase.from("profiles").update({ company_linkedin_url: metadata.company_linkedin_url }).eq("id", user.id)
  }
  return role
}

/**
 * Links every invitation to join an agency's vendors that was sent to this confirmed address. The
 * session cannot see those rows (docs/claim-visibility-rulings.md), so the service role does it, for
 * the session's own address and company.
 */
async function claimVendorInvitations(supabase: SessionClient, user: User): Promise<boolean> {
  const email = confirmedEmail(user)
  const service = serviceClient()
  if (!email || !service) return false
  const orgId = await resolveCallerWriteOrgId(user.id, supabase)
  if (!orgId) {
    console.error("[auth/callback] caller belongs to no organization", { userId: user.id })
    return false
  }
  const result = await claimPartnershipInvitesForEmail(service, { email, orgId })
  if (!result.ok) console.error("[auth/callback] vendor invitations not linked", { userId: user.id, code: result.code })
  return result.ok
}

/** The address is proved. Sets the account up and sends the person on to what they came for. */
async function finish(supabase: SessionClient, user: User, origin: string, journey: AuthJourney): Promise<NextResponse> {
  const role = await syncUserProfile(supabase, user)
  const destination = journeyDestination(journey)

  // Unconditional: somebody an agency already added may find Ligament on their own. A failure is not
  // the end of the road, because the invitations page and the request page link them again.
  await claimVendorInvitations(supabase, user)
  if (destination) return NextResponse.redirect(`${origin}${destination}`)

  // Nothing to go back to: sign in once by hand, from the page that says the address is confirmed.
  await supabase.auth.signOut()
  return NextResponse.redirect(`${origin}${withJourney("/auth/confirmed", journey, { role })}`)
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const journey = readJourney(searchParams)
  const recovering = searchParams.get("flow") === "recovery"
  const go = (path: string) => NextResponse.redirect(`${origin}${path}`)
  // A new-password link carries the journey inside its return path (app/auth/forgot-password).
  const underneath = recovering && journey.next ? readJourney(new URL(journey.next, origin).searchParams) : journey
  const errorPage = (reason: "expired" | "browser" | "link") =>
    go(withJourney("/auth/error", underneath, { reason, flow: recovering ? "recovery" : "" }))
  const isExpired = (text: string) => /expired|invalid/i.test(text)

  // Sent back by the authentication service, for example because the link is too old.
  const error = searchParams.get("error")
  if (error) {
    const text = `${searchParams.get("error_code") ?? ""} ${searchParams.get("error_description") ?? ""} ${error}`
    return errorPage(isExpired(text) ? "expired" : "link")
  }

  const supabase = await createClient()

  // A link that carries its own proof works in any browser.
  const tokenHash = searchParams.get("token_hash")
  const type = searchParams.get("type")
  if (tokenHash && type) {
    const { data, error: verifyError } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type as "signup" | "email" | "recovery" | "invite" | "email_change",
    })
    if (verifyError || !data.user) return errorPage(isExpired(verifyError?.message ?? "") ? "expired" : "link")
    if (recovering) return go(journey.next || "/auth/reset-password")
    return finish(supabase, data.user, origin, journey)
  }

  // A link with a code can only be exchanged in the browser that asked for it.
  const code = searchParams.get("code")
  if (!code) return errorPage("link")

  const { data, error: sessionError } = await supabase.auth.exchangeCodeForSession(code)
  if (!sessionError && data.user) {
    if (recovering) return go(journey.next || "/auth/reset-password")
    return finish(supabase, data.user, origin, journey)
  }
  if (recovering) return errorPage("browser")

  // Another browser, a phone, or the second click on the same link. The authentication service
  // confirms the address before it sends anybody here with a code, so nothing is lost: they only have
  // to sign in, and whatever they came for comes along.
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const destination = journeyDestination(journey)
  if (user && destination) return go(destination)
  return go(withJourney("/auth/login", journey, { confirmed: "1" }))
}
