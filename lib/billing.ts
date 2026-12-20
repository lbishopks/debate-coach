// Stripe subscriptions. Keys come from the Stripe integration on the Vercel Marketplace.
// No webhook to set up: the app asks Stripe for a user's plan and remembers the answer for an hour.
import Stripe from "stripe";
import { PAID, PLANS, TRIAL, lookupKey, type PlanId } from "@/lib/plans";
import { planOverride } from "@/lib/flags";
import { redis, setTrialPeriod } from "@/lib/store";

let client: Stripe | null = null;
export const billingReady = () => Boolean(process.env.STRIPE_SECRET_KEY);
export function stripe(): Stripe {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error("BILLING_NOT_SET_UP");
  if (!client) client = new Stripe(process.env.STRIPE_SECRET_KEY);
  return client;
}

// Live-mode customers are kept apart from sandbox (test) ones, so switching Stripe to live mode
// never reuses a test customer that live Stripe doesn't know.
const liveMode = () => (process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_live_") || (process.env.STRIPE_SECRET_KEY ?? "").startsWith("rk_live_");
const custKey = (uid: string) => (liveMode() ? `stripe:customer:live:${uid}` : `stripe:customer:${uid}`);
const planKey = (uid: string) => `plan:${uid}`;
const PLAN_CACHE_SEC = 60 * 60;

export async function getCustomerId(uid: string) {
  return (await redis().get<string>(custKey(uid))) ?? null;
}

export async function getOrCreateCustomer(uid: string, email?: string) {
  const existing = await getCustomerId(uid);
  if (existing) return existing;
  const c = await stripe().customers.create({ email, metadata: { userId: uid } });
  await redis().set(custKey(uid), c.id);
  return c.id;
}

/** The user's current plan. Cached for an hour; `fresh` asks Stripe again. */
export async function getPlan(uid: string, fresh = false): Promise<PlanId> {
  // A plan the owner gave this user in the control panel wins over Stripe.
  const gifted = await planOverride(uid).catch(() => null);
  if (gifted) return gifted;
  if (!billingReady()) return "free";
  const r = redis();
  if (!fresh) {
    // Live-mode answers are stored as "live:mid", so a plan bought in test mode never counts in live mode.
    const cached = await r.get<string>(planKey(uid));
    const tag = liveMode() ? "live:" : "";
    const id = cached?.startsWith(tag) ? cached.slice(tag.length) : null;
    if (id && id in PLANS) return id as PlanId;
  }
  let plan: PlanId = "free";
  let endsAt: number | null = null;
  let trialEnd: number | null = null;
  const customer = await getCustomerId(uid);
  if (customer) {
    const subs = await stripe().subscriptions.list({ customer, status: "all", limit: 20 });
    // Any subscription ever (even a cancelled trial) means this account has had its trial.
    if (subs.data.length) await r.set(trialUsedKey(uid), 1);
    for (const s of subs.data) {
      // past_due keeps access while Stripe retries the card...
      if (!["active", "trialing", "past_due"].includes(s.status)) continue;
      for (const item of s.items.data) {
        const found = PAID.find((p) => item.price.lookup_key === lookupKey(p));
        // ...except when the first payment after a trial failed: they never paid for a month.
        if (found && s.status === "past_due" && s.trial_end && item.current_period_start <= s.trial_end) continue;
        if (found && (plan === "free" || found === "premium")) {
          plan = found;
          // Cancelled here or in Stripe's billing page: remember when it stops.
          endsAt = s.cancel_at ? s.cancel_at * 1000 : s.cancel_at_period_end ? item.current_period_end * 1000 : null;
          trialEnd = s.status === "trialing" && s.trial_end ? s.trial_end * 1000 : null;
        }
      }
    }
  }
  await r.set(planKey(uid), `${liveMode() ? "live:" : ""}${plan}`, { ex: PLAN_CACHE_SEC });
  if (endsAt) await r.set(`plan:ends:${uid}`, endsAt, { ex: PLAN_CACHE_SEC * 2 });
  else await r.del(`plan:ends:${uid}`);
  if (trialEnd) await r.set(trialKey(uid), trialEnd, { ex: PLAN_CACHE_SEC * 2 });
  else await r.del(trialKey(uid));
  // A plan the owner gives is never a trial (getPlan returns early for those).
  await setTrialPeriod(uid, trialEnd);
  return plan;
}

// ----- The paid 3-day trial (see TRIAL in lib/plans.ts) -----
const trialKey = (uid: string) => `plan:trial:${uid}`;
const trialUsedKey = (uid: string) => `trial:used:${uid}`;

/**
 * When this user's trial ends (ms since epoch), or null if they aren't on a trial.
 * Call after getPlan, which keeps this up to date. A plan the owner gave them is never a trial.
 */
export async function trialEndsAt(uid: string): Promise<number | null> {
  if (await planOverride(uid).catch(() => null)) return null;
  const end = await redis().get<number>(trialKey(uid));
  return end && end > Date.now() ? Number(end) : null;
}

/** True if this account may still start a trial (one per account). */
export async function canTrial(uid: string): Promise<boolean> {
  const r = redis();
  if (await r.get(trialUsedKey(uid))) return false;
  const customer = await getCustomerId(uid);
  if (!customer) return true;
  const subs = await stripe().subscriptions.list({ customer, status: "all", limit: 1 });
  if (subs.data.length) {
    await r.set(trialUsedKey(uid), 1);
    return false;
  }
  return true;
}

/** The one-time Stripe price for the trial fee (made on first use, and again if TRIAL.feeCents changes). */
export async function trialFeePrice(): Promise<string | null> {
  if (TRIAL.feeCents <= 0) return null;
  const s = stripe();
  const key = "debatecoach_trial_fee";
  const found = await s.prices.list({ lookup_keys: [key], active: true, limit: 1 });
  const current = found.data[0];
  if (current && current.unit_amount === TRIAL.feeCents) return current.id;
  const product =
    current && typeof current.product === "string"
      ? current.product
      : (await s.products.create({ name: `Debate Coach ${TRIAL.days}-day trial`, metadata: { trial: "fee" } })).id;
  const price = await s.prices.create({
    product,
    currency: "usd",
    unit_amount: TRIAL.feeCents,
    lookup_key: key,
    transfer_lookup_key: true,
    nickname: `${TRIAL.days}-day trial fee`,
  });
  return price.id;
}

/** Ends a trial now so the full plan (and its first monthly charge) starts today. */
export async function startPlanNow(uid: string) {
  const found = await currentSub(uid);
  if (!found || found.sub.status !== "trialing") throw new Error("NO_TRIAL");
  // If the card fails, Stripe leaves the trial as it was and we tell the user.
  const updated = await stripe().subscriptions.update(found.sub.id, { trial_end: "now", proration_behavior: "none", payment_behavior: "pending_if_incomplete" });
  if (updated.pending_update) {
    await getPlan(uid, true);
    throw new Error("PAYMENT_NEEDED");
  }
  return getPlan(uid, true);
}

/** Finds (or creates) the Stripe price for a plan, matching the price set in lib/plans.ts. */
export async function priceFor(id: PlanId): Promise<string> {
  const plan = PLANS[id];
  const s = stripe();
  const key = lookupKey(id);
  const found = await s.prices.list({ lookup_keys: [key], active: true, limit: 1 });
  const current = found.data[0];
  if (current && current.unit_amount === plan.priceCents) return current.id;
  const product =
    current && typeof current.product === "string"
      ? current.product
      : (await s.products.create({ name: `Debate Coach ${plan.name}`, metadata: { plan: id } })).id;
  const price = await s.prices.create({
    product,
    currency: "usd",
    unit_amount: plan.priceCents,
    recurring: { interval: "month" },
    lookup_key: key,
    transfer_lookup_key: true,
    nickname: `${plan.name} monthly`,
  });
  return price.id;
}

/** A customer portal setup that lets people switch between Mid and Premium, update cards and cancel. */
export async function portalConfig(): Promise<string> {
  const s = stripe();
  const prices = await Promise.all(PAID.map((p) => priceFor(p)));
  const priceObjs = await Promise.all(prices.map((p) => s.prices.retrieve(p)));
  const products = priceObjs.map((p) => ({
    product: typeof p.product === "string" ? p.product : p.product.id,
    prices: [p.id],
  }));
  const tag = prices.join(",");
  const list = await s.billingPortal.configurations.list({ active: true, limit: 50 });
  const existing = list.data.find((c) => c.metadata?.app === "debatecoach" && c.metadata?.prices === tag);
  if (existing) return existing.id;
  const cfg = await s.billingPortal.configurations.create({
    metadata: { app: "debatecoach", prices: tag },
    business_profile: { headline: "Debate Coach: manage your plan" },
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      customer_update: { enabled: true, allowed_updates: ["email"] },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ["price"],
        proration_behavior: "create_prorations",
        products,
      },
    },
  });
  return cfg.id;
}

const endsKey = (uid: string) => `plan:ends:${uid}`;

/** When a cancelled paid plan stops (ms since epoch), or null if it isn't ending. */
export async function planEndsAt(uid: string): Promise<number | null> {
  return (await redis().get<number>(endsKey(uid))) ?? null;
}

/** The user's live Debate Coach subscription and its plan item, if any. */
async function currentSub(uid: string) {
  const customer = await getCustomerId(uid);
  if (!customer) return null;
  const subs = await stripe().subscriptions.list({ customer, status: "all", limit: 20 });
  for (const s of subs.data) {
    if (!["active", "trialing", "past_due"].includes(s.status)) continue;
    const item = s.items.data.find((i) => PAID.some((p) => i.price.lookup_key === lookupKey(p)));
    if (item) return { sub: s, item };
  }
  return null;
}

/**
 * Switches a paying user's plan right inside the app.
 * Paid -> other paid: changes the price now; Stripe bills or credits the difference.
 * Paid -> free: cancels at the end of the period they already paid for.
 * Picking their current plan again undoes a pending cancel.
 */
export async function changePlan(uid: string, to: PlanId) {
  const found = await currentSub(uid);
  if (!found) throw new Error("NO_SUBSCRIPTION");
  const { sub, item } = found;
  const s = stripe();
  const r = redis();
  if (to === "free") {
    const updated = await s.subscriptions.update(sub.id, { cancel_at_period_end: true });
    const end = (updated.cancel_at ?? item.current_period_end) * 1000;
    await r.set(endsKey(uid), end);
  } else {
    const price = await priceFor(to);
    if (sub.cancel_at_period_end || sub.cancel_at) {
      await s.subscriptions.update(sub.id, { cancel_at_period_end: false });
      await r.del(endsKey(uid));
    }
    if (item.price.id !== price) {
      // The new price only applies once the difference is paid. If the card fails or
      // needs confirming, Stripe keeps the old plan and we tell the user.
      const updated = await s.subscriptions.update(sub.id, {
        items: [{ id: item.id, price }],
        proration_behavior: "always_invoice",
        payment_behavior: "pending_if_incomplete",
      });
      if (updated.pending_update) {
        await getPlan(uid, true);
        throw new Error("PAYMENT_NEEDED");
      }
    }
  }
  return getPlan(uid, true);
}
