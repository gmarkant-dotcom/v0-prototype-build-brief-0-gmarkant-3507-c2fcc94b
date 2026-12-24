import { resolveCallerOrgIds, callerOwnsOrg } from "@/lib/entitlements"
import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { readOwnProfile } from "@/lib/own-profile"

export const dynamic = "force-dynamic"

const noStore = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
} as const

/** Old versions kept the rate card at the end of the bio. Read until migration 131 has moved it, never written again: the bio is public. */
const RATE_INFO_BIO_MARKER = "\n\n__LIGAMENT_PARTNER_RATE_V1__\n"

/** JSONB root: map of partnership_id → rate fields. */
const BY_PARTNERSHIP_KEY = "by_partnership_id" as const

type RateRow = { bio: string | null; location: string | null; website: string | null; rate_info: unknown }

type PartnerRateInfoPayload = {
  hourly_rate: string
  project_minimum: string
  payment_terms: string
  payment_terms_custom: string
  notes: string
}

const defaultRateInfo = (): PartnerRateInfoPayload => ({
  hourly_rate: "",
  project_minimum: "",
  payment_terms: "net_30",
  payment_terms_custom: "",
  notes: "",
})

function mergeRateInfo(base: PartnerRateInfoPayload, patch: Partial<PartnerRateInfoPayload>): PartnerRateInfoPayload {
  return {
    hourly_rate: patch.hourly_rate !== undefined ? String(patch.hourly_rate) : base.hourly_rate,
    project_minimum: patch.project_minimum !== undefined ? String(patch.project_minimum) : base.project_minimum,
    payment_terms: patch.payment_terms !== undefined ? String(patch.payment_terms) : base.payment_terms,
    payment_terms_custom:
      patch.payment_terms_custom !== undefined ? String(patch.payment_terms_custom) : base.payment_terms_custom,
    notes: patch.notes !== undefined ? String(patch.notes) : base.notes,
  }
}

function extractMapAndLegacy(raw: unknown): {
  map: Record<string, PartnerRateInfoPayload>
  legacy: PartnerRateInfoPayload | null
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { map: {}, legacy: null }
  const o = raw as Record<string, unknown>
  const by = o[BY_PARTNERSHIP_KEY]
  if (by && typeof by === "object" && !Array.isArray(by)) {
    const map: Record<string, PartnerRateInfoPayload> = {}
    for (const [k, v] of Object.entries(by as Record<string, unknown>)) {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        map[k] = mergeRateInfo(defaultRateInfo(), v as Partial<PartnerRateInfoPayload>)
      }
    }
    return { map, legacy: null }
  }
  if (
    "hourly_rate" in o ||
    "project_minimum" in o ||
    "payment_terms" in o ||
    "payment_terms_custom" in o ||
    "notes" in o
  ) {
    return { map: {}, legacy: mergeRateInfo(defaultRateInfo(), o as Partial<PartnerRateInfoPayload>) }
  }
  return { map: {}, legacy: null }
}

function rateForPartnership(
  partnershipId: string | null,
  map: Record<string, PartnerRateInfoPayload>,
  legacy: PartnerRateInfoPayload | null
): PartnerRateInfoPayload {
  if (partnershipId && map[partnershipId]) return map[partnershipId]
  if (partnershipId && legacy) return legacy
  if (!partnershipId && legacy) return legacy
  return defaultRateInfo()
}

function parseRateInfoFromBio(rawBio: string | null): {
  cleanBio: string
  map: Record<string, PartnerRateInfoPayload>
  legacy: PartnerRateInfoPayload | null
} {
  if (!rawBio) return { cleanBio: "", map: {}, legacy: null }
  const idx = rawBio.indexOf(RATE_INFO_BIO_MARKER)
  if (idx === -1) return { cleanBio: rawBio.trim(), map: {}, legacy: null }
  const cleanBio = rawBio.slice(0, idx).trimEnd()
  const jsonPart = rawBio.slice(idx + RATE_INFO_BIO_MARKER.length).trim()
  try {
    const parsed = JSON.parse(jsonPart) as unknown
    const { map, legacy } = extractMapAndLegacy(parsed)
    if (Object.keys(map).length === 0 && legacy) {
      return { cleanBio, map: {}, legacy }
    }
    if (Object.keys(map).length > 0) {
      return { cleanBio, map, legacy }
    }
    const flat = mergeRateInfo(defaultRateInfo(), (parsed as Partial<PartnerRateInfoPayload>) || {})
    return { cleanBio, map: {}, legacy: flat }
  } catch {
    return { cleanBio: rawBio.trim(), map: {}, legacy: null }
  }
}

async function assertPartnerOwnsPartnership(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  partnershipId: string
): Promise<boolean> {
  const { data, error } = await supabase
    .from("partnerships")
    .select("id, vendor_org_id, status")
    .eq("id", partnershipId)
    .maybeSingle()
  if (error || !data) return false
  // 079: partnerships.vendor_org_id is an ORGANIZATION id. This is an authorization check,
  // so it resolves the caller's own memberships and nothing else. An empty set returns
  // false, which is the direction an ownership assertion should fail.
  const callerOrgIds = await resolveCallerOrgIds(userId, supabase)
  if (!callerOwnsOrg(callerOrgIds, data.vendor_org_id)) return false
  if (String(data.status || "").toLowerCase() !== "active") return false
  return true
}

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore })
    }

    const { data: profile } = await supabase.from("profiles").select("role, active_role").eq("id", user.id).single()
    if (profile?.role !== "partner" && profile?.active_role !== "partner") {
      return NextResponse.json({ error: "Vendors only" }, { status: 403, headers: noStore })
    }

    const partnershipId = request.nextUrl.searchParams.get("partnershipId")
    if (partnershipId) {
      const ok = await assertPartnerOwnsPartnership(supabase, user.id, partnershipId)
      if (!ok) {
        return NextResponse.json({ error: "Invalid or inactive partnership" }, { status: 403, headers: noStore })
      }
    }

    const withRate = await readOwnProfile<RateRow>(supabase, user.id, "bio, location, website, rate_info")

    if (withRate.error || !withRate.data) {
      console.error("[api/partner/rate-info] GET profile failed", withRate.error)
      return NextResponse.json({ error: "Failed to load profile" }, { status: 500, headers: noStore })
    }

    const row = withRate.data

    let map: Record<string, PartnerRateInfoPayload> = {}
    let legacy: PartnerRateInfoPayload | null = null

    if (row.rate_info != null) {
      const parsed = extractMapAndLegacy(row.rate_info)
      map = parsed.map
      legacy = parsed.legacy
    }

    const b = parseRateInfoFromBio(row.bio)
    if (Object.keys(b.map).length > 0) map = { ...map, ...b.map }
    legacy = legacy ?? b.legacy

    const rateInfo = rateForPartnership(partnershipId, map, legacy)

    return NextResponse.json(
      {
        bio: b.cleanBio,
        location: row.location ?? "",
        website: row.website ?? "",
        rate_info: rateInfo,
        partnership_id: partnershipId,
      },
      { headers: noStore }
    )
  } catch (e) {
    console.error("[api/partner/rate-info] GET unexpected", e)
    return NextResponse.json({ error: "Internal error" }, { status: 500, headers: noStore })
  }
}

export async function POST(req: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStore })
    }

    const { data: profile } = await supabase.from("profiles").select("role, active_role").eq("id", user.id).single()
    if (profile?.role !== "partner" && profile?.active_role !== "partner") {
      return NextResponse.json({ error: "Vendors only" }, { status: 403, headers: noStore })
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400, headers: noStore })
    }

    const partnershipIdRaw = body.partnership_id
    const partnershipId = typeof partnershipIdRaw === "string" ? partnershipIdRaw.trim() : ""
    if (!partnershipId) {
      return NextResponse.json({ error: "partnership_id is required" }, { status: 400, headers: noStore })
    }

    const ok = await assertPartnerOwnsPartnership(supabase, user.id, partnershipId)
    if (!ok) {
      return NextResponse.json({ error: "Invalid or inactive partnership" }, { status: 403, headers: noStore })
    }

    const bioIn = body.bio !== undefined ? String(body.bio) : undefined
    const locationIn = body.location !== undefined ? String(body.location) : undefined
    const websiteIn = body.website !== undefined ? String(body.website) : undefined
    const ratePatch =
      body.rate_info && typeof body.rate_info === "object" && !Array.isArray(body.rate_info)
        ? (body.rate_info as Partial<PartnerRateInfoPayload>)
        : ({} as Partial<PartnerRateInfoPayload>)

    const load = await readOwnProfile<RateRow>(supabase, user.id, "bio, location, website, rate_info")

    if (load.error || !load.data) {
      console.error("[api/partner/rate-info] POST load failed", load.error)
      return NextResponse.json({ error: "Failed to load profile" }, { status: 500, headers: noStore })
    }

    const row = load.data
    const { map, legacy } = row.rate_info != null ? extractMapAndLegacy(row.rate_info) : parseRateInfoFromBio(row.bio)

    const existingForPartnership = map[partnershipId] ?? (legacy ? { ...legacy } : defaultRateInfo())
    const nextForPartnership = mergeRateInfo(existingForPartnership, ratePatch)
    map[partnershipId] = nextForPartnership

    const storedRoot: Record<string, unknown> = { [BY_PARTNERSHIP_KEY]: map }

    const { error: upErr } = await supabase
      .from("profiles")
      .update({
        ...(bioIn !== undefined ? { bio: bioIn || null } : {}),
        ...(locationIn !== undefined ? { location: locationIn || null } : {}),
        ...(websiteIn !== undefined ? { website: websiteIn || null } : {}),
        rate_info: storedRoot,
        updated_at: new Date().toISOString(),
      })
      .eq("id", user.id)
    if (upErr) {
      console.error("[api/partner/rate-info] POST update failed", upErr)
      return NextResponse.json({ error: "Failed to save" }, { status: 500, headers: noStore })
    }

    return NextResponse.json({ success: true }, { headers: noStore })
  } catch (e) {
    console.error("[api/partner/rate-info] POST unexpected", e)
    return NextResponse.json({ error: "Internal error" }, { status: 500, headers: noStore })
  }
}
