/**
 * GIVING AN AGENCY ACCESS, AND TAKING IT AWAY. The one place that does it: the button in the administrator's
 * email, the approval on the administrator page and the switch in its table all end here.
 *
 * THE CALLER HAS CHECKED THE ADMINISTRATOR. `service` must be the service role: migration 092 refuses a
 * browser session that writes these columns, whoever it belongs to.
 *
 * Access is given to the company, never to a person (organizations.is_paid AND is_lead_agency). Giving it to
 * a vendor makes that company an agency as well; it stays a vendor. The people are emailed only by the call
 * that changed the answer, so doing it twice sends one email.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { buildAgencyAccessEmail, buildAgencyPausedEmail } from "@/lib/access-emails"
import type { GivenPlan } from "@/lib/agency-review"
import { resolveOrgNotificationRecipients, sendToOrgRecipients } from "@/lib/email"
import { resolveOrgIdForUser } from "@/lib/entitlements"
import { getPlanLimits, latestPlanTier, setPlanTier } from "@/lib/usage-tracking"

export type AccessAnswer =
  | { ok: true; isPaid: boolean; changed: boolean; emailed: number; company: string | null }
  | { ok: false; status: number; error: string }

const no = (status: number, error: string): AccessAnswer => ({ ok: false, status, error })

export async function setAgencyAccess(
  service: SupabaseClient,
  opts: { targetUserId: string; give: boolean; plan: GivenPlan | null; adminId: string }
): Promise<AccessAnswer> {
  const orgId = await resolveOrgIdForUser(opts.targetUserId, service)
  if (!orgId) return no(409, "This account is not linked to a company, so nothing was changed. Access is given to a company, not to a person.")

  // The plan first. If it cannot be written nothing has changed yet, and nobody is let in on the wrong one.
  // None named: the plan the agency had, or Starter for a new one.
  const plan = opts.give ? (opts.plan ?? (await latestPlanTier(orgId, service)) ?? "starter") : null
  if (plan) {
    const problem = await setPlanTier(orgId, plan, service)
    if (problem) {
      console.error("[agency-access] plan not written", { orgId, code: problem })
      return no(500, "The plan could not be saved, so nothing was changed. Please try again.")
    }
  }

  const base = service.from("organizations")
  const write = opts.give
    ? base
        .update({ is_paid: true, is_lead_agency: true, updated_at: new Date().toISOString() })
        .eq("id", orgId)
        .or("is_paid.is.null,is_paid.eq.false,is_lead_agency.eq.false")
    : base.update({ is_paid: false, updated_at: new Date().toISOString() }).eq("id", orgId).eq("is_paid", true)
  const { data: changedRows, error } = await write.select("id, name")
  if (error) {
    console.error("[agency-access] not written", { orgId, code: error.code })
    return no(500, "Nothing was changed. Please try again.")
  }

  // No row changed: either it was already so, or there is no such company.
  const { data: now } = await service.from("organizations").select("name, is_paid, is_lead_agency").eq("id", orgId).maybeSingle()
  if (!now) return no(404, "Nothing was changed. The company may no longer exist.")
  const company = (now.name as string | null)?.trim() || null
  const isPaid = now.is_paid === true && now.is_lead_agency === true
  const changed = (changedRows ?? []).length > 0

  // Who decided what, and when. Ids only.
  console.log("[agency-access] decision", {
    decision: opts.give ? "given" : "taken away",
    changed,
    orgId,
    plan,
    administrator: opts.adminId,
    at: new Date().toISOString(),
  })

  let emailed = 0
  if (changed) {
    // The usage record is also what tells "paused" from "never approved" (lib/agency-review.ts). An agency
    // that had access but never used it has none yet.
    if (!opts.give && !(await latestPlanTier(orgId, service))) await setPlanTier(orgId, "starter", service)
    const name = company ?? "Your agency"
    const recipients = await resolveOrgNotificationRecipients(orgId, service)
    emailed = await sendToOrgRecipients(recipients, (recipientName) =>
      plan ? buildAgencyAccessEmail({ recipientName, company: name, plan, limits: getPlanLimits(plan) }) : buildAgencyPausedEmail({ recipientName, company: name })
    )
  }
  return { ok: true, isPaid, changed, emailed, company }
}
