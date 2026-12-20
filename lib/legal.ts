// Who runs the app and the current version of the Terms and Privacy Policy.
// Change TERMS_VERSION whenever either document changes in a meaningful way:
// every user is then asked to accept again the next time they open the app.
import { redis } from "@/lib/store";

export const LEGAL = {
  company: "Corporate Property Management LLC",
  app: "Debate Coach",
  state: "Wyoming",
  email: process.env.NEXT_PUBLIC_LEGAL_EMAIL || "propertymanagmentks@gmail.com",
  effective: "December 20, 2026",
  logDays: Number(process.env.LOG_RETENTION_DAYS) || 90,
};

export const TERMS_VERSION = "2026-12-20b";

const key = (uid: string) => `terms:${uid}`;

/** True when this user accepted the current Terms and Privacy Policy. */
export async function acceptedTerms(uid: string): Promise<boolean> {
  const v = await redis().get<{ v: string } | string>(key(uid));
  const rec = typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return null; } })() : v;
  return rec?.v === TERMS_VERSION;
}

/** Saves when and from where the user accepted (kept as proof of agreement). */
export async function recordAcceptance(uid: string, ip: string, ua: string) {
  const rec = { v: TERMS_VERSION, t: Date.now(), ip, ua: ua.slice(0, 300) };
  const r = redis();
  await r.set(key(uid), JSON.stringify(rec));
  await r.lpush(`terms:log:${uid}`, JSON.stringify(rec));
  await r.ltrim(`terms:log:${uid}`, 0, 19);
}
