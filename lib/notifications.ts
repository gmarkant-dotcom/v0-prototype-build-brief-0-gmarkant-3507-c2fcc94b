import { SupabaseClient, createClient as createServiceClient } from "@supabase/supabase-js"

/**
 * WHO RECEIVES AN IN-APP NOTIFICATION UNDER THE ORGANIZATION MODEL.
 *
 * RULED: EVERY MEMBER OF THE ORGANIZATION. One rule, used at all sixteen call sites.
 *
 * Why not the primary contact. `notifications` is USER-SCOPED in its own policies and
 * always has been - SELECT and UPDATE are both `user_id = auth.uid()`, so a row addressed
 * to anyone else is invisible to you. It is an in-app inbox, not an outbound message.
 * Addressing it to one designated person means the colleague who actually does the work
 * never learns the RFP arrived. Access to the underlying data is granted by MEMBERSHIP
 * everywhere in migration 079, so the notification about that data has to follow
 * membership too, or the two disagree.
 *
 * Why not "a specific person". There is no column that names one, other than
 * primary_contact_user_id, which exists for OUTBOUND correspondence: one email address so
 * a company is not mailed N times. An in-app row has no such cost.
 *
 * This matches resolveOrgNotificationRecipients() in lib/email.ts exactly, which already
 * fans out over org_members for the email side. Two different answers to "who is the
 * company" across two channels would be the same class of bug this whole migration exists
 * to close.
 *
 * THE BUG THIS REPLACES. Sixteen call sites passed an ORGANIZATION id straight into
 * `notifications.user_id`. That is live-correct today only because every organization
 * backfilled by 079 carries its founding user's id, so the two coincide for the sixteen
 * accounts that exist. It becomes wrong the moment an organization is created after 079,
 * because PHASE 12 mints gen_random_uuid() for those - a user id that belongs to nobody.
 *
 * ---------------------------------------------------------------------------
 * WHY THE MEMBER LOOKUP RUNS ON THE SERVICE ROLE
 *
 * Replacing those call sites was necessary and was not sufficient, because the fan-out
 * could not actually happen on the caller's own client. `org_members` carries exactly one
 * SELECT policy, and it is self-row-only:
 *
 *   "Members read their own membership row"  SELECT  USING (user_id = auth.uid())
 *
 * 079:1731 calls that out as deliberate - a policy on org_members that subqueries
 * org_members recurses to 42P17, so the self-row form is what keeps recursion out of
 * production. The consequence for this file is total:
 *
 *   - Notifying a COUNTERPARTY organization - which is what almost every call site here
 *     does, an agency telling a vendor they won, a vendor telling an agency a bid landed -
 *     matched ZERO rows, because the caller holds no membership row in the other company.
 *     The fallback below then fired and addressed the organization id itself.
 *   - Notifying the caller's OWN organization matched exactly ONE row, the caller's. So
 *     "EVERY MEMBER OF THE ORGANIZATION", the ruling this file opens with, could never
 *     have been carried out on a session client even in the best case. A colleague was
 *     never going to be notified of anything.
 *
 * So the read runs on the service role, in the narrow shape lib/server/account-existence.ts
 * already established: one query, for user ids belonging to one organization the caller has
 * already been authorized to act on by the route that got here. No row and no field is
 * returned to any caller, and nothing about WHO may act is decided here - only who is told.
 *
 * ---------------------------------------------------------------------------
 * THE FALLBACK IS GONE, NOT RELOCATED
 *
 * It used to return `[orgId]` on an empty read, addressing an organization id as a user id.
 * With a read that can actually see rows, empty means the organization genuinely has no
 * members - and every organization has at least one by construction: 079:366 backfills an
 * owner row for every profile, and the PHASE 12 signup trigger (079:1918) inserts one for
 * every account created since. An empty result is therefore a broken invariant, and writing
 * a notification nobody can read is not a repair for it. It logs and writes nothing.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS DOES NOT FIX: THE INSERT POLICY. Still Greg's call, still unchanged.
 *
 * See the note on createOrgNotification(). Resolving the right recipients does not grant
 * the right to write to them: the live INSERT policy is
 * `user_id = auth.uid() OR user_id IN (current_user_active_counterparty_user_ids())`, and
 * that helper is active-partnership-only (079:779-803). For an ACTIVE partnership the
 * resolved ids are exactly the ids that helper returns, so those notifications now land,
 * and land for every member instead of for one coincidental id. For a pending or terminated
 * one they are still refused, exactly as they are today.
 */

/**
 * A service-role client, or null when the environment has not configured one.
 *
 * Narrow by construction and by use: the only query issued through it in this module is the
 * org_members read below. See the header for why the caller's own client cannot perform it.
 * Built per call rather than memoized at module scope so that importing this file never has
 * a side effect - several of the importers are route modules that Next may evaluate during
 * a build, where the key is legitimately absent.
 */
function getServiceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createServiceClient(url, key, { auth: { persistSession: false } })
}

/**
 * Every member of an organization, as user ids. Empty when there is nobody to tell.
 *
 * `supabase` is accepted and used only as the degraded path when no service role is
 * configured. It cannot answer this question correctly - org_members is self-row-only - so
 * a caller reaching that branch gets a logged error rather than a plausible wrong answer.
 */
export async function resolveOrgMemberUserIds(
  supabase: SupabaseClient,
  orgId: string | null | undefined
): Promise<string[]> {
  if (!orgId) return []

  const service = getServiceClient()
  if (!service) {
    console.error(
      "[notifications] SUPABASE_SERVICE_ROLE_KEY is not configured, so org_members cannot " +
        "be read past its self-row-only SELECT policy. Falling back to the caller's client, " +
        "which resolves at most the caller themselves and nobody at a counterparty.",
      { orgId }
    )
  }

  const { data: members, error } = await (service ?? supabase)
    .from("org_members")
    .select("user_id")
    .eq("org_id", orgId)

  if (error) {
    console.error("[notifications] org_members lookup failed", {
      orgId,
      code: error.code,
      message: error.message,
      usedServiceRole: Boolean(service),
    })
    return []
  }

  const userIds = ((members ?? []) as Array<{ user_id?: string | null }>)
    .map((m) => m.user_id)
    .filter((id): id is string => Boolean(id))

  if (userIds.length === 0) {
    // Not a fallback point. Every organization has an owner row - 079:366 for the sixteen
    // backfilled ones, the PHASE 12 signup trigger for every one since - so an empty read
    // through the service role means the organization id is wrong or that invariant is
    // broken. Addressing the organization id as a user id, which is what used to happen
    // here, repairs neither and writes a row its own recipient cannot select.
    console.error(
      "[notifications] organization resolved no members. Every organization is created with " +
        "an owner row, so this is a bad organization id or a broken invariant - not a " +
        "reason to address the organization id as a user id. Nothing written.",
      { orgId, usedServiceRole: Boolean(service) }
    )
  }

  return userIds
}

interface CreateOrgNotificationParams {
  supabase: SupabaseClient
  /** An ORGANIZATION id. Never a user id. */
  orgId: string | null | undefined
  type: NotificationType
  title: string
  message?: string
  link?: string
  data?: Record<string, any>
  /** For the log line when nobody resolves. */
  site: string
  /** The person who acted. They are never told about their own action. */
  excludeUserId?: string | null
  /**
   * Write with the service role, as the guest routes do. Only for a route whose own check or database
   * function has already let the caller act on a company it no longer works with (129: an invoice for
   * awarded work): the insert policy admits current relationships only.
   */
  asServer?: boolean
}

/**
 * Notify every member of an organization. One row per member.
 *
 * RLS NOTE. THREE ARMS SINCE 094, NOT TWO. On the session client the insert must satisfy
 *
 *   user_id = auth.uid()
 *   OR user_id IN (current_user_org_member_user_ids())          -- added by 094
 *   OR user_id IN (current_user_active_counterparty_user_ids())
 *
 * WHAT 094 CLOSED. The own-organization case. The fan-out below addresses every member of
 * an organization, and before 094 the caller's own row landed on the first arm while every
 * COLLEAGUE'S row was refused by both - which is why the retry loop further down logs
 * "delivered to some recipients, refused for others". 094 added the middle arm and that
 * case now delivers in full. It is applied.
 *
 * WHAT IS STILL OPEN, AND IT IS THE COUNTERPARTY ARM ONLY.
 * current_user_active_counterparty_user_ids() is the ACTIVE-only counterparty set
 * (079:779-804). So notifying a counterparty across a partnership that is pending or
 * terminated - an invitation, or a decline - is still refused for every recipient. That is
 * a PRE-EXISTING gap, written up in docs/079-embed-closure-report.md and as OPEN-G in
 * docs/refusals-and-notifications-report.md. Widening it is a separate decision on a
 * different predicate; 094 deliberately did not touch it.
 *
 * SEPARATELY, AND NOT AN RLS MATTER AT ALL: migration 095 widens the notifications_type_check
 * CHECK constraint to the eleven types this file declares. Before it is applied,
 * partnership_declined, onboarding_deployed and bid_submitted raise 23514 and write nothing
 * NO MATTER WHICH CLIENT IS USED - a CHECK constraint is not RLS, so the service-role call
 * sites (the guest token routes) fail on it too, even though they bypass every policy above.
 */
export async function createOrgNotification({
  supabase,
  orgId,
  type,
  title,
  message,
  link,
  data = {},
  site,
  excludeUserId,
  asServer = false,
}: CreateOrgNotificationParams): Promise<boolean> {
  const members = await resolveOrgMemberUserIds(supabase, orgId)
  const userIds = excludeUserId ? members.filter((id) => id !== excludeUserId) : members
  // The actor was the only member: nobody is left to tell, and that is not a fault.
  if (members.length > 0 && userIds.length === 0) return false
  const writer = (asServer ? getServiceClient() : null) ?? supabase

  if (userIds.length === 0) {
    console.warn("[notifications] resolved no recipients, nothing written", { site, orgId, type })
    return false
  }

  const row = (userId: string) => ({ user_id: userId, type, title, message, link, data })

  const { error } = await writer.from("notifications").insert(userIds.map(row))
  if (!error) return true

  // ONE BATCH, ALL-OR-NOTHING. A multi-row INSERT is a single statement, so a WITH CHECK
  // failure on any one row aborts the whole thing and rolls the rest back. That did not
  // matter while this resolved a single id; it matters now that it resolves a real member
  // list, because the INSERT policy is per recipient - `user_id = auth.uid() OR user_id IN
  // (current_user_active_counterparty_user_ids())` - and a mixed batch is entirely possible:
  // notifying your own organization permits your row and refuses every colleague's, which
  // would have discarded your own notification along with theirs.
  //
  // So retry one at a time and deliver what is permitted. Partial delivery beats none, and
  // the count that landed is logged rather than inferred. This does NOT widen anything: each
  // row faces the same policy it faced inside the batch.
  const settled = await Promise.all(
    userIds.map(async (userId) => {
      const { error: rowError } = await writer.from("notifications").insert(row(userId))
      return rowError ? { userId, rowError } : null
    })
  )
  const refused = settled.filter((r): r is NonNullable<(typeof settled)[number]> => r !== null)

  if (refused.length === userIds.length) {
    console.error("[notifications] org notification insert failed for every recipient", {
      site,
      orgId,
      type,
      recipientCount: userIds.length,
      code: refused[0]?.rowError?.code ?? error.code,
      message: refused[0]?.rowError?.message ?? error.message,
    })
    return false
  }

  if (refused.length > 0) {
    console.warn("[notifications] org notification delivered to some recipients, refused for others", {
      site,
      orgId,
      type,
      delivered: userIds.length - refused.length,
      refused: refused.length,
      code: refused[0]?.rowError?.code,
      message: refused[0]?.rowError?.message,
    })
  }

  return true
}

export type NotificationType = 
  | 'partnership_invitation'
  | 'partnership_accepted'
  | 'partnership_declined'
  | 'project_assignment'
  | 'project_accepted'
  | 'project_declined'
  | 'new_message'
  | 'document_uploaded'
  | 'project_awarded'
  | 'onboarding_deployed'
  | 'bid_submitted'
  // R7, migration 099. TWO TYPES AND NOT ONE WITH A FLAG, because a bell cannot
  // branch on a payload it does not read, and because these are DIFFERENT
  // MESSAGES: an RFP that closed for everyone is not a rejection, and a vendor
  // who was specifically not chosen is not a casualty of a cancelled project.
  //
  // NEITHER IS 'bid_declined' and there is no such type: both of these reach a
  // vendor who NEVER BID. Naming follows 095's convention, <subject>_<outcome>.
  //
  // >>> BOTH RAISE 23514 UNTIL MIGRATION 099 IS APPLIED, inside
  // createOrgNotification, which catches and returns false while the handler
  // still returns 200. The vendor gets the email and no bell and nobody is told.
  | 'rfp_closed'
  | 'rfp_not_selected'
  // Migration 129. A vendor's invoice: sent (to the agency), accepted or returned (to the vendor).
  | 'invoice_submitted'
  | 'invoice_accepted'
  | 'invoice_returned'

interface CreateNotificationParams {
  supabase: SupabaseClient
  userId: string
  type: NotificationType
  title: string
  message?: string
  link?: string
  data?: Record<string, any>
}

export async function createNotification({
  supabase,
  userId,
  type,
  title,
  message,
  link,
  data = {}
}: CreateNotificationParams) {
  const { error } = await supabase
    .from('notifications')
    .insert({
      user_id: userId,
      type,
      title,
      message,
      link,
      data
    })

  if (error) {
    console.error('[notifications] Error creating notification:', error)
  }

  return !error
}

// Helper functions for common notification types.
//
// EVERY ONE OF THESE TAKES AN ORGANIZATION ID, not a user id, and fans out over that
// organization's members. The parameter names say so. See the ruling at the top of this
// file. The only entry point that still takes a user id is createNotification() itself,
// and after this change nothing in the repository calls it with anything else.
export async function notifyPartnershipInvitation(
  supabase: SupabaseClient,
  vendorOrgId: string,
  agencyName: string,
  partnershipId: string
) {
  return createOrgNotification({
    supabase,
    orgId: vendorOrgId,
    site: 'notifyPartnershipInvitation',
    type: 'partnership_invitation',
    title: 'New Partnership Invitation',
    message: `${agencyName} has invited you to become a vendor.`,
    link: '/partner/invitations',
    data: { partnershipId, agencyName }
  })
}

export async function notifyPartnershipAccepted(
  supabase: SupabaseClient,
  leadOrgId: string,
  partnerName: string,
  partnershipId: string
) {
  return createOrgNotification({
    supabase,
    orgId: leadOrgId,
    site: 'notifyPartnershipAccepted',
    type: 'partnership_accepted',
    title: 'Partnership Accepted',
    message: `${partnerName} has accepted your partnership invitation.`,
    link: '/agency/pool',
    data: { partnershipId, partnerName }
  })
}

export async function notifyPartnershipDeclined(
  supabase: SupabaseClient,
  leadOrgId: string,
  partnerName: string,
  partnershipId: string
) {
  return createOrgNotification({
    supabase,
    orgId: leadOrgId,
    site: 'notifyPartnershipDeclined',
    type: 'partnership_declined' as NotificationType,
    title: 'Partnership Declined',
    message: `${partnerName} has declined your partnership invitation.`,
    link: '/agency/pool',
    data: { partnershipId, partnerName }
  })
}

export async function notifyProjectAssignment(
  supabase: SupabaseClient,
  vendorOrgId: string,
  projectName: string,
  agencyName: string,
  assignmentId: string,
  projectId: string
) {
  return createOrgNotification({
    supabase,
    orgId: vendorOrgId,
    site: 'notifyProjectAssignment',
    type: 'project_assignment',
    title: 'New Project Assignment',
    message: `${agencyName} has invited you to bid on "${projectName}".`,
    link: `/partner/projects/${projectId}`,
    data: { assignmentId, projectId, projectName, agencyName }
  })
}

export async function notifyProjectResponse(
  supabase: SupabaseClient,
  leadOrgId: string,
  partnerName: string,
  projectName: string,
  accepted: boolean,
  projectId: string
) {
  return createOrgNotification({
    supabase,
    orgId: leadOrgId,
    site: 'notifyProjectResponse',
    type: accepted ? 'project_accepted' : 'project_declined',
    title: accepted ? 'Project Bid Accepted' : 'Project Bid Declined',
    message: `${partnerName} has ${accepted ? 'accepted' : 'declined'} the invitation to bid on "${projectName}".`,
    link: `/agency/bids`,
    data: { projectId, projectName, partnerName, accepted }
  })
}

export async function notifyBidSubmitted(
  supabase: SupabaseClient,
  leadOrgId: string,
  vendorNameOrEmail: string,
  scopeItemName: string,
  responseId: string,
  isRevision: boolean,
  /** Whether an email goes with this one. lib/server/bid-notices.ts reads it to send one an hour at most. */
  emailed = true
) {
  return createOrgNotification({
    supabase,
    orgId: leadOrgId,
    site: 'notifyBidSubmitted',
    type: 'bid_submitted',
    title: isRevision ? 'Vendor Bid Updated' : 'New Vendor Bid',
    message: `${vendorNameOrEmail} ${isRevision ? "updated their bid" : "submitted a bid"} on "${scopeItemName}".`,
    link: `/agency/bids`,
    data: { responseId, scopeItemName, vendorNameOrEmail, isRevision, emailed }
  })
}

export async function notifyProjectAwarded(
  supabase: SupabaseClient,
  vendorOrgId: string,
  projectName: string,
  agencyName: string,
  projectId: string
) {
  return createOrgNotification({
    supabase,
    orgId: vendorOrgId,
    site: 'notifyProjectAwarded',
    type: 'project_awarded',
    title: 'Project Awarded!',
    message: `Congratulations! ${agencyName} has awarded you the project "${projectName}".`,
    link: `/partner/projects/${projectId}`,
    data: { projectId, projectName, agencyName }
  })
}

/**
 * R7. THE OPPORTUNITY ENDED, FOR EVERYONE.
 *
 * THE COPY IS THE POINT AND THIS ONE MUST NOT READ AS A REJECTION. A vendor on a
 * closed RFP was not turned down; the request stopped existing. The message says
 * so explicitly ("This is not a decision about your company") because a vendor
 * reading "closed" with no other context will assume it was about them, and a
 * platform that leaves them to assume that has made their working relationship
 * worse for no reason.
 *
 * It also says the record survives, because the alternative reading of a request
 * disappearing from a queue is that it was deleted. R7 is explicit that closure
 * and deletion are different events and the vendor must be able to tell.
 */
export async function notifyRfpClosed(
  supabase: SupabaseClient,
  vendorOrgId: string,
  scopeItemName: string,
  agencyName: string,
  inboxId: string
) {
  return createOrgNotification({
    supabase,
    orgId: vendorOrgId,
    site: 'notifyRfpClosed',
    type: 'rfp_closed',
    title: 'An RFP you were invited to has closed',
    message: `${agencyName} has closed the RFP for "${scopeItemName}". It is not taking bids from anyone now, so there is nothing further for you to do on it.`,
    link: '/partner/rfps',
    // inboxId IS THE CLOSED ROW ITSELF, AND IT IS WHAT MAKES THIS ROW CLICKABLE TO A RECORD.
    // See the note on notifyRfpNotSelected below, which applies identically to both.
    data: { inboxId, scopeItemName, agencyName },
  })
}

/**
 * R7. THIS VENDOR SPECIFICALLY WAS NOT CHOSEN.
 *
 * THE OTHER HALF OF THE PAIR, AND IT MUST NOT READ LIKE THE FIRST ONE. This one
 * IS about them, and pretending otherwise would be worse than saying it plainly.
 * What it scopes instead is the BLAST RADIUS: this one request, not the
 * relationship, and not the other RFPs the same agency will send.
 *
 * It does not say "declined", anywhere, in any casing. `declined` in this product
 * means a vendor who submitted a bid and lost. This vendor did not bid, and
 * telling them their bid was declined would be telling them about a bid that
 * does not exist.
 */
export async function notifyRfpNotSelected(
  supabase: SupabaseClient,
  vendorOrgId: string,
  scopeItemName: string,
  agencyName: string,
  inboxId: string,
  toAnotherVendor = false
) {
  return createOrgNotification({
    supabase,
    orgId: vendorOrgId,
    site: 'notifyRfpNotSelected',
    type: 'rfp_not_selected',
    title: 'Update on a request from ' + agencyName,
    message: toAnotherVendor
      ? `${agencyName} has given "${scopeItemName}" to another vendor. There is nothing further for you to do on it.`
      : `${agencyName} has decided not to move forward with your company on "${scopeItemName}". They are not expecting a response from you on it.`,
    link: '/partner/rfps',
    /**
     * >>> inboxId IS REQUIRED, NOT OPTIONAL, AND THAT IS THE POINT.
     *
     * These two types were the only cell in the notification-routing table where a record
     * destination was AVAILABLE and missed: the caller already holds the closed row's own id
     * (app/api/agency/rfp-closure/route.ts, `row.id` inside emitClosureNotifications) and
     * simply did not pass it. lib/notification-routing.ts reads `data.inboxId` and sends the
     * vendor to /partner/rfps/{inboxId} - the request the notification is actually about -
     * rather than to a Closed TAB they then have to search.
     *
     * A REQUIRED PARAMETER RATHER THAN AN OPTIONAL ONE because the alternative fails
     * silently: an emitter added later that forgets it would compile, write a row, and route
     * to the list, and nobody would learn that it had happened. TypeScript refusing to
     * compile is the only signal in this shape that anyone actually sees. The routing module
     * still tolerates a missing or non-uuid value at READ time, because rows written before
     * this shipped have none and cannot be backfilled.
     *
     * IT IS NOT AN AUTHORIZATION GRANT. The id names a row; it does not open one. The
     * destination re-verifies ownership itself - /api/partner/rfps/[id] resolves
     * resolveCallerOrgIds() and runs partnerCanAccessPartnerRfpInbox(), and answers a refused
     * id and a nonexistent id with the same 404.
     */
    data: { inboxId, scopeItemName, agencyName },
  })
}
