import { NextResponse, type NextRequest } from "next/server"
import { resolveRequiredProjectClient } from "@/lib/clients-server"
import { requireAgencyRole } from "@/lib/api-auth"
import { checkUsageLimit, usageLimitResponse } from "@/lib/usage-tracking"
import { agencyEntitlementId, hasAgencyEntitlement, resolveCallerOrgIds, resolveCallerWriteOrgId } from "@/lib/entitlements"
import { readOwnProfile } from "@/lib/own-profile"
export const dynamic = "force-dynamic"

/**
 * Duplicates project metadata plus the latest linked brief_interpretations row
 * (the persisted equivalent of "RFP template config" - scope items themselves
 * are never stored per-project, they're AI-derived wizard state rebuilt from
 * this brief each time, see /api/ai/master-brief). Never copies bids,
 * responses, partnerships, assignments, status updates, payments, or delivery
 * reviews - those all live on tables keyed off a completed broadcast, which a
 * duplicate never has.
 */
export async function POST(request: NextRequest) {
  const route = "/api/agency/projects/duplicate"
  try {
    const auth = await requireAgencyRole()
    if (!auth.authorized) return auth.response
    const { user, supabase } = auth

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)
    // 079: a write is attributed to the caller's OWN organization. Never a visibility set.
    const writeOrgId = await resolveCallerWriteOrgId(user.id, supabase)
    if (!writeOrgId) {
      return NextResponse.json({ error: "Your account is not linked to an organization yet" }, { status: 403 })
    }

    const body = await request.json().catch(() => ({}))
    const projectId = typeof body?.project_id === "string" ? body.project_id : ""
    const requestedName = typeof body?.new_name === "string" ? body.new_name.trim() : ""
    if (!projectId) {
      return NextResponse.json({ error: "project_id is required" }, { status: 400 })
    }

    // 079: entitlement moves onto the organization. Read the org's entitlement here rather
    // than this member's profile flag.
    const { data: profile } = await readOwnProfile<{ role: string | null; active_role: string | null; is_admin: boolean | null }>(supabase, user.id, "role, active_role, is_admin")
    // 092: entitlement is read from the ACTING ORGANIZATION's organizations.is_paid, not
    // from this member's profile flag. Fails closed with no fallback.
    if (!(await hasAgencyEntitlement(profile, user.id, supabase))) {
      return NextResponse.json({ error: "Active subscription required" }, { status: 403 })
    }

    // 079: agencyEntitlementId() starts resolving auth.uid() to organizations.id, so a
    // colleague's duplicate counts against the organization's quota.
    const usageCheck = await checkUsageLimit(await agencyEntitlementId(user.id, supabase), supabase, "projects")
    if (!usageCheck.allowed) return usageLimitResponse(usageCheck)

    const { data: sourceProject, error: sourceErr } = await supabase
      .from("projects")
      .select("id, name, client_name, client_id, description, budget_range")
      .eq("id", projectId)
      .in("org_id", callerOrgIds)
      .maybeSingle()
    if (sourceErr) {
      console.error("[api] failure", { route, method: "POST", message: sourceErr.message })
      return NextResponse.json({ error: "Failed to load project" }, { status: 500 })
    }
    if (!sourceProject) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 })
    }

    // A PROJECT REQUIRES A CLIENT PROFILE (ruling 2026-10-08), and a copy is a creation like any
    // other. The client is the one the caller names in the body, else the source's own. The
    // source is NOT trusted as-is any more: every project that predates the ruling is unfiled,
    // and copying "no client" would mint a new unfiled project. The id is verified against the
    // organization the copy is attributed to either way.
    const requestedClientId = (body as Record<string, unknown>)?.client_id
    const requiredClient = await resolveRequiredProjectClient(
      supabase,
      [writeOrgId],
      typeof requestedClientId === "string" && requestedClientId.trim() ? requestedClientId : sourceProject.client_id
    )
    if (!requiredClient.ok) {
      return NextResponse.json(
        { error: requiredClient.error, ...(requiredClient.code ? { code: requiredClient.code } : {}) },
        { status: requiredClient.status }
      )
    }

    const newName = requestedName || `${sourceProject.name} (Copy)`

    const { data: nameCollision } = await supabase
      .from("projects")
      .select("id")
      .in("org_id", callerOrgIds)
      .ilike("name", newName)
      .maybeSingle()
    if (nameCollision) {
      return NextResponse.json({ error: "A project with this name already exists" }, { status: 409 })
    }

    const { data: newProject, error: insertErr } = await supabase
      .from("projects")
      .insert({
        org_id: writeOrgId,
        name: newName,
        status: "draft",
        // Both fields together, from the verified profile, so a duplicate can never be born
        // incoherent or unfiled.
        ...requiredClient.fields,
        description: sourceProject.description,
        budget_range: sourceProject.budget_range,
        start_date: null,
        end_date: null,
      })
      .select("*")
      .single()
    if (insertErr || !newProject) {
      console.error("[api] failure", { route, method: "POST", message: insertErr?.message })
      return NextResponse.json({ error: "Failed to duplicate project" }, { status: 500 })
    }

    const { data: latestBrief } = await supabase
      .from("brief_interpretations")
      .select(
        "brief_text, brief_file_url, brief_title, brief_summary, analyses_requested, timeline_result, budget_result, campaigns_result, directors_result"
      )
      .eq("project_id", projectId)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()

    if (latestBrief) {
      const { error: briefInsertErr } = await supabase.from("brief_interpretations").insert({
        user_id: user.id,
        project_id: newProject.id,
        brief_text: latestBrief.brief_text,
        brief_file_url: latestBrief.brief_file_url,
        brief_title: latestBrief.brief_title,
        brief_summary: latestBrief.brief_summary,
        analyses_requested: latestBrief.analyses_requested,
        timeline_result: latestBrief.timeline_result,
        budget_result: latestBrief.budget_result,
        campaigns_result: latestBrief.campaigns_result,
        directors_result: latestBrief.directors_result,
      })
      if (briefInsertErr) {
        console.error("[api] failed to copy brief_interpretations", {
          route,
          method: "POST",
          message: briefInsertErr.message,
        })
        // Project itself duplicated fine; a missing carried-over brief isn't fatal.
      }
    }

    console.log("[api] success", { route, method: "POST", userId: user.id, sourceProjectId: projectId, newProjectId: newProject.id })
    return NextResponse.json({ project: newProject })
  } catch (error) {
    console.error("[api] failure", {
      route: "/api/agency/projects/duplicate",
      method: "POST",
      code: 500,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: "Failed to duplicate project" }, { status: 500 })
  }
}
