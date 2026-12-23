import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { ORG_CONTACT_SELECT, resolveOrgContact, type OrgEmbed } from "@/lib/org-contact"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { resolveCallerOrgIds, resolveCallerWriteOrgId } from "@/lib/entitlements"
import { claimAwardedGhostPartnershipsByEmail } from "@/lib/partnership-award-claim"
import { projectIsActive } from "@/lib/project-liveness"
import { readVendorProjects, type VendorProject } from "@/lib/server/vendor-projects"
import { latestUpdateByAssignment, toVendorWorkUpdate, type VendorWorkUpdate } from "@/lib/latest-status-update"
import { readStatusUpdates } from "@/lib/server/read-status-updates"

export const dynamic = "force-dynamic"

function getServiceSupabase() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return null
  }
  return createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
}

const noStoreHeaders = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate",
} as const

export async function GET() {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStoreHeaders })
    }

    const { data: profile, error: profileErr } = await supabase
      .from("profiles")
      .select("role, active_role, email")
      .eq("id", user.id)
      .single()
    if (profileErr || (profile?.role !== "partner" && profile?.active_role !== "partner")) {
      return NextResponse.json({ error: "Vendor only" }, { status: 403, headers: noStoreHeaders })
    }

    // H3 retroactive fix: this route's whole result is gated on partnerships.vendor_org_id below
    // - an awarded-but-still-vendor_org_id-null ghost partnership (H2's pure-guest branch,
    // before this vendor had/linked an account) would return an empty project list forever
    // without this, even though the engagement is real. Same claim the RFP list's sweep
    // performs, run here too so this page works standalone without depending on the vendor
    // having visited /partner/rfps first in the same session.
    const vendorEmail = (profile?.email || user.email || "").trim().toLowerCase()
    const service = getServiceSupabase()
    // 079 PARAMETER CLASS: claimAwardedGhostPartnershipsByEmail() WRITES this into
    // partnerships.vendor_org_id, which REFERENCES organizations(id). agencyEntitlementId()
    // was the wrong resolver here - it falls back to returning the user id unchanged, which
    // is the correct failure for a usage row and a 23503 for a foreign key. Fails closed.
    const vendorWriteOrgId = await resolveCallerWriteOrgId(user.id, supabase)
    if (service && vendorEmail && vendorWriteOrgId) {
      // 079: the ghost row is claimed BY THE ORGANISATION, so pass its id.
      await claimAwardedGhostPartnershipsByEmail(service, {
        partnerId: vendorWriteOrgId,
        vendorEmail,
      })
    } else if (service && vendorEmail && !vendorWriteOrgId) {
      console.error("[partner/projects] skipping ghost partnership claim: caller belongs to no organization", {
        userId: user.id,
      })
    }

    // 079: `.eq("vendor_org_id", user.id)` compares an ORGANISATION column to a USER id.
    // Every organization 079 backfilled has an id equal to its founding user's, so this
    // would keep working for all sixteen live accounts and return NOTHING for the first
    // vendor organization created afterwards - a vendor whose whole portal is silently
    // empty, with no error. Scope by membership.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)
    if (callerOrgIds.length === 0) {
      console.error("[api] caller belongs to no organization", { userId: user.id })
      return NextResponse.json({ error: "No organization found for this account" }, { status: 403, headers: noStoreHeaders })
    }

    const { data: userPartnerships, error: pErr } = await supabase
      .from("partnerships")
      .select("id, lead_org_id, status")
      .in("vendor_org_id", callerOrgIds)

    if (pErr) throw pErr

    const partnershipIds = (userPartnerships || []).map((r) => r.id as string)
    if (partnershipIds.length === 0) {
      return NextResponse.json({ projects: [] }, { headers: noStoreHeaders })
    }

    const partnershipIdSet = new Set(partnershipIds)
    const agencyByPartnership = new Map<string, string | null>()
    // The state of each relationship, carried to the page so a paused or ended one is tagged
    // rather than rendered like an active one. DESCRIPTIVE ONLY: it filters nothing, and a
    // project is listed whatever this says (ruling 1, in-flight work continues).
    const statusByPartnership = new Map<string, string | null>()
    for (const s of userPartnerships || []) {
      agencyByPartnership.set(s.id as string, s.lead_org_id != null ? String(s.lead_org_id) : null)
      statusByPartnership.set(s.id as string, (s.status as string | null) ?? null)
    }

    // Fetch agency profiles for display names
    const agencyIds = [...new Set([...agencyByPartnership.values()].filter(Boolean))] as string[]
    const agencyNameById = new Map<string, string>()
    // PHASE 3: was `.from("profiles").in("id", <lead org ids>)`. Those are ORGANIZATION ids
    // and this is the profiles table - correct only while an organization's id equals its
    // founder's user id. Read from `organizations` through the shared contact fragment, as
    // /api/partner/dashboard already does. No new policy: an organization is readable
    // through current_user_counterparty_org_ids() whenever a partnership row exists.
    if (agencyIds.length > 0) {
      const { data: agencyOrgs } = await supabase
        .from("organizations")
        .select(ORG_CONTACT_SELECT)
        .in("id", agencyIds)
      for (const org of (agencyOrgs || []) as unknown[]) {
        const contact = resolveOrgContact(org as OrgEmbed, null)
        if (!contact.orgId) continue
        agencyNameById.set(contact.orgId, contact.orgName || contact.contactFullName || "Lead Agency")
      }
    }

    const { data: respRows, error: rErr } = await supabase
      .from("partner_rfp_responses")
      .select("id, inbox_item_id, budget_proposal")
      .in("vendor_org_id", callerOrgIds)
      .eq("status", "awarded")

    if (rErr) throw rErr

    const inboxIds = [...new Set((respRows || []).map((r) => r.inbox_item_id as string).filter(Boolean))]
    const inboxById = new Map<
      string,
      { project_id: string | null; partnership_id: string | null; scope_item_name: string | null }
    >()

    if (inboxIds.length > 0) {
      const { data: inboxRows, error: iErr } = await supabase
        .from("partner_rfp_inbox")
        .select("id, project_id, partnership_id, scope_item_name")
        .in("id", inboxIds)
      if (iErr) throw iErr
      for (const ib of inboxRows || []) {
        inboxById.set(ib.id as string, {
          project_id: ib.project_id != null ? String(ib.project_id) : null,
          partnership_id: ib.partnership_id != null ? String(ib.partnership_id) : null,
          scope_item_name: (ib.scope_item_name as string | null) ?? null,
        })
      }
    }

    const { data: asgRows, error: asgErr } = await supabase
      .from("project_assignments")
      .select("id, project_id, partnership_id, awarded_at")
      .in("partnership_id", partnershipIds)
      .eq("status", "awarded")

    if (asgErr) throw asgErr

    const assignmentByProjectPartnership = new Map<
      string,
      { assignment_id: string; awarded_at: string | null }
    >()
    for (const a of asgRows || []) {
      const p = String(a.project_id)
      const ship = String(a.partnership_id)
      assignmentByProjectPartnership.set(`${p}:${ship}`, {
        assignment_id: a.id as string,
        awarded_at: (a.awarded_at as string | null) ?? null,
      })
    }

    const projectIdsNeeded = new Set<string>()
    for (const r of respRows || []) {
      const ib = inboxById.get(r.inbox_item_id as string)
      if (!ib?.project_id || !ib.partnership_id || !partnershipIdSet.has(ib.partnership_id)) continue
      projectIdsNeeded.add(ib.project_id)
    }
    for (const a of asgRows || []) {
      projectIdsNeeded.add(String(a.project_id))
    }

    const projectById = new Map<string, VendorProject>()
    if (projectIdsNeeded.size > 0) {
      // 126: vendor-safe fields of awarded projects only. budget_range is the agency's own figure
      // and never reaches a vendor.
      const { data: projRows, error: prErr } = await readVendorProjects(supabase, callerOrgIds, [...projectIdsNeeded])
      if (prErr) throw prErr
      for (const pr of projRows) projectById.set(pr.id, pr)
    }

    // The latest update on each assignment is its status (lib/latest-status-update.ts); projects.status
    // belongs to the agency. Keyed by project and partnership, which is unique on project_assignments,
    // because an engagement whose assignment is no longer 'awarded' carries no assignment id here.
    // A failed read is flagged, not thrown: the payments page and the vendor dashboard load this
    // route too, and "No update yet" would be false.
    const { data: updateRows, error: updErr } = await readStatusUpdates(supabase, "partnership_id", partnershipIds)
    if (updErr) {
      console.error("[api/partner/projects] status updates not read", { code: updErr.code, message: updErr.message })
    }
    const latestByProjectPartnership = new Map(
      [...latestUpdateByAssignment(updateRows).values()].map((u) => [`${u.project_id}:${u.partnership_id}`, u])
    )

    type Out = {
      project_id: string
      project_name: string
      client_name: string | null
      start_date: string | null
      end_date: string | null
      /** The agency's project status. The page shows it only when it is on_hold or cancelled. */
      status: string | null
      /** The latest status update, which is the status of this work. Null when there is none. */
      latest_update: VendorWorkUpdate | null
      latest_update_failed: boolean
      partnership_id: string
      /** partnerships.status of this relationship. Descriptive only, never a filter. */
      relationship_status: string | null
      lead_org_id: string | null
      agency_name: string
      assignment_id: string
      response_id: string | null
      budget_proposal: string | null
      scope_item_name: string | null
      awarded_at: string | null
      /**
       * Liveness by end_date only (lib/project-liveness). The row set is NOT filtered on
       * it: "which projects does this vendor have" is one question with one answer, and
       * /partner/projects and /partner/payments are entitled to every row - filtering here
       * would hide an unpaid milestone on a project that ended last month. Consumers that
       * count LIVE work filter on this flag; the vendor dashboard tile is the only one
       * that does today.
       */
      is_active: boolean
    }

    const projects: Out[] = []
    const projectPartnershipWithResponse = new Set<string>()

    for (const r of respRows || []) {
      const ib = inboxById.get(r.inbox_item_id as string)
      if (!ib?.project_id || !ib.partnership_id || !partnershipIdSet.has(ib.partnership_id)) continue

      const project_id = ib.project_id
      const partnership_id = ib.partnership_id
      const key = `${project_id}:${partnership_id}`
      projectPartnershipWithResponse.add(key)

      const asg = assignmentByProjectPartnership.get(key)
      const proj = projectById.get(project_id)
      const project_name = (proj?.name ?? "").trim() || "Project"
      const agencyId = agencyByPartnership.get(partnership_id) ?? null

      projects.push({
        project_id,
        project_name,
        client_name: (proj?.client_name as string | null) ?? null,
        start_date: (proj?.start_date as string | null) ?? null,
        end_date: (proj?.end_date as string | null) ?? null,
        status: (proj?.status as string | null) ?? null,
        latest_update: toVendorWorkUpdate(latestByProjectPartnership.get(key)),
        latest_update_failed: Boolean(updErr),
        partnership_id,
        relationship_status: statusByPartnership.get(partnership_id) ?? null,
        lead_org_id: agencyId,
        agency_name: agencyId ? (agencyNameById.get(agencyId) ?? "Lead Agency") : "Lead Agency",
        assignment_id: asg?.assignment_id ?? "",
        response_id: r.id as string,
        budget_proposal: (r.budget_proposal as string | null) ?? null,
        scope_item_name: (ib.scope_item_name ?? "").trim() || null,
        awarded_at: asg?.awarded_at ?? null,
        is_active: projectIsActive(proj?.end_date, proj?.status),
      })
    }

    for (const a of asgRows || []) {
      const project_id = String(a.project_id)
      const partnership_id = String(a.partnership_id)
      const key = `${project_id}:${partnership_id}`
      if (projectPartnershipWithResponse.has(key)) continue

      const proj = projectById.get(project_id)
      const project_name = (proj?.name ?? "").trim() || "Project"
      const agencyId = agencyByPartnership.get(partnership_id) ?? null

      projects.push({
        project_id,
        project_name,
        client_name: (proj?.client_name as string | null) ?? null,
        start_date: (proj?.start_date as string | null) ?? null,
        end_date: (proj?.end_date as string | null) ?? null,
        status: (proj?.status as string | null) ?? null,
        latest_update: toVendorWorkUpdate(latestByProjectPartnership.get(key)),
        latest_update_failed: Boolean(updErr),
        partnership_id,
        relationship_status: statusByPartnership.get(partnership_id) ?? null,
        lead_org_id: agencyId,
        agency_name: agencyId ? (agencyNameById.get(agencyId) ?? "Lead Agency") : "Lead Agency",
        assignment_id: a.id as string,
        response_id: null,
        budget_proposal: null,
        scope_item_name: project_name,
        awarded_at: (a.awarded_at as string | null) ?? null,
        is_active: projectIsActive(proj?.end_date, proj?.status),
      })
    }

    projects.sort((a, b) => {
      const an = a.agency_name.localeCompare(b.agency_name)
      if (an !== 0) return an
      const pn = a.project_name.localeCompare(b.project_name)
      if (pn !== 0) return pn
      return (a.scope_item_name ?? "").localeCompare(b.scope_item_name ?? "")
    })

    return NextResponse.json({ projects }, { headers: noStoreHeaders })
  } catch (e) {
    console.error("[api/partner/projects] GET", e)
    return NextResponse.json({ error: "Failed to load projects" }, { status: 500, headers: noStoreHeaders })
  }
}
