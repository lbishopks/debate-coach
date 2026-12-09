// Error alerts: sends server crashes to Sentry, which emails the owner.
// Does nothing until NEXT_PUBLIC_SENTRY_DSN (or SENTRY_DSN) is set in Vercel
// (adding the Sentry integration from the Vercel Marketplace sets it).
import * as Sentry from "@sentry/nextjs";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN;

export async function register() {
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: process.env.VERCEL_ENV || "development",
    tracesSampleRate: 0, // errors only, keeps it on the free plan. No debate text, emails or IPs are sent by default.
  });
}

export const onRequestError = Sentry.captureRequestError;
