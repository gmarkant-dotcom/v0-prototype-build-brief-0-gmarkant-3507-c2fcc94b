import { resolveCallerOrgIds, orgIdFromColumn } from "@/lib/entitlements"
import { recordMilestone } from "@/lib/milestone-events"
import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { agencyGateRefusal } from "@/lib/api-auth"
import { DB_REFUSAL_FORBIDDEN, dbRefusalResponse } from "@/lib/server/db-refusal"
import {
  ORG_CONTACT_SELECT,
  logOrgContactGap,
  orgDisplayName,
  resolveOrgContact,
  type OrgEmbed,
} from "@/lib/org-contact"
import { buildBrandedEmailHtml, resolveOrgNotificationRecipients, sendTransactionalEmail, siteBaseUrl } from "@/lib/email"

export const dynamic = "force-dynamic"

const noStoreHeaders = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate",
} as const

export async function GET(req: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    const { projectId } = await params
    const partnershipIdFilter = new URL(req.url).searchParams.get("partnershipId")?.trim() || null
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStoreHeaders })
    }

    // G1: the active organization must be a paid lead agency. No role column is read.
    const refusal = await agencyGateRefusal(user.id, supabase)
    if (refusal) return NextResponse.json(refusal.body, { status: refusal.status, headers: noStoreHeaders })

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const { data: project } = await supabase
      .from("projects")
      .select("id, title, org_id")
      .eq("id", projectId)
      .in("org_id", callerOrgIds)
      .maybeSingle()
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404, headers: noStoreHeaders })
    }

    // Use a plain select (no nested embed). Nested partnership embeds can return zero rows
    // under RLS/embed quirks even when the agency can read partner_status_updates.
    let query = supabase
      .from("partner_status_updates")
      .select("*")
      .eq("project_id", projectId)
      .eq("is_resolved", false)
      .order("created_at", { ascending: false })

    if (partnershipIdFilter) {
      query = query.eq("partnership_id", partnershipIdFilter)
    }

    console.log("[agency/status-updates] GET", {
      projectId,
      partnershipIdFilter,
    })

    const { data: rows, error } = await query

    if (error) {
      console.error("[agency/status-updates] GET", error)
      return NextResponse.json({ error: "Failed to load updates" }, { status: 500, headers: noStoreHeaders })
    }

    const partnershipIds = [...new Set((rows || []).map((r) => r.partnership_id as string).filter(Boolean))]
    const nameByPartnershipId = new Map<string, string>()
    if (partnershipIds.length > 0) {
      const { data: pships } = await supabase
        // 079-EMBED: rewritten from `partner:profiles!partnerships_partner_id_fkey(...)`.
        // This site only ever wanted a display name, so it takes the company name and
        // never the contact's - the person's name was only ever the pre-079 fallback for
        // a company_name that had not been filled in.
        .from("partnerships")
        .select(
          `
          id,
          vendor_org_id,
          partner_email,
          vendor_org:organizations!vendor_org_id(${ORG_CONTACT_SELECT})
        `
        )
        .in("id", partnershipIds)
      for (const row of pships || []) {
        const contact = resolveOrgContact(row.vendor_org as OrgEmbed, (row.partner_email as string | null) ?? null)
        if (row.vendor_org_id) {
          logOrgContactGap("GET /api/agency/projects/[projectId]/status-updates", contact, {
            projectId,
            partnershipId: row.id,
            vendorOrgId: row.vendor_org_id,
          })
        }
        nameByPartnershipId.set(row.id as string, orgDisplayName(contact, "Vendor"))
      }
    }

    const updates = (rows || []).map((r) => ({
      ...r,
      partner_display_name: nameByPartnershipId.get(r.partnership_id as string) || "Vendor",
    }))

    console.log("[agency/status-updates] GET result", {
      projectId,
      partnershipIdFilter,
      rowCount: updates.length,
    })

    return NextResponse.json({ updates }, { headers: noStoreHeaders })
  } catch (e) {
    console.error("[agency/status-updates] GET unhandled", e)
    return NextResponse.json({ error: "Failed" }, { status: 500, headers: noStoreHeaders })
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    const { projectId } = await params
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStoreHeaders })
    }

    // G1: the active organization must be a paid lead agency. No role column is read.
    const refusal = await agencyGateRefusal(user.id, supabase)
    if (refusal) return NextResponse.json(refusal.body, { status: refusal.status, headers: noStoreHeaders })

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const { data: project } = await supabase
      .from("projects")
      .select("id, title, org_id")
      .eq("id", projectId)
      .in("org_id", callerOrgIds)
      .maybeSingle()
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404, headers: noStoreHeaders })
    }

    const body = (await req.json().catch(() => ({}))) as { id?: string; updateId?: string }
    const id = (typeof body.updateId === "string" ? body.updateId.trim() : "") || (typeof body.id === "string" ? body.id.trim() : "")
    if (!id) {
      return NextResponse.json({ error: "updateId required" }, { status: 400, headers: noStoreHeaders })
    }

    const { data: existing, error: existingError } = await supabase
      .from("partner_status_updates")
      .select("*")
      .eq("id", id)
      .eq("project_id", projectId)
      .maybeSingle()

    if (existingError) {
      console.error("[agency/status-updates] PATCH existing lookup", existingError)
      return NextResponse.json({ error: "Update failed" }, { status: 500, headers: noStoreHeaders })
    }
    if (!existing) {
      return NextResponse.json({ error: "Update not found" }, { status: 404, headers: noStoreHeaders })
    }

    const wasResolved = existing.is_resolved === true
    const now = new Date().toISOString()
    const { data: updated, error } = await supabase
      .from("partner_status_updates")
      .update({ is_resolved: true, updated_at: now })
      .eq("id", id)
      .eq("project_id", projectId)
      .select("*")
      .maybeSingle()

    if (error) {
      console.error("[agency/status-updates] PATCH", error)
      return (
        dbRefusalResponse(error, {}, { headers: noStoreHeaders }) ??
        NextResponse.json({ error: "Update failed" }, { status: 500, headers: noStoreHeaders })
      )
    }
    if (!updated) {
      // The row was readable a moment ago (`existing`), so zero updated rows is row level
      // security filtering the UPDATE: a refusal, not a server fault.
      return NextResponse.json({ error: DB_REFUSAL_FORBIDDEN }, { status: 403, headers: noStoreHeaders })
    }

    if (!wasResolved && updated.is_resolved === true) {
      // Hoisted out of the try below only so the milestone after it can name the vendor.
      // Nothing inside the try changes: if the lookup or the mail throws, this stays null
      // and the breadcrumb is still written, just without a company name on the line.
      let resolvedVendorOrgId: string | null = null
      try {
        const { data: partnership } = await supabase
          .from("partnerships")
          .select("vendor_org_id")
          .eq("id", updated.partnership_id)
          .maybeSingle()

        const partnerId = partnership?.vendor_org_id
        resolvedVendorOrgId = (partnerId as string | null) ?? null
        if (partnerId) {
          // 079: partnerId is a vendor ORGANISATION id. Resolve it to that organization's
          // notification recipients rather than to a profile row of the same id.
          const [partnerRecipients, { data: agencyProfile }] = await Promise.all([
            resolveOrgNotificationRecipients(partnerId, supabase),
            supabase
              .from("profiles")
              .select("full_name, company_name")
              .eq("id", project.org_id)
              .maybeSingle(),
          ])
          if (partnerRecipients.length === 0) {
            console.error("[api] status-update resolve: no recipients for the vendor organization", {
              projectId,
              vendorOrgId: partnerId,
            })
          }
          const partnerProfile = partnerRecipients[0] ?? null
          const recipientEmail = partnerProfile?.email?.trim()
          if (recipientEmail) {
            const agencyName =
              agencyProfile?.company_name?.trim() || agencyProfile?.full_name?.trim() || "Your lead agency"
            const projectName = project.title?.trim() || "Project"
            const viewUrl = `${siteBaseUrl()}/partner/projects`
            const recipientName =
              partnerProfile?.company_name?.trim() ||
              partnerProfile?.full_name?.trim() ||
              recipientEmail
            const body = `${agencyName} has reviewed and resolved your status update for ${projectName}. Log in to view any notes or next steps.`
            await sendTransactionalEmail({
              to: recipientEmail,
              subject: `Your status update on ${projectName} has been reviewed`,
              html: buildBrandedEmailHtml({
                title: "Status Update Reviewed",
                recipientName,
                body,
                ctaText: "View Project",
                ctaUrl: viewUrl,
              }),
            })
          }
        }
      } catch (emailError) {
        console.error("[agency/status-updates] PATCH notification email failed", emailError)
      }

      // Milestone: status_update.resolve. Inside the same `!wasResolved` guard the email
      // uses, so it fires ONCE - on the transition - and a repeat PATCH of an
      // already-resolved update writes nothing. Emitted after the mail and outside its
      // try/catch: a failed notification must not cost the breadcrumb, and recordMilestone
      // catches everything and returns void, so the breadcrumb cannot cost the resolve.
      //
      // EVERY FIELD BELOW IS ABOUT THE ONE RECIPIENT THIS ROW IS FOR. status_update.resolve
      // is on public.vendor_visible_event_types() and migration 080's counterparty policy
      // grants the WHOLE row, payload included, to the vendor org behind partnership_id.
      // The vendor being told is the one who POSTED this update, and both payload fields
      // are about their own row: which update was resolved, and when. `notes` is left out -
      // it can carry the "[Agency override]" text this same route writes in POST, which is
      // the agency's own annotation and not something the vendor is sent anywhere else.
      //
      // 079 PARAMETER CLASS: milestone_events.org_id REFERENCES organizations(id).
      // `project.org_id` is used rather than a caller resolver because the project was
      // fetched with `.in("org_id", callerOrgIds)` above - so it is PROVABLY one of the
      // caller's own organizations, the same argument the msa.confirm site makes for
      // partnerships.lead_org_id. user.id is the ACTOR, never the company.
      await recordMilestone(supabase, {
        eventType: "status_update.resolve",
        orgId: orgIdFromColumn(project.org_id),
        actorId: user.id,
        vendorOrgId: orgIdFromColumn(resolvedVendorOrgId),
        partnershipId: (updated.partnership_id as string | null) ?? null,
        // The project. status_update.resolve is not in UNION_REPLACING_EVENT_TYPES, so it
        // cannot dedupe a derived line away, and its feed predicate renders a project name.
        subjectType: "project",
        subjectId: projectId,
        payload: {
          status_update_id: updated.id,
          resolved_at: now,
        },
      })
    }

    return NextResponse.json({ update: updated }, { headers: noStoreHeaders })
  } catch (e) {
    console.error("[agency/status-updates] PATCH unhandled", e)
    return NextResponse.json({ error: "Failed" }, { status: 500, headers: noStoreHeaders })
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    const { projectId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: noStoreHeaders })

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    // G1: the active organization must be a paid lead agency. No role column is read.
    const refusal = await agencyGateRefusal(user.id, supabase)
    if (refusal) return NextResponse.json(refusal.body, { status: refusal.status, headers: noStoreHeaders })

    const { data: project } = await supabase
      .from("projects").select("id, org_id").eq("id", projectId).in("org_id", callerOrgIds).maybeSingle()
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404, headers: noStoreHeaders })

    const body = (await req.json().catch(() => ({}))) as {
      partnershipId?: string
      projectAssignmentId?: string
      status?: string
      completionPct?: number
      note?: string
    }

    if (!body.partnershipId || !body.status) {
      return NextResponse.json({ error: "partnershipId and status required" }, { status: 400, headers: noStoreHeaders })
    }

    const validStatuses = ["on_track", "at_risk", "delayed", "blocked", "complete"]
    if (!validStatuses.includes(body.status)) {
      return NextResponse.json({ error: "Invalid status value" }, { status: 400, headers: noStoreHeaders })
    }

    const now = new Date().toISOString()
    const notes = body.note?.trim()
      ? "[Agency override] " + body.note.trim()
      : "[Agency override]"

    const { data: inserted, error } = await supabase
      .from("partner_status_updates")
      .insert({
        project_id: projectId,
        partnership_id: body.partnershipId,
        project_assignment_id: body.projectAssignmentId || null,
        status: body.status,
        budget_status: "on_track",
        completion_pct: typeof body.completionPct === "number" ? Math.min(100, Math.max(0, body.completionPct)) : 0,
        notes,
        is_resolved: false,
        created_at: now,
        updated_at: now,
      })
      .select("*")
      .maybeSingle()

    if (error) {
      console.error("[agency/status-updates] POST override", error)
      return (
        dbRefusalResponse(error, {}, { headers: noStoreHeaders }) ??
        NextResponse.json({ error: "Failed to save override" }, { status: 500, headers: noStoreHeaders })
      )
    }

    return NextResponse.json({ update: inserted }, { headers: noStoreHeaders })
  } catch (e) {
    console.error("[agency/status-updates] POST unhandled", e)
    return NextResponse.json({ error: "Failed" }, { status: 500, headers: noStoreHeaders })
  }
}
