// Error alerts for crashes in the browser (see instrumentation.ts).
import * as Sentry from "@sentry/nextjs";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV || "development",
    tracesSampleRate: 0,
    // Browser extensions and flaky networks make noise that isn't our bug.
    ignoreErrors: ["ResizeObserver loop", "Failed to fetch", "Load failed", "NetworkError", "AbortError"],
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
