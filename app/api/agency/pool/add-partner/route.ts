import { NextResponse, type NextRequest } from "next/server"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { requireAgencyRole } from "@/lib/api-auth"
import { importPartnerRows } from "@/lib/server/partner-pool-import"
import { resolveCallerWriteOrgId } from "@/lib/entitlements"
import { can, capabilityDeniedMessage } from "@/lib/capabilities"
import { POOL_INVITE_NOT_EMAILED } from "@/lib/email-outcome-copy"
import { hasLigamentAccount } from "@/lib/server/account-existence"
import { reserveInvitations } from "@/lib/server/invitation-limit"
import { reinviteVendor } from "@/lib/server/reinvite-vendor"
import { readOwnProfile } from "@/lib/own-profile"

export const dynamic = "force-dynamic"

function getServiceSupabase() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null
  return createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
}

/**
 * Manual "Add Vendor" - single-contact version of the spreadsheet importer's write path
 * (same table, same ghost-row shape), replacing the old client-only version that never
 * persisted anything (see LIGAMENT_CONTEXT.md / session notes on the pool page rebuild).
 */
export async function POST(request: NextRequest) {
  const auth = await requireAgencyRole()
  if (!auth.authorized) return auth.response

  const service = getServiceSupabase()
  if (!service) {
    return NextResponse.json({ error: "Missing Supabase service configuration" }, { status: 500 })
  }

  const body = await request.json().catch(() => ({}))
  // 079: the pool belongs to the ORGANISATION, so resolve the caller's membership before
  // writing into it. The user id is still passed alongside, for the self-account and
  // same-domain guards, which are questions about a person.
  // 079 PARAMETER CLASS: importPartnerRows() writes this into partnerships.lead_org_id,
  // which REFERENCES organizations(id). agencyEntitlementId() was the wrong resolver - it
  // returns the user id unchanged when membership does not resolve, which is the correct
  // failure for a usage row and a 23503 for a foreign key. Fails closed instead.
  const agencyOrgId = await resolveCallerWriteOrgId(auth.user.id, service)
  if (!agencyOrgId) {
    return NextResponse.json({ error: "Your account is not linked to an organization yet" }, { status: 403 })
  }
  const results = await importPartnerRows(service, agencyOrgId, auth.user.id, [body], "manual", undefined, {
    agencyAuthEmail: auth.user.email,
  })
  const result = results[0]

  if (!result || result.outcome === "invalid") {
    return NextResponse.json({ error: result?.reason || "Invalid contact" }, { status: 400 })
  }
  if (result.outcome === "error") {
    return NextResponse.json({ error: result.reason || "Failed to add vendor" }, { status: 500 })
  }
  if (result.outcome === "self") {
    return NextResponse.json({ error: result.reason || "This is your own account" }, { status: 400 })
  }
  // Owner decision C: adding a former vendor sends them a new invitation. Same capability as inviting.
  if (result.removedRow) {
    const { data: profile } = await readOwnProfile<{ role: string | null; active_role: string | null; is_admin: boolean | null }>(auth.supabase, auth.user.id, "role, active_role, is_admin")
    if (!can(profile, "vendor.invite")) {
      return NextResponse.json({ error: capabilityDeniedMessage("vendor.invite") }, { status: 403 })
    }
    try {
      const invitations = await reserveInvitations(agencyOrgId, 1)
      if (invitations.refused) return invitations.refused
      const reinvited = await reinviteVendor(auth.supabase, {
        partnershipId: result.removedRow.id,
        from: "removed",
        vendorOrgId: result.removedRow.vendor_org_id,
        acceptedAt: result.removedRow.accepted_at,
        toEmail: result.email,
        message: null,
        inviteeHasAccount: Boolean(result.removedRow.vendor_org_id) || (await hasLigamentAccount(result.email)),
        userId: auth.user.id,
      })
      if (!reinvited.ok) {
        return NextResponse.json({ error: "This vendor changed a moment ago. Refresh the page and try again." }, { status: 409 })
      }
      if (reinvited.emailSent) invitations.sent()
      return NextResponse.json({
        added: true,
        reinvited: true,
        email_sent: reinvited.emailSent,
        message: reinvited.emailSent
          ? "This vendor was in your pool before, so they were sent a new invitation. They rejoin your pool when they accept it."
          : POOL_INVITE_NOT_EMAILED,
        flag: null,
      })
    } catch (e) {
      console.error("[agency/pool/add-partner] reinvite failed", e instanceof Error ? e.message : String((e as { code?: string })?.code ?? e))
      return NextResponse.json({ error: "Failed to invite this vendor again" }, { status: 500 })
    }
  }
  if (result.outcome === "duplicate") {
    return NextResponse.json({ error: "This email is already in your pool" }, { status: 409 })
  }

  return NextResponse.json({ added: true, flag: result.flag ?? null })
}
