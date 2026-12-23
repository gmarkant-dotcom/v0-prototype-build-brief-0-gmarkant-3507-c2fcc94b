import type { SupabaseClient } from "@supabase/supabase-js"
import { evaluateImportGuard, resolveAgencyOwnDomains } from "@/lib/server/partner-import-guard"
import { resolveOrgIdsForUsers, type OrgId } from "@/lib/entitlements"
import { readPrivateNotes, resolveNotes, writePrivateNotes, type PrivateNotesWrite } from "@/lib/server/partnership-private-notes"
import { REMOVED_VENDOR_NOT_RESTORED, canRestoreRemovedContact } from "@/lib/partnership-state"

/**
 * Shared write path for adding a ghost/unclaimed contact to an agency's partner pool -
 * used by both the manual "Add Vendor" route and the spreadsheet import route (Discovered
 * column, same table/status the email-scan importer writes to). Not used by the email-scan
 * importer itself, which has its own longer-standing implementation in
 * app/api/agency/email-scan/import/route.ts (mirrors the same consent rule below).
 *
 * CONSENT RULE: an exact profiles email match never activates a partnership on its own.
 * It only determines whether the resulting Discovered row is linked (partnership_notes.
 * matched_profile_id + pool_flag "already_on_ligament") so the pool UI can badge it -
 * activation only ever happens through the existing invite -> accept flow
 * (app/api/partnerships POST/PATCH). If the agency's own profile is the match, the row is
 * skipped entirely (self-partnership must be impossible). If the contact shares the
 * agency's own (non-public) email domain without being an exact match, the row still lands
 * Discovered but flagged ("domain_match_flagged", reusing the same pool_status value and
 * badge the guest-bid domain-match flow already renders on /agency/pool).
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CHUNK_SIZE = 200

export type PartnerImportRow = {
  email: string
  contactName?: string | null
  companyName?: string | null
  phone?: string | null
  website?: string | null
  /** Free-text notes - stored in partnership_notes.notes alongside any existing agency notes. */
  notes?: string | null
  /** Raw, unvalidated - partnerships has no discipline/type columns for ghost rows, so these
   *  land in partnership_notes.imported_meta and are not surfaced anywhere in the UI today. */
  discipline?: string | null
  type?: string | null
}

export type PartnerImportSource = "manual" | "spreadsheet"

export type PartnerImportFlag = "already_on_ligament" | "domain_match_flagged"

export type PartnerImportRowResult = {
  email: string
  outcome: "added" | "duplicate" | "invalid" | "error" | "self"
  reason?: string
  /** "removed": a former vendor the agency removed, who comes back only by accepting a new invitation. */
  flag?: PartnerImportFlag | "removed"
  /** Set with "removed" for the single Add form, which then sends that invitation. */
  removedRow?: { id: string; vendor_org_id: string | null; accepted_at: string | null }
}

type PartnershipNotesShape = {
  notes?: string
  notes_log?: { text: string; timestamp: string }[]
  blacklisted?: boolean
  imported_meta?: {
    source: PartnerImportSource
    imported_at: string
    discipline?: string
    type?: string
  }
  matched_profile_id?: string
  pool_flag?: PartnerImportFlag
}

type ExistingPoolRow = {
  id: string
  vendor_org_id: string | null
  partner_email: string | null
  status: string | null
  accepted_at: string | null
  contact_name: string | null
  company_name: string | null
  phone: string | null
  website: string | null
  partnership_notes: PartnershipNotesShape | null
}

function mergeNotes(
  existing: PartnershipNotesShape | null | undefined,
  row: PartnerImportRow,
  source: PartnerImportSource,
  matchedProfileId: string | null,
  flag: PartnerImportFlag | undefined
): PartnershipNotesShape | null {
  const base: PartnershipNotesShape = { ...(existing || {}) }
  const notes = (row.notes || "").trim()
  const discipline = (row.discipline || "").trim()
  const type = (row.type || "").trim()

  if (notes) {
    base.notes = notes
    base.notes_log = [...(base.notes_log || []), { text: notes, timestamp: new Date().toISOString() }]
  }
  if (discipline || type) {
    base.imported_meta = {
      source,
      imported_at: new Date().toISOString(),
      ...(discipline ? { discipline } : {}),
      ...(type ? { type } : {}),
    }
  }
  if (matchedProfileId) base.matched_profile_id = matchedProfileId
  if (flag) base.pool_flag = flag

  return Object.keys(base).length > 0 ? base : null
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/**
 * Validates and normalizes a raw row server-side - the client's own validation (row cap,
 * email format, field trimming) is a convenience, never a trust boundary. Rows failing
 * basic shape here are marked "invalid" and never reach the DB.
 */
function normalizeRow(raw: unknown): { row: PartnerImportRow | null; email: string; reason?: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const email = String(r.email || "").trim().toLowerCase()
  if (!email || !EMAIL_RE.test(email)) {
    return { row: null, email: email || "(missing)", reason: "Invalid or missing email" }
  }
  const str = (v: unknown): string | null => {
    const s = typeof v === "string" ? v.trim() : ""
    return s || null
  }
  return {
    row: {
      email,
      contactName: str(r.contactName),
      companyName: str(r.companyName),
      phone: str(r.phone),
      website: str(r.website),
      notes: str(r.notes),
      discipline: str(r.discipline),
      type: str(r.type),
    },
    email,
  }
}

/**
 * Batch-imports contacts into an agency's pool as ghost partnerships rows (or enriches/
 * links an existing Discovered ghost row to a matched profile) - never as an active
 * partnership, regardless of whether the contact has a Ligament account (see CONSENT RULE
 * above). Pass `dryRun: true` to classify every row (flags, dedup, self/domain-guard)
 * without writing anything - used by the spreadsheet review step so the UI can show
 * accurate badges before the agency commits to an import.
 *
 * Lookups (existing pool, matched profiles) run once for the whole request rather than
 * per-chunk - existing-pool matching is done case-insensitively in JS against the agency's
 * own rows rather than a DB `ilike`/`in` filter, since historical partner_email casing isn't
 * guaranteed and building one query per email would be exactly the "per-row request"
 * anti-pattern this is meant to avoid. Only the actual inserts/updates are chunked (~200
 * rows), falling back to per-row writes within a chunk if the batch write itself fails, so a
 * single bad row's error can be attributed instead of failing the whole chunk.
 *
 * Both ids must come from the caller's authenticated session - never accept either from the
 * request payload. 079 split what used to be one argument; see the parameter docs.
 */
/** The typed details the stored row has no value for. A value already there is never replaced. */
function blankFields(existing: ExistingPoolRow, row: PartnerImportRow): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  if (!existing.contact_name && row.contactName) patch.contact_name = row.contactName
  if (!existing.company_name && row.companyName) patch.company_name = row.companyName
  if (!existing.phone && row.phone) patch.phone = row.phone
  if (!existing.website && row.website) patch.website = row.website
  return patch
}

export async function importPartnerRows(
  service: SupabaseClient,
  /**
   * 079: the ORGANISATION whose pool these rows join. This is the argument whose MEANING
   * the rename changes, and changing it here is what makes both calling routes correct at
   * once (app/api/agency/pool/add-partner and .../import-spreadsheet). It scopes every
   * partnership read and write below on lead_org_id, on a SERVICE-ROLE client that bypasses
   * RLS entirely - so this value is the whole permission, not a filter on top of one.
   */
  agencyOrgId: OrgId,
  /**
   * 079: the person making the request. Used only where a PERSON is the right answer - the
   * self-account guard, and the profiles lookup behind the same-domain guard. Before 079
   * one argument served both and the split was invisible.
   */
  callerUserId: string,
  rawRows: unknown[],
  source: PartnerImportSource,
  maxRows = 2000,
  options?: { dryRun?: boolean; agencyAuthEmail?: string | null }
): Promise<PartnerImportRowResult[]> {
  const dryRun = options?.dryRun === true
  const results: PartnerImportRowResult[] = []
  const capped = rawRows.slice(0, maxRows)

  const normalized = capped.map((raw) => normalizeRow(raw))
  for (const n of normalized) {
    if (!n.row) results.push({ email: n.email, outcome: "invalid", reason: n.reason })
  }

  // Dedup within the request itself (same email twice keeps the first).
  const seen = new Set<string>()
  const validRows: PartnerImportRow[] = []
  for (const n of normalized) {
    if (!n.row) continue
    if (seen.has(n.row.email)) {
      results.push({ email: n.row.email, outcome: "duplicate", reason: "Duplicate email in this request" })
      continue
    }
    seen.add(n.row.email)
    validRows.push(n.row)
  }

  if (validRows.length === 0) return results

  const agencyOwnDomains = await resolveAgencyOwnDomains(service, callerUserId, options?.agencyAuthEmail)

  const { data: existingPoolRows, error: poolErr } = await service
    .from("partnerships")
    .select("id, vendor_org_id, partner_email, status, accepted_at, contact_name, company_name, phone, website, partnership_notes")
    .eq("lead_org_id", agencyOrgId)
  if (poolErr) {
    for (const r of validRows) results.push({ email: r.email, outcome: "error", reason: "Failed to check existing pool" })
    return results
  }
  // 105: notes live in partnership_private_notes; the column selected above is the legacy copy,
  // used only for a row with no table entry. Scoped to agencyOrgId (service role: the scope IS
  // the permission). A real read error fails the whole request rather than merging into a stale copy.
  let privateRead
  try {
    privateRead = await readPrivateNotes(service, [agencyOrgId], ((existingPoolRows || []) as ExistingPoolRow[]).map((r) => r.id))
  } catch {
    for (const r of validRows) results.push({ email: r.email, outcome: "error", reason: "Failed to check existing notes" })
    return results
  }
  const existingByEmail = new Map<string, ExistingPoolRow>()
  const existingByPartnerId = new Map<string, ExistingPoolRow>()
  for (const base of (existingPoolRows || []) as ExistingPoolRow[]) {
    const row: ExistingPoolRow = {
      ...base,
      partnership_notes: resolveNotes(base.partnership_notes, privateRead, base.id) as PartnershipNotesShape | null,
    }
    const e = String(row.partner_email || "").toLowerCase()
    // A removed row never hides a current one with the same address.
    if (e && (row.status !== "removed" || !existingByEmail.has(e))) existingByEmail.set(e, row)
    if (row.vendor_org_id) existingByPartnerId.set(row.vendor_org_id, row)
  }

  const allEmails = validRows.map((r) => r.email)
  const profileByEmail = new Map<string, string>()
  for (const emailChunk of chunk(allEmails, CHUNK_SIZE)) {
    const { data: matchedProfiles, error: profErr } = await service.from("profiles").select("id, email").in("email", emailChunk)
    if (profErr) {
      for (const e of emailChunk) results.push({ email: e, outcome: "error", reason: "Failed to look up profiles" })
      continue
    }
    for (const p of matchedProfiles || []) {
      const e = String((p as { email?: string | null }).email || "").toLowerCase()
      if (e) profileByEmail.set(e, (p as { id: string }).id)
    }
  }

  // existingByPartnerId is keyed by partnerships.vendor_org_id, an ORGANIZATION id (079), but
  // profileByEmail yields PROFILE ids. They are the same value only for the sixteen accounts whose
  // organization was backfilled with their founder's user id, so looking one up with the other
  // matched those sixteen and silently missed every account created since, which then fell
  // through to the partner_email lookup. Resolve each matched profile's organization (one round
  // trip) and look THAT up. This is not redundant with the email lookup: a row claimed by this
  // organization can carry a different partner_email, and only the organization finds it. A
  // profile with no organization is simply absent from the map, and never falls back to its id.
  const orgByProfileId = await resolveOrgIdsForUsers(Array.from(profileByEmail.values()), service)

  const toInsert: Record<string, unknown>[] = []
  const insertEmailOrder: string[] = []
  const insertFlagByEmail = new Map<string, PartnerImportFlag | undefined>()
  // 105: the notes of each new row, written to partnership_private_notes once the row has an id.
  const notesByEmail = new Map<string, PartnershipNotesShape>()

  for (const row of validRows) {
    if (results.some((r) => r.email === row.email)) continue // profile-lookup error already recorded

    const matchedProfileId = profileByEmail.get(row.email) || null
    const guard = evaluateImportGuard({ callerUserId, agencyOwnDomains, matchedProfileId, contactEmail: row.email })

    if (guard === "self_account") {
      results.push({ email: row.email, outcome: "self", reason: "This is your own account" })
      continue
    }

    const flag: PartnerImportFlag | undefined =
      guard === "same_domain_flag" ? "domain_match_flagged" : matchedProfileId ? "already_on_ligament" : undefined

    const matchedOrgId = matchedProfileId ? orgByProfileId.get(matchedProfileId) ?? null : null
    const byOrg = matchedOrgId ? existingByPartnerId.get(matchedOrgId) : undefined
    const byEmail = existingByEmail.get(row.email)
    // Nor does a removed row for their organization hide a current one with the address.
    const existing = byOrg && !(byOrg.status === "removed" && byEmail && byEmail.status !== "removed") ? byOrg : byEmail

    if (existing) {
      if (existing.status === "active") {
        results.push({ email: row.email, outcome: "duplicate", reason: "Already in your pool" })
        continue
      }

      // A removed contact is put back. A former vendor is not: the spreadsheet import skips them and says
      // why, and the single Add form (source "manual") invites them again.
      const restoring = canRestoreRemovedContact(existing, Boolean(matchedProfileId))
      if (existing.status === "removed" && !restoring) {
        // What was typed into the single form is kept: blank fields are filled and the note is added.
        if (source === "manual" && !dryRun) {
          const details = blankFields(existing, row)
          if (Object.keys(details).length > 0) {
            const { error } = await service.from("partnerships").update(details).eq("id", existing.id)
            if (error) {
              results.push({ email: row.email, outcome: "error", reason: "Failed to update existing contact" })
              continue
            }
          }
          const notes = mergeNotes(existing.partnership_notes, row, source, matchedProfileId, flag)
          const { error: noteErr } = notes
            ? await writePrivateNotes(service, [{ partnershipId: existing.id, leadOrgId: agencyOrgId, notes }])
            : { error: null }
          if (noteErr) {
            results.push({ email: row.email, outcome: "error", reason: "The notes could not be saved, so no invitation was sent" })
            continue
          }
        }
        results.push({
          email: row.email,
          outcome: "duplicate",
          reason: REMOVED_VENDOR_NOT_RESTORED,
          flag: "removed",
          ...(source === "manual"
            ? { removedRow: { id: existing.id, vendor_org_id: existing.vendor_org_id, accepted_at: existing.accepted_at } }
            : {}),
        })
        continue
      }

      // Existing Discovered/pending ghost row - enrich and link. The one status change made here is
      // a removed contact going back to pending; vendor_org_id and profile_status never change.
      // Activation only happens via invite -> accept.
      if (dryRun) {
        results.push({ email: row.email, outcome: "added", flag })
        continue
      }
      const mergedNotes = mergeNotes(existing.partnership_notes, row, source, matchedProfileId, flag)
      const patch: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
        ...blankFields(existing, row),
      }
      if (restoring) patch.status = "pending"

      const { error } = await service.from("partnerships").update(patch).eq("id", existing.id)
      const { error: noteErr } = error || !mergedNotes
        ? { error: null }
        : await writePrivateNotes(service, [{ partnershipId: existing.id, leadOrgId: agencyOrgId, notes: mergedNotes }])
      results.push(
        error
          ? { email: row.email, outcome: "error", reason: "Failed to update existing contact" }
          : noteErr
            ? { email: row.email, outcome: "error", reason: "Contact updated but its notes could not be saved" }
            : { email: row.email, outcome: "added", flag }
      )
      continue
    }

    if (dryRun) {
      results.push({ email: row.email, outcome: "added", flag })
      continue
    }

    const notes = mergeNotes(null, row, source, matchedProfileId, flag)
    toInsert.push({
      lead_org_id: agencyOrgId,
      vendor_org_id: null,
      partner_email: row.email,
      status: "pending",
      profile_status: "unclaimed",
      contact_name: row.contactName,
      company_name: row.companyName,
      phone: row.phone,
      website: row.website,
    })
    if (notes) notesByEmail.set(row.email, notes)
    insertEmailOrder.push(row.email)
    insertFlagByEmail.set(row.email, flag)
  }

  // Writes the private notes for rows that were just inserted. A row whose notes fail to save is
  // reported as an error rather than "added", so the caller does not believe its notes landed.
  const saveInsertedNotes = async (inserted: { id: string; partner_email: string }[]) => {
    const writes: PrivateNotesWrite[] = []
    for (const r of inserted) {
      const notes = notesByEmail.get(String(r.partner_email))
      if (notes) writes.push({ partnershipId: r.id, leadOrgId: agencyOrgId, notes })
    }
    return writes.length > 0 ? (await writePrivateNotes(service, writes)).error : null
  }

  for (const insertChunk of chunk(toInsert, CHUNK_SIZE)) {
    const { data: insertedRows, error: insertErr } = await service
      .from("partnerships")
      .insert(insertChunk)
      .select("id, partner_email")
    if (!insertErr) {
      const noteErr = await saveInsertedNotes((insertedRows || []) as { id: string; partner_email: string }[])
      for (const record of insertChunk) {
        const email = String((record as { partner_email: string }).partner_email)
        results.push(
          noteErr && notesByEmail.has(email)
            ? { email, outcome: "error", reason: "Contact added but its notes could not be saved" }
            : { email, outcome: "added", flag: insertFlagByEmail.get(email) }
        )
      }
      continue
    }
    // Batch insert failed - fall back to one-at-a-time within this chunk only, so we can
    // report exactly which row(s) failed and why instead of failing the whole chunk.
    for (const record of insertChunk) {
      const { data: one, error } = await service.from("partnerships").insert(record).select("id, partner_email").single()
      const email = String((record as { partner_email: string }).partner_email)
      const noteErr = !error && one ? await saveInsertedNotes([one as { id: string; partner_email: string }]) : null
      results.push(
        error
          ? { email, outcome: "error", reason: error.message }
          : noteErr && notesByEmail.has(email)
            ? { email, outcome: "error", reason: "Contact added but its notes could not be saved" }
            : { email, outcome: "added", flag: insertFlagByEmail.get(email) }
      )
    }
  }

  return results
}
