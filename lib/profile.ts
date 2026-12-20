// Contact details every user must give before using any plan (Free included), plus their
// choice about offer emails. Stored in Redis as profile:{uid}; only the owner sees them (/admin).
import { z } from "zod";
import { TERMS_VERSION } from "@/lib/legal";
import { redis } from "@/lib/store";
import type { Touch } from "@/lib/traffic";

export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME",
  "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
  "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY", "PR", "GU", "VI", "AS", "MP",
] as const;

const text = (label: string, max: number) =>
  z.string({ error: `Please fill in ${label}.` }).trim().min(1, `Please fill in ${label}.`).max(max, `${label} is too long.`);

/** Turns what people type into +15551234567 form, or null if it isn't a phone number. */
export function normalizePhone(raw: string): string | null {
  const s = raw.trim();
  const digits = s.replace(/\D/g, "");
  if (s.startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

/** What the sign-up form sends. */
export const ProfileInput = z.object({
  firstName: text("your first name", 60),
  lastName: text("your last name", 60),
  address: text("your street address", 120),
  address2: z.string().trim().max(60).optional().default(""),
  city: text("your city", 60),
  state: z.enum(US_STATES, { error: "Please pick your state." }),
  zip: z.string().trim().regex(/^\d{5}(-\d{4})?$/, "Please type a 5-digit ZIP code."),
  phone: z.string().trim().refine((p) => normalizePhone(p) !== null, "Please type a phone number with area code."),
  marketing: z.boolean().optional().default(false),
});
export type ProfileFields = z.infer<typeof ProfileInput>;

export type Profile = Omit<ProfileFields, "phone"> & {
  phone: string; // +15551234567
  email: string; // the account's email (from the login provider)
  createdAt: number;
  updatedAt: number;
  marketingAt: number; // when they last changed their offer-email choice
  source?: Touch; // the link or website that first brought them to the site (lib/traffic.ts)
  lastSource?: Touch; // the latest link or website before they signed up, if different
};

const key = (uid: string) => `profile:${uid}`;

function parse(v: unknown): Profile | null {
  if (!v) return null;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as Profile;
    } catch {
      return null;
    }
  }
  return v as Profile;
}

export async function getProfile(uid: string): Promise<Profile | null> {
  return parse(await redis().get(key(uid)));
}

/** Many profiles in one round trip, in the same order as `uids`. */
export async function getProfiles(uids: string[]): Promise<(Profile | null)[]> {
  if (uids.length === 0) return [];
  const out: (Profile | null)[] = [];
  for (let i = 0; i < uids.length; i += 200) {
    const rows = await redis().mget<unknown[]>(...uids.slice(i, i + 200).map(key));
    out.push(...rows.map(parse));
  }
  return out;
}

export async function saveProfile(uid: string, f: ProfileFields, email: string, from?: { first: Touch | null; last: Touch | null }): Promise<Profile> {
  const prev = await getProfile(uid);
  const now = Date.now();
  const p: Profile = {
    ...f,
    phone: normalizePhone(f.phone)!,
    email,
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
    marketingAt: prev && prev.marketing === f.marketing ? prev.marketingAt : now,
    // Where they came from is set once, when they first give their details, and never changed after.
    source: prev ? prev.source : from?.first ?? { s: "direct", t: now },
    lastSource: prev ? prev.lastSource : from?.last && from.last.s !== from.first?.s ? from.last : undefined,
  };
  await redis().set(key(uid), JSON.stringify(p));
  return p;
}

/** Turns offer emails off (unsubscribe link) or on. */
export async function setMarketing(uid: string, on: boolean): Promise<boolean> {
  const p = await getProfile(uid);
  if (!p) return false;
  if (p.marketing !== on) await redis().set(key(uid), JSON.stringify({ ...p, marketing: on, marketingAt: Date.now() }));
  return true;
}

/** Has this user accepted the current Terms AND given their contact details? One Redis call. */
export async function signupComplete(uid: string): Promise<{ terms: boolean; profile: boolean }> {
  const [t, p] = await redis().mget<unknown[]>(`terms:${uid}`, key(uid));
  const rec = typeof t === "string" ? (() => { try { return JSON.parse(t); } catch { return null; } })() : (t as { v?: string } | null);
  return { terms: rec?.v === TERMS_VERSION, profile: Boolean(parse(p)?.zip) };
}

/** +15551234567 -> (555) 123-4567; other countries stay as typed in + form. */
export function formatPhone(p: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(p);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : p;
}
