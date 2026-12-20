// Where visitors and sign-ups come from. A visitor's first source (a tracked link like
// thedebate.app/go/truthsocial, a ?src= or utm_source tag, or the website that linked to us) is
// remembered in a first-party cookie and saved on their profile when they finish signing up.
// Daily counts live in Redis: tr:v:{day} (visits) and tr:n:{day} (new visitors), field = source.
import { redis } from "@/lib/store";

export const SRC_COOKIE = "dc_src"; // first source, kept 180 days
export const LAST_COOKIE = "dc_src_last"; // latest non-direct source
export const COOKIE_DAYS = 180;

/** What we know about how someone arrived. */
export type Touch = {
  s: string; // source key: a link name ("truthsocial"), "site:google" or "direct"
  c?: string; // campaign (utm_campaign), if any
  ref?: string; // website that sent them (host only)
  page?: string; // first page they opened
  t: number; // when
};

/** Tracked link names: lowercase letters, numbers and dashes. */
export function slugify(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

// Websites we know by name. Anything else shows as its host name.
const SITES: [RegExp, string][] = [
  [/(^|\.)truthsocial\.com$/, "truthsocial"],
  [/(^|\.)tiktok\.com$/, "tiktok"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, "facebook"],
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)(x\.com|twitter\.com|t\.co)$/, "x"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"],
  [/(^|\.)reddit\.com$/, "reddit"],
  [/(^|\.)rumble\.com$/, "rumble"],
  [/(^|\.)(threads\.net|threads\.com)$/, "threads"],
  [/(^|\.)linkedin\.com$/, "linkedin"],
  [/(^|\.)discord(app)?\.com$/, "discord"],
  [/(^|\.)snapchat\.com$/, "snapchat"],
  [/(^|\.)google\.[a-z.]+$/, "google"],
  [/(^|\.)bing\.com$/, "bing"],
  [/(^|\.)duckduckgo\.com$/, "duckduckgo"],
  [/(^|\.)yahoo\.com$/, "yahoo"],
  [/(^|\.)(chatgpt\.com|openai\.com)$/, "chatgpt"],
  [/(^|\.)(claude\.ai|perplexity\.ai)$/, "ai-chat"],
];

const NAMES: Record<string, string> = {
  direct: "Typed the address / unknown",
  "site:truthsocial": "Truth Social (no tag)",
  "site:tiktok": "TikTok (no tag)",
  "site:facebook": "Facebook (no tag)",
  "site:instagram": "Instagram (no tag)",
  "site:x": "X / Twitter (no tag)",
  "site:youtube": "YouTube (no tag)",
  "site:reddit": "Reddit (no tag)",
  "site:rumble": "Rumble (no tag)",
  "site:threads": "Threads (no tag)",
  "site:linkedin": "LinkedIn (no tag)",
  "site:discord": "Discord (no tag)",
  "site:snapchat": "Snapchat (no tag)",
  "site:google": "Google search",
  "site:bing": "Bing search",
  "site:duckduckgo": "DuckDuckGo search",
  "site:yahoo": "Yahoo search",
  "site:chatgpt": "ChatGPT",
  "site:ai-chat": "AI chat (Claude, Perplexity)",
  unknown: "Before tracking started",
};

/** A readable name for a source key. Tracked links use the name you gave them. */
export function sourceName(s: string, links?: Record<string, TrackedLink>): string {
  if (links?.[s]) return links[s].label;
  if (NAMES[s]) return NAMES[s];
  if (s.startsWith("site:")) return s.slice(5);
  return s;
}

/** Our own sites (and login/payment pages that send people back) don't count as a source. */
function isOwn(host: string, ownHost: string): boolean {
  const base = ownHost.replace(/^www\./, "");
  return (
    host === base ||
    host.endsWith("." + base) ||
    /(^|\.)(thedebate\.app|accounts\.dev|stripe\.com|vercel\.app)$/.test(host)
  );
}

/** Works out the source of one visit from its tags and the page that linked here. Null = from our own site. */
export function touchFrom(a: { src?: string; utm?: string; campaign?: string; referrer?: string; page?: string }, ownHost: string): Touch | null {
  const t = Date.now();
  const tag = slugify(a.src || a.utm || "");
  let ref = "";
  try {
    if (a.referrer) ref = new URL(a.referrer).hostname.toLowerCase();
  } catch {
    /* not a URL */
  }
  const page = (a.page || "/").slice(0, 80);
  const campaign = a.campaign ? a.campaign.slice(0, 60) : undefined;
  if (tag) return { s: tag, c: campaign, ref: ref || undefined, page, t };
  if (ref && isOwn(ref, ownHost)) return null;
  if (ref) {
    const known = SITES.find(([re]) => re.test(ref));
    const name = known ? known[1] : slugify(ref.replace(/^(www|m|l|lm)\./, "")).slice(0, 40);
    return { s: `site:${name}`, ref, page, t };
  }
  return { s: "direct", page, t };
}

export function readTouch(v: string | undefined | null): Touch | null {
  if (!v) return null;
  try {
    const o = JSON.parse(Buffer.from(decodeURIComponent(v), "base64url").toString("utf8"));
    if (!o || typeof o.s !== "string") return null;
    // The cookie comes from the browser, so keep only well-formed fields.
    const s = o.s.startsWith("site:") ? "site:" + slugify(o.s.slice(5)) : o.s === "direct" ? "direct" : slugify(o.s);
    if (!s || s === "site:") return null;
    const str = (x: unknown, max: number) => (typeof x === "string" && x ? x.slice(0, max) : undefined);
    return { s, c: str(o.c, 60), ref: str(o.ref, 100), page: str(o.page, 80), t: typeof o.t === "number" && Number.isFinite(o.t) ? o.t : Date.now() };
  } catch {
    return null;
  }
}
/** Cookie-safe (base64url) so it needs no escaping. */
export const writeTouch = (t: Touch) => Buffer.from(JSON.stringify(t)).toString("base64url");

/** Reads one cookie from a request. */
export function cookieOf(req: Request, name: string): string | null {
  const all = req.headers.get("cookie") ?? "";
  for (const part of all.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// ---------- counting ----------

const KEEP = 60 * 60 * 24 * 400; // keep daily counts a bit over a year
const MAX_SOURCES_A_DAY = 300; // stops junk tags from filling the store
export const today = () => new Date().toISOString().slice(0, 10);
const visitKey = (d: string) => `tr:v:${d}`;
const newKey = (d: string) => `tr:n:${d}`;

/** Counts one visit (and a new visitor, if this is their first). Returns false if this IP sent too many today. */
export async function countVisit(source: string, isNew: boolean, ip: string): Promise<boolean> {
  const r = redis();
  const d = today();
  const capKey = `tr:ip:${d}:${ip}`;
  const n = await r.incr(capKey);
  if (n === 1) await r.expire(capKey, 60 * 60 * 26);
  if (n > 100) return false;
  let field = source;
  const links = await getLinks();
  if (!links[source] && !(await r.hexists(visitKey(d), source)) && (await r.hlen(visitKey(d))) >= MAX_SOURCES_A_DAY) field = "other";
  await r.hincrby(visitKey(d), field, 1);
  if (isNew) await r.hincrby(newKey(d), field, 1);
  if (n === 1) {
    await r.expire(visitKey(d), KEEP);
    await r.expire(newKey(d), KEEP);
  }
  return true;
}

/** The last `days` days, oldest first, as YYYY-MM-DD (UTC). */
export function lastDays(days: number): string[] {
  const out: string[] = [];
  const now = Date.now();
  for (let i = days - 1; i >= 0; i--) out.push(new Date(now - i * 86_400_000).toISOString().slice(0, 10));
  return out;
}

/** Visits and new visitors per source over these days, plus visits per day. */
export async function visitCounts(days: string[]) {
  const r = redis();
  const p = r.pipeline();
  for (const d of days) {
    p.hgetall(visitKey(d));
    p.hgetall(newKey(d));
  }
  const res = (await p.exec()) as (Record<string, unknown> | null)[];
  const visits: Record<string, number> = {};
  const fresh: Record<string, number> = {};
  const perDay: { day: string; visits: number }[] = [];
  days.forEach((d, i) => {
    let total = 0;
    for (const [k, v] of Object.entries(res[i * 2] ?? {})) {
      visits[k] = (visits[k] ?? 0) + Number(v);
      total += Number(v);
    }
    for (const [k, v] of Object.entries(res[i * 2 + 1] ?? {})) fresh[k] = (fresh[k] ?? 0) + Number(v);
    perDay.push({ day: d, visits: total });
  });
  return { visits, fresh, perDay };
}

// ---------- tracked links the owner makes ----------

export type TrackedLink = { slug: string; label: string; note?: string; createdAt: number };
const LINKS = "tr:links";

export async function getLinks(): Promise<Record<string, TrackedLink>> {
  const all = (await redis().hgetall<Record<string, unknown>>(LINKS)) ?? {};
  const out: Record<string, TrackedLink> = {};
  for (const [k, v] of Object.entries(all)) {
    try {
      out[k] = typeof v === "string" ? JSON.parse(v) : (v as TrackedLink);
    } catch {
      /* skip */
    }
  }
  return out;
}

export async function saveLink(label: string, slugWanted?: string, note?: string): Promise<TrackedLink> {
  const slug = slugify(slugWanted || label);
  if (!slug) throw new Error("Give the link a name with at least one letter or number.");
  if (slug === "direct" || slug === "other" || slug === "unknown") throw new Error("That name is taken. Pick another.");
  const prev = (await getLinks())[slug];
  const link: TrackedLink = { slug, label: label.trim().slice(0, 60) || slug, note: note?.trim().slice(0, 200) || undefined, createdAt: prev?.createdAt ?? Date.now() };
  await redis().hset(LINKS, { [slug]: JSON.stringify(link) });
  return link;
}

/** Removes a link from the list. Its counts stay, and the link itself keeps working. */
export async function removeLink(slug: string) {
  await redis().hdel(LINKS, slug);
}
