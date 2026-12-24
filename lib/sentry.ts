import * as Sentry from "@sentry/nextjs";
import { REPORT_PRIVACY } from "./error-report";

/** The browser's start of the error collector. The page's address can hold a guest link, so it is filtered too. */
export function initSentry() {
  if (typeof window === "undefined") return;
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    tracesSampleRate: 1.0,
    debug: false,
    ...REPORT_PRIVACY,
  });
}
