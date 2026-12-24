/**
 * What an error report may carry to the error collector (Sentry): the route, the kind of error and where in
 * the code it happened. Never an address, a name, a token or anything somebody typed.
 *
 * The report is REBUILT from a list of what is allowed, not cleaned of what is known to be private, so a
 * field a future version of the collector's library adds stays out. Used by every sentry.*.config.ts.
 */
import type { ErrorEvent, Event } from "@sentry/nextjs"
import { withoutGuestToken } from "./server/log-safe-error"

const REMOVED = "[removed]"
const MAX_TEXT = 300

type TransactionEvent = Event & { type: "transaction" }

/** A database name such as a constraint. Kept, because it is the reason and says nothing about a person. */
const isIdentifier = (quoted: string) => /^"[a-z][a-z0-9]*(_[a-z0-9]+)+"$/.test(quoted)

/** One line of text with addresses, links' tokens and quoted content taken out. */
export function reportText(text: string): string {
  return withoutGuestToken(text)
    .replace(/[^\s@<>"'(),;=]+(?:@|%40)[^\s@<>"'(),;]+/g, REMOVED)
    // Web addresses keep the server and, for our own database, the table. Never what was asked of it.
    .replace(/https?:\/\/[^\s"'<>)]+/gi, reportUrl)
    .replace(/\?[^\s"'<>)]*=[^\s"'<>)]*/g, "")
    // Quoted text is often what somebody typed: a JSON parser quotes its input, quotes included.
    .replace(/"[\s\S]*"/g, (quoted) => (isIdentifier(quoted) ? quoted : `"${REMOVED}"`))
    .replace(/(reading |property |setting )?(?<![\p{L}\d])'[^'\n]*'/gu, (all, code?: string) => (code ? all : `'${REMOVED}'`))
    // The database names the value it refused: Key (email)=(...).
    .replace(/=\([^)]*\)?/g, `=(${REMOVED})`)
    .slice(0, MAX_TEXT)
}

function reportUrl(address: string): string {
  try {
    const url = new URL(address)
    const table = /^\/(rest|auth|storage)\/v1\/[a-z_]+/.exec(url.pathname)?.[0] ?? ""
    return `${url.protocol}//${url.host}${table}`
  } catch {
    return REMOVED
  }
}

/** Every text inside a value, cleaned. Keys that name something private lose their value altogether. */
function reportValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return reportText(value)
  if (value === null || typeof value === "number" || typeof value === "boolean") return value
  if (depth > 4 || typeof value !== "object") return undefined
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => reportValue(v, depth + 1))
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      key,
      /mail|name$|token|secret|password|cookie|authorization|header|body|phone|address/i.test(key) ? REMOVED : reportValue(v, depth + 1),
    ])
  )
}

/** The parts an error report and a timing report share. */
function reportBase(event: Event): Event {
  const { event_id, timestamp, start_timestamp, platform, level, environment, release, dist, sdk, debug_meta, fingerprint, sdkProcessingMetadata } = event
  const { trace, runtime, nextjs } = event.contexts ?? {}
  const next = nextjs as { router_kind?: unknown; router_path?: unknown; route_type?: unknown } | undefined
  return {
    event_id, timestamp, start_timestamp, platform, level, environment, release, dist, sdk, debug_meta, fingerprint, sdkProcessingMetadata,
    ...(event.transaction ? { transaction: reportText(event.transaction) } : {}),
    ...(event.request?.method ? { request: { method: event.request.method } } : {}),
    ...(event.tags ? { tags: reportValue(event.tags) as Event["tags"] } : {}),
    contexts: {
      ...(trace ? { trace: { trace_id: trace.trace_id, span_id: trace.span_id, parent_span_id: trace.parent_span_id, op: trace.op, status: trace.status, origin: trace.origin } } : {}),
      ...(runtime ? { runtime: { name: runtime.name, version: runtime.version } } : {}),
      ...(next ? { nextjs: { router_kind: next.router_kind, router_path: next.router_path, route_type: next.route_type } } : {}),
    },
  }
}

export function safeErrorEvent(event: ErrorEvent): ErrorEvent {
  return {
    ...reportBase(event),
    type: undefined,
    ...(event.message ? { message: reportText(event.message) } : {}),
    ...(event.extra ? { extra: reportValue(event.extra) as Event["extra"] } : {}),
    ...(event.exception
      ? {
          exception: {
            values: event.exception.values?.map((e) => ({
              type: e.type,
              value: e.value ? reportText(e.value) : e.value,
              ...(e.mechanism ? { mechanism: { type: e.mechanism.type, handled: e.mechanism.handled } } : {}),
              ...(e.stacktrace
                ? {
                    stacktrace: {
                      frames: e.stacktrace.frames?.map(({ filename, function: fn, module, lineno, colno, in_app, debug_id }) => ({
                        filename: filename ? withoutGuestToken(filename.split("?")[0]) : filename,
                        function: fn,
                        module,
                        lineno,
                        colno,
                        in_app,
                        ...(debug_id ? { debug_id } : {}),
                      })),
                    },
                  }
                : {}),
            })),
          },
        }
      : {}),
  }
}

export function safeTransactionEvent(event: TransactionEvent): TransactionEvent {
  return {
    ...reportBase(event),
    type: "transaction",
    transaction_info: event.transaction_info,
    measurements: event.measurements,
    spans: event.spans?.map((span) => ({
      span_id: span.span_id,
      parent_span_id: span.parent_span_id,
      trace_id: span.trace_id,
      start_timestamp: span.start_timestamp,
      timestamp: span.timestamp,
      op: span.op,
      origin: span.origin,
      status: span.status,
      description: span.description ? reportText(span.description) : span.description,
      data: {},
    })),
  }
}

/** The same for every place Sentry starts. Breadcrumbs repeat log lines and web addresses, so none is kept. */
export const REPORT_PRIVACY = {
  sendDefaultPii: false,
  beforeBreadcrumb: () => null,
  beforeSend: safeErrorEvent,
  beforeSendTransaction: safeTransactionEvent,
}
