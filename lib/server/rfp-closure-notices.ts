import { orgIdFromColumn } from "@/lib/entitlements"
import type { RfpClosureStatus } from "@/lib/rfp-closure"
import {
  buildBrandedEmailHtml,
  lookupOrgNotificationRecipients,
  sendTransactionalEmail,
  siteBaseUrl,
} from "@/lib/email"
import { notifyRfpClosed, notifyRfpNotSelected } from "@/lib/notifications"
import { closureEmailCopy } from "@/lib/rfp-closure-copy"
import { invitationPath } from "@/lib/auth-journey"

export type ClosureRow = {
  id: string
  vendor_org_id: string | null
  recipient_email: string | null
  scope_item_name: string | null
  project_id: string | null
  invite_token: string | null
}

/**
 * ONE EMAIL AND ONE IN-APP NOTIFICATION PER CLOSED ROW.
 *
 * ---------------------------------------------------------------------------
 * HOW A RECIPIENT IS RESOLVED, AND WHY THE ORDER IS THIS WAY ROUND
 *
 * 1. vendor_org_id set -> lookupOrgNotificationRecipients(). THIS IS THE PATH
 *    THAT RESPECTS THE PREFERENCE TOGGLE: that helper skips any profile whose
 *    notification_preferences.email is exactly false (lib/email.ts). Reading
 *    recipient_email directly would bypass it, which is why that is not the
 *    first branch even though it is the simpler one.
 *
 * 2. Nobody could be FOUND there AND recipient_email is set -> send to
 *    recipient_email, and LOG THAT THE PREFERENCE COULD NOT BE CHECKED. When
 *    people were found and every one of them opted out, nothing is sent:
 *    recipient_email is usually one of those same people.
 *
 * 3. vendor_org_id null -> recipient_email. A manual or magic-link recipient
 *    with no account has no preference to respect. This is the same population
 *    broadcast-rfp already emails directly.
 *
 * ---------------------------------------------------------------------------
 * THE IN-APP HALF HAS A LIMIT THAT IS NOT THIS ROUTE'S TO FIX, AND IT IS STATED
 * RATHER THAN DISCOVERED.
 *
 * The notifications INSERT policy's counterparty arm is
 * current_user_commercial_counterparty_user_ids(), which requires a
 * `partnerships` row between the two organizations at status pending, active or
 * suspended (096:302-327). A vendor reached as a manual recipient or a magic
 * link who never became a partnership IS NOT IN THAT SET, so their bell row is
 * refused by RLS and createOrgNotification returns false.
 *
 * >>> THEY GET THE EMAIL AND NO BELL. That is a pre-existing boundary, widening
 * it is a separate decision on a different predicate, and this function counts
 * the two channels separately so the gap is measurable instead of assumed.
 */
export async function emitClosureNotifications({
  supabase,
  rows,
  status,
  leadOrgId,
  actorUserId,
  route,
  toAnotherVendor = false,
}: {
  supabase: Awaited<ReturnType<typeof import("@/lib/supabase/server").createClient>>
  rows: ClosureRow[]
  status: RfpClosureStatus
  leadOrgId: string
  actorUserId: string
  route: string
  /** Never opened, and the work went to somebody else (lib/server/unopened-requests.ts). */
  toAnotherVendor?: boolean
}): Promise<{ emailed: number; inApp: number; unreachable: number }> {
  let emailed = 0
  let inApp = 0
  let unreachable = 0

  if (rows.length === 0) return { emailed, inApp, unreachable }

  // The agency's own display name, read once for the whole batch. Falls back to
  // a neutral noun rather than an empty string: "  has closed the RFP" is worse
  // than "The lead agency has closed the RFP".
  let agencyName = "The lead agency"
  try {
    const { data: org } = await supabase
      .from("organizations")
      .select("name")
      .eq("id", leadOrgId)
      .maybeSingle<{ name: string | null }>()
    if (org?.name && org.name.trim()) agencyName = org.name.trim()
  } catch (nameErr) {
    console.warn("[api] rfp-closure: could not read the acting organization's name", {
      route, leadOrgId, message: nameErr instanceof Error ? nameErr.message : String(nameErr),
    })
  }

  const baseUrl = siteBaseUrl()
  const alreadyTold = new Set<string>()

  for (const row of rows) {
    const scopeItemName = (row.scope_item_name || "").trim() || "a scope item"
    const copy = closureEmailCopy(status, { agencyName, scopeItemName, toAnotherVendor })

    // ── IN-APP ────────────────────────────────────────────────────────────
    if (row.vendor_org_id) {
      try {
        // `row.id` IS THE CLOSED INBOX ROW, AND IT IS WHY THE BELL ROW IS CLICKABLE TO A
        // RECORD. It comes off the UPDATE's own RETURNING projection above, so it is a row
        // this route just wrote under `.eq("lead_org_id", writeOrgId)` - never a value from
        // the request body. lib/notification-routing.ts turns it into /partner/rfps/{id}.
        const ok =
          status === "closed"
            ? await notifyRfpClosed(supabase, row.vendor_org_id, scopeItemName, agencyName, row.id)
            : await notifyRfpNotSelected(supabase, row.vendor_org_id, scopeItemName, agencyName, row.id, toAnotherVendor)
        if (ok) inApp += 1
      } catch (notifyErr) {
        console.error("[api] rfp-closure: in-app notification threw", {
          route, inboxItemId: row.id, vendorOrgId: row.vendor_org_id, status,
          message: notifyErr instanceof Error ? notifyErr.message : String(notifyErr),
        })
      }
    }

    // ── EMAIL ─────────────────────────────────────────────────────────────
    // {email, name} pairs rather than bare addresses: buildBrandedEmailHtml
    // requires a recipientName, and a greeting that says "Hi ," is worse than
    // one that says "Hi there".
    let addresses: { email: string; name: string }[] = []
    let preferenceChecked = true
    const vendorOrgId = orgIdFromColumn(row.vendor_org_id)
    if (vendorOrgId) {
      const found = await lookupOrgNotificationRecipients(vendorOrgId, supabase, { excludeUserId: actorUserId })
      // Everybody there opted out, or is the person who closed it. Not unreachable: left alone.
      if (found.outcome === "withheld") continue
      addresses = found.recipients.map((r) => ({
        email: r.email,
        name: (r.full_name || r.company_name || "").trim() || "there",
      }))
    }
    if (addresses.length === 0 && row.recipient_email && row.recipient_email.trim()) {
      addresses = [{ email: row.recipient_email.trim(), name: "there" }]
      preferenceChecked = !vendorOrgId
      if (!preferenceChecked) {
        console.warn(
          "[api] rfp-closure: falling back to recipient_email because the vendor organization " +
            "resolved no recipients. The notification_preferences opt-out could NOT be checked " +
            "for this send. See the opt-out ruling in lib/email.ts for why sending anyway is right.",
          { route, inboxItemId: row.id, vendorOrgId: row.vendor_org_id }
        )
      }
    }

    if (addresses.length === 0) {
      unreachable += 1
      console.error(
        "[api] rfp-closure: the request was closed and NOBODY COULD BE TOLD. No resolvable " +
          "recipient on the vendor organization and no recipient_email on the row.",
        { route, inboxItemId: row.id, vendorOrgId: row.vendor_org_id, status }
      )
      continue
    }

    for (const to of addresses) {
      // Two rows of one closure can reach the same person about the same scope: tell them once.
      const told = `${to.email.trim().toLowerCase()} ${scopeItemName}`
      if (alreadyTold.has(told)) continue
      alreadyTold.add(told)
      try {
        const sent = await sendTransactionalEmail({
          to: to.email,
          subject: copy.subject,
          html: buildBrandedEmailHtml({
            title: copy.title,
            recipientName: to.name,
            body: copy.body,
            ctaText: "View this request",
            // THE EMAIL LANDS ON THE SAME RECORD THE BELL DOES.
            //
            // It used to land on /partner/rfps, which is the OPEN list -
            // components/partner-rfp-surface.tsx partitions closed rows out of it, so the
            // mail about a closed request took its recipient to a list defined as not
            // containing that request. docs/notification-routing-report.md section 4 flagged
            // it as the worse half of the in-app/email pair and left it, because no
            // identifier was being carried. One now is, so the two channels agree rather
            // than this run widening the gap it was sent to close.
            //
            // An invitation nobody has taken up may have been sent to a person with no
            // account, and a sign-in page is a dead end for them. Their own invitation page
            // says the request has closed, and opens it for whoever does sign in.
            ctaUrl: `${baseUrl}${!row.vendor_org_id && row.invite_token ? invitationPath(row.invite_token) : `/partner/rfps/${encodeURIComponent(row.id)}`}`,
          }),
        })
        if (sent) emailed += 1
      } catch (emailErr) {
        console.error("[api] rfp-closure: Resend send failed", {
          route, inboxItemId: row.id, status,
          message: emailErr instanceof Error ? emailErr.message : String(emailErr),
        })
      }
    }
  }

  return { emailed, inApp, unreachable }
}
