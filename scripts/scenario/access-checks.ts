/**
 * How a new agency gets in: it waits, a person at Ligament approves it on a plan, it is told once, and it can be
 * paused without losing anything. The administrator is one more fictional person of the run.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { createServerClient } from "@supabase/ssr"
import { createClient } from "@supabase/supabase-js"
import type { Actor } from "./actors"
import { loadConfig } from "./config"
import type { Check, Ctx } from "./scenario"
import { fail, notRun, pass } from "./checks"
import { followEmailLink, openEmailLink } from "./email-link"

const NO_CAPTURE = "email capture is only available against the local scenario server (pnpm scenario:serve)"

/** An administrator for this run only. Nobody can become one through the app, so the flag is set here. */
export async function addAdministrator(c: Ctx, suffix: string): Promise<Actor> {
  const admin = await c.addVendor(suffix, "Sam Whitlock", "Ligament Desk (test)")
  const { error } = await c.service.from("profiles").update({ is_admin: true }).eq("id", admin.userId)
  if (error) throw new Error(`could not make an administrator (${error.code})`)
  c.repair("profiles.is_admin: one fictional person of this run is an administrator, which the app offers no way to become")
  return admin
}

const mailsTo = (c: Ctx, address: string) => (c.emails() ?? []).filter((e) => e.recipients.some((r) => r.address === address))
const flags = (c: Ctx, who: Actor, target: Actor, body: Record<string, unknown>) => c.attemptAs(who, "PATCH", `/api/admin/users/${target.userId}/flags`, body)
const listed = async (c: Ctx, admin: Actor, who: Actor) => {
  const res = await c.attemptAs(admin, "GET", "/api/admin/users")
  return (res.json?.users ?? []).find((u: { id: string }) => u.id === who.userId) as { access: string | null; plan: string | null; org_id: string; address_confirmed: boolean | null } | undefined
}
/** Something the wall must stop, and something it must allow again. */
const addClient = (c: Ctx, who: Actor, name: string) => c.attemptAs(who, "POST", "/api/agency/clients", { name })

const newAgencyWaits: Check = {
  id: "access.approval",
  says: "A new agency waits, is approved on the plan the administrator chose, is told once, is paused and restored, and loses nothing",
  check: async (c) => {
    if (!c.emails()) return notRun(NO_CAPTURE)
    const problems: string[] = []
    const [admin, agency, patient] = await Promise.all([
      addAdministrator(c, "desk"),
      c.addAgency("waiting", "Rowan Blake", "Juniper Lane Studio (test)"),
      c.addAgency("patient", "Ira Solberg", "Marrow and Tide (test)"),
    ])
    if (agency.orgId === agency.userId) problems.push("the new agency is of the old kind")

    const early = await addClient(c, agency, "Tallow and Fern (test)")
    if (early.status !== 402 || !/reviewing your agency/.test(early.json?.error ?? "")) problems.push(`before approval a client could be added, or the refusal says nothing (${early.status})`)
    const page = await c.attemptAs(agency, "GET", "/agency/dashboard")
    if (page.status !== 200 || /paid lead-agency/.test(page.text)) problems.push("the page a waiting agency meets speaks of a paid account")
    if ((await listed(c, admin, agency))?.access !== "waiting") problems.push("the administrator does not see them waiting")

    // Nobody but an administrator, not even for themselves.
    for (const [who, name] of [[agency, "the agency itself"], [c.actors.agencyAdmin, "another agency"]] as const) {
      const res = await flags(c, who, agency, { is_paid: true, plan: "professional" })
      if (res.status !== 403) problems.push(`${name} approving answered ${res.status}`)
    }
    const odd = await flags(c, admin, agency, { is_paid: true, plan: "enterprise" })
    if (odd.status !== 400) problems.push(`a plan that is not offered answered ${odd.status}`)

    // Two clicks at once.
    const both = await Promise.all([1, 2].map(() => flags(c, admin, agency, { is_paid: true, plan: "professional" })))
    if (both.some((r) => !r.ok)) problems.push(`approving answered ${both.map((r) => r.status).join(" and ")}`)
    const welcome = () => mailsTo(c, agency.email).filter((e) => /can start on Ligament/.test(e.subject ?? "")).length
    if (welcome() !== 1) problems.push(`approving twice sent ${welcome()} emails`)
    const after = await listed(c, admin, agency)
    if (after?.access !== "active" || after.plan !== "professional") problems.push(`after approval the administrator sees ${after?.access} on ${after?.plan}`)
    if ((await listed(c, admin, patient))?.access !== "waiting" || mailsTo(c, patient.email).length) problems.push("approving one agency touched another that waits")
    const usage = await c.attemptAs(agency, "GET", "/api/agency/usage")
    if (usage.json?.tier !== "professional" && usage.json?.usage?.tier !== "professional") problems.push(`the agency sees another plan (${usage.status})`)
    const client = await addClient(c, agency, "Tallow and Fern (test)")
    if (!client.ok) problems.push(`after approval a client could not be added (${client.status})`)

    const paused = await flags(c, admin, agency, { is_paid: false })
    if (!paused.ok || (await listed(c, admin, agency))?.access !== "paused") problems.push("pausing did not work")
    if (mailsTo(c, agency.email).filter((e) => /is paused/.test(e.subject ?? "")).length !== 1) problems.push("the agency was not told once that it is paused")
    if ((await addClient(c, agency, "Second client (test)")).status !== 402) problems.push("a paused agency can still add a client")
    if ((await c.find("clients", { org_id: agency.orgId }, "id")).length !== 1) problems.push("pausing lost a client")

    const restored = await flags(c, admin, agency, { is_paid: true })
    if (!restored.ok || (await listed(c, admin, agency))?.plan !== "professional") problems.push("restoring did not keep the plan")
    if ((await c.attemptAs(agency, "GET", "/api/agency/clients")).status !== 200) problems.push("a restored agency cannot read its clients")
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

const vendorBecomesAgency: Check = {
  id: "access.vendor",
  says: "A vendor given agency access really gets the agency side and stays a vendor",
  check: async (c) => {
    const [admin, vendor] = await Promise.all([addAdministrator(c, "desk-two"), c.addVendor("both-sides", "Noor Ellery", "Copper Finch Works (test)")])
    const problems: string[] = []
    if ((await listed(c, admin, vendor))?.access !== null) problems.push("a vendor is listed as an agency")
    const res = await flags(c, admin, vendor, { is_paid: true, plan: "starter" })
    if (!res.ok || res.json?.user?.is_paid !== true) problems.push(`giving access answered ${res.status}`)
    const asAgency = await c.attemptAs(vendor, "POST", "/api/profile/switch-role", { role: "agency" })
    if (!asAgency.ok) problems.push(`opening the agency side answered ${asAgency.status}`)
    const asVendor = await c.attemptAs(vendor, "POST", "/api/profile/switch-role", { role: "partner" })
    if (!asVendor.ok) problems.push(`going back to the vendor side answered ${asVendor.status}`)
    await flags(c, admin, vendor, { is_paid: false })
    const still = await c.attemptAs(vendor, "GET", "/partner")
    if (still.status !== 200) problems.push(`with the agency side paused the vendor portal answered ${still.status}`)
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

/** What an authenticator app shows, for a secret in base 32 (RFC 6238, 30 seconds, 6 digits). */
function codeNow(secret: string, ahead = 0): string {
  const bits = [...secret.replace(/=+$/, "").toUpperCase()].map((ch) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(ch).toString(2).padStart(5, "0")).join("")
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + ahead))
  const mac = crypto.createHmac("sha1", key).update(counter).digest()
  const at = mac[mac.length - 1] & 15
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0")
}

/** Every route file under app/api that answers one of these methods, as an address with made-up ids. */
function everyRoute(): { method: string; path: string }[] {
  const out: { method: string; path: string }[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(p)
      else if (entry.name === "route.ts") {
        const text = fs.readFileSync(p, "utf8")
        const url = "/" + path.dirname(p).replace(/^app\//, "").replace(/\[[^\]]+\]/g, "00000000-0000-4000-8000-000000000000")
        for (const m of text.matchAll(/export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/g)) out.push({ method: m[1], path: url })
      }
    }
  }
  walk("app/api")
  return out
}
/** Routes that answer without a session: guest links, the contact form, scheduled jobs, webhooks, the return from a mailbox. */
const OPEN_ROUTES = /^\/api\/(rfp\/guest\/|contact|cron\/|health|admin\/(notify-new-user|grant-access)|uploads\/|auth\/(google|microsoft)-email)/

/** No screen turns two-step sign-in on. This plays what would happen to somebody who has it. */
const twoStep: Check = {
  id: "access.two-step",
  says: "Somebody with two-step sign-in is asked for the code, a wrong code is refused, and an administrator can remove it for a person who lost the phone",
  check: async (c) => {
    const cfg = loadConfig()
    const person = await c.addVendor("two-step", "Tove Marsh", "Marsh Lighting (test)")
    const signIn = async () => {
      const db = createClient(cfg.supabaseUrl!, cfg.anonKey!, { auth: { persistSession: false, autoRefreshToken: false } })
      const { error } = await db.auth.signInWithPassword({ email: person.email, password: person.password })
      if (error) throw new Error(`sign-in answered ${error.code}`)
      return db
    }
    const problems: string[] = []
    const first = await signIn()
    const on = await first.auth.mfa.enroll({ factorType: "totp" })
    if (on.error) return notRun(`this project does not allow two-step sign-in to be turned on (${on.error.code})`)
    const enter = (db: typeof first, code: string) => db.auth.mfa.challengeAndVerify({ factorId: on.data.id, code })
    const confirmed = await enter(first, codeNow(on.data.totp.secret))
    if (confirmed.error) return fail(`turning it on answered ${confirmed.error.code}`)

    // A new sign-in: the login page looks for exactly this factor and then asks for the code.
    const later = await signIn()
    const { data: factors } = await later.auth.mfa.listFactors()
    if (!factors?.totp.some((f) => f.status === "verified")) problems.push("the login page would not ask for the code")
    const wrong = String((Number(codeNow(on.data.totp.secret)) + 7) % 1_000_000).padStart(6, "0")
    if (!(await enter(later, wrong)).error) problems.push("a wrong code was accepted")
    const newPassword = await later.auth.updateUser({ password: `${crypto.randomBytes(18).toString("base64url")}aA1` })
    if (!newPassword.error) problems.push("the password could be changed without the code")
    if (!(await later.auth.mfa.unenroll({ factorId: on.data.id })).error) problems.push("it could be turned off without the code")

    // What the server does with a session that skipped the code page: every page, every route, every method.
    await person.signIn(cfg)
    for (const at of ["/partner", "/partner/rfps/1?tab=bid", "/partner/settings/user", "/agency/dashboard", "/admin/users", "/join/abcdefgh1234", "/invitation/abcdefgh1234"]) {
      const res = await c.attemptAs(person, "GET", at)
      const to = new URL(res.location ?? "/nowhere", "http://site.invalid")
      if (to.pathname !== "/auth/mfa-verify" || to.searchParams.get("next") !== at) problems.push(`${at} led to ${to.pathname}${to.search}`)
    }
    for (const at of ["/auth/mfa-verify", "/auth/login", "/auth/forgot-password", "/auth/reset-password", "/contact", "/", "/pricing", "/rfp/respond/abcdefgh1234"]) {
      const res = await c.attemptAs(person, "GET", at)
      if (res.status !== 200) problems.push(`${at} cannot be reached (${res.status}, ${res.location})`)
    }
    const routes = everyRoute().filter((r) => !OPEN_ROUTES.test(r.path))
    const nobody: string[] = []
    let refused = 0
    for (let i = 0; i < routes.length; i += 6) {
      await Promise.all(
        routes.slice(i, i + 6).map(async (r) => {
          const body = r.method === "GET" ? undefined : {}
          const [skipped, signedOut] = await Promise.all([c.attemptAs(person, r.method, r.path, body), c.attemptAs(null, r.method, r.path, body)])
          if (skipped.status === 401 || skipped.status === 403) refused++
          // A route that answers the same to nobody at all does not know who is asking.
          else if (skipped.status !== signedOut.status || skipped.text !== signedOut.text) problems.push(`${r.method} ${r.path} answered ${skipped.status}`)
          else nobody.push(`${r.method} ${r.path} ${skipped.status}`)
        })
      )
    }

    // With the code, everything opens. Codes work once each, so this one is the next one.
    await person.signIn(cfg, { factorId: on.data.id, now: () => codeNow(on.data.totp.secret, 1) })
    for (const at of ["/partner", "/api/partner/rfps", "/api/notifications"]) {
      const res = await c.attemptAs(person, "GET", at)
      if (res.status !== 200) problems.push(`with the code, ${at} answered ${res.status}`)
    }

    // Lost phone: Ligament removes it from the account, and the password alone is enough again.
    const removed = await c.service.auth.admin.mfa.deleteFactor({ id: on.data.id, userId: person.userId })
    if (removed.error) problems.push(`removing it for them answered ${removed.error.code}`)
    const after = await signIn()
    if ((await after.auth.mfa.listFactors()).data?.totp.length) problems.push("after removal the code is still asked for")

    // Turned off by the person: possible with the code.
    const again = await after.auth.mfa.enroll({ factorType: "totp" })
    if (again.data) {
      await after.auth.mfa.challengeAndVerify({ factorId: again.data.id, code: codeNow(again.data.totp.secret) })
      const off = await after.auth.mfa.unenroll({ factorId: again.data.id })
      if (off.error) problems.push(`turning it off with the code answered ${off.error.code}`)
    }
    // And with it gone, the password alone opens the portal again.
    await person.signIn(cfg)
    if ((await c.attemptAs(person, "GET", "/partner")).status !== 200) problems.push("after removal the portal does not open")
    return problems.length ? fail(problems.join("; ")) : pass(`${refused} routes refused; the same as to nobody: ${nobody.join(", ") || "none"}`)
  },
}

/** The email itself is Supabase's, so the link is made here as docs/supabase-email-templates.md writes it. */
const newPassword: Check = {
  id: "access.new-password",
  says: "A link to choose a new password works on another device, is not used up by being opened, works once, and then the new password is the only one",
  check: async (c) => {
    const cfg = loadConfig()
    const person = await c.addVendor("forgot", "Edda Quill", "Quill Scenic (test)")
    const problems: string[] = []
    const link = async (to: string) => {
      const made = await c.service.auth.admin.generateLink({ type: "recovery", email: person.email })
      if (!made.data.properties) throw new Error(`no link: ${made.error?.code}`)
      return `/auth/callback?${new URLSearchParams({ flow: "recovery", token_hash: made.data.properties.hashed_token, type: "recovery", to })}`
    }
    const at = (location: string | null) => new URL(location ?? "/nowhere", "http://site.invalid")
    const canSignIn = async (password: string) => {
      const db = createClient(cfg.supabaseUrl!, cfg.anonKey!, { auth: { persistSession: false, autoRefreshToken: false } })
      return !(await db.auth.signInWithPassword({ email: person.email, password })).error
    }

    const first = await link(`${c.manifest.appBaseUrl}/auth/reset-password`)
    const waiting = await openEmailLink(c, first)
    if (waiting.opened.setCookies.some((s) => /auth-token=./.test(s))) problems.push("opening the link signed somebody in")
    const pressed = await followEmailLink(c, first)
    if (at(pressed.location).pathname !== "/auth/reset-password") problems.push(`the button led to ${at(pressed.location).pathname}`)

    // The session the button gave, read as the page reads it, and the new password saved with it.
    const jar = new Map(pressed.setCookies.map((s) => s.split(";")[0]).map((s) => [s.slice(0, s.indexOf("=")), decodeURIComponent(s.slice(s.indexOf("=") + 1))]))
    const page = createServerClient(cfg.supabaseUrl!, cfg.anonKey!, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: () => {} } })
    const chosen = `${crypto.randomBytes(18).toString("base64url")}aA1`
    const saved = await page.auth.updateUser({ password: chosen })
    if (saved.error) problems.push(`saving the new password answered ${saved.error.code ?? saved.error.message}`)
    if (!(await canSignIn(chosen))) problems.push("the new password does not work")
    if (await canSignIn(person.password)) problems.push("the old password still works")

    // The same link again: from the page that was still open, and from the email.
    for (const [what, again] of [["the page left open", waiting.press], ["the email", () => followEmailLink(c, first)]] as const) {
      const to = at((await again()).location)
      if (to.pathname !== "/auth/error" || to.searchParams.get("reason") !== "expired" || to.searchParams.get("flow") !== "recovery") problems.push(`a used link, from ${what}, led to ${to.pathname}${to.search}`)
    }

    // Somebody who came through an invitation still has it, and the address inside never leads elsewhere.
    const invited = at((await followEmailLink(c, await link(`${c.manifest.appBaseUrl}/auth/callback?${new URLSearchParams({ flow: "recovery", next: "/auth/reset-password?invite=abcdefgh1234" })}`))).location)
    if (invited.pathname !== "/auth/reset-password" || invited.searchParams.get("invite") !== "abcdefgh1234") problems.push(`the invitation was lost: ${invited.pathname}`)
    const elsewhere = at((await followEmailLink(c, await link("https://example.com/partner"))).location)
    if (elsewhere.pathname !== "/auth/reset-password" || elsewhere.host === "example.com") problems.push(`an address of another site led to ${elsewhere.href}`)

    // Without the page before it, the button's address does nothing.
    const bare = at((await c.attemptAs(null, "POST", "/auth/callback?flow=recovery")).location)
    if (bare.pathname !== "/auth/error") problems.push(`pressing without a link led to ${bare.pathname}`)
    return problems.length ? fail(problems.join("; ")) : pass()
  },
}

export const ACCESS_CHECKS: Check[] = [newAgencyWaits, vendorBecomesAgency, twoStep, newPassword]
