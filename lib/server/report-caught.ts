/**
 * AN ERROR THE CODE CATCHES ITSELF, told to the error collector (Sentry).
 *
 * Every route catches its own errors, answers in plain words and writes one line to the server log that begins
 * with a fixed label: console.error("[partner/invoices] ...", ...). Nobody watches that log. This reads the
 * label, and a code where there is one, and sends those two and NOTHING ELSE: not the sentence, not the error's
 * message, not an id. An error nobody caught is reported by instrumentation.ts instead.
 *
 * A new route needs nothing but the label. lib/server/report-caught.test.ts fails when one is missing.
 */
import * as Sentry from "@sentry/nextjs"
import { after } from "next/server"

export type Failure = { label: string; route?: string; method?: string; code?: string }

/** An id or a token in an address becomes "[id]". A word of a route has no digits and is short. */
const pattern = (path: string) =>
  path.split("?")[0].split("/").map((part) => (/^[a-z][a-z-]{0,30}$/.test(part) || /^\[\w+\]$/.test(part) || part === "" ? part : "[id]")).join("/")

const word = (v: unknown) => ((typeof v === "string" || typeof v === "number") && /^[\w-]{1,40}$/.test(String(v)) ? String(v) : undefined)

/** The name of a kind of error, and never the name of a person or a company that was logged beside it. */
const KIND = /(Error|Exception)$/

/** What may leave about a line of the log, or null when it is not one of ours. */
export function failureOf(args: unknown[]): Failure | null {
  if (typeof args[0] !== "string") return null
  const label = /^\[([a-z][\w/ .[\]-]{0,80}?)\](?=\s|$)/i.exec(args[0])?.[1]
  // A failed email is reported where it is sent, with the provider's code (lib/email.ts).
  if (!label || label === "email") return null
  const facts = args.slice(1).filter((a): a is Record<string, unknown> => typeof a === "object" && a !== null)
  const errors = [...facts, ...facts.flatMap((f) => [f.error, f.cause]).filter((e): e is Record<string, unknown> => typeof e === "object" && e !== null)]
  const route = facts.map((f) => f.route).find((r): r is string => typeof r === "string" && r.startsWith("/"))
  const code = errors.map((e) => word(e.code)).find(Boolean) ?? errors.map((e) => word(e.name)).find((n) => n && KIND.test(n))
  const method = facts.map((f) => word(f.method)).find(Boolean)
  return { label: pattern(label), ...(route ? { route: pattern(route) } : {}), ...(method ? { method } : {}), ...(code ? { code } : {}) }
}

function toCollector(f: Failure): void {
  const { label, ...tags } = f
  Sentry.captureMessage(`Caught: ${label}${f.code ? ` (${f.code})` : ""}`, { level: "error", tags: { subsystem: "caught", label, ...tags } })
  // The server may stop once it has answered, so it is asked to wait for the report. The person is not.
  try {
    after(() => Sentry.flush(1500).then(() => undefined))
  } catch {
    // Outside a request there is nothing to wait for.
  }
}

const QUIET_MS = 60_000
let watching = false

/** Starts once per server. The same failure is reported once a minute at most, so an outage is not a flood. */
export function reportCaughtErrors(send: (f: Failure) => void = toCollector, now: () => number = Date.now): void {
  if (watching) return
  watching = true
  const said = new Map<string, number>()
  const log = console.error
  console.error = (...args: unknown[]) => {
    log.apply(console, args)
    try {
      const failure = failureOf(args)
      if (!failure) return
      const key = JSON.stringify(failure)
      if (now() - (said.get(key) ?? -QUIET_MS) < QUIET_MS) return
      if (said.size > 500) said.clear()
      said.set(key, now())
      send(failure)
    } catch {
      // The report must never be the reason an action fails.
    }
  }
}
