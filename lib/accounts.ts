// Owner controls for ending a customer: cancel their subscription, delete their account
// (keeping or erasing their history), and the "someone cancelled, what now?" list in /admin.
//
// Redis keys used here:
//   cancel:decided         hash  subscriptionId -> {d: "kept" | "deleted" | "later", until?}
//   archived:all           zset  uid, scored by when the account was deleted (history kept)
//   archived:{uid}         the deleted account's details (email, name, contact) for the owner
// No webhook is needed: cancellations are read from Stripe when the control panel opens.
import { clerkClient } from "@clerk/nextjs/server";
import type Stripe from "stripe";
import { logAction } from "@/lib/admin";
import { billingReady, getCustomerId, getPlan, stripe } from "@/lib/billing";
import { PAID, lookupKey, type PlanId } from "@/lib/plans";
import { getProfile, type Profile } from "@/lib/profile";
import { redis } from "@/lib/store";

const DECIDED = "cancel:decided";
const ARCHIVE = "archived:all";
const archiveKey = (uid: string) => `archived:${uid}`;
const LOOK_BACK_MS = 60 * 86_400_000; // subscriptions that ended more than 60 days ago aren't asked about
const LIVE = ["active", "trialing", "past_due"];

const planOf = (s: Stripe.Subscription): { plan: PlanId; end: number } | null => {
  for (const item of s.items.data) {
    const plan = PAID.find((p) => item.price.lookup_key === lookupKey(p));
    if (plan) return { plan, end: item.current_period_end * 1000 };
  }
  return null;
};
const isCancelling = (s: Stripe.Subscription) => LIVE.includes(s.status) && Boolean(s.cancel_at_period_end || s.cancel_at);
const endOf = (s: Stripe.Subscription, periodEnd: number) =>
  s.status === "canceled" ? (s.ended_at ?? s.canceled_at ?? 0) * 1000 : s.cancel_at ? s.cancel_at * 1000 : periodEnd;

type Decision = { d: "kept" | "deleted" | "later"; until?: number; t: number };
async function decisions(): Promise<Record<string, Decision>> {
  const raw = (await redis().hgetall<Record<string, unknown>>(DECIDED)) ?? {};
  const out: Record<string, Decision> = {};
  for (const [k, v] of Object.entries(raw)) {
    try {
      out[k] = typeof v === "string" ? JSON.parse(v) : (v as Decision);
    } catch {
      /* skip */
    }
  }
  return out;
}
async function decide(subIds: string[], d: Decision) {
  if (!subIds.length) return;
  await redis().hset(DECIDED, Object.fromEntries(subIds.map((id) => [id, JSON.stringify(d)])));
}

// ---------- who cancelled ----------

export type Cancelled = {
  uid: string;
  email: string;
  name: string;
  plan: PlanId;
  trial: boolean;
  /** "cancelling" = still has the plan until endsAt; "ended" = the plan has stopped. */
  state: "cancelling" | "ended";
  endsAt: number;
  cancelledAt: number | null;
  subIds: string[];
};

/** People who cancelled and that the owner hasn't decided about yet (keep or delete their account). */
export async function cancelsToDecide(): Promise<Cancelled[]> {
  if (!billingReady()) return [];
  const now = Date.now();
  const found = new Map<string, Omit<Cancelled, "email" | "name">>();
  const stillPaying = new Set<string>();
  let n = 0;
  for await (const s of stripe().subscriptions.list({ status: "all", limit: 100, expand: ["data.customer"] })) {
    if (++n > 3000) break;
    const p = planOf(s);
    if (!p) continue;
    const cust = s.customer as Stripe.Customer | Stripe.DeletedCustomer;
    const uid = "metadata" in cust ? cust.metadata?.userId : undefined;
    if (!uid) continue;
    if (LIVE.includes(s.status) && !isCancelling(s)) {
      stillPaying.add(uid); // came back, or has another live plan: nothing to ask
      continue;
    }
    if (!isCancelling(s) && s.status !== "canceled") continue;
    const endsAt = endOf(s, p.end);
    if (s.status === "canceled" && now - endsAt > LOOK_BACK_MS) continue;
    const prev = found.get(uid);
    const row = {
      uid,
      plan: p.plan,
      trial: Boolean(s.trial_end && s.trial_end * 1000 >= endsAt - 60_000),
      state: (s.status === "canceled" ? "ended" : "cancelling") as Cancelled["state"],
      endsAt,
      cancelledAt: s.canceled_at ? s.canceled_at * 1000 : null,
      subIds: [...(prev?.subIds ?? []), s.id],
    };
    if (!prev || row.endsAt > prev.endsAt) found.set(uid, row);
    else prev.subIds.push(s.id);
  }
  const dec = await decisions();
  const open = [...found.values()].filter((c) => {
    if (stillPaying.has(c.uid)) return false;
    // Asked again if any of their subscriptions has no answer yet, or "ask me when it ends" is due.
    return c.subIds.some((id) => {
      const d = dec[id];
      if (!d) return true;
      return d.d === "later" && now >= (d.until ?? 0);
    });
  });
  if (!open.length) return [];
  // Only people who still have an account (a deleted account is already decided).
  const clerk = await clerkClient();
  const users = new Map<string, { email: string; name: string }>();
  for (let i = 0; i < open.length; i += 100) {
    const res = await clerk.users.getUserList({ userId: open.slice(i, i + 100).map((c) => c.uid), limit: 100 });
    for (const u of res.data)
      users.set(u.id, {
        email: u.primaryEmailAddress?.emailAddress ?? u.emailAddresses[0]?.emailAddress ?? "(no email)",
        name: [u.firstName, u.lastName].filter(Boolean).join(" "),
      });
  }
  return open
    .filter((c) => users.has(c.uid))
    .map((c) => ({ ...c, ...users.get(c.uid)! }))
    .sort((a, b) => (b.cancelledAt ?? b.endsAt) - (a.cancelledAt ?? a.endsAt));
}

/** "Keep their account" or "ask me again when their plan ends", for one person who cancelled. */
export async function answerCancel(uid: string, answer: "keep" | "later") {
  const subs = await subsOf(uid);
  const ids = subs.filter((s) => s.status === "canceled" || isCancelling(s)).map((s) => s.id);
  if (answer === "keep") {
    await decide(ids, { d: "kept", t: Date.now() });
    await logAction(`Kept the account of ${await emailOf(uid)} after they cancelled`);
  } else {
    const end = Math.max(0, ...subs.filter((s) => ids.includes(s.id)).map((s) => endOf(s, planOf(s)?.end ?? 0)));
    await decide(ids, { d: "later", until: end, t: Date.now() });
  }
}

// ---------- cancel a subscription ----------

async function subsOf(uid: string): Promise<Stripe.Subscription[]> {
  if (!billingReady()) return [];
  const customer = await getCustomerId(uid);
  if (!customer) return [];
  const res = await stripe().subscriptions.list({ customer, status: "all", limit: 30 });
  return res.data.filter((s) => planOf(s));
}

async function emailOf(uid: string) {
  try {
    const u = await (await clerkClient()).users.getUser(uid);
    return u.primaryEmailAddress?.emailAddress ?? uid;
  } catch {
    return uid;
  }
}

/**
 * Cancels a user's paid plan from the control panel.
 * "end": they keep it until the end of the time they already paid for (no more charges).
 * "now": it stops right away. No refund is made; refunds are done in Stripe.
 */
export async function cancelSubscription(uid: string, when: "end" | "now") {
  const live = (await subsOf(uid)).filter((s) => LIVE.includes(s.status));
  if (!live.length) throw new Error("They don't have a paid plan to cancel.");
  const s = stripe();
  for (const sub of live) {
    if (when === "now") await s.subscriptions.cancel(sub.id);
    else if (!sub.cancel_at_period_end && !sub.cancel_at) await s.subscriptions.update(sub.id, { cancel_at_period_end: true });
  }
  await getPlan(uid, true); // refresh what the app thinks their plan is
  await logAction(`Cancelled the plan of ${await emailOf(uid)} ${when === "now" ? "right away" : "at the end of their paid time"}`);
}

/** Takes back a cancel that hasn't happened yet (the plan keeps renewing). */
export async function undoCancel(uid: string) {
  const pending = (await subsOf(uid)).filter(isCancelling);
  if (!pending.length) throw new Error("Nothing to undo: their plan isn't set to cancel.");
  for (const sub of pending)
    await stripe().subscriptions.update(sub.id, sub.cancel_at_period_end ? { cancel_at_period_end: false } : { cancel_at: "" });
  await redis().hdel(DECIDED, ...pending.map((s) => s.id));
  await getPlan(uid, true);
  await logAction(`Took back the cancel for ${await emailOf(uid)} (their plan keeps renewing)`);
}

// ---------- delete an account ----------

/** Keys (all of them hold the user id) kept when the owner keeps a deleted account's history. */
const KEEP_PREFIXES = ["debs:", "debmeta:", "deb:", "al:u:", "al:e:", "profile:", "terms:log:", "stars:", "stripe:customer:"];

/** Every Redis key that belongs to this user. */
async function keysOf(uid: string): Promise<string[]> {
  const r = redis();
  const exact = new RegExp(`${uid}(?![A-Za-z0-9])`);
  const out: string[] = [];
  let cursor: string | number = 0;
  let rounds = 0;
  do {
    const [next, keys]: [string | number, string[]] = await r.scan(cursor, { match: `*${uid}*`, count: 1000 });
    out.push(...keys.filter((k) => exact.test(k)));
    cursor = next;
  } while (String(cursor) !== "0" && ++rounds < 2000);
  return out;
}

async function delKeys(keys: string[]) {
  const r = redis();
  for (let i = 0; i < keys.length; i += 200) await r.del(...keys.slice(i, i + 200));
}

/** Removes everything the app stores about this user, including the debate logs. */
async function eraseData(uid: string) {
  const r = redis();
  await delKeys(await keysOf(uid)); // includes archived:{uid}
  await r.zrem(ARCHIVE, uid);
  await r.zrem("al:users", uid);
  // The all-users log index holds "uid|id" entries.
  let cursor: string | number = 0;
  let rounds = 0;
  do {
    const [next, items]: [string | number, (string | number)[]] = await r.zscan("al:all", cursor, { match: `${uid}|*`, count: 1000 });
    const members = items.filter((_, i) => i % 2 === 0).map(String);
    if (members.length) await r.zrem("al:all", ...members);
    cursor = next;
  } while (String(cursor) !== "0" && ++rounds < 2000);
}

export type Archived = {
  uid: string;
  email: string;
  name: string;
  contact: Profile | null;
  plan: string;
  createdAt: number | null;
  deletedAt: number;
  debates: number;
  logs: number;
};

/**
 * Deletes a user's account: stops any paid plan now (no refund), signs them out and removes
 * the account, so they can't sign in again (they could make a new one).
 * keepHistory: their debates, debate logs, contact details and terms record are kept for the owner
 *   (listed under "Deleted accounts" in /admin, can be downloaded or erased later). Logs stop expiring.
 * otherwise: everything the app stores about them is erased. Stripe keeps its own payment records.
 */
export async function deleteAccount(uid: string, keepHistory: boolean) {
  const clerk = await clerkClient();
  let user: Awaited<ReturnType<typeof clerk.users.getUser>> | null = null;
  try {
    user = await clerk.users.getUser(uid);
  } catch (err) {
    // Only "no such user" means they're already gone from sign-in (then still clean up our data).
    // Any other Clerk error stops here, so we never erase data while the account can still sign in.
    if ((err as { status?: number })?.status !== 404) throw err;
    user = null;
  }
  const email = user?.primaryEmailAddress?.emailAddress ?? user?.emailAddresses[0]?.emailAddress ?? "";
  const who = email || uid;

  // 1. Stop charging them. If Stripe fails, stop here so nothing is half done.
  const subs = await subsOf(uid);
  for (const s of subs.filter((x) => LIVE.includes(x.status))) await stripe().subscriptions.cancel(s.id);
  await decide(subs.map((s) => s.id), { d: "deleted", t: Date.now() });
  const plan = subs.length ? (planOf(subs[0])?.plan ?? "free") : "free";

  // 2. Keep or erase what we store.
  const r = redis();
  if (keepHistory) {
    const keys = await keysOf(uid);
    const keep = keys.filter((k) => KEEP_PREFIXES.some((p) => k.startsWith(p)));
    await delKeys(keys.filter((k) => !keep.includes(k)));
    // Debate logs normally expire after LOG_RETENTION_DAYS; kept ones stay until erased.
    const logKeys = keep.filter((k) => k.startsWith("al:e:"));
    for (let i = 0; i < logKeys.length; i += 200) {
      const p = r.pipeline();
      for (const k of logKeys.slice(i, i + 200)) p.persist(k);
      await p.exec();
    }
    const record: Archived = {
      uid,
      email,
      name: user ? [user.firstName, user.lastName].filter(Boolean).join(" ") : "",
      contact: await getProfile(uid).catch(() => null),
      plan,
      createdAt: user?.createdAt ?? null,
      deletedAt: Date.now(),
      debates: await r.zcard(`debs:${uid}`),
      logs: logKeys.length,
    };
    await r.set(archiveKey(uid), JSON.stringify(record));
    await r.zadd(ARCHIVE, { score: record.deletedAt, member: uid });
  } else {
    await eraseData(uid);
  }

  // 3. Remove the sign-in account (also signs them out everywhere).
  if (user) await clerk.users.deleteUser(uid);
  await logAction(`Deleted the account of ${who}${keepHistory ? " and kept their history" : " and erased all their data"}`);
}

// ---------- deleted accounts whose history was kept ----------

export async function archivedAccounts(): Promise<Archived[]> {
  const r = redis();
  const ids = await r.zrange<string[]>(ARCHIVE, 0, 499, { rev: true });
  if (!ids.length) return [];
  const rows = await r.mget<unknown[]>(...ids.map(archiveKey));
  return rows.flatMap((x) => {
    try {
      return x ? [(typeof x === "string" ? JSON.parse(x) : x) as Archived] : [];
    } catch {
      return [];
    }
  });
}

/** Everything kept for a deleted account, as one JSON file for the owner. */
export async function exportArchived(uid: string) {
  const r = redis();
  const raw = await r.get<unknown>(archiveKey(uid));
  if (!raw) throw new Error("No kept history for that account.");
  const account = (typeof raw === "string" ? JSON.parse(raw) : raw) as Archived;
  const debateIds = await r.zrange<string[]>(`debs:${uid}`, 0, -1);
  const logIds = await r.zrange<string[]>(`al:u:${uid}`, 0, -1);
  const getMany = async (keys: string[]) => {
    const out: unknown[] = [];
    for (let i = 0; i < keys.length; i += 200) out.push(...(await r.mget<unknown[]>(...keys.slice(i, i + 200))));
    return out.filter(Boolean).map((x) => (typeof x === "string" ? JSON.parse(x) : x));
  };
  const [debates, logs, termsLog, bookmarks] = await Promise.all([
    getMany(debateIds.map((id) => `deb:${uid}:${id}`)),
    getMany(logIds.map((id) => `al:e:${uid}:${id}`)),
    r.lrange(`terms:log:${uid}`, 0, -1).catch(() => []),
    r.get(`stars:${uid}`).catch(() => null),
  ]);
  return { exportedAt: new Date().toISOString(), account, debates, debateLogs: logs, termsAccepted: termsLog, bookmarks };
}

/** Erases a deleted account's kept history for good. */
export async function eraseArchived(uid: string) {
  const r = redis();
  const raw = await r.get<unknown>(archiveKey(uid));
  if (!raw) throw new Error("That isn't a deleted account with kept history.");
  const rec = (typeof raw === "string" ? JSON.parse(raw) : raw) as Archived;
  await eraseData(uid);
  await logAction(`Erased the kept history of deleted account ${rec.email || uid}`);
}
