import { NextResponse } from "next/server"
import * as Sentry from "@sentry/nextjs"
import { generateText, Output } from "ai"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { agencyGateRefusal } from "@/lib/api-auth"
import { startOtherAiCall } from "@/lib/server/ai-allowance"
import { resolveCallerOrgIds } from "@/lib/entitlements"
import { agencyEstimateFor, readLineEstimatedBudgets } from "@/lib/server/rfp-record"
import { unwrapOne } from "@/lib/org-contact"
import { readOwnProfile } from "@/lib/own-profile"
import { withRecordNotes } from "@/lib/server/record-notes"

type VendorContactRow = {
  display_name: string | null
  full_name: string | null
  bio: string | null
  website: string | null
}
export const dynamic = "force-dynamic"
export const maxDuration = 120

const noStore = { "Cache-Control": "private, no-store, no-cache, must-revalidate" } as const

const milestoneSuggestionSchema = z.object({
  title: z.string(),
  amount: z.number(),
  currency: z.string(),
  due_date: z.string().describe("ISO 8601 calendar date, e.g. 2026-06-30"),
  notes: z.string(),
})

const scheduleOutSchema = z.object({
  milestones: z.array(milestoneSuggestionSchema).min(1).max(15),
})

function unwrapInbox(
  embed:
    | {
        project_id?: string | null
        partnership_id?: string | null
        scope_item_name?: string | null
        scope_item_description?: string | null
        estimated_budget?: string | null
        timeline?: string | null
        rfp_line_id?: string | null
      }
    | null
    | undefined
    | unknown[]
) {
  if (!embed) return null
  const row = Array.isArray(embed) ? embed[0] : embed
  if (!row || typeof row !== "object") return null
  return row as {
    project_id?: string | null
    partnership_id?: string | null
    scope_item_name?: string | null
    scope_item_description?: string | null
    estimated_budget?: string | null
    timeline?: string | null
    rfp_line_id?: string | null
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

    // 079: an organization column is not a user id. Reads scope to the caller's memberships.
    const callerOrgIds = await resolveCallerOrgIds(user.id, supabase)

    // G1: the active organization must be a paid lead agency. This replaces the 092
    // entitlement gate and the canActAs() portal gate that stood here: no role column and
    // no profile flag is read.
    const refusal = await agencyGateRefusal(user.id, supabase)
    if (refusal) return NextResponse.json(refusal.body, { status: refusal.status, headers: noStore })

    const { data: profile } = await readOwnProfile<{ payment_terms: string | null; payment_terms_custom: string | null }>(supabase, user.id, "payment_terms, payment_terms_custom")

    const body = await req.json().catch(() => ({}))
    const project_id = (body.project_id as string | undefined)?.trim()
    const partnership_id = (body.partnership_id as string | undefined)?.trim() || null
    const response_id = (body.response_id as string | undefined)?.trim()

    if (!project_id || !response_id) {
      return NextResponse.json(
        { error: "project_id and response_id are required" },
        { status: 400, headers: noStore }
      )
    }

    const { data: project, error: pErr } = await supabase
      .from("projects")
      .select("id, name, client_name, budget_range")
      .eq("id", project_id)
      .in("org_id", callerOrgIds)
      .maybeSingle()
    if (pErr || !project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404, headers: noStore })
    }

    const { data: resp, error: rErr } = await supabase
      .from("partner_rfp_responses")
      .select(
        `
        id,
        vendor_org_id,
        proposal_text,
        budget_proposal,
        timeline_proposal,
        partner_rfp_inbox (
          project_id,
          partnership_id,
          scope_item_name,
          scope_item_description,
          estimated_budget,
          timeline,
          rfp_line_id
        )
      `
      )
      .eq("id", response_id)
      .in("lead_org_id", callerOrgIds)
      .eq("status", "awarded")
      .maybeSingle()

    if (rErr || !resp) {
      return NextResponse.json({ error: "Awarded response not found" }, { status: 404, headers: noStore })
    }

    const inbox = unwrapInbox(resp.partner_rfp_inbox as Parameters<typeof unwrapInbox>[0])
    if (!inbox?.project_id || String(inbox.project_id) !== project_id) {
      return NextResponse.json({ error: "Response does not match project" }, { status: 400, headers: noStore })
    }

    if (partnership_id && inbox.partnership_id != null && String(inbox.partnership_id) !== partnership_id) {
      return NextResponse.json({ error: "Response does not match partnership" }, { status: 400, headers: noStore })
    }

    // 079 FOUND A LIVE BUG HERE, and this is the fix rather than a rename.
    //
    // This query used to filter payment_milestones on the pre-079 lead-agency identity
    // column. payment_milestones has no such column. The live probe behind migration 079
    // measured that column on exactly 21 tables
    // (docs/079-authoring-report.md, "Renames: 30 columns across 23 tables") and
    // payment_milestones is not one of them - it is scoped transitively, through project_id
    // and partnership_id, which is what all four of its RLS policies read. The predicate
    // therefore returned 42703, the error was destructured away (`{ data: existingMilestones }`
    // never looked at `error`), and existingMilestones has always been null. The AI schedule
    // prompt has never seen the milestones that already exist.
    //
    // BEHAVIOUR CHANGE, STATED RATHER THAN SLIPPED IN: with the dead predicate removed this
    // now returns rows, so the prompt will start seeing existing milestones and stop
    // proposing duplicates. That is what the variable name always claimed. Scoping is
    // unaffected: response_id was already validated against
    // `.in("lead_org_id", callerOrgIds)` on partner_rfp_responses twenty lines above, so this
    // reads only milestones belonging to a response the caller owns.
    //
    // Renaming the predicate to org_id or lead_org_id instead would have invented a column
    // and kept the bug. See docs/079-rename-execution-report.md, judgment calls.
    const { data: existingRows } = await supabase
      .from("payment_milestones")
      .select("id, title, amount, currency, due_date, status, notes")
      .eq("response_id", response_id)
    const existingMilestones = (await withRecordNotes(supabase, "payment", existingRows ?? [])).rows.map(({ id: _id, ...m }) => m)

    // The company by its organization, and the profile of its designated contact. vendor_org_id is
    // not a person's id. A guest bid has no organization, so there is nothing to read.
    const { data: vendorOrg } = resp.vendor_org_id
      ? await supabase
          .from("organizations")
          .select("name, primary_contact:profiles!primary_contact_user_id(display_name, full_name, bio, website)")
          .eq("id", resp.vendor_org_id as string)
          .maybeSingle()
      : { data: null }
    const vendorContact = unwrapOne(
      vendorOrg?.primary_contact as unknown as VendorContactRow | VendorContactRow[] | null | undefined
    )

    const projectName = ((project.name || "") as string).trim() || "Project"
    const clientName = ((project.client_name as string | null) || "").trim() || "Client"

    const scopeName = (inbox.scope_item_name || "").trim() || "Scope"
    const scopeDesc = (inbox.scope_item_description || "").trim()
    // Step C: the agency's own estimate, from its RFP record line for a linked row
    // (partner_rfp_inbox.estimated_budget is the vendor's released figure since step C).
    const lineEstimates = await readLineEstimatedBudgets(supabase, "POST /api/agency/msa/ai-schedule", [inbox.rfp_line_id], callerOrgIds)
    const inboxBudget = (agencyEstimateFor(inbox, lineEstimates) || "").trim()
    const inboxTimeline = (inbox.timeline || "").trim()

    const partnerCtx = vendorOrg
      ? [
          `Vendor company: ${vendorOrg.name || "—"}`,
          `Vendor display name: ${vendorContact?.display_name || vendorContact?.full_name || "—"}`,
          vendorContact?.bio ? `Vendor bio: ${vendorContact.bio}` : "",
          vendorContact?.website ? `Website: ${vendorContact.website}` : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "Vendor profile: not available"

    const existingBlock =
      existingMilestones.length > 0
        ? JSON.stringify(existingMilestones, null, 2)
        : "None yet for this awarded response."

    const ptRaw = ((profile as { payment_terms?: string | null } | null)?.payment_terms || "").trim().toLowerCase()
    const ptCustom = ((profile as { payment_terms_custom?: string | null } | null)?.payment_terms_custom || "").trim()
    const netDays: 15 | 30 | 45 | null =
      ptRaw === "net_15" ? 15 : ptRaw === "net_45" ? 45 : ptRaw === "custom" ? null : 30
    const paymentTermsLine =
      ptRaw === "net_15"
        ? "Net 15 (payment due 15 calendar days after invoice date)"
        : ptRaw === "net_45"
          ? "Net 45 (payment due 45 calendar days after invoice date)"
          : ptRaw === "custom" && ptCustom
            ? `Custom: ${ptCustom}`
            : ptRaw === "custom"
              ? "Custom (no detail on file — treat like Net 30 unless the custom text below overrides)"
              : ptRaw === "net_30" || !ptRaw
                ? "Net 30 (default — payment due 30 calendar days after invoice date)"
                : `Stored terms "${ptRaw}" — if not a standard net term, default due dates as Net 30`

    const paymentDueDateRules =
      netDays != null
        ? `The agency pays invoices on Net ${netDays}: for each milestone, first infer the invoice issue date from the project timeline (when that phase is complete, deliverable submitted, or milestone achieved). Set that milestone's due_date to invoice_issue_date + ${netDays} calendar days (output as YYYY-MM-DD).`
        : `The agency uses custom payment terms. Infer invoice issue dates from the timeline; set each milestone due_date to match the custom terms above. If timing is ambiguous, use invoice issue date + 30 calendar days.`

    const prompt = `You are helping a lead agency design a payment milestone schedule for an outsourced scope that was awarded to a vendor.

## 1) Invoice schedule structure (creative production practice)
- Include a substantial **deposit** of roughly **25–50%** of the allocated budget **before work begins**, when budget and timeline reasonably support it.
- Add a **midpoint** milestone tied to a **key deliverable** (e.g. concept approval, first draft, rough cut, or similar gate).
- Hold a **final balance** for **delivery / client approval** or final acceptance.
- If the engagement spans **more than 60 calendar days** from inferred start to end (use inbox timeline, vendor timeline proposal, and scope hints), add **monthly progress billing** milestones between deposit and final payment; each must have notes tying it to a project phase.

## 2) Due dates vs agency payment terms
Agency profile payment terms: ${paymentTermsLine}
${paymentDueDateRules}
${ptRaw === "custom" && ptCustom ? `\nCustom terms detail: ${ptCustom}\n` : ""}

---

Project: ${projectName}
Client: ${clientName}
Scope line item: ${scopeName}
Scope description (if any): ${scopeDesc || "—"}
Inbox estimated budget hint: ${inboxBudget || "—"}
Inbox timeline hint: ${inboxTimeline || "—"}

Vendor's awarded proposal (text):
${(resp.proposal_text as string) || "—"}

Vendor's budget proposal (structured text/JSON as stored):
${(resp.budget_proposal as string) || "—"}

Vendor's timeline proposal (as stored):
${(resp.timeline_proposal as string) || "—"}

${partnerCtx}

Existing milestones already recorded for this awarded response (avoid duplicating unless improving structure):
${existingBlock}

Return a JSON object with key "milestones": an array of 3–8 payment milestones that fit the scope, awarded budget, and timeline. Each milestone must have:
- title: short label (e.g. "Kickoff deposit", "Midpoint — first draft", "Final delivery")
- amount: positive number (numeric only)
- currency: ISO code like USD
- due_date: YYYY-MM-DD (must follow section 2 rules relative to inferred invoice dates)
- notes: one sentence tying amount/timing to deliverables, phase, and (if applicable) net payment terms

Total of suggested amounts should not exceed the implied awarded budget unless the brief clearly allows; align dates with the proposed timeline and payment terms above.`

    const ai = await startOtherAiCall(user.id, supabase)
    const result = await generateText({
      model: "anthropic/claude-sonnet-4-6" as any,
      output: Output.object({
        schema: scheduleOutSchema,
      }),
      prompt,
      temperature: 0.3,
      maxOutputTokens: 4096,
    })

    const parsed = result.output
    if (!parsed?.milestones?.length) {
      console.error("[api/agency/msa/ai-schedule] the model suggested nothing", { code: "empty_answer" })
      return NextResponse.json(
        { error: "AI returned no milestone suggestions", detail: result.text?.slice(0, 500) },
        { status: 500, headers: noStore }
      )
    }

    await ai.used()
    return NextResponse.json({ milestones: parsed.milestones }, { headers: noStore })
  } catch (error) {
    Sentry.captureException(error)
    console.error("[api/agency/msa/ai-schedule]", error)
    const msg = error instanceof Error ? error.message : String(error)
    const missingKey =
      /API key|api key|ANTHROPIC|authentication|401|unauthorized/i.test(msg) &&
      !/Subscription required/i.test(msg)
    return NextResponse.json(
      {
        error: missingKey ? "AI is not configured (missing or invalid API key)." : "Failed to generate schedule",
        detail: process.env.NODE_ENV === "development" ? msg : undefined,
      },
      { status: 500, headers: noStore }
    )
  }
}
