// Stripe subscriptions. Keys come from the Stripe integration on the Vercel Marketplace.
// No webhook to set up: the app asks Stripe for a user's plan and remembers the answer for an hour.
import Stripe from "stripe";
import { PAID, PLANS, lookupKey, type PlanId } from "@/lib/plans";
import { redis } from "@/lib/store";

let client: Stripe | null = null;
export const billingReady = () => Boolean(process.env.STRIPE_SECRET_KEY);
export function stripe(): Stripe {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error("BILLING_NOT_SET_UP");
  if (!client) client = new Stripe(process.env.STRIPE_SECRET_KEY);
  return client;
}

const custKey = (uid: string) => `stripe:customer:${uid}`;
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
  if (!billingReady()) return "free";
  const r = redis();
  if (!fresh) {
    const cached = await r.get<string>(planKey(uid));
    if (cached && cached in PLANS) return cached as PlanId;
  }
  let plan: PlanId = "free";
  const customer = await getCustomerId(uid);
  if (customer) {
    const subs = await stripe().subscriptions.list({ customer, status: "all", limit: 20 });
    for (const s of subs.data) {
      // past_due keeps access while Stripe retries the card.
      if (!["active", "trialing", "past_due"].includes(s.status)) continue;
      for (const item of s.items.data) {
        const found = PAID.find((p) => item.price.lookup_key === lookupKey(p));
        if (found && (plan === "free" || found === "premium")) plan = found;
      }
    }
  }
  await r.set(planKey(uid), plan, { ex: PLAN_CACHE_SEC });
  return plan;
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
