/** Tests for lib/error-report.ts. Run: npx -y tsx lib/error-report.test.ts */
import assert from "node:assert"
import * as Sentry from "@sentry/nextjs"
import type { ErrorEvent } from "@sentry/nextjs"
import { onRequestError } from "../instrumentation"
import { REPORT_PRIVACY, reportText, safeErrorEvent, safeTransactionEvent } from "./error-report"

let passed = 0
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  passed++
}

const TOKEN = "fictional-token-0123456789"
// "ada" as a word only: the ids in a report are random hex digits.
const PRIVATE = /Ada|Marsh|\bada\b|north\.example|fictional-token|harbor|Lighthouse|sb-access|203\.0/

for (const [text, expected] of [
  [`duplicate key value violates unique constraint "partnerships_pair_key"`, `duplicate key value violates unique constraint "partnerships_pair_key"`],
  [`Key (email)=(ada@north.example) already exists.`, `Key (email)=([removed]) already exists.`],
  [`Cannot read properties of undefined (reading 'id')`, `Cannot read properties of undefined (reading 'id')`],
  [`The vendor's file wasn't found`, `The vendor's file wasn't found`],
  [`no project called 'Lighthouse film'`, `no project called '[removed]'`],
  [`Unexpected token 'D', "Dear "Ada", see" is not valid JSON`, `Unexpected token '[removed]', "[removed]" is not valid JSON`],
  [`fetch failed https://ref.supabase.co/rest/v1/profiles?email=eq.ada%40north.example`, `fetch failed https://ref.supabase.co/rest/v1/profiles`],
  [`GET https://store.example/harbor/Lighthouse.pdf`, `GET https://store.example`],
  [`GET /rfp/respond/${TOKEN}`, `GET /rfp/respond/[removed]`],
  [`GET /join/${TOKEN}`, `GET /join/[removed]`],
  [`GET /auth/login?email=ada@north.example&next=/x`, `GET /auth/login`],
] as const) check(text, reportText(text), expected)
check("long text is cut", reportText("a ".repeat(900)).length, 300)

const raw = {
  type: undefined,
  event_id: "e1",
  level: "error",
  transaction: `POST /api/rfp/guest/${TOKEN}`,
  message: "Could not write to ada@north.example",
  user: { email: "ada@north.example", ip_address: "203.0.113.4" },
  server_name: "harbor",
  request: {
    method: "POST",
    url: `https://site.example/rfp/respond/${TOKEN}`,
    headers: { cookie: "sb-access=1" },
    cookies: { a: "sb-access" },
    data: { proposal: "Lighthouse" },
    query_string: `token=${TOKEN}`,
  },
  breadcrumbs: [{ message: "Ada Marsh signed in" }],
  tags: { route: "/api/rfp/guest/[token]", code: "validation_error", status: 403 },
  extra: { fullName: "Ada Marsh", email: "ada@north.example", nested: { companyName: "harbor", count: 2 }, code: "23505" },
  contexts: {
    nextjs: { request_path: `/rfp/respond/${TOKEN}`, router_path: "/rfp/respond/[token]", route_type: "render", router_kind: "App Router" },
    trace: { trace_id: "t", span_id: "s", data: { "http.url": `https://site.example/rfp/respond/${TOKEN}` } },
    device: { name: "harbor" },
  },
  exception: {
    values: [
      {
        type: "TypeError",
        value: "no profile for ada@north.example",
        stacktrace: { frames: [{ filename: `https://site.example/rfp/respond/${TOKEN}?x=ada`, function: "load", lineno: 4, in_app: true, vars: { who: "Ada Marsh" } }] },
      },
    ],
  },
} as unknown as ErrorEvent

const safe = safeErrorEvent(raw)
check("nothing private is left in an error report", PRIVATE.exec(JSON.stringify(safe))?.[0] ?? null, null)
check("the method and nothing else of the request", safe.request, { method: "POST" })
check("the route is there", safe.contexts?.nextjs, { router_kind: "App Router", router_path: "/rfp/respond/[token]", route_type: "render" })
check("the tags are there", safe.tags, { route: "/api/rfp/guest/[token]", code: "validation_error", status: 403 })
check("the reason is there", safe.exception?.values?.[0].type, "TypeError")
check("the place in the code is there", safe.exception?.values?.[0].stacktrace?.frames?.[0], {
  filename: "https://site.example/rfp/respond/[removed]",
  function: "load",
  module: undefined,
  lineno: 4,
  colno: undefined,
  in_app: true,
})

const timing = safeTransactionEvent({
  ...raw,
  type: "transaction",
  exception: undefined,
  spans: [{ span_id: "a", trace_id: "t", start_timestamp: 1, data: { "url.full": `x/${TOKEN}` }, description: `GET https://ref.supabase.co/rest/v1/profiles?email=eq.ada%40north.example` }],
} as never)
check("nothing private is left in a timing report", PRIVATE.exec(JSON.stringify(timing))?.[0] ?? null, null)
check("a timing report still says what was slow", timing.spans?.[0].description, "GET https://ref.supabase.co/rest/v1/profiles")
check("no breadcrumb is kept", REPORT_PRIVACY.beforeBreadcrumb(), null)

// An error no route caught, from the hook in instrumentation.ts to the bytes that would leave.
async function uncaught() {
  const sent: string[] = []
  Sentry.init({
    dsn: "http://public@127.0.0.1:9/1",
    ...REPORT_PRIVACY,
    transport: () => ({ send: async (envelope: unknown) => (sent.push(JSON.stringify(envelope)), {}), flush: async () => true }),
  })
  onRequestError(
    new TypeError(`could not greet "Ada Marsh" <ada@north.example>`),
    { path: `/rfp/respond/${TOKEN}?email=ada@north.example`, method: "GET", headers: { cookie: "sb-access=1", "x-forwarded-for": "203.0.113.4" } },
    { routerKind: "App Router", routePath: "/rfp/respond/[token]", routeType: "render" } as Parameters<typeof onRequestError>[2]
  )
  await Sentry.flush(1000)
  const report = sent.find((s) => s.includes('"exception"')) ?? ""
  check("the report left", report !== "", true)
  check("it names the route", report.includes('"route":"/rfp/respond/[token]"') && report.includes('"transaction":"GET /rfp/respond/[token]"'), true)
  check("it gives the reason", report.includes('"type":"TypeError"'), true)
  check("it holds nothing private", PRIVATE.exec(sent.join("\n"))?.[0] ?? null, null)
}

uncaught().then(
  () => {
    console.log(`error-report: ${passed} passed`)
    process.exit(0)
  },
  (error) => {
    console.error(error)
    process.exit(1)
  }
)
