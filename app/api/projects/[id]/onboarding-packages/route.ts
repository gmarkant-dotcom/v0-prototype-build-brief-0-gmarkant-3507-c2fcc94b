import { resolveCallerOrgIds, resolveCallerWriteOrgId, callerOwnsOrg, orgIdFromColumn } from "@/lib/entitlements"
import { type NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { agencyGateResponse } from "@/lib/api-auth"
import {
  ORG_CONTACT_SELECT,
  orgWireShape,
  logOrgContactGap,
  resolveOrgContact,
  unwrapOne,
  type OrgEmbed,
} from "@/lib/org-contact"
import { buildBrandedEmailHtml, resolveOrgNotificationRecipients, sendToOrgRecipients, siteBaseUrl } from "@/lib/email"
import { createOrgNotification } from "@/lib/notifications"
import { recordMilestone } from "@/lib/milestone-events"
import { normalizeMeetingUrlForHref } from "@/lib/utils"
import { companyNameOf } from "@/lib/server/company-name"
import { withdrawSecondClick } from "@/lib/server/one-click"
import { dbRefusalResponse } from "@/lib/server/db-refusal"
export const dynamic = "force-dynamic"

type DocPayload = {
  documentRole: "agency_doc" | "project_doc" | "template"
  libraryDocumentId?: string | null
  label: string
  url: string
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: projectId } = await params
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    // G1: the active organization must be a paid lead agency. No role column is read.
    const refused = await agencyGateResponse(user.id, supabase)
    if (refused) return refused

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    const { data: project, error: projectErr } = await supabase
      .from("projects")
      .select("org_id")
      .eq("id", projectId)
      .single()
    if (projectErr) {
      console.error("[onboarding-packages] GET projects select failed", {
        route: "GET /api/projects/[id]/onboarding-packages",
        projectId,
        userId: user.id,
        message: projectErr.message,
        code: projectErr.code,
      })
      return NextResponse.json({ error: "Failed to load project" }, { status: 500 })
    }
    if (!project || !callerOwnsOrg(callerOrgIds, project.org_id)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const { data: packages, error } = await supabase
      // 079-EMBED: rewritten from `partner:profiles!partnerships_partner_id_fkey(...)`.
      // The `partner` key on the response is preserved by the normalization below.
      .from("onboarding_packages")
      .select(
        `
        *,
        partnership:partnerships(
          id,
          vendor_org_id,
          partner_email,
          vendor_org:organizations!vendor_org_id(${ORG_CONTACT_SELECT})
        )
      `
      )
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })

    if (error) {
      console.error("[onboarding-packages] GET onboarding_packages select failed", {
        route: "GET /api/projects/[id]/onboarding-packages",
        projectId,
        userId: user.id,
        message: error.message,
        code: error.code,
      })
      return NextResponse.json({ packages: [], error: "Failed to load onboarding documents" }, { status: 500 })
    }

    const shapedPackages = (packages || []).map((row) => {
      const record = row as Record<string, unknown>
      const pship = unwrapOne(record.partnership as Record<string, unknown> | Record<string, unknown>[] | null)
      if (!pship) return record
      const { vendor_org: embed, ...restPship } = pship
      const rowEmail = (pship.partner_email as string | null) ?? null
      const contact = resolveOrgContact(embed as OrgEmbed, rowEmail)
      if (pship.vendor_org_id) {
        logOrgContactGap('GET /api/projects/[id]/onboarding-packages', contact, {
          projectId,
          packageId: record.id,
          vendorOrgId: pship.vendor_org_id,
        })
      }
      return {
        ...record,
        partnership: { ...restPship, vendor_org: orgWireShape(embed as OrgEmbed, rowEmail) },
      }
    })

    return NextResponse.json({ packages: shapedPackages })
  } catch (e) {
    console.error("[onboarding-packages] GET", e)
    return NextResponse.json({ error: "Failed" }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const logPrefix = "[onboarding-packages] POST"
  try {
    const { id: rawProjectParam } = await params
    const projectParam = decodeURIComponent((rawProjectParam || "").trim())

    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)
    // 079: a write is attributed to the caller's OWN organization. Never a visibility set.
    const writeOrgId = await resolveCallerWriteOrgId(user.id, supabase)
    if (!writeOrgId) {
      return NextResponse.json({ error: "Your account is not linked to an organization yet" }, { status: 403 })
    }

    // G1: the active organization must be a paid lead agency. No role column is read.
    const refused = await agencyGateResponse(user.id, supabase)
    if (refused) return refused

    const { data: profile, error: profileErr } = await supabase
      .from("profiles")
      .select("company_name, full_name, meeting_url")
      .eq("id", user.id)
      .single()

    const {
      data: projectById,
      error: projectByIdErr,
    } = await supabase
      .from("projects")
      .select("id, name, org_id")
      .eq("id", projectParam)
      .maybeSingle()

    const project = projectById

    if (!project || !callerOwnsOrg(callerOrgIds, project.org_id)) {
      return NextResponse.json({ error: "Project not found", projectId: projectParam }, { status: 404 })
    }
    const projectId = project.id as string

    const body = await request.json()
    const {
      partnershipId,
      assignmentId,
      kickoffType = "none",
      kickoffUrl = "",
      kickoffAvailability = "",
      customMessage = "",
      documents = [],
    } = body as {
      partnershipId?: string
      assignmentId?: string
      kickoffType?: string
      kickoffUrl?: string
      kickoffAvailability?: string
      customMessage?: string
      documents?: DocPayload[]
    }

    if (!partnershipId) {
      return NextResponse.json({ error: "partnershipId required" }, { status: 400 })
    }

    const { data: partnership, error: partnershipErr } = await supabase
      .from("partnerships")
      .select("id, lead_org_id, vendor_org_id, status")
      .eq("id", partnershipId)
      .single()

    if (!partnership || !callerOwnsOrg(callerOrgIds, partnership.lead_org_id)) {
      return NextResponse.json({ error: "Partnership not found" }, { status: 404 })
    }
    if (partnership.status !== "active" || !partnership.vendor_org_id) {
      return NextResponse.json({ error: "Partnership must be active with a linked partner" }, { status: 400 })
    }

    const { data: assignmentCheck, error: assignmentErr } = await supabase
      .from("project_assignments")
      .select("id")
      .eq("project_id", projectId)
      .eq("partnership_id", partnershipId)
      .maybeSingle()

    if (assignmentErr) {
      console.error(`${logPrefix} project_assignments lookup failed`, {
        projectId,
        partnershipId,
        userId: user.id,
        message: assignmentErr.message,
        code: assignmentErr.code,
      })
      return NextResponse.json({ error: "Could not verify project assignment" }, { status: 500 })
    }

    if (!assignmentCheck) {
      const { data: awardedRows, error: awardErr } = await supabase
        .from("partner_rfp_responses")
        .select(
          `
          id,
          vendor_org_id,
          partner_rfp_inbox(project_id, partnership_id)
        `
        )
        .in("lead_org_id", callerOrgIds)
        .eq("status", "awarded")

      if (awardErr) {
        console.error(`${logPrefix} awarded bid lookup failed`, awardErr)
        return NextResponse.json({ error: "Could not verify awarded bid for onboarding" }, { status: 500 })
      }

      const unwrapInbox = (
        embed:
          | { project_id?: string | null; partnership_id?: string | null }
          | { project_id?: string | null; partnership_id?: string | null }[]
          | null
      ) => {
        if (!embed) return null
        return Array.isArray(embed) ? embed[0] ?? null : embed
      }

      let allowedByAward = false
      for (const row of awardedRows || []) {
        const inbox = unwrapInbox(row.partner_rfp_inbox as Parameters<typeof unwrapInbox>[0])
        if (!inbox || inbox.project_id !== projectId) continue
        let rowPship = inbox.partnership_id as string | null
        const partnerId = row.vendor_org_id as string | null
        if (!rowPship && partnerId) {
          const { data: rel } = await supabase
            .from("partnerships")
            .select("id")
            .in("lead_org_id", callerOrgIds)
            .eq("vendor_org_id", partnerId)
            .eq("status", "active")
            .maybeSingle()
          rowPship = rel?.id ?? null
        }
        if (rowPship === partnershipId) {
          allowedByAward = true
          break
        }
      }

      if (!allowedByAward) {
        return NextResponse.json(
          {
            error:
              "This vendor has not won work on this project yet, so nothing was sent. Award their bid first.",
          },
          { status: 400 }
        )
      }
    }

    if (assignmentCheck && assignmentId && assignmentCheck.id !== assignmentId) {
      return NextResponse.json({ error: "assignmentId does not match project and partnership" }, { status: 400 })
    }

    const rawDocs: DocPayload[] = Array.isArray(documents) ? documents : []
    /** Drop empty slots; require label+url only for rows the client actually filled in. */
    const docs: DocPayload[] = []
    let droppedBlankSlots = 0
    for (const d of rawDocs) {
      const label = (d.label || "").trim()
      const rawUrl = (d.url || "").trim()
      if (!label && !rawUrl) {
        droppedBlankSlots++
        continue
      }
      if (!label || !rawUrl) {
        return NextResponse.json({ error: "Each document needs label and url" }, { status: 400 })
      }
      const url = normalizeMeetingUrlForHref(rawUrl)
      if (!url || (!url.startsWith("http://") && !url.startsWith("https://"))) {
        return NextResponse.json({ error: "Each document url must be http(s)" }, { status: 400 })
      }
      docs.push({
        ...d,
        label,
        url,
      })
    }

    // THE 2026-08-18 SIGNATURE. A request that CARRIED documents and ends up with none.
    //
    // Three sends on 2026-08-18 produced a package row with zero documents, a success
    // message, and a real email telling the vendor their documents were ready. The insert
    // below is gated on `docs.length > 0`, so an empty `docs` skips it entirely and
    // execution falls straight through to the email. Nothing anywhere reported a problem.
    //
    // The root cause of those three sends is NOT established - see
    // docs/079-onboarding-docs-regression.md, TASK 5, and the reading of the three client
    // drops in docs/079-hardening-report.md. This guard is correct regardless of which one
    // it turns out to be, because it converts an undiagnosable silent failure into a
    // reproducible 400 with the counts attached.
    //
    // Deliberately NOT triggered by `documents: []`. An empty array is a legitimate
    // no-documents package and always has been. Only a request that carried entries and
    // kept none of them is refused, which is a state no correct client produces.
    if (rawDocs.length > 0 && docs.length === 0) {
      console.error(`${logPrefix} every document in the request was discarded`, {
        projectId,
        partnershipId,
        userId: user.id,
        rawDocCount: rawDocs.length,
        droppedBlankSlots,
      })
      return NextResponse.json(
        { error: "The attached documents could not be read. Re-attach them and send again." },
        { status: 400 }
      )
    }

    const projectDocCount = docs.filter((d) => d.documentRole === "project_doc").length
    if (projectDocCount > 10) {
      return NextResponse.json({ error: "Maximum 10 project documents" }, { status: 400 })
    }

    const kt = ["calendly", "availability", "none"].includes(kickoffType) ? kickoffType : "none"
    const calendlySource = (kickoffUrl || profile?.meeting_url || "").trim()
    const finalKickoffUrl =
      kt === "calendly" ? normalizeMeetingUrlForHref(calendlySource) || null : null
    const finalAvailability = kt === "availability" ? (kickoffAvailability || "").trim() : null

    if (kt === "calendly" && calendlySource && !finalKickoffUrl) {
      return NextResponse.json({ error: "Calendly or scheduling URL could not be normalized" }, { status: 400 })
    }

    const { data: pkg, error: pkgErr } = await supabase
      .from("onboarding_packages")
      .insert({
        project_id: projectId,
        org_id: writeOrgId,
        partnership_id: partnershipId,
        kickoff_type: kt,
        kickoff_url: finalKickoffUrl,
        kickoff_availability: finalAvailability || null,
        custom_message: customMessage?.trim() || null,
        status: "sent",
        updated_at: new Date().toISOString(),
      })
      .select()
      .single()

    if (pkgErr || !pkg) {
      console.error("[onboarding-packages] insert package", pkgErr)
      // Ruling 42: a refusal is 403 or 409, and the database's own text never reaches the client.
      return (
        dbRefusalResponse(pkgErr) ??
        NextResponse.json({ error: "The onboarding package could not be created. Try again." }, { status: 500 })
      )
    }

    // A double click sends one package.
    if (await withdrawSecondClick("onboarding_packages", pkg, { project_id: projectId, partnership_id: partnershipId })) {
      return NextResponse.json(
        { error: "Onboarding documents went to this vendor a moment ago, so nothing was sent twice. Reload the page to see them." },
        { status: 409 }
      )
    }

    if (docs.length > 0) {
      const rows = docs.map((d, i) => ({
        package_id: pkg.id,
        document_role: d.documentRole,
        library_document_id: d.libraryDocumentId || null,
        label: d.label.trim(),
        url: d.url.trim(),
        sort_order: i,
      }))

      const { error: docErr } = await supabase.from("onboarding_package_documents").insert(rows)
      if (docErr) {
        console.error("[onboarding-packages] insert docs", docErr)
        await supabase.from("onboarding_packages").delete().eq("id", pkg.id)
        return dbRefusalResponse(docErr) ?? NextResponse.json({ error: "Could not save document list" }, { status: 500 })
      }
    }

    // 079: the recipient is an ORGANISATION, not a profile row. See
    // resolveOrgNotificationRecipients() in lib/email.ts for why the old
    // `profiles WHERE id = <company id>` lookup silently stops working for every
    // organization created after 079.
    const partnerRecipients = await resolveOrgNotificationRecipients(partnership.vendor_org_id, supabase, {
      excludeUserId: user.id,
    })
    if (partnerRecipients.length === 0) {
      console.error(`${logPrefix} no notification recipients for the vendor organization`, {
        projectId,
        packageId: pkg.id,
        partnershipId,
        vendorOrgId: partnership.vendor_org_id,
      })
    }

    const agencyName = await companyNameOf(supabase, partnership.lead_org_id, "Your lead agency", profile)
    const projectTitle = project.name || "Project"
    const packageSubject = projectTitle
      ? `Your onboarding documents are ready - ${projectTitle}`
      : "Your onboarding documents are ready"
    const base = siteBaseUrl()
    const onboardingUrl = `${base}/partner/onboarding`

    let onboardingBody = `Your onboarding documents for ${projectTitle} are now available in your Ligament vendor portal.\n\nReview the materials and reach out to ${agencyName} with any questions before your project kickoff.`
    if (customMessage && String(customMessage).trim()) {
      onboardingBody += `\n\nMessage from ${agencyName}:\n${String(customMessage).trim()}`
    }
    if (kt === "calendly" && finalKickoffUrl) {
      onboardingBody += `\n\nKickoff scheduling link:\n${finalKickoffUrl}`
    } else if (kt === "availability" && finalAvailability) {
      onboardingBody += `\n\nAgency availability:\n${finalAvailability}`
    }

    // Reported, never fatal: the package and the in-app notification stand without the email.
    const emailSent =
      (await sendToOrgRecipients(partnerRecipients, (recipientName) => ({
        subject: packageSubject,
        html: buildBrandedEmailHtml({
          title: "Onboarding documents ready",
          recipientName,
          body: onboardingBody,
          ctaText: "View Documents",
          ctaUrl: onboardingUrl,
        }),
      }))) > 0

    // Was createNotification({ userId: partnership.vendor_org_id }) - an ORGANIZATION id
    // in a USER id column. Now fans out over the vendor organization's members. See the
    // ruling at the top of lib/notifications.ts.
    await createOrgNotification({
      supabase,
      orgId: partnership.vendor_org_id,
      site: "POST /api/projects/[id]/onboarding-packages",
      type: "onboarding_deployed",
      title: "Onboarding documents ready",
      message: `${agencyName} sent onboarding materials for "${projectTitle}".`,
      link: "/partner/onboarding",
      data: { projectId, packageId: pkg.id },
    })

    // Milestone: onboarding.package_send. Emitted last, after the package row, its document
    // rows, the vendor's email and the vendor's in-app notification are all in - so a
    // breadcrumb never outlives the package it describes. recordMilestone catches
    // everything and returns void, so it cannot turn a delivered package into a 500.
    //
    // EVERY FIELD BELOW IS ABOUT THE ONE RECIPIENT THIS ROW IS FOR. onboarding.package_send
    // is on public.vendor_visible_event_types(), and migration 080's counterparty policy
    // grants the WHOLE row, payload included, to the vendor org behind partnership_id. A
    // package is sent to exactly ONE partnership per call, so every fact below is that
    // vendor's own - the size of THEIR document list, the kickoff mode THEY were offered -
    // and all of it was already in the email they received. `custom_message` is left out:
    // it is agency prose, it adds nothing the vendor was not sent verbatim, and a payload
    // is the wrong place to accumulate free text.
    //
    // 079 PARAMETER CLASS: milestone_events.org_id REFERENCES organizations(id). Both
    // organizations are read off the partnerships row, which the guards above have proved is
    // the caller's and has a vendor. Not writeOrgId: a caller in two agencies may be acting
    // under the other one, and 124 refuses a row that names another agency's partnership.
    // user.id is the ACTOR, never the company.
    await recordMilestone(supabase, {
      eventType: "onboarding.package_send",
      orgId: orgIdFromColumn(partnership.lead_org_id),
      actorId: user.id,
      vendorOrgId: orgIdFromColumn(partnership.vendor_org_id),
      partnershipId,
      // The project, not the package. Source 4 of the derived union keys on
      // `onboarding_package:<pkg.id>` and stands for the vendor's ACKNOWLEDGEMENT, a
      // different act by the other party; onboarding.package_send is not in
      // UNION_REPLACING_EVENT_TYPES and must not collide with it. A project subject also
      // resolves a project name and a project href for the line.
      subjectType: "project",
      subjectId: projectId,
      payload: {
        package_id: pkg.id,
        document_count: docs.length,
        kickoff_type: kt,
      },
    })

    return NextResponse.json({ success: true, package: pkg, email_sent: emailSent })
  } catch (e) {
    console.error(`${logPrefix} uncaught exception`, e)
    return NextResponse.json({ error: "Failed" }, { status: 500 })
  }
}
