import { createClient } from "@supabase/supabase-js"
import * as Sentry from "@sentry/nextjs"
import { verifyGrantAccessToken } from "@/lib/grant-access-token"
import { requireAdminRole } from "@/lib/api-auth"
import { GIVEN_PLANS, isGivenPlan, PLAN_NAMES } from "@/lib/agency-review"
import { setAgencyAccess } from "@/lib/server/agency-access"
import { getPlanLimits } from "@/lib/usage-tracking"

/**
 * Why this route is shaped the way it is.
 *
 * It is the "Grant Access" button inside the new-signup notification email sent to
 * hello@withligament.com by app/api/admin/notify-new-user. That makes it human-invoked, but
 * invoked by clicking a link in an inbox rather than from a page inside the app.
 *
 * The defect fixed here is NOT a secret in the query string. The query string carries a
 * user-scoped HMAC-SHA256 signature with a 24 hour expiry, compared with timingSafeEqual
 * (lib/grant-access-token.ts); GRANT_ACCESS_SECRET itself never leaves the server. The real
 * defect was that GET performed the write. Anything that follows a link without a human
 * deciding to - a mail scanner, a corporate security gateway, a link preview unfurler, a
 * browser prefetcher - silently granted paid access simply by touching the URL.
 *
 * So the two verbs are split:
 *   GET  verifies the token and renders a confirmation form. It mutates nothing, which
 *        makes it safe for anything that follows links automatically.
 *   POST performs the grant, and additionally requires an admin session. There is no
 *        query-string path that still writes.
 *
 * Check order is deliberate: the token is verified before the session, so a caller without
 * a valid token always gets the same generic "invalid or expired" 403 and cannot use this
 * route to probe for the existence of an admin surface. The more descriptive sign-in
 * message is only reachable by someone already holding a valid, unexpired, correctly
 * signed token.
 */

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function htmlResponse(html: string, status = 200) {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  })
}

function page(title: string, heading: string, bodyHtml = "", status = 200) {
  return htmlResponse(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="font-family: Arial, sans-serif; padding: 40px; color: #111827;">
    <h1 style="font-size: 24px; margin-bottom: 12px;">${escapeHtml(heading)}</h1>
    ${bodyHtml}
  </body>
</html>`,
    status
  )
}

/** Single generic failure for every bad, expired, tampered or missing token. */
function invalidLinkResponse() {
  return page(
    "This link no longer works",
    "This link no longer works.",
    `<p style="font-size: 16px; margin: 0;">It stops 24 hours after the sign-up. Nothing was changed. Approve the agency on the <a href="/admin/users">administrator page</a> instead.</p>`,
    403
  )
}

function readParams(url: string) {
  const { searchParams } = new URL(url)
  return {
    userId: searchParams.get("user_id")?.trim() || "",
    token: searchParams.get("token")?.trim() || "",
  }
}

function tokenIsValid(userId: string, token: string): boolean {
  if (!userId || !token) return false
  try {
    return verifyGrantAccessToken(userId, token)
  } catch {
    return false
  }
}

/** Renders the confirmation form. Performs no write of any kind. */
export async function GET(req: Request) {
  try {
    const { userId, token } = readParams(req.url)
    if (!tokenIsValid(userId, token)) return invalidLinkResponse()

    const plans = GIVEN_PLANS.map((plan, i) => {
      const { projectsLimit, analysesLimit } = getPlanLimits(plan)
      return `<label style="display: block; font-size: 16px; margin: 0 0 12px;">
        <input type="radio" name="plan" value="${plan}"${i === 0 ? " checked" : ""} />
        <strong>${PLAN_NAMES[plan]}</strong>: ${projectsLimit} active projects, ${analysesLimit} AI analyses a month
      </label>`
    }).join("")

    const form = `
    <p style="font-size: 16px; margin: 0 0 24px; max-width: 560px;">
      The whole company can start at once and is told so by email. You must be signed in to Ligament
      as an administrator in this browser.
    </p>
    <form method="POST" action="/api/admin/grant-access">
      <input type="hidden" name="user_id" value="${escapeHtml(userId)}" />
      <input type="hidden" name="token" value="${escapeHtml(token)}" />
      <fieldset style="border: 0; padding: 0; margin: 0 0 24px;">
        <legend style="font-size: 16px; font-weight: bold; margin-bottom: 12px;">Plan</legend>
        ${plans}
      </fieldset>
      <button type="submit" style="font-size: 16px; padding: 12px 20px; border: 0; border-radius: 8px; background: #0C3535; color: #ffffff; cursor: pointer;">
        Approve
      </button>
    </form>`

    return page("Approve this agency", "Approve this agency", form)
  } catch (error) {
    Sentry.captureException(error)
    return invalidLinkResponse()
  }
}

/** Performs the grant. Requires a valid token AND an admin session. */
export async function POST(req: Request) {
  try {
    // The form posts url-encoded; accept a JSON body too so the route stays scriptable.
    let userId = ""
    let token = ""
    let plan: unknown = null
    const contentType = req.headers.get("content-type") || ""
    if (contentType.includes("application/json")) {
      const body = await req.json().catch(() => ({}))
      userId = String(body?.user_id || "").trim()
      token = String(body?.token || "").trim()
      plan = body?.plan
    } else {
      const form = await req.formData().catch(() => null)
      userId = String(form?.get("user_id") || "").trim()
      token = String(form?.get("token") || "").trim()
      plan = form?.get("plan")
    }

    // Token before session, so a caller without a valid token learns nothing.
    if (!tokenIsValid(userId, token)) return invalidLinkResponse()

    const auth = await requireAdminRole()
    if (!auth.authorized) {
      return page(
        "Sign in required",
        "Sign in as an administrator to continue.",
        `<p style="font-size: 16px; margin: 0;">Sign in to Ligament in this browser, then open the link in the email again. Nothing was changed. The link works for 24 hours after it was sent.</p>`,
        auth.response.status
      )
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !serviceRoleKey) return invalidLinkResponse()

    // Service role is still required after the gate: the target is an arbitrary signup that
    // the admin has no partnership or ownership relationship with, so no profiles policy
    // grants a write to that row through the session client.
    const supabase = createClient(supabaseUrl, serviceRoleKey)
    const given = await setAgencyAccess(supabase, {
      targetUserId: userId,
      give: true,
      plan: isGivenPlan(plan) ? plan : null,
      adminId: auth.user.id,
    })
    if (!given.ok) return page("Not approved", "Not approved.", `<p style="font-size: 16px; margin: 0;">${escapeHtml(given.error)}</p>`, given.status)

    const company = escapeHtml(given.company || "This company")
    const told = given.emailed
      ? "We emailed them that they can start."
      : given.changed
        ? "The email to them could not be sent, so please write to them yourself."
        : "They already had access, so no email was sent."
    return page(
      given.changed ? "Approved" : "Already approved",
      given.changed ? `${given.company || "This company"} can start.` : `${given.company || "This company"} already had access.`,
      `<p style="font-size: 16px; margin: 0;">${company}: ${told} See everyone on the <a href="/admin/users">administrator page</a>.</p>`
    )
  } catch (error) {
    Sentry.captureException(error)
    return invalidLinkResponse()
  }
}
