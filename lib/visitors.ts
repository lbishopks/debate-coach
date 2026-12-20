// Detailed visit log for the owner: one record per browser session with IP address, approximate
// location (from Vercel's IP lookup), device, browser, source and the pages opened. Records are
// kept 90 days. A visitor-ID cookie (dc_vid) ties a person's visits together, and once they sign
// in, their visits are linked to their account.
import { redis } from "@/lib/store";
import type { Touch } from "@/lib/traffic";

export const VID_COOKIE = "dc_vid";
export const VISIT_DAYS = 90;
const TTL = VISIT_DAYS * 86_400;
const LOG = "tr:log"; // zset: session id, scored by start time
const MAX_LOG = 50_000;
const MAX_PAGES = 40;

export type Visit = {
  id: string; // browser session id
  vid: string; // visitor id (cookie)
  t: number; // started
  ip: string;
  city?: string;
  region?: string; // state
  country?: string;
  device: string; // iPhone, Android phone, Windows PC…
  browser: string; // Safari, Chrome, TikTok app…
  source: string; // source key (lib/traffic.ts), or "" when they came from inside the site
  campaign?: string;
  ref?: string; // referring website host
  page: string; // first page
  uid?: string; // account, if signed in on this visit or later
  isNew: boolean; // first visit from this browser
};

const sessKey = (id: string) => `tr:sess:${id}`;
const pagesKey = (id: string) => `tr:pg:${id}`;
const vidKey = (vid: string) => `tr:vid:${vid}`; // zset of this visitor's session ids
const uidVidsKey = (uid: string) => `tr:uvids:${uid}`; // set of visitor ids seen signed in as this user
const vidUidKey = (vid: string) => `tr:vuid:${vid}`; // the account a visitor id belongs to

export const cleanId = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(v) ? v : null);

/** Approximate location from Vercel's IP lookup headers (absent when running elsewhere). */
export function geoOf(req: Request) {
  const h = (k: string) => {
    const v = req.headers.get(k);
    if (!v) return undefined;
    try {
      return decodeURIComponent(v).slice(0, 60);
    } catch {
      return v.slice(0, 60);
    }
  };
  return { city: h("x-vercel-ip-city"), region: h("x-vercel-ip-country-region"), country: h("x-vercel-ip-country") };
}

export const ipOf = (req: Request) => req.headers.get("x-forwarded-for")?.split(",")[0].trim().slice(0, 45) || "unknown";

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|embedly|curl|wget|python|axios|node-fetch/i;
export const isBot = (ua: string) => !ua || BOT.test(ua);

/** "iPhone" / "Safari" style names from the browser's user agent. */
export function deviceOf(ua: string): { device: string; browser: string } {
  const device = /iPad/.test(ua)
    ? "iPad"
    : /iPhone|iPod/.test(ua)
      ? "iPhone"
      : /Android/.test(ua)
        ? /Mobile/.test(ua) ? "Android phone" : "Android tablet"
        : /CrOS/.test(ua)
          ? "Chromebook"
          : /Macintosh|Mac OS X/.test(ua)
            ? "Mac"
            : /Windows/.test(ua)
              ? "Windows PC"
              : /Linux/.test(ua)
                ? "Linux PC"
                : "Other";
  const browser = /musical_ly|BytedanceWebview|TikTok/i.test(ua)
    ? "TikTok app"
    : /FBAN|FBAV|FB_IAB/.test(ua)
      ? "Facebook app"
      : /Instagram/.test(ua)
        ? "Instagram app"
        : /Truth ?Social/i.test(ua)
          ? "Truth Social app"
          : /Twitter|TwitterAndroid/i.test(ua)
            ? "X app"
            : /Snapchat/i.test(ua)
              ? "Snapchat app"
              : /Edg\//.test(ua)
                ? "Edge"
                : /SamsungBrowser/.test(ua)
                  ? "Samsung Internet"
                  : /OPR\/|Opera/.test(ua)
                    ? "Opera"
                    : /Firefox|FxiOS/.test(ua)
                      ? "Firefox"
                      : /CriOS|Chrome\//.test(ua)
                        ? "Chrome"
                        : /Safari/.test(ua)
                          ? "Safari"
                          : "Other";
  return { device, browser };
}

function parse<T>(v: unknown): T | null {
  if (!v) return null;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return null;
    }
  }
  return v as T;
}

/** Saves the start of a browser session. */
export async function logVisit(v: Visit, touch: Touch | null) {
  const r = redis();
  const p = r.pipeline();
  p.set(sessKey(v.id), JSON.stringify({ ...v, campaign: touch?.c, ref: touch?.ref }), { ex: TTL });
  p.rpush(pagesKey(v.id), v.page);
  p.expire(pagesKey(v.id), TTL);
  p.zadd(LOG, { score: v.t, member: v.id });
  p.zadd(vidKey(v.vid), { score: v.t, member: v.id });
  p.expire(vidKey(v.vid), TTL);
  await p.exec();
  if (v.uid) await linkVisitor(v.vid, v.uid);
  // Keep the log to a fixed size and drop records past their 90 days.
  if (Math.random() < 0.05) {
    await r.zremrangebyscore(LOG, 0, Date.now() - TTL * 1000);
    await r.zremrangebyrank(LOG, 0, -MAX_LOG - 1);
  }
}

/** Adds a page to a session that already started. At most 500 page events per IP a day, 40 per visit. */
export async function logPage(id: string, page: string, ip: string) {
  const r = redis();
  const capKey = `tr:pip:${new Date().toISOString().slice(0, 10)}:${ip}`;
  const n = await r.incr(capKey);
  if (n === 1) await r.expire(capKey, 60 * 60 * 26);
  if (n > 500) return;
  const len = await r.llen(pagesKey(id)); // 0 = no such visit (every visit starts with its first page)
  if (len === 0 || len >= MAX_PAGES) return;
  await r.rpush(pagesKey(id), page);
}

/** Remembers that this visitor ID is this account (signed in on it). */
export async function linkVisitor(vid: string, uid: string) {
  const r = redis();
  const p = r.pipeline();
  p.sadd(uidVidsKey(uid), vid);
  p.expire(uidVidsKey(uid), TTL);
  p.set(vidUidKey(vid), uid, { ex: TTL });
  await p.exec();
}

export type VisitRow = Visit & { pages: string[]; account?: string };

async function load(ids: string[]): Promise<VisitRow[]> {
  if (!ids.length) return [];
  const r = redis();
  const p = r.pipeline();
  for (const id of ids) {
    p.get(sessKey(id));
    p.lrange(pagesKey(id), 0, MAX_PAGES - 1);
  }
  const res = (await p.exec()) as unknown[];
  const rows: VisitRow[] = [];
  ids.forEach((id, i) => {
    const v = parse<Visit>(res[i * 2]);
    if (v) rows.push({ ...v, pages: (res[i * 2 + 1] as string[]) ?? [] });
  });
  // Visits made before signing in, from a browser that later signed in.
  const unknown = [...new Set(rows.filter((v) => !v.uid).map((v) => v.vid))];
  if (unknown.length) {
    const owners = await r.mget<(string | null)[]>(...unknown.map(vidUidKey));
    const byVid = new Map(unknown.map((vid, i) => [vid, owners[i]]));
    for (const v of rows) if (!v.uid && byVid.get(v.vid)) v.uid = byVid.get(v.vid)!;
  }
  return rows;
}

/** Newest visits first, `limit` at a time, starting before time `before`. */
export async function recentVisits(opts: { before?: number; limit?: number }) {
  const limit = Math.min(200, opts.limit ?? 50);
  const max: `(${number}` | "+inf" = opts.before ? `(${opts.before}` : "+inf";
  const ids = await redis().zrange<string[]>(LOG, max, "-inf", { byScore: true, rev: true, offset: 0, count: limit });
  const rows = await load(ids);
  return { visits: rows, more: ids.length === limit };
}

/** All visits by one visitor ID (newest first). */
export async function visitsOfVisitor(vid: string, limit = 100) {
  const ids = await redis().zrange<string[]>(vidKey(vid), 0, limit - 1, { rev: true });
  return load(ids);
}

/** All visits by the browsers this account has used (newest first). */
export async function visitsOfUser(uid: string, limit = 100) {
  const vids = await redis().smembers(uidVidsKey(uid));
  const all = (await Promise.all(vids.slice(0, 10).map((v) => visitsOfVisitor(v, limit)))).flat();
  return all.sort((a, b) => b.t - a.t).slice(0, limit);
}
