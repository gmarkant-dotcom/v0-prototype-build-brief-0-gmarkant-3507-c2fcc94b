import * as Sentry from "@sentry/nextjs"

/**
 * An error no route caught. Next.js calls this with the route's pattern (/rfp/respond/[token]), never
 * needing the address that was opened. What may leave is decided in lib/error-report.ts.
 */
export const onRequestError: typeof Sentry.captureRequestError = (error, request, context) =>
  Sentry.withScope((scope) => {
    scope.setTags({ route: context.routePath, method: request.method, kind: context.routeType })
    Sentry.captureRequestError(error, request, context)
  })

/**
 * Runs once per server process before other code — install PDF-related globals
 * before pdfjs-dist is loaded (avoids ReferenceError: DOMMatrix in serverless).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config")
    const { reportCaughtErrors } = await import("./lib/server/report-caught")
    reportCaughtErrors()
    const { installPdfNodePolyfills } = await import("./lib/pdf-node-polyfills")
    installPdfNodePolyfills()
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config")
  }
}
