import * as Sentry from "@sentry/nextjs";
import { REPORT_PRIVACY } from "./lib/error-report";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 1.0,
  debug: false,
  ...REPORT_PRIVACY,
});
