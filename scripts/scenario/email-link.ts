/**
 * A LINK FROM A SIGN-IN EMAIL, as our templates write it (docs/supabase-email-templates.md), and what a person
 * does with it: opens it, and presses the button. Making a link here sends no email.
 */
import type { Ctx } from "./scenario"
import type { ApiResult } from "./actors"

const NAME = "ligament-email-link"

/** Opens the link in a browser that never saw the site. Nothing is used up by it. */
export async function openEmailLink(c: Ctx, link: string): Promise<{ opened: ApiResult; press: () => Promise<ApiResult> }> {
  const opened = await c.attemptAs(null, "GET", link, undefined, { logPath: "/auth/callback" })
  const at = new URL(opened.location ?? "/nowhere", "http://site.invalid")
  const cookie = opened.setCookies.find((s) => s.startsWith(`${NAME}=`))
  if (at.pathname !== "/auth/continue" || !cookie) throw new Error(`the link in the email led to ${at.pathname}`)
  if (!/httponly/i.test(cookie) || !/samesite=lax/i.test(cookie)) throw new Error("the proof of the link is kept without protection")
  if (/token_hash/.test(at.search)) throw new Error("the proof of the link is in the address of a page")
  const kept = [cookie.split(";")[0]]
  return {
    opened,
    press: async () => {
      const page = await c.attemptAs(null, "GET", at.pathname + at.search, undefined, { extraCookies: kept, logPath: at.pathname })
      const action = /<form[^>]*\baction="([^"]+)"/.exec(page.text)?.[1]?.replace(/&amp;/g, "&")
      if (page.status !== 200 || !action) throw new Error(`the page with the button answered ${page.status}${action ? "" : " and has no button"}`)
      return c.attemptAs(null, "POST", action, undefined, { extraCookies: kept, logPath: "/auth/callback" })
    },
  }
}

/** Two looks by a mail scanner, then the person in another browser. */
export async function followEmailLink(c: Ctx, link: string): Promise<ApiResult> {
  await openEmailLink(c, link)
  await openEmailLink(c, link)
  return (await openEmailLink(c, link)).press()
}
