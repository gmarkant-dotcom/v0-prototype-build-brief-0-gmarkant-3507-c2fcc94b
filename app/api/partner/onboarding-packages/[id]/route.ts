import { resolveCallerOrgIds, callerOwnsOrg } from "@/lib/entitlements"
import { type NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { DB_REFUSAL_FORBIDDEN, dbRefusalResponse } from "@/lib/server/db-refusal"

export const dynamic = "force-dynamic"

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: packageId } = await params
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const { data: profile } = await supabase.from("profiles").select("role, active_role").eq("id", user.id).single()
    if (profile?.role !== "partner" && profile?.active_role !== "partner") {
      return NextResponse.json({ error: "Vendor only" }, { status: 403 })
    }

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const body = await request.json()
    if (body.action !== "mark_reviewed") {
      return NextResponse.json({ error: "Unsupported action" }, { status: 400 })
    }

    const { data: existing } = await supabase
      .from("onboarding_packages")
      .select("id, partnership_id")
      .eq("id", packageId)
      .single()

    if (!existing) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const { data: ship } = await supabase
      .from("partnerships")
      .select("vendor_org_id")
      .eq("id", existing.partnership_id)
      .single()

    if (!ship || !callerOwnsOrg(callerOrgIds, ship.vendor_org_id)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const now = new Date().toISOString()
    const { data: row, error } = await supabase
      .from("onboarding_packages")
      .update({
        status: "reviewed",
        partner_reviewed_at: now,
        updated_at: now,
      })
      .eq("id", packageId)
      .select()
      .single()

    if (error) {
      console.error("[partner/onboarding-packages] PATCH", error)
      // `existing` was readable above, so no row back from .single() (PGRST116) is row level
      // security filtering the UPDATE: a refusal, not a server fault.
      if (error.code === "PGRST116") {
        return NextResponse.json({ error: DB_REFUSAL_FORBIDDEN }, { status: 403 })
      }
      return dbRefusalResponse(error) ?? NextResponse.json({ error: "Update failed" }, { status: 500 })
    }

    return NextResponse.json({ package: row })
  } catch (e) {
    console.error("[partner/onboarding-packages] PATCH", e)
    return dbRefusalResponse(e) ?? NextResponse.json({ error: "Failed" }, { status: 500 })
  }
}
