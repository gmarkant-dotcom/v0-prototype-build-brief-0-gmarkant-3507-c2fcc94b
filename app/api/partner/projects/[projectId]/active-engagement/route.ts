import { resolveCallerOrgIds } from "@/lib/entitlements"
import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { ORG_CONTACT_SELECT, resolveOrgContact, logOrgContactGap, type OrgEmbed } from "@/lib/org-contact"
import { readVendorProjects } from "@/lib/server/vendor-projects"

export const dynamic = "force-dynamic"

const ROUTE = "/api/partner/projects/[projectId]/active-engagement"

const noStoreHeaders = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate",
} as const

type InboxSnippet = {
  project_id: string | null
  scope_item_name: string | null
  partnership_id: string | null
}

type AwardedResponseRow = {
  id: string
  proposal_text: string
  budget_proposal: string
  timeline_proposal: string
  inbox_item_id: string
  vendor_org_id: string
  updated_at: string
  partner_rfp_inbox: InboxSnippet | InboxSnippet[] | null
}

type OnboardingDocRow = {
  id: string
  label: string
  url: string
  sort_order: number | null
}

type OnboardingPkgRow = {
  id: string
  kickoff_url: string | null
  kickoff_type: string | null
  created_at: string
  onboarding_package_documents: OnboardingDocRow[] | null
}

function inboxRow(embed: AwardedResponseRow["partner_rfp_inbox"]): InboxSnippet | null {
  if (!embed) return null
  return Array.isArray(embed) ? embed[0] ?? null : embed
}

/**
 * All awarded responses for this project + partnership (one row per scope in UI). The rows handed in
 * are already limited to the caller's own companies by the query, so no company is compared here.
 */
function responsesForAssignment(
  rows: AwardedResponseRow[],
  projectId: string,
  partnershipId: string
): AwardedResponseRow[] {
  const candidates = rows.filter((r) => {
    const inbox = inboxRow(r.partner_rfp_inbox)
    if (!inbox || inbox.project_id !== projectId) return false
    if (inbox.partnership_id && inbox.partnership_id !== partnershipId) return false
    return true
  })
  candidates.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))
  return candidates
}

export async function GET(_req: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    const { projectId } = await params
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStoreHeaders })
    }

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    console.log("[api] partner active-engagement after auth", { route: ROUTE, userId: user.id, projectId })

    const { data: profile, error: profileErr } = await supabase
      .from("profiles")
      .select("role, active_role")
      .eq("id", user.id)
      .single()
    if (profileErr || (profile?.role !== "partner" && profile?.active_role !== "partner")) {
      return NextResponse.json({ error: "Vendor only" }, { status: 403, headers: noStoreHeaders })
    }

    const { data: partnerships, error: pErr } = await supabase
      .from("partnerships")
      .select("id")
      .in("vendor_org_id", callerOrgIds)

    if (pErr) {
      console.error("[api] partner active-engagement partnerships lookup failed", {
        userId: user.id,
        message: pErr.message,
        code: pErr.code,
      })
      return NextResponse.json({ error: "Failed to load partnerships" }, { status: 500, headers: noStoreHeaders })
    }

    const partnershipIds = (partnerships || []).map((p) => p.id as string)

    if (partnershipIds.length === 0) {
      console.log("[api] partner active-engagement no partnerships — found false", { userId: user.id, projectId })
      return NextResponse.json({ found: false, engagements: [] }, { headers: noStoreHeaders })
    }

    const { data: assignmentRows, error: asgErr } = await supabase
      .from("project_assignments")
      .select(
        `
        id,
        project_id,
        partnership_id,
        status,
        awarded_at,
        partnership:partnerships!inner(id, vendor_org_id)
      `
      )
      .eq("project_id", projectId)
      .eq("status", "awarded")
      .in("partnership_id", partnershipIds)
      .order("updated_at", { ascending: false })

    if (asgErr) {
      console.error("[api] partner active-engagement assignments lookup failed", {
        userId: user.id,
        projectId,
        partnershipIds,
        message: asgErr.message,
        code: asgErr.code,
      })
      return NextResponse.json({ error: "Failed to load assignment" }, { status: 500, headers: noStoreHeaders })
    }

    const rows = assignmentRows || []
    if (rows.length === 0) {
      console.log("[api] partner active-engagement no awarded assignment", { userId: user.id, projectId, partnershipIds })
      return NextResponse.json({ found: false, engagements: [] }, { headers: noStoreHeaders })
    }

    // 126: the vendor-safe read. end_date feeds the liveness TAG on the page heading;
    // lib/project-liveness holds the rule and it is applied on the client.
    const { data: projectRows, error: projectErr } = await readVendorProjects(supabase, callerOrgIds, [projectId])
    const project = projectRows[0] ?? null

    if (projectErr) {
      console.error("[api] partner active-engagement project query error", {
        userId: user.id,
        projectId,
        message: projectErr.message,
        code: projectErr.code,
      })
      return NextResponse.json({ error: "Failed to load project" }, { status: 500, headers: noStoreHeaders })
    }

    if (!project) {
      console.log("[api] partner active-engagement project not found (not awarded to this vendor, or missing row)", {
        userId: user.id,
        projectId,
      })
      return NextResponse.json({ error: "Project not found" }, { status: 404, headers: noStoreHeaders })
    }

    const projectName = (project.name || "").trim() || "Untitled project"
    const agencyId = project.org_id

    // PHASE 3, and the worst of the six. `agencyId` is projects.org_id, an ORGANIZATION id,
    // and this looked it up in `profiles` - correct only while an organization's id equals
    // its founder's user id. Worse than the sibling surfaces because of `.single()`: for an
    // agency created after 079 this does not blank a name, it raises PGRST116 on zero rows.
    // The error was logged and execution continued, so the delivery view rendered with the
    // whole leadAgency block null and no visible failure - a vendor mid-engagement with no
    // idea who they are working for.
    //
    // Read from `organizations` through the shared two-hop fragment, like every other vendor
    // surface. maybeSingle() rather than single(): a missing organization is a real state
    // (no partnership, so no counterparty read) and the response already models leadAgency
    // as nullable, so it needs a null and not an exception.
    const { data: leadAgencyOrg, error: agencyErr } = await supabase
      .from("organizations")
      .select(ORG_CONTACT_SELECT)
      .eq("id", agencyId)
      .maybeSingle()

    if (agencyErr) {
      console.error("[api] partner active-engagement agency organization", {
        message: agencyErr.message,
        code: agencyErr.code,
      })
    }
    const leadAgencyContact = leadAgencyOrg ? resolveOrgContact(leadAgencyOrg as OrgEmbed, null) : null
    if (leadAgencyContact) {
      logOrgContactGap("GET /api/partner/projects/[projectId]/active-engagement", leadAgencyContact, {
        projectId,
        leadOrgId: agencyId,
      })
    }

    const { data: respRows, error: respErr } = await supabase
      .from("partner_rfp_responses")
      .select(
        `
        id,
        proposal_text,
        budget_proposal,
        timeline_proposal,
        inbox_item_id,
        vendor_org_id,
        updated_at,
        partner_rfp_inbox(project_id, scope_item_name, partnership_id)
      `
      )
      .in("vendor_org_id", callerOrgIds)
      .eq("status", "awarded")
      .eq("lead_org_id", agencyId)

    if (respErr) {
      console.error("[api] partner active-engagement responses", { message: respErr.message, code: respErr.code })
      return NextResponse.json({ error: "Failed to load bid" }, { status: 500, headers: noStoreHeaders })
    }

    const responses = (respRows || []) as AwardedResponseRow[]

    const pkgCache = new Map<string, OnboardingPkgRow | null>()
    async function latestPackage(pid: string, partnershipId: string): Promise<OnboardingPkgRow | null> {
      const key = `${pid}:${partnershipId}`
      if (pkgCache.has(key)) return pkgCache.get(key) ?? null
      const { data, error } = await supabase
        .from("onboarding_packages")
        .select(
          `
          id,
          kickoff_url,
          kickoff_type,
          created_at,
          onboarding_package_documents(id, label, url, sort_order)
        `
        )
        .eq("project_id", pid)
        .eq("partnership_id", partnershipId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()

      if (error) {
        console.error("[api] partner active-engagement package", {
          projectId: pid,
          partnershipId,
          message: error.message,
          code: error.code,
        })
        pkgCache.set(key, null)
        return null
      }
      const row = data as OnboardingPkgRow | null
      pkgCache.set(key, row)
      return row
    }

    type EngagementOut = {
      assignmentId: string
      partnershipId: string
      awardedResponseId: string | null
      scopeItemName: string | null
      proposalText: string
      budgetProposal: string
      timelineProposal: string
      kickoffUrl: string | null
      kickoffType: string | null
      onboardingDocuments: { label: string; url: string }[]
    }

    const engagements: EngagementOut[] = []

    for (const assignment of rows) {
      const partnershipId = assignment.partnership_id as string

      const pkg = await latestPackage(projectId, partnershipId)
      const rawDocs = pkg?.onboarding_package_documents
      const docs = (rawDocs || []).slice().sort((x, y) => (x.sort_order ?? 0) - (y.sort_order ?? 0))
      // Never the stored address: files are private, so it opens for nobody. This route checks and streams.
      const onboardingDocuments = docs.map((d) => ({ label: d.label, url: `/api/partner/onboarding/file?documentId=${d.id}` }))

      const forAssignment = responsesForAssignment(responses, projectId, partnershipId)

      if (forAssignment.length === 0) {
        engagements.push({
          assignmentId: assignment.id as string,
          partnershipId,
          awardedResponseId: null,
          scopeItemName: null,
          proposalText: "",
          budgetProposal: "",
          timelineProposal: "",
          kickoffUrl: pkg?.kickoff_url ?? null,
          kickoffType: pkg?.kickoff_type ?? null,
          onboardingDocuments,
        })
      } else {
        for (const resp of forAssignment) {
          const inbox = inboxRow(resp.partner_rfp_inbox)
          engagements.push({
            assignmentId: assignment.id as string,
            partnershipId,
            awardedResponseId: resp.id,
            scopeItemName: inbox?.scope_item_name ?? null,
            proposalText: resp.proposal_text ?? "",
            budgetProposal: resp.budget_proposal ?? "",
            timelineProposal: resp.timeline_proposal ?? "",
            kickoffUrl: pkg?.kickoff_url ?? null,
            kickoffType: pkg?.kickoff_type ?? null,
            onboardingDocuments,
          })
        }
      }
    }

    console.log("[api] success", {
      route: ROUTE,
      method: "GET",
      userId: user.id,
      found: engagements.length > 0,
      projectId,
      engagementCount: engagements.length,
    })

    return NextResponse.json(
      {
        found: engagements.length > 0,
        project: {
          id: project.id,
          title: projectName,
          endDate: project.end_date,
          status: project.status,
        },
        leadAgency: leadAgencyContact
          ? {
              email: leadAgencyContact.contactEmail,
              fullName: leadAgencyContact.contactFullName,
              companyName: leadAgencyContact.orgName,
            }
          : null,
        engagements,
      },
      { headers: noStoreHeaders }
    )
  } catch (e) {
    console.error("[api] partner active-engagement unhandled error", {
      route: ROUTE,
      method: "GET",
      error: e instanceof Error ? e.message : String(e),
      stack: e instanceof Error ? e.stack : undefined,
    })
    return NextResponse.json({ error: "Failed" }, { status: 500, headers: noStoreHeaders })
  }
}
