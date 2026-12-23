import { NextResponse, type NextRequest } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { agencyGateRefusal } from "@/lib/api-auth"
import { readPrivateNotes, resolveNotes, writePrivateNotes } from "@/lib/server/partnership-private-notes"
import { createClient as createServiceClient, type SupabaseClient } from "@supabase/supabase-js"
import { agencyEntitlementId, orgIdFromColumn, resolveOrgIdForUser } from "@/lib/entitlements"
import { evaluateImportGuard, resolveAgencyOwnDomains } from "@/lib/server/partner-import-guard"
import { exactEmailIlike, sameEmail } from "@/lib/email-match"
import { REMOVED_VENDOR_NOT_RESTORED, canRestoreRemovedContact } from "@/lib/partnership-state"

export const dynamic = "force-dynamic"

function getServiceSupabase() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null
  return createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
}

async function requireAgency() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false as const, status: 401, body: { error: "Unauthorized" } as Record<string, unknown> }
  // G1: the active organization must be a paid lead agency. No role column is read.
  const refusal = await agencyGateRefusal(user.id, supabase)
  if (refusal) return { ok: false as const, status: refusal.status, body: refusal.body as Record<string, unknown> }
  return { ok: true as const, userId: user.id, userEmail: user.email }
}

type ImportOutcome = "added" | "skipped" | "removed" | "self"

/**
 * Adds one contact to the agency's pool as a Discovered row - check by vendor_org_id then
 * partner_email before inserting, enrich an existing-but-unclaimed row instead of
 * duplicating it.
 *
 * CONSENT RULE: an exact profiles email match never activates a partnership on its own -
 * it only links the matched profile id into partnership_notes (pool_flag
 * "already_on_ligament") so /agency/pool can badge it. Activation happens only through the
 * existing invite -> accept flow. If the matched profile is the agency's own account, the
 * contact is skipped entirely (self-partnership must be impossible) - see
 * lib/server/partner-import-guard.ts, shared with the spreadsheet/manual import path.
 *
 * Deliberately does NOT trust the client's has_ligament_account/profile_id - those are
 * re-derived here from a fresh profiles lookup by email. A client could otherwise pass an
 * arbitrary profile_id to bind someone else's account to this agency without their
 * involvement.
 */
async function importContact(
  service: SupabaseClient,
  // 079: the ORGANISATION whose pool this contact joins.
  agencyOrgId: string,
  // 079: the person making the request. Only the self-account guard uses it. Splitting
  // these two was forced by the rename: before it, one value answered both questions.
  callerUserId: string,
  agencyOwnDomains: string[],
  email: string,
  name: string | null
): Promise<ImportOutcome> {
  const { data: matchedProfile } = await service
    .from("profiles")
    .select("id, email")
    .ilike("email", exactEmailIlike(email))
    .limit(1)
    .maybeSingle()
  const matchedProfileId =
    (sameEmail(matchedProfile?.email as string | null | undefined, email) && (matchedProfile?.id as string | undefined)) || null

  const guard = evaluateImportGuard({ callerUserId, agencyOwnDomains, matchedProfileId, contactEmail: email })
  if (guard === "self_account") return "self"
  const poolFlag = guard === "same_domain_flag" ? "domain_match_flagged" : matchedProfileId ? "already_on_ligament" : null

  // vendor_org_id is an ORGANIZATION id (079). matchedProfileId is a PROFILE id. They are the same
  // value only for the sixteen accounts whose organization was backfilled with their founder's id,
  // so comparing them found those sixteen and silently missed every account created since, which
  // then fell through to the partner_email lookup below. Resolve the matched profile's
  // organization and compare THAT. This lookup is not redundant with the email one: a row claimed
  // by this organization can carry a different partner_email (another member's address, or a
  // contact address that changed), and the email lookup cannot find it.
  const matchedOrgId = matchedProfileId ? await resolveOrgIdForUser(matchedProfileId, service) : null
  const byId = matchedOrgId
    ? await service
        .from("partnerships")
        .select("id, vendor_org_id, status, accepted_at, partnership_notes")
        .eq("lead_org_id", agencyOrgId)
        .eq("vendor_org_id", matchedOrgId)
        .limit(1)
        .maybeSingle()
    : { data: null }
  let existing = byId.data as
    | { id: string; vendor_org_id: string | null; status: string | null; accepted_at: string | null; partnership_notes: Record<string, unknown> | null }
    | null

  if (!existing) {
    const byEmail = await service
      .from("partnerships")
      .select("id, vendor_org_id, status, accepted_at, partnership_notes, partner_email")
      .eq("lead_org_id", agencyOrgId)
      .ilike("partner_email", exactEmailIlike(email))
      .limit(1)
      .maybeSingle()
    existing = sameEmail(byEmail.data?.partner_email as string | null | undefined, email) ? (byEmail.data as typeof existing) : null
  }

  // 105: the notes live in partnership_private_notes; the column selected above is the legacy
  // copy. Scoped to this agency organization (service role, so the scope IS the permission).
  const leadOrgId = orgIdFromColumn(agencyOrgId)
  if (!leadOrgId) throw new Error("email-scan import: agency organization id is not a valid organization id")
  if (existing) {
    const priv = await readPrivateNotes(service, [leadOrgId], [existing.id])
    existing = {
      ...existing,
      partnership_notes: resolveNotes(existing.partnership_notes, priv, existing.id) as Record<string, unknown> | null,
    }
  }

  const mergedNotes = (): Record<string, unknown> | null => {
    const base: Record<string, unknown> = { ...(existing?.partnership_notes || {}) }
    if (matchedProfileId) base.matched_profile_id = matchedProfileId
    if (poolFlag) base.pool_flag = poolFlag
    return Object.keys(base).length > 0 ? base : null
  }

  if (existing) {
    if (existing.status === "active") return "skipped"
    if (existing.status === "removed") {
      // Same rule as lib/server/partner-pool-import.ts: a contact comes back, a former vendor does not.
      // They are never invited from here.
      if (!canRestoreRemovedContact(existing, Boolean(matchedProfileId))) return "removed"
      const { error } = await service
        .from("partnerships")
        .update({ status: "pending", updated_at: new Date().toISOString() })
        .eq("id", existing.id)
        .eq("lead_org_id", agencyOrgId)
      if (error) throw error
    }
    // Existing Discovered/pending ghost row - link the matched profile id (if any) and
    // flag, but never touch profile_status/vendor_org_id here.
    if (matchedProfileId || poolFlag) {
      const { error } = await writePrivateNotes(service, [
        { partnershipId: existing.id, leadOrgId, notes: mergedNotes() },
      ])
      if (error) throw error
      await service.from("partnerships").update({ updated_at: new Date().toISOString() }).eq("id", existing.id)
    }
    return "added"
  }

  const { data: inserted, error } = await service
    .from("partnerships")
    .insert({
      lead_org_id: agencyOrgId,
      vendor_org_id: null,
      partner_email: email,
      profile_status: "unclaimed",
      status: "pending",
      contact_name: name,
    })
    .select("id")
    .single()
  if (error) throw error
  const notes = mergedNotes()
  if (notes && inserted?.id) {
    const { error: noteErr } = await writePrivateNotes(service, [
      { partnershipId: String(inserted.id), leadOrgId, notes },
    ])
    if (noteErr) throw noteErr
  }
  return "added"
}

export async function POST(request: NextRequest) {
  const route = "/api/agency/email-scan/import"
  const auth = await requireAgency()
  if (!auth.ok) return NextResponse.json(auth.body, { status: auth.status })

  const service = getServiceSupabase()
  if (!service) {
    return NextResponse.json({ error: "Missing Supabase service configuration" }, { status: 500 })
  }

  const body = await request.json().catch(() => ({}))
  const rawContacts = Array.isArray(body.contacts) ? body.contacts : []
  const nameByEmail = new Map<string, string | null>()
  for (const c of rawContacts as { email?: unknown; name?: unknown }[]) {
    const email = String(c?.email || "").trim().toLowerCase()
    if (!email || nameByEmail.has(email)) continue
    const name = typeof c?.name === "string" ? c.name.trim() : ""
    nameByEmail.set(email, name || null)
  }
  const emails = Array.from(
    new Set(
      rawContacts
        .map((c: { email?: unknown }) => String(c?.email || "").trim().toLowerCase())
        .filter((email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    )
  ) as string[]

  if (emails.length === 0) {
    return NextResponse.json({ error: "No valid contacts provided" }, { status: 400 })
  }

    // 079: THE SERVICE CLIENT BYPASSES RLS, so what is passed here IS the permission.
    // Pass the caller's ORGANISATION, not the caller's user id. Before 079 the two were the
    // same value; after it, passing the user id scopes every query below to a company that
    // does not exist and the route returns nothing. Resolving it once here is what makes
    // "one function, not two routes" true - the helpers below already take an agency id and
    // only its MEANING changes.
    //
    // CONSEQUENCE, STATED RATHER THAN DISCOVERED: a colleague's mailbox scan now writes
    // into the SHARED pool, because the pool belongs to the organization. That is almost
    // certainly wanted. It should be a decision, not a surprise. See
    // docs/079-rename-plan.md section 6, routes 6 and 7.
    const agencyOrgId = await agencyEntitlementId(auth.userId, service)

  const agencyOwnDomains = await resolveAgencyOwnDomains(service, auth.userId, auth.userEmail)

  let added = 0
  let skipped = 0
  let removed = 0
  let self = 0
  let errors = 0

  for (const email of emails) {
    try {
      const result = await importContact(service, agencyOrgId, auth.userId, agencyOwnDomains, email, nameByEmail.get(email) ?? null)
      if (result === "added") added += 1
      else if (result === "removed") removed += 1
      else if (result === "self") self += 1
      else skipped += 1
    } catch (err) {
      errors += 1
      console.error("[api] failure", {
        route,
        method: "POST",
        email,
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }

  console.log("[api] success", { route, method: "POST", userId: auth.userId, added, skipped, removed, self, errors })
  return NextResponse.json({ added, skipped, removed, removedReason: removed > 0 ? REMOVED_VENDOR_NOT_RESTORED : null, self, errors })
}
