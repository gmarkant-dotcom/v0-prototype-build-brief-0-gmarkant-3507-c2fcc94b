/**
 * Vendor expertise (migration 125): the data half, browser client only. Every read and write goes
 * through the caller's own session, so the database policies are the authority: the acting
 * organization when it is a paid lead agency reads and adds, its owners and admins rename, merge and
 * delete, vendors and anon get nothing. Nothing here takes an organization id from anywhere but
 * resolveActingOrgId(), and nothing here is ever sent to a vendor page.
 *
 * BEFORE 125 IS APPLIED the two tables do not exist. Every read below reports `available: false`
 * for that (42P01 / PGRST205) and the UI renders nothing: no row, no picker, no error.
 */
import { resolveActingOrgId } from "@/lib/acting-org"
import { loadOrgRole } from "@/lib/capabilities"
import { cleanExpertiseLabel, normalizeExpertiseLabel, type ExpertiseTag } from "@/lib/vendor-expertise"

// The browser client's type, without importing a server module into a client bundle.
type BrowserClient = ReturnType<typeof import("@/lib/supabase/client").createClient>

export type VendorExpertiseState = {
  available: boolean
  orgId: string | null
  isAdmin: boolean
  tags: ExpertiseTag[]
  /** partnership id -> tag ids, deduplicated. */
  byPartnership: Record<string, string[]>
}

export const VENDOR_EXPERTISE_UNAVAILABLE: VendorExpertiseState = {
  available: false,
  orgId: null,
  isAdmin: false,
  tags: [],
  byPartnership: {},
}

/** 125 not applied (table or function missing). Hidden, never an error. */
export function isExpertiseMissing(error: { code?: string | null } | null | undefined): boolean {
  const code = error?.code ?? ""
  return code === "42P01" || code === "PGRST205" || code === "PGRST202" || code === "42883"
}

type TagRow = { id: string; label: string; normalized_label: string | null }

function toTag(row: TagRow): ExpertiseTag {
  return { id: row.id, label: row.label, normalizedLabel: row.normalized_label || normalizeExpertiseLabel(row.label) }
}

const PAGE_SIZE = 1000

/**
 * Every row of a query, read in pages: the database API returns at most 1000 rows per request and says
 * nothing when it cuts a list short, and a cut list would leave vendors out of the filter. Any failed
 * page fails the whole read. Same rule as lib/server/read-status-updates.ts.
 */
async function readAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { code: string; message: string } | null; count: number | null }>
): Promise<{ data: T[]; error: { code: string; message: string } | null }> {
  const rows: T[] = []
  for (;;) {
    const { data, error, count } = await page(rows.length, rows.length + PAGE_SIZE - 1)
    if (error) return { data: [], error }
    const got = (data || []) as T[]
    rows.push(...got)
    // Stop on the count, not on a short page: the server's own cap may be below PAGE_SIZE.
    if (got.length === 0 || (count !== null && rows.length >= count)) return { data: rows, error: null }
  }
}

/** Two reads for the whole pool (the vocabulary and every assignment), never one per vendor. */
export async function loadVendorExpertise(supabase: BrowserClient): Promise<VendorExpertiseState> {
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return VENDOR_EXPERTISE_UNAVAILABLE
  const acting = await resolveActingOrgId(user.id, supabase)
  const orgId = acting.orgId
  if (!orgId) return VENDOR_EXPERTISE_UNAVAILABLE

  const [tagsRes, assignRes, role] = await Promise.all([
    readAllRows<TagRow>((from, to) =>
      supabase
        .from("vendor_expertise_tags")
        .select("id, label, normalized_label", { count: "exact" })
        .eq("lead_org_id", orgId)
        .order("id")
        .range(from, to)
    ),
    readAllRows<{ partnership_id: string; tag_id: string }>((from, to) =>
      supabase
        .from("vendor_expertise_assignments")
        .select("partnership_id, tag_id", { count: "exact" })
        .eq("lead_org_id", orgId)
        .order("partnership_id")
        .order("tag_id")
        .range(from, to)
    ),
    loadOrgRole(user.id, orgId, supabase),
  ])
  if (tagsRes.error || assignRes.error) {
    const err = tagsRes.error ?? assignRes.error
    if (!isExpertiseMissing(err)) {
      console.error("[vendor-expertise] load failed", { code: err?.code, message: err?.message })
    }
    return VENDOR_EXPERTISE_UNAVAILABLE
  }

  // Deduplicate by id at the data level, per the house rule.
  const tags = (() => {
    const seen = new Set<string>()
    const out: ExpertiseTag[] = []
    for (const row of tagsRes.data) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      out.push(toTag(row))
    }
    return out.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }))
  })()
  const known = new Set(tags.map((t) => t.id))
  const byPartnership: Record<string, string[]> = {}
  for (const row of assignRes.data) {
    if (!known.has(row.tag_id)) continue
    const list = (byPartnership[row.partnership_id] ||= [])
    if (!list.includes(row.tag_id)) list.push(row.tag_id)
  }

  return { available: true, orgId, isAdmin: role === "owner" || role === "admin", tags, byPartnership }
}

/**
 * The one pool row the acting organization has with this vendor, or null. The vendor profile needs it
 * because its route holds the vendor's organization id, and the partnership id its API returns is
 * matched against EVERY organization the caller belongs to, so it may be another one's row. `orgId`
 * must be the `orgId` of a loaded VendorExpertiseState. At most one row matches (084's unique index).
 */
export async function findLedPartnershipId(supabase: BrowserClient, orgId: string, vendorOrgId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("partnerships")
    .select("id")
    .eq("lead_org_id", orgId)
    .eq("vendor_org_id", vendorOrgId)
    .maybeSingle()
  if (error) {
    console.error("[vendor-expertise] partnership lookup failed", { code: error.code, message: error.message })
    return null
  }
  return (data as { id: string } | null)?.id ?? null
}

export type ExpertiseSelection = {
  /** Existing vocabulary tags, by id. */
  tagIds: string[]
  /** Labels typed for the first time; created on save. */
  newLabels: string[]
}

export const EMPTY_EXPERTISE_SELECTION: ExpertiseSelection = { tagIds: [], newLabels: [] }

function duplicateMessage(label: string) {
  return `"${label}" is already in your expertise list.`
}

/**
 * Creates a tag in the acting organization. A 23505 means someone else created the same normalized
 * label first; that existing tag is returned rather than failing the save.
 */
export async function createExpertiseTag(
  supabase: BrowserClient,
  orgId: string,
  rawLabel: string
): Promise<{ tag: ExpertiseTag } | { error: string }> {
  const label = cleanExpertiseLabel(rawLabel)
  const { data, error } = await supabase
    .from("vendor_expertise_tags")
    .insert({ lead_org_id: orgId, label })
    .select("id, label, normalized_label")
    .single()
  if (!error && data) return { tag: toTag(data as TagRow) }
  if (error?.code === "23505") {
    const { data: existing } = await supabase
      .from("vendor_expertise_tags")
      .select("id, label, normalized_label")
      .eq("lead_org_id", orgId)
      .eq("normalized_label", normalizeExpertiseLabel(label))
      .maybeSingle()
    if (existing) return { tag: toTag(existing as TagRow) }
    return { error: duplicateMessage(label) }
  }
  if (error?.code === "23514") return { error: "Expertise needs a letter or number and at most 60 characters." }
  console.error("[vendor-expertise] create failed", { code: error?.code, message: error?.message })
  return { error: "That expertise could not be saved. Try again." }
}

/**
 * Makes one pool row carry exactly the selection: new labels are created first, then the
 * difference against `currentTagIds` is inserted and deleted. Returns the final tag ids.
 */
export async function saveVendorExpertise(
  supabase: BrowserClient,
  orgId: string,
  partnershipId: string,
  selection: ExpertiseSelection,
  currentTagIds: string[]
): Promise<{ tagIds: string[] } | { error: string }> {
  const wanted = new Set(selection.tagIds)
  for (const label of selection.newLabels) {
    const res = await createExpertiseTag(supabase, orgId, label)
    if ("error" in res) return res
    wanted.add(res.tag.id)
  }
  const toAdd = [...wanted].filter((id) => !currentTagIds.includes(id))
  const toRemove = currentTagIds.filter((id) => !wanted.has(id))

  if (toAdd.length > 0) {
    // A tag the vendor already carries is skipped, not an error: Add vendor on an email already in the
    // pool updates that row, and a plain insert would refuse the whole batch for the one duplicate.
    const { error } = await supabase.from("vendor_expertise_assignments").upsert(
      toAdd.map((tagId) => ({ partnership_id: partnershipId, tag_id: tagId, lead_org_id: orgId })),
      { onConflict: "partnership_id,tag_id", ignoreDuplicates: true }
    )
    if (error) {
      console.error("[vendor-expertise] assign failed", { code: error.code, message: error.message })
      return { error: "The expertise could not be saved for this vendor. Try again." }
    }
  }
  if (toRemove.length > 0) {
    const { error } = await supabase
      .from("vendor_expertise_assignments")
      .delete()
      .eq("partnership_id", partnershipId)
      .in("tag_id", toRemove)
    if (error) {
      console.error("[vendor-expertise] unassign failed", { code: error.code, message: error.message })
      return { error: "The expertise could not be removed from this vendor. Try again." }
    }
  }
  return { tagIds: [...wanted] }
}

/** Admins only (R3). A non-admin's update matches no row; that is reported, not swallowed. */
export async function renameExpertiseTag(
  supabase: BrowserClient,
  tagId: string,
  rawLabel: string
): Promise<{ ok: true } | { error: string }> {
  const label = cleanExpertiseLabel(rawLabel)
  const { data, error } = await supabase.from("vendor_expertise_tags").update({ label }).eq("id", tagId).select("id")
  if (error?.code === "23505") return { error: duplicateMessage(label) + " Merge the two instead." }
  if (error?.code === "23514") return { error: "Expertise needs a letter or number and at most 60 characters." }
  if (error) {
    console.error("[vendor-expertise] rename failed", { code: error.code, message: error.message })
    return { error: "That rename did not go through. Try again." }
  }
  if (!data || data.length === 0) return { error: "Only an organization owner or admin can rename expertise." }
  return { ok: true }
}

/**
 * Admins only (R3), and only a tag no vendor carries: the database refuses one in use (23503), so a
 * delete never takes a tag off a vendor. A non-admin's delete matches no row; that is reported.
 */
export async function deleteExpertiseTag(supabase: BrowserClient, tagId: string): Promise<{ ok: true } | { error: string }> {
  const { data, error } = await supabase.from("vendor_expertise_tags").delete().eq("id", tagId).select("id")
  if (error?.code === "23503") {
    return { error: "A vendor still has this expertise. Take it off every vendor first, or merge it into another term." }
  }
  if (error) {
    console.error("[vendor-expertise] delete failed", { code: error.code, message: error.message })
    return { error: "That delete did not go through. Try again." }
  }
  if (!data || data.length === 0) {
    return { error: "Nothing was deleted. Only an organization owner or admin can delete expertise, and it may already be gone." }
  }
  return { ok: true }
}

/** Admins only (R3). Every vendor tagged with the source ends up tagged with the target. */
export async function mergeExpertiseTags(
  supabase: BrowserClient,
  sourceId: string,
  targetId: string
): Promise<{ added: number } | { error: string }> {
  const { data, error } = await supabase.rpc("vendor_expertise_merge", { p_source: sourceId, p_target: targetId })
  if (error) {
    if (error.code === "42501") return { error: "Only an organization owner or admin can merge expertise." }
    console.error("[vendor-expertise] merge failed", { code: error.code, message: error.message })
    return { error: "That merge did not go through. Try again." }
  }
  return { added: typeof data === "number" ? data : 0 }
}
