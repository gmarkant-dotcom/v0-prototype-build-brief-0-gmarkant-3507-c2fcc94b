import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { invitationPath } from "@/lib/auth-journey"
import { logSafeError } from "@/lib/server/log-safe-error"
import { openInvitationFor, readRequestInvitation, serviceClient, type OpenOutcome } from "@/lib/server/request-invitation"

/**
 * Opens an invitation to answer a request for the person signed in. The rules are in
 * lib/server/request-invitation.ts; the page people see is app/invitation/[token].
 */
const REFUSED: Record<Exclude<OpenOutcome["kind"], "open">, { status: number; error: string }> = {
  "other-account": { status: 403, error: "This invitation was sent to another address than the one you are signed in with." },
  taken: { status: 409, error: "This invitation has already been used from another company's account." },
  ended: { status: 410, error: "This invitation has expired, or the request has closed. Ask the agency to send it again." },
  "not-a-vendor": { status: 403, error: "Requests are answered from a vendor account, and this account belongs to an agency." },
  failed: { status: 500, error: "Your invitation could not be opened. Nothing has changed. Please try again." },
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const token = typeof body.token === "string" ? body.token.trim() : ""
  if (!token) return NextResponse.json({ error: "Missing token" }, { status: 400 })

  try {
    const service = serviceClient()
    if (!service) throw new Error("service configuration missing")
    const invitation = await readRequestInvitation(service, token)
    if (!invitation) return NextResponse.json({ error: "Invite not found" }, { status: 404 })

    const outcome = await openInvitationFor(supabase, service, user, invitation)
    if (outcome.kind !== "open") {
      const { status, error } = REFUSED[outcome.kind]
      return NextResponse.json({ error }, { status })
    }
    return NextResponse.json({ success: true, inboxItemId: invitation.inboxId, ndaGateEnforced: invitation.ndaRequired })
  } catch (error) {
    console.error("[partner/rfps/claim] failed", logSafeError(error))
    return NextResponse.json({ error: REFUSED.failed.error }, { status: 500 })
  }
}

/** Links in emails already sent, and confirmation links still on their way, come here. */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const token = (url.searchParams.get("token") || "").trim()
  return NextResponse.redirect(`${url.origin}${token ? invitationPath(token) : "/partner/rfps"}`)
}
