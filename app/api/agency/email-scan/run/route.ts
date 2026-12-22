import { NextResponse, type NextRequest } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { agencyGateRefusal } from "@/lib/api-auth"
import { createClient as createServiceClient, type SupabaseClient } from "@supabase/supabase-js"
import {
  createContactAccumulator,
  listGmailMessageIds,
  fetchGmailMessageBatch,
  accumulateContactsFromMessages,
  contactsFromAccumulator,
  refreshGoogleToken,
  extractDomainFromUrl,
  MAX_MESSAGES,
  type RawEmailContact,
} from "@/lib/google-email"
import {
  fetchOutlookMessageBatch,
  accumulateContactsFromMicrosoftMessages,
  refreshMicrosoftToken,
  MAX_OUTLOOK_MESSAGES,
} from "@/lib/microsoft-email"
import { encrypt, decrypt } from "@/lib/token-encryption"
import { scoreAndFilterContacts, type ScoredVendorContact } from "@/lib/vendor-signal-scoring"
import { getEmailDomain } from "@/lib/email-domains"
import { incrementAiAnalysis } from "@/lib/usage-tracking"
import { agencyEntitlementId } from "@/lib/entitlements"
import { evaluateImportGuard } from "@/lib/server/partner-import-guard"
import { canRestoreRemovedContact } from "@/lib/partnership-state"

type EmailProvider = "google" | "microsoft"

type EnrichedContact = ScoredVendorContact<RawEmailContact> & {
  has_ligament_account: boolean
  profile_id: string | null
  already_in_pool: boolean
  is_self_account: boolean
  is_same_domain_flag: boolean
}

/** Cross-references scored contacts against profiles (has_ligament_account, profile_id)
 *  and this agency's partnerships (already_in_pool), plus the shared self-partnership
 *  guard (is_self_account, is_same_domain_flag - see lib/server/partner-import-guard.ts)
 *  so the review panel can badge/disable rows before import even considers them. Mirrors
 *  the vendor_org_id-then-partner_email lookup pattern in classifyGuestVendorForPool
 *  (app/api/rfp/guest/[token]/route.ts). Only called on the final "complete" write, not
 *  every checkpoint - it costs 2 extra round-trips and isn't needed until a human is
 *  actually reviewing finished results; a scan that times out before completing simply
 *  shows scored contacts without these fields. */
async function enrichWithLigamentData(
  contacts: ScoredVendorContact<RawEmailContact>[],
  // 079: the ORGANISATION whose pool the partnership reads are scoped to.
  agencyOrgId: string,
  // 079: the person making the request, for the self-account guard only.
  callerUserId: string,
  agencyOwnDomains: string[],
  service: SupabaseClient
): Promise<EnrichedContact[]> {
  if (contacts.length === 0) return []

  const profileByEmail = new Map<string, string>()
  const contactEmails = Array.from(new Set(contacts.map((c) => c.email)))
  const { data: profiles } = await service.from("profiles").select("id, email").in("email", contactEmails)
  for (const p of profiles || []) {
    if (p.email) profileByEmail.set(String(p.email).toLowerCase(), p.id as string)
  }

  const profileIds = Array.from(new Set(Array.from(profileByEmail.values())))
  const partnerIdSet = new Set<string>()
  const partnerEmailSet = new Set<string>()

  // Two separate .in() queries instead of a single .or() built from interpolated,
  // externally-influenced email strings (Gmail message headers) - each .in() call is
  // safely parameterized by the client, unlike a hand-built PostgREST filter string.
  const { data: partnershipsByEmail } = await service
    .from("partnerships")
    .select("vendor_org_id, partner_email, status, accepted_at")
    .eq("lead_org_id", agencyOrgId)
    .in("partner_email", contactEmails)
  for (const row of partnershipsByEmail || []) {
    // A removed contact the import would bring back is offered, not badged "Already in pool".
    if (canRestoreRemovedContact(row)) continue
    if (row.vendor_org_id) partnerIdSet.add(row.vendor_org_id as string)
    if (row.partner_email) partnerEmailSet.add(String(row.partner_email).toLowerCase())
  }

  if (profileIds.length > 0) {
    const { data: partnershipsByPartnerId } = await service
      .from("partnerships")
      .select("vendor_org_id, partner_email")
      .eq("lead_org_id", agencyOrgId)
      .in("vendor_org_id", profileIds)
    for (const row of partnershipsByPartnerId || []) {
      if (row.vendor_org_id) partnerIdSet.add(row.vendor_org_id as string)
      if (row.partner_email) partnerEmailSet.add(String(row.partner_email).toLowerCase())
    }
  }

  return contacts.map((contact) => {
    const profileId = profileByEmail.get(contact.email) || null
    const alreadyInPool = (profileId != null && partnerIdSet.has(profileId)) || partnerEmailSet.has(contact.email)
    const guard = evaluateImportGuard({
      callerUserId,
      agencyOwnDomains,
      matchedProfileId: profileId,
      contactEmail: contact.email,
    })
    return {
      ...contact,
      has_ligament_account: Boolean(profileId),
      // Never sent to the browser (2026-10-12): another person's profile id is not the agency's,
      // and the import route ignores a client-sent profile_id anyway (import/route.ts:42-46).
      profile_id: null,
      already_in_pool: alreadyInPool,
      is_self_account: guard === "self_account",
      is_same_domain_flag: guard === "same_domain_flag",
    }
  })
}

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const maxDuration = 120

// Checkpoint every ~20 messages (not per Gmail search page, which can be up to 100 ids) -
// a Vercel function killed at the maxDuration ceiling must still leave partial results
// behind, and checkpointing only at page boundaries would lose most of an in-progress page.
const CHECKPOINT_CHUNK_SIZE = 20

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
  const { data: profile } = await supabase
    .from("profiles")
    .select("email, company_website")
    .eq("id", user.id)
    .maybeSingle()
  // Exclude the agency's own business domain from results. Derived directly from the
  // scanning user's actual auth email (authoritative, always present) rather than relying
  // solely on profiles.email (can be blank/stale) or company_website (may not match the
  // login domain, and may be unset) - either alone previously let the agency's own domain
  // slip through when the two didn't line up.
  const userEmail = profile?.email || user.email || ""
  const authEmailDomain = getEmailDomain(user.email || "")
  const companyDomain = extractDomainFromUrl(profile?.company_website)
  const excludedDomains = Array.from(new Set([authEmailDomain, companyDomain].filter((d): d is string => Boolean(d))))
  return {
    ok: true as const,
    userId: user.id,
    userEmail,
    excludedDomains,
  }
}

export async function GET(request: NextRequest) {
  const route = "/api/agency/email-scan/run"
  const auth = await requireAgency()
  if (!auth.ok) return NextResponse.json(auth.body, { status: auth.status })

  const service = getServiceSupabase()
  if (!service) {
    return NextResponse.json({ error: "Missing Supabase service configuration" }, { status: 500 })
  }

  const scanRunToken = request.nextUrl.searchParams.get("token") || ""
  const providerParam = request.nextUrl.searchParams.get("provider") || "google"
  if (providerParam !== "google" && providerParam !== "microsoft") {
    return NextResponse.json({ error: "Unsupported provider" }, { status: 400 })
  }
  const provider: EmailProvider = providerParam
  const providerLabel = provider === "google" ? "Gmail" : "Outlook"

  const { data: connection, error: connErr } = await service
    .from("email_connections")
    .select("*")
    .eq("user_id", auth.userId)
    .eq("provider", provider)
    .maybeSingle()
  if (connErr) {
    console.error("[api] failure", { route, method: "GET", message: connErr.message })
    return NextResponse.json({ error: "Failed to load email connection" }, { status: 500 })
  }
  if (!connection || connection.status !== "active") {
    return NextResponse.json({ error: "No active email connection" }, { status: 400 })
  }
  if (
    !scanRunToken ||
    scanRunToken !== connection.scan_run_token ||
    connection.scan_status !== "scanning"
  ) {
    // Either a stale/duplicate call (another /run already claimed this scan) or the scan
    // was never started - either way, do not run a second scan concurrently.
    return NextResponse.json(
      { error: "Scan is not awaiting this run (already running, completed, or never started)" },
      { status: 409 }
    )
  }
  if (!connection.access_token_encrypted) {
    await service.from("email_connections").update({ scan_status: "error", status: "expired" }).eq("id", connection.id)
    return NextResponse.json({ error: `No access token on file. Reconnect your ${providerLabel} account.` }, { status: 401 })
  }

  let accessToken: string
  try {
    accessToken = decrypt(connection.access_token_encrypted)
  } catch (decryptErr) {
    console.error("[api] failure", {
      route,
      method: "GET",
      message: "token decrypt failed",
      detail: decryptErr instanceof Error ? decryptErr.message : String(decryptErr),
    })
    await service.from("email_connections").update({ scan_status: "error" }).eq("id", connection.id)
    return NextResponse.json({ error: "Failed to decrypt stored token" }, { status: 500 })
  }

  // Defense in depth: POST /api/agency/email-scan already refreshes an expired token before
  // setting scan_status='scanning', but this route can run on a different instance/time, so
  // re-check rather than let a scan fail outright on a token that expired in the gap.
  const expiresAt = connection.token_expires_at ? new Date(connection.token_expires_at).getTime() : 0
  if ((Number.isNaN(expiresAt) ? 0 : expiresAt) <= Date.now()) {
    if (!connection.refresh_token_encrypted) {
      await service.from("email_connections").update({ scan_status: "error", status: "expired" }).eq("id", connection.id)
      return NextResponse.json({ error: `Your ${providerLabel} connection has expired. Please reconnect.` }, { status: 401 })
    }
    try {
      const refreshed =
        provider === "google"
          ? await refreshGoogleToken(decrypt(connection.refresh_token_encrypted))
          : await refreshMicrosoftToken(decrypt(connection.refresh_token_encrypted))
      accessToken = refreshed.access_token
      const newExpiresAt = new Date(Date.now() + refreshed.expires_in * 1000).toISOString()
      await service
        .from("email_connections")
        .update({ access_token_encrypted: encrypt(accessToken), token_expires_at: newExpiresAt })
        .eq("id", connection.id)
    } catch (refreshErr) {
      console.error("[api] failure", {
        route,
        method: "GET",
        message: "token refresh failed",
        detail: refreshErr instanceof Error ? refreshErr.message : String(refreshErr),
      })
      await service.from("email_connections").update({ scan_status: "error", status: "expired" }).eq("id", connection.id)
      return NextResponse.json({ error: `Your ${providerLabel} connection has expired. Please reconnect.` }, { status: 401 })
    }
  }

  const accumulator = createContactAccumulator()
  let pageToken: string | null = null
  let processedCount = 0
  let failedTotal = 0

  try {
    if (provider === "google") {
      do {
        const { ids, nextPageToken } = await listGmailMessageIds(accessToken, pageToken)
        if (ids.length === 0) break

        const remaining = MAX_MESSAGES - processedCount
        const idsToProcess = ids.slice(0, remaining)

        for (let i = 0; i < idsToProcess.length; i += CHECKPOINT_CHUNK_SIZE) {
          const chunk = idsToProcess.slice(i, i + CHECKPOINT_CHUNK_SIZE)
          const { messages, failedIds } = await fetchGmailMessageBatch(accessToken, chunk)
          accumulateContactsFromMessages(messages, auth.userEmail, accumulator, auth.excludedDomains)
          processedCount += chunk.length
          failedTotal += failedIds.length

          // Checkpoint - awaited synchronously before continuing, not fire-and-forget, so a
          // function killed mid-loop has already landed its last write. Scored/filtered/
          // sorted (cheap, pure) but not yet cross-referenced against profiles/partnerships
          // (that's 2 extra DB round-trips, deferred to the final write - see
          // enrichWithLigamentData's comment).
          const { error: checkpointErr } = await service
            .from("email_connections")
            .update({
              scan_results: {
                contacts: scoreAndFilterContacts(contactsFromAccumulator(accumulator)),
                processed_count: processedCount,
                failed_count: failedTotal,
                complete: false,
              },
            })
            .eq("id", connection.id)
          if (checkpointErr) {
            console.error("[api] partial-scan checkpoint failed", { route, message: checkpointErr.message })
          }

          if (processedCount >= MAX_MESSAGES) break
        }

        pageToken = processedCount < MAX_MESSAGES ? nextPageToken : null
      } while (pageToken)
    } else {
      // Outlook: $search already returns full selected fields per message, so each page
      // fetched IS a checkpoint chunk (OUTLOOK_PAGE_SIZE=20, same granularity as Gmail's
      // CHECKPOINT_CHUNK_SIZE) - no separate list-then-fetch step needed. Inbox first, then
      // Sent Items, each capped at MAX_OUTLOOK_MESSAGES; both fold into the same
      // accumulator so a contact seen in both is one entry.
      for (const folder of ["inbox", "sent"] as const) {
        let outlookNextLink: string | null | undefined
        let folderProcessedCount = 0
        do {
          const { messages, nextLink } = await fetchOutlookMessageBatch(accessToken, folder, outlookNextLink)
          if (messages.length === 0) break

          accumulateContactsFromMicrosoftMessages(messages, auth.userEmail, accumulator, auth.excludedDomains)
          processedCount += messages.length
          folderProcessedCount += messages.length

          const { error: checkpointErr } = await service
            .from("email_connections")
            .update({
              scan_results: {
                contacts: scoreAndFilterContacts(contactsFromAccumulator(accumulator)),
                processed_count: processedCount,
                failed_count: failedTotal,
                complete: false,
              },
            })
            .eq("id", connection.id)
          if (checkpointErr) {
            console.error("[api] partial-scan checkpoint failed", { route, message: checkpointErr.message })
          }

          outlookNextLink = folderProcessedCount < MAX_OUTLOOK_MESSAGES ? nextLink : null
        } while (outlookNextLink)
      }
    }

    const scoredContacts = scoreAndFilterContacts(contactsFromAccumulator(accumulator))
    // 079: enrichWithLigamentData scopes its partnership reads on lead_org_id, so it needs
    // the caller's ORGANISATION, not their user id. The service client bypasses RLS, so this
    // argument is the whole scoping. Passing auth.userId after 079 matches nothing and the
    // scan quietly reports every contact as unknown to Ligament.
    const agencyOrgId = await agencyEntitlementId(auth.userId, service)
    const finalContacts = await enrichWithLigamentData(scoredContacts, agencyOrgId, auth.userId, auth.excludedDomains, service)
    const { error: finalErr } = await service
      .from("email_connections")
      .update({
        scan_status: "complete",
        last_scan_at: new Date().toISOString(),
        scan_run_token: null,
        scan_results: {
          contacts: finalContacts,
          processed_count: processedCount,
          failed_count: failedTotal,
          complete: true,
        },
      })
      .eq("id", connection.id)
    if (finalErr) {
      console.error("[api] failure", { route, method: "GET", message: finalErr.message })
    } else {
      await incrementAiAnalysis(await agencyEntitlementId(auth.userId, service), service)
    }

    console.log("[api] success", {
      route,
      method: "GET",
      userId: auth.userId,
      processedCount,
      failedTotal,
      contactCount: finalContacts.length,
    })
    return NextResponse.json({ scan_status: "complete", contact_count: finalContacts.length })
  } catch (scanErr) {
    console.error("[api] failure", {
      route,
      method: "GET",
      message: scanErr instanceof Error ? scanErr.message : String(scanErr),
    })
    // Best-effort - do NOT touch scan_results here, whatever was last checkpointed must
    // survive an error the same way it survives a timeout.
    await service.from("email_connections").update({ scan_status: "error" }).eq("id", connection.id)
    return NextResponse.json({ error: "Scan failed" }, { status: 500 })
  }
}
