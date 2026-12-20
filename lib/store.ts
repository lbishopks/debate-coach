// Usage counters, kept in Upstash Redis (added from the Vercel Marketplace).
import { Redis } from "@upstash/redis";
import type { Meter } from "@/lib/plans";

let client: Redis | null = null;
export function redis(): Redis {
  if (client) return client;
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("STORE_NOT_SET_UP");
  client = new Redis({ url, token });
  return client;
}

/** "2026-12" in UTC. Limits reset on the 1st of each month. */
export const month = () => new Date().toISOString().slice(0, 7);

const KEEP = 60 * 60 * 24 * 40; // keep monthly counters ~40 days

// During a 3-day trial, usage is counted for the whole trial (not per month), so a trial that
// crosses the 1st doesn't get a second allowance. lib/billing.ts sets this while a trial runs.
const periodKey = (uid: string) => `period:${uid}`;
export async function setTrialPeriod(uid: string, trialEndMs: number | null) {
  const r = redis();
  if (!trialEndMs) return void (await r.del(periodKey(uid)));
  const sec = Math.ceil((trialEndMs - Date.now()) / 1000);
  if (sec > 0) await r.set(periodKey(uid), `trial${trialEndMs}`, { ex: sec });
}
/** "2026-12", or "trial<end>" while on a trial. */
async function periodOf(uid: string) {
  return (await redis().get<string>(periodKey(uid))) ?? month();
}
const useKey = (uid: string, m: Meter, p: string) => `use:${uid}:${p}:${m}`;
const costKey = (uid: string, p: string) => `cost:${uid}:${p}`;

export async function getUsage(uid: string) {
  const p = await periodOf(uid);
  const [live, fact, prep, cost] = await redis().mget<(number | null)[]>(
    useKey(uid, "live", p),
    useKey(uid, "fact", p),
    useKey(uid, "prep", p),
    costKey(uid, p)
  );
  return {
    live: Number(live ?? 0),
    fact: Number(fact ?? 0),
    prep: Number(prep ?? 0),
    cost: Number(cost ?? 0) / 1e6, // stored in millionths of a dollar
  };
}

/** Adds `n` to a meter if that stays within `limit`. Returns the new total, or null if over. */
export async function consume(uid: string, m: Meter, limit: number, n = 1): Promise<number | null> {
  const key = useKey(uid, m, await periodOf(uid));
  const r = redis();
  const v = await r.incrby(key, n);
  if (v === n) await r.expire(key, KEEP);
  if (v > limit) {
    await r.decrby(key, n);
    return null;
  }
  return v;
}

const GAP_MS = 150_000; // a pause longer than this starts a new live session

/**
 * Charges live time on the server, from the time between live requests (comebacks, listening
 * tokens and the once-a-minute keepalive). Any live request after a pause costs at least a minute.
 * Returns the minutes charged now, or null if that would go over the limit.
 */
export async function chargeLive(uid: string, limit: number): Promise<number | null> {
  const r = redis();
  const key = `live:last:${uid}`;
  const now = Date.now();
  const last = Number((await r.get<number>(key)) ?? 0);
  let minutes: number;
  let next: number;
  if (last && now - last < GAP_MS) {
    minutes = Math.floor((now - last) / 60_000);
    if (minutes === 0) {
      // Still inside a paid minute; only check there is time left.
      const used = Number((await r.get<number>(useKey(uid, "live", await periodOf(uid)))) ?? 0);
      return used <= limit ? 0 : null;
    }
    next = last + minutes * 60_000;
  } else {
    minutes = 1;
    next = now;
  }
  if ((await consume(uid, "live", limit, minutes)) === null) return null;
  await r.set(key, next, { ex: 3600 });
  return minutes;
}

export async function refund(uid: string, m: Meter, n = 1) {
  await redis().decrby(useKey(uid, m, await periodOf(uid)), n);
}

const dayKey = () => `cost:all:day:${new Date().toISOString().slice(0, 10)}`;

/** What all users together have cost today (UTC), in dollars. */
export async function spentToday() {
  return Number((await redis().get<number>(dayKey())) ?? 0) / 1e6;
}

/**
 * Counts free-plan use per network address, so making many free accounts
 * from one place doesn't give more free use. Returns false when over.
 */
export async function freeUseByIp(ip: string, m: Meter, max: number) {
  const key = `ipuse:${ip}:${month()}:${m}`;
  const r = redis();
  const v = await r.incr(key);
  if (v === 1) await r.expire(key, KEEP);
  if (v > max) {
    await r.decr(key);
    return false;
  }
  return true;
}

/** Records what a request really cost us, per user and for the whole app. */
export async function addCost(uid: string, dollars: number) {
  const micros = Math.max(0, Math.round(dollars * 1e6));
  if (!micros) return;
  const r = redis();
  const ck = costKey(uid, await periodOf(uid));
  const p = r.pipeline();
  p.incrby(ck, micros);
  p.expire(ck, KEEP);
  p.incrby(`cost:all:${month()}`, micros);
  p.incrby(dayKey(), micros);
  p.expire(dayKey(), 60 * 60 * 24 * 3);
  await p.exec();
}

/** Simple fixed-window rate limit. Returns false when over. */
export async function rateLimit(key: string, max: number, windowSec: number) {
  const k = `rl:${key}:${Math.floor(Date.now() / 1000 / windowSec)}`;
  const r = redis();
  const v = await r.incr(k);
  if (v === 1) await r.expire(k, windowSec + 5);
  return v <= max;
}
