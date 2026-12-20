// Owner-only control panel: users, plans, usage, costs and app-wide switches.
// Everything here is behind ADMIN_PASSWORD (set in Vercel). Nothing here is shown to normal users.
import { timingSafeEqual } from "node:crypto";
import { clerkClient } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { billingReady, stripe } from "@/lib/billing";
import { PAID, PLANS, lookupKey, type PlanId } from "@/lib/plans";
import { DEFAULT_DAILY_LIMIT, SWITCH_KEYS, disabledKey, isDisabled, overrideKey, planOverride, switches } from "@/lib/flags";
import { formatPhone, getProfiles, type Profile } from "@/lib/profile";
import { getUsage, month, redis, spentToday } from "@/lib/store";
import { getLinks, lastDays, sourceName, visitCounts, type TrackedLink } from "@/lib/traffic";

// ---------- who may open the control panel ----------

const failKey = (ip: string) => `adminfail:${ip}:${Math.floor(Date.now() / 900_000)}`;

/** Null when the request has the right admin password, otherwise the error to send back. */
export async function requireAdmin(req: Request): Promise<NextResponse | null> {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return NextResponse.json({ error: "Set ADMIN_PASSWORD in Vercel first (tick Production and Preview), then redeploy." }, { status: 503 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  let fails = 0;
  try {
    fails = Number((await redis().get<number>(failKey(ip))) ?? 0);
  } catch {
    /* store not set up: still check the password */
  }
  if (fails >= 10) return NextResponse.json({ error: "Too many wrong tries. Wait 15 minutes." }, { status: 429 });
  const given = Buffer.from(req.headers.get("x-admin-password") ?? "");
  const want = Buffer.from(pw);
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    try {
      const r = redis();
      await r.incr(failKey(ip));
      await r.expire(failKey(ip), 960);
    } catch {
      /* ignore */
    }
    return NextResponse.json({ error: "Wrong password." }, { status: 401 });
  }
  return null;
}

// ---------- app-wide switches ----------

const { PAUSE_KEY, LIMIT_KEY } = SWITCH_KEYS;

export async function setSwitches(s: { paused?: boolean; dailyLimit?: number | null }) {
  const r = redis();
  if (s.paused !== undefined) {
    if (s.paused) await r.set(PAUSE_KEY, 1);
    else await r.del(PAUSE_KEY);
    await logAction(s.paused ? "Paused all AI features" : "Turned AI features back on");
  }
  if (s.dailyLimit !== undefined) {
    if (s.dailyLimit && s.dailyLimit > 0) await r.set(LIMIT_KEY, s.dailyLimit);
    else await r.del(LIMIT_KEY);
    await logAction(s.dailyLimit ? `Set daily spending limit to $${s.dailyLimit}` : `Daily spending limit back to default ($${DEFAULT_DAILY_LIMIT})`);
  }
}

// ---------- action log ----------

const LOG = "admin:log";
export async function logAction(text: string) {
  const r = redis();
  await r.lpush(LOG, JSON.stringify({ t: Date.now(), text }));
  await r.ltrim(LOG, 0, 199);
}
export async function recentActions(): Promise<{ t: number; text: string }[]> {
  const rows = await redis().lrange<unknown>(LOG, 0, 49);
  return rows.flatMap((x) => {
    try {
      return [typeof x === "string" ? JSON.parse(x) : (x as { t: number; text: string })];
    } catch {
      return [];
    }
  });
}

// ---------- Stripe: who is paying ----------

type PaidInfo = { plan: PlanId; cents: number; cancelling: boolean; customer: string; status: string };

/** Every paying subscription, keyed by user id. */
async function payingUsers(): Promise<Map<string, PaidInfo>> {
  const out = new Map<string, PaidInfo>();
  if (!billingReady()) return out;
  let n = 0;
  for await (const s of stripe().subscriptions.list({ status: "all", limit: 100, expand: ["data.customer"] })) {
    if (++n > 2000) break;
    if (!["active", "trialing", "past_due"].includes(s.status)) continue;
    const cust = s.customer as Stripe.Customer | Stripe.DeletedCustomer;
    const uid = "metadata" in cust ? cust.metadata?.userId : undefined;
    if (!uid) continue;
    for (const item of s.items.data) {
      const plan = PAID.find((p) => item.price.lookup_key === lookupKey(p));
      if (!plan) continue;
      const prev = out.get(uid);
      if (prev && prev.plan === "premium") continue;
      out.set(uid, {
        plan,
        cents: (item.price.unit_amount ?? 0) * (item.quantity ?? 1),
        cancelling: Boolean(s.cancel_at_period_end || s.cancel_at),
        customer: cust.id,
        status: s.status,
      });
    }
  }
  return out;
}

const stripeUrl = (customer: string) =>
  `https://dashboard.stripe.com/${process.env.STRIPE_SECRET_KEY?.startsWith("sk_test") ? "test/" : ""}customers/${customer}`;

// ---------- overview ----------

const DAY = 86_400_000;
const STRIPE_PCT = 0.036; // card fee + Stripe Billing, roughly
const STRIPE_FIXED = 30; // cents per payment

export async function overview() {
  const clerk = await clerkClient();
  const now = Date.now();
  const count = async (after?: number) =>
    (await clerk.users.getUserList({ limit: 1, ...(after ? { createdAtAfter: after } : {}) })).totalCount;
  const startOfToday = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const [total, today, week, month30, activeWeek, paying, sw, aiToday, aiMonthMicros, overrides] = await Promise.all([
    count(),
    count(startOfToday),
    count(now - 7 * DAY),
    count(now - 30 * DAY),
    clerk.users.getUserList({ limit: 1, lastActiveAtAfter: now - 7 * DAY }).then((r) => r.totalCount),
    payingUsers(),
    switches(),
    spentToday(),
    redis().get<number>(`cost:all:${month()}`),
    redis().keys("plan:override:*"),
  ]);
  const byPlan: Record<PlanId, number> = { free: 0, mid: 0, premium: 0 };
  let incomeCents = 0;
  let cancelling = 0;
  for (const p of paying.values()) {
    byPlan[p.plan]++;
    incomeCents += p.cents;
    if (p.cancelling) cancelling++;
  }
  byPlan.free = Math.max(0, total - paying.size);
  const feesCents = [...paying.values()].reduce((a, p) => a + p.cents * STRIPE_PCT + STRIPE_FIXED, 0);
  const aiMonth = Number(aiMonthMicros ?? 0) / 1e6;
  return {
    users: { total, today, week, month: month30, activeWeek },
    byPlan,
    paying: paying.size,
    cancelling,
    giftedPlans: overrides.length,
    income: incomeCents / 100,
    fees: Math.round(feesCents) / 100,
    aiMonth,
    aiToday,
    profit: (incomeCents - feesCents) / 100 - aiMonth,
    switches: sw,
    billing: billingReady(),
    testMode: Boolean(process.env.STRIPE_SECRET_KEY?.startsWith("sk_test")),
    month: month(),
  };
}

// ---------- users ----------

export type AdminUser = {
  id: string;
  email: string;
  name: string;
  createdAt: number;
  lastActiveAt: number | null;
  plan: PlanId;
  paidPlan: PlanId | null;
  gifted: PlanId | null;
  cancelling: boolean;
  paymentProblem: boolean;
  disabled: boolean;
  usage: { live: number; fact: number; prep: number; cost: number };
  limits: { live: number; fact: number; prep: number };
  costCeiling: number;
  stripeUrl: string | null;
  contact: Profile | null;
  cameFrom: { name: string; campaign?: string; site?: string; page?: string; at?: number; later?: string } | null; // null = details not given yet
};

export async function listUsers(opts: { q?: string; page?: number; perPage?: number }) {
  const perPage = Math.min(100, opts.perPage ?? 50);
  const page = Math.max(0, opts.page ?? 0);
  const clerk = await clerkClient();
  const [res, paying] = await Promise.all([
    clerk.users.getUserList({ limit: perPage, offset: page * perPage, query: opts.q || undefined, orderBy: "-created_at" }),
    payingUsers(),
  ]);
  const [contacts, links] = await Promise.all([getProfiles(res.data.map((u) => u.id)), getLinks()]);
  const users: AdminUser[] = await Promise.all(
    res.data.map(async (u, i) => {
      const [usage, gifted, disabled] = await Promise.all([getUsage(u.id), planOverride(u.id), isDisabled(u.id)]);
      const paid = paying.get(u.id) ?? null;
      const plan = gifted ?? paid?.plan ?? "free";
      const p = PLANS[plan];
      return {
        id: u.id,
        email: u.primaryEmailAddress?.emailAddress ?? u.emailAddresses[0]?.emailAddress ?? "(no email)",
        name: [u.firstName, u.lastName].filter(Boolean).join(" "),
        createdAt: u.createdAt,
        lastActiveAt: u.lastActiveAt,
        plan,
        paidPlan: paid?.plan ?? null,
        gifted,
        cancelling: paid?.cancelling ?? false,
        paymentProblem: paid?.status === "past_due",
        disabled: disabled || u.banned,
        usage,
        limits: p.limits,
        costCeiling: p.costCeiling,
        stripeUrl: paid ? stripeUrl(paid.customer) : null,
        contact: contacts[i],
        cameFrom: (() => {
          const c = contacts[i];
          if (!c) return null;
          const s = c.source;
          if (!s) return { name: sourceName("unknown") };
          return { name: sourceName(s.s, links), campaign: s.c, site: s.ref, page: s.page, at: s.t, later: c.lastSource ? sourceName(c.lastSource.s, links) : undefined };
        })(),
      };
    })
  );
  return { users, total: res.totalCount, page, perPage };
}

// ---------- every user with contact details (CSV download, offer emails) ----------

export type ContactRow = {
  id: string;
  email: string;
  createdAt: number;
  plan: PlanId;
  disabled: boolean;
  contact: Profile | null;
  paid: { plan: PlanId; status: string } | null; // from Stripe: active, trialing or past_due
};

/** All users (up to 10,000), with their plan and contact details. */
export async function allContacts(): Promise<ContactRow[]> {
  const clerk = await clerkClient();
  const list: Awaited<ReturnType<typeof clerk.users.getUserList>>["data"] = [];
  for (let offset = 0; offset < 10_000; offset += 500) {
    const res = await clerk.users.getUserList({ limit: 500, offset, orderBy: "-created_at" });
    list.push(...res.data);
    if (res.data.length < 500) break;
  }
  const ids = list.map((u) => u.id);
  const [paying, contacts] = await Promise.all([payingUsers(), getProfiles(ids)]);
  const r = redis();
  const overrides: (string | null)[] = [];
  const disabled: unknown[] = [];
  const cached: (string | null)[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    overrides.push(...(await r.mget<(string | null)[]>(...chunk.map(overrideKey))));
    disabled.push(...(await r.mget<unknown[]>(...chunk.map(disabledKey))));
    cached.push(...(await r.mget<(string | null)[]>(...chunk.map((id) => `plan:${id}`))));
  }
  return list.map((u, i) => {
    const gift = overrides[i] && overrides[i]! in PLANS ? (overrides[i] as PlanId) : null;
    // The plan the app saw for them in the last hour, as a backstop if Stripe's list was cut short.
    const seen = String(cached[i] ?? "").replace(/^live:/, "");
    const recent = seen in PLANS && seen !== "free" ? (seen as PlanId) : null;
    return {
      id: u.id,
      email: u.primaryEmailAddress?.emailAddress ?? u.emailAddresses[0]?.emailAddress ?? "",
      createdAt: u.createdAt,
      plan: gift ?? paying.get(u.id)?.plan ?? recent ?? "free",
      disabled: Boolean(disabled[i]) || u.banned,
      contact: contacts[i],
      paid: paying.has(u.id) ? { plan: paying.get(u.id)!.plan, status: paying.get(u.id)!.status } : null,
    };
  });
}

const csvCell = (v: unknown) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Spreadsheet of every user's contact details. */
export function contactsCsv(rows: ContactRow[], links: Record<string, TrackedLink> = {}): string {
  const head = ["First name", "Last name", "Email", "Phone", "Street address", "Apt/suite", "City", "State", "ZIP", "Plan", "Offer emails OK", "Joined", "Details given", "Account off", "Came from", "Campaign", "Sent by website", "Later came from"];
  const lines = rows.map((u) => {
    const c = u.contact;
    return [
      c?.firstName, c?.lastName, u.email, c ? formatPhone(c.phone) : "", c?.address, c?.address2, c?.city, c?.state, c?.zip,
      PLANS[u.plan].name, c ? (c.marketing ? "yes" : "no") : "", new Date(u.createdAt).toISOString().slice(0, 10),
      c ? "yes" : "not yet", u.disabled ? "yes" : "",
      c?.source ? sourceName(c.source.s, links) : c ? sourceName("unknown") : "", c?.source?.c, c?.source?.ref,
      c?.lastSource ? sourceName(c.lastSource.s, links) : "",
    ].map(csvCell).join(",");
  });
  return [head.join(","), ...lines].join("\r\n") + "\r\n";
}

// ---------- traffic: where visitors and sign-ups come from ----------

export type TrafficLead = { id: string; name: string; email: string; phone: string; joined: number; plan: PlanId; status: string | null; campaign?: string; ref?: string; later?: string };
export type TrafficRow = { source: string; name: string; link: TrackedLink | null; visits: number; newVisitors: number; signups: number; trials: number; paying: number; fromNew: number; leads: TrafficLead[] };

/** Visits, sign-ups (contact details given), trials and paying users per source over the last `days` days. */
export async function trafficReport(days: number) {
  const dayList = lastDays(days);
  const since = new Date(dayList[0]).getTime();
  const [{ visits, fresh, perDay }, links, people] = await Promise.all([visitCounts(dayList), getLinks(), allContacts()]);
  const rows = new Map<string, TrafficRow>();
  const row = (s: string) => {
    let r = rows.get(s);
    if (!r) {
      r = { source: s, name: sourceName(s, links), link: links[s] ?? null, visits: 0, newVisitors: 0, signups: 0, trials: 0, paying: 0, fromNew: 0, leads: [] };
      rows.set(s, r);
    }
    return r;
  };
  for (const s of Object.keys(links)) row(s);
  for (const [s, n] of Object.entries(visits)) row(s).visits = n;
  for (const [s, n] of Object.entries(fresh)) row(s).newVisitors = n;
  for (const u of people) {
    const c = u.contact;
    if (!c) continue;
    // fromNew: people whose first visit was in this range and who have signed up, so the sign-up
    // rate compares the same people as the new-visitor count.
    if (c.source && c.source.t >= since) row(c.source.s).fromNew++;
    if (c.createdAt < since) continue;
    const r = row(c.source?.s ?? "unknown");
    r.signups++;
    if (u.paid?.status === "trialing") r.trials++;
    else if (u.paid) r.paying++;
    if (r.leads.length < 300)
      r.leads.push({
        id: u.id, name: `${c.firstName} ${c.lastName}`.trim(), email: u.email, phone: formatPhone(c.phone), joined: c.createdAt,
        plan: u.plan, status: u.paid?.status ?? null, campaign: c.source?.c, ref: c.source?.ref,
        later: c.lastSource ? sourceName(c.lastSource.s, links) : undefined,
      });
  }
  const list = [...rows.values()].sort((a, b) => b.signups - a.signups || b.visits - a.visits || Number(Boolean(b.link)) - Number(Boolean(a.link)));
  const totals = list.reduce((t, r) => ({ visits: t.visits + r.visits, newVisitors: t.newVisitors + r.newVisitors, signups: t.signups + r.signups, trials: t.trials + r.trials, paying: t.paying + r.paying, fromNew: t.fromNew + r.fromNew }), { visits: 0, newVisitors: 0, signups: 0, trials: 0, paying: 0, fromNew: 0 });
  return { days, rows: list, totals, perDay };
}

// ---------- invite a user ----------

export const giftKey = (email: string) => `gift:email:${email.toLowerCase()}`;

export type InviteMode = "free" | "pay" | "gift";

/**
 * Emails someone an invite (sent by Clerk). The link opens our sign-up page; after signing up:
 *  - "pay": they go straight to Stripe checkout for the chosen plan,
 *  - "gift": the chosen plan is given free (applied the first time they open the app),
 *  - "free": they start on Free.
 */
export async function inviteUser(a: { email: string; plan: PlanId; mode: InviteMode; origin: string }) {
  const clerk = await clerkClient();
  const plan = a.mode === "free" ? "free" : a.plan;
  const q = a.mode === "pay" && plan !== "free" ? `?plan=${plan}` : "";
  if (a.mode === "gift" && plan !== "free") await redis().set(giftKey(a.email), plan, { ex: 60 * 60 * 24 * 31 });
  const inv = await clerk.invitations.createInvitation({
    emailAddress: a.email,
    redirectUrl: `${a.origin}/join${q}`,
    notify: true,
    expiresInDays: 30,
    publicMetadata: { invitedPlan: plan, invitedAs: a.mode },
  });
  const how = a.mode === "pay" ? `to sign up and pay for ${PLANS[plan].name}` : a.mode === "gift" ? `with ${PLANS[plan].name} free` : "and start a 3-day trial";
  await logAction(`Invited ${a.email} ${how}`);
  return inv.id;
}

/** Invites sent but not yet used. */
export async function pendingInvites() {
  const clerk = await clerkClient();
  const res = await clerk.invitations.getInvitationList({ status: "pending", limit: 50 });
  return res.data.map((i) => ({
    id: i.id,
    email: i.emailAddress,
    createdAt: i.createdAt,
    plan: ((i.publicMetadata as { invitedPlan?: string })?.invitedPlan ?? "free") as PlanId,
    mode: ((i.publicMetadata as { invitedAs?: string })?.invitedAs ?? "free") as InviteMode,
  }));
}

export async function revokeInvite(id: string) {
  const clerk = await clerkClient();
  const inv = await clerk.invitations.revokeInvitation(id);
  await redis().del(giftKey(inv.emailAddress));
  await logAction(`Cancelled the invite for ${inv.emailAddress}`);
}

/** Called when an invited person first opens the app: applies a gifted plan waiting for their email. */
export async function claimGift(uid: string, email: string) {
  const r = redis();
  const plan = await r.get<string>(giftKey(email));
  if (!plan || !(plan in PLANS) || plan === "free") return null;
  await r.set(overrideKey(uid), plan);
  await r.del(giftKey(email), `plan:${uid}`);
  await logAction(`${email} joined and got the ${PLANS[plan as PlanId].name} plan free`);
  return plan as PlanId;
}

/** Turns Clerk's error into plain words. */
export function clerkErrorText(err: unknown): string {
  const e = err as { errors?: { code?: string; longMessage?: string; message?: string }[]; message?: string };
  const first = e?.errors?.[0];
  if (first?.code === "form_identifier_exists") return "Someone already has an account or a waiting invite with that email.";
  if (first?.code?.includes("email")) return first.longMessage || "That email address doesn't look right.";
  return first?.longMessage || first?.message || e?.message || "Couldn't send the invite.";
}

// ---------- per-user controls ----------

export type UserAction =
  | { action: "gift"; plan: PlanId | null }
  | { action: "resetUsage" }
  | { action: "disable" }
  | { action: "enable" };

export async function userAction(uid: string, a: UserAction) {
  const r = redis();
  const clerk = await clerkClient();
  const u = await clerk.users.getUser(uid); // throws if the user doesn't exist
  const who = u.primaryEmailAddress?.emailAddress ?? uid;
  switch (a.action) {
    case "gift":
      if (a.plan && a.plan !== "free") await r.set(overrideKey(uid), a.plan);
      else await r.del(overrideKey(uid));
      await r.del(`plan:${uid}`); // drop the cached plan so the change shows right away
      await logAction(a.plan && a.plan !== "free" ? `Gave ${who} the ${PLANS[a.plan].name} plan free` : `Removed the free plan gift from ${who}`);
      break;
    case "resetUsage": {
      const m = month();
      await r.del(`use:${uid}:${m}:live`, `use:${uid}:${m}:fact`, `use:${uid}:${m}:prep`, `cost:${uid}:${m}`);
      const tp = await r.get<string>(`period:${uid}`); // on a trial: its counters too
      if (tp) await r.del(`use:${uid}:${tp}:live`, `use:${uid}:${tp}:fact`, `use:${uid}:${tp}:prep`, `cost:${uid}:${tp}`);
      await logAction(`Reset this month's usage for ${who}`);
      break;
    }
    case "disable":
      await r.set(disabledKey(uid), 1);
      try {
        await clerk.users.banUser(uid); // also signs them out everywhere
      } catch (err) {
        console.error("Clerk ban failed; the app still blocks them", err);
      }
      await logAction(`Turned off the account of ${who}`);
      break;
    case "enable":
      await r.del(disabledKey(uid));
      try {
        await clerk.users.unbanUser(uid);
      } catch (err) {
        console.error("Clerk unban failed", err);
      }
      await logAction(`Turned the account of ${who} back on`);
      break;
  }
}
