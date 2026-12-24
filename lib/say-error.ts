/**
 * What a screen says when an action failed. Every caught error and every refusal from the server goes
 * through here before it is shown, so nobody reads database text, a bare code or "Failed".
 *
 * `problem` is whatever came back: an Error, the server's text, or nothing. `fallback` names the
 * action, usually as "Failed to save the evaluation". A sentence written for people passes unchanged.
 * Pure.
 */
export function sayError(problem: unknown, fallback: string): string {
  const text = textOf(problem)
  if (/^unauthori[sz]ed\.?$/i.test(text)) return "You are signed out, so nothing was changed. Sign in again and retry."
  const known = KNOWN[text.replace(/\.$/, "").toLowerCase()]
  if (known) return known
  if (LOST_CONNECTION.test(text)) {
    return isLoading(fallback)
      ? "We could not reach Ligament. Check your connection and reload the page."
      : "We lost the connection, so we cannot say whether this went through. Reload the page and look before you try again."
  }
  if (/^(forbidden|access denied|not allowed)\.?$/i.test(text)) return `${done(fallback, false)} Your account may not do this. Ask the owner of your company.`
  if (/not found( or access denied)?\.?$/i.test(text) && text.length < 50) return `${done(fallback, false)} What you opened is no longer there, or your account cannot open it. Reload the page.`
  if (!text || VAGUE.test(text) || isTechnical(text)) return done(fallback, true)
  return done(text, true)
}

const KNOWN: Record<string, string> = {
  nda_required: "This request needs a signed non-disclosure agreement (NDA) first. Nothing was sent. Reload the page to sign it.",
  email_mismatch: "This invitation was sent to another email address than the one you are signed in with. Nothing was changed.",
  agency_entitlement_required: "Your agency does not have access yet, so nothing was changed. The Plan and access page says why.",
  usage_limit_reached: "Your plan's limit for this month is reached, so nothing was started. The Usage page shows it.",
  rfp_closed: "This request is closed, so nothing was sent.",
  "vendor only": "Only a vendor account can do this. Nothing was changed. Switch to your vendor account.",
  "vendors only": "Only a vendor account can do this. Nothing was changed. Switch to your vendor account.",
  "agency only": "Only an agency account can do this. Nothing was changed. Switch to your agency account.",
  "your account is not linked to an organization yet": "Your account is not linked to a company yet, so this could not be done. Write to us from the contact page.",
}

const LOST_CONNECTION = /failed to fetch|load failed|networkerror|network request failed|the internet connection appears/i

const VAGUE =
  /^((failed|internal( server)? error|request failed|something went wrong|unknown error|bad request|error)\.?|(update|save|delete|insert|add|upload|deploy) failed\.?|invalid (status|operation|json body|kind|section|id)|(unknown|unsupported) action)$/i

const TECHNICAL =
  /violates|relation "|\bcolumn\b.*\b(does not exist|of)\b|row-level|permission denied|syntax error|\bjwt\b|pgrst|\bLG0\d\d\b|duplicate key|null value|invalid input|schema cache|is not a function|undefined|cannot read|unexpected (token|end)|valid json|\bhttp \d{3}|fetch failed|econn|supabase|migration|environment variable|not configured|service configuration|\bblob|network tab|api key|\w+_\w+ (is |are |and )|\w+(Id|_id)s? required|<!doctype|<html/i

/** A code alone ("some_code", "23505") or a program's own words. */
export function isTechnical(text: string): boolean {
  return TECHNICAL.test(text) || /^[a-z0-9]+(_[a-z0-9]+)+$/i.test(text) || /^\d{3,5}$/.test(text)
}

function textOf(problem: unknown): string {
  if (typeof problem === "string") return problem.trim()
  if (problem && typeof problem === "object" && "message" in problem) return String((problem as { message?: unknown }).message ?? "").trim()
  return ""
}

const isLoading = (text: string) => /^failed to (load|fetch)\b/i.test(text)

/** "Failed to save evaluation" as a sentence. `advice` adds what was saved and what to do. */
function done(text: string, advice: boolean): string {
  const words = /^failed to (\w+)(?:\s+(.+?))?\.?$/i.exec(text)
  if (words) {
    const verb = words[1] === "fetch" ? "load" : words[1]
    const object = !words[2] ? "this" : /^(the|a|an|your|this|that|these|to|for|about|up|on|in|from|it|bids|requests|notifications|onboarding)\b/i.test(words[2]) ? words[2] : `the ${words[2]}`
    const said = `We could not ${verb} ${object}.`
    if (!advice) return said
    return verb === "load" ? `${said} Reload the page to try again.` : `${said} Nothing was changed. Please try again.`
  }
  const failed = /^(.+) failed\.?$/i.exec(text)
  if (failed) {
    const short = /^(update|save|delete|add|upload|deploy|request)$/i.test(failed[1])
    const said = short ? "That did not go through." : `${failed[1]} did not work.`
    return advice ? `${said} Nothing was saved. Please try again.` : said
  }
  return /[.!?…)”"]$/.test(text) ? text : `${text}.`
}
