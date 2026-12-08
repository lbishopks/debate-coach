// The three plans and their monthly limits. Change numbers here; nothing else needs editing.
// Prices are in cents (USD per month). If you change a price, the app creates the new Stripe
// price on the next checkout and moves the plan over to it (existing subscribers keep their old price).

// What things cost us (estimates, Dec 2026; real totals per feature are in Redis under
// cost:feature:YYYY-MM:<name> and calls:feature:YYYY-MM:<name>):
// - Live help: ~$0.28 per hour (listening ~$0.20 with silence skipped, comebacks ~$0.08). Was ~$0.43.
// - Live Ask: ~$0.01-0.03 per question (fast model, web search only when needed).
// - Fact check: ~$0.07 when new, $0 when the same claim was checked in the last 6 hours.
// - Prep sheet: ~$0.05 when new, $0 when the same topic + side was prepped in the last 3 days.
// At these costs every plan stays profitable even at full use; the costCeiling cutoff is the safety net.

export type PlanId = "free" | "mid" | "premium";
export type Meter = "live" | "fact" | "prep";

export type Plan = {
  id: PlanId;
  name: string;
  priceCents: number;
  /** Monthly limits. live = minutes of live help. */
  limits: Record<Meter, number>;
  /** Safety cutoff: the most AI cost (in US dollars) one user may run up in a month. */
  costCeiling: number;
  /** How many saved sessions (debates, fact checks, prep sheets) the account keeps. Oldest are removed first. */
  keepHistory: number;
  blurb: string;
};

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: "free",
    name: "Free",
    priceCents: 0,
    limits: { live: 0, fact: 5, prep: 2 },
    costCeiling: 0.6,
    keepHistory: 3,
    blurb: "Try fact checks and prep",
  },
  mid: {
    id: "mid",
    name: "Mid",
    priceCents: 1499,
    limits: { live: 10 * 60, fact: 60, prep: 15 },
    costCeiling: 0.75 * 14.99,
    keepHistory: 200,
    blurb: "For debaters who go live a few times a week",
  },
  premium: {
    id: "premium",
    name: "Premium",
    priceCents: 2900,
    limits: { live: 25 * 60, fact: 120, prep: 40 },
    costCeiling: 0.75 * 29,
    keepHistory: 1000,
    blurb: "For daily live debaters",
  },
};

export const PAID: PlanId[] = ["mid", "premium"];

/** Stripe lookup key for each paid plan's monthly price. */
export const lookupKey = (id: PlanId) => `debatecoach_${id}_monthly`;

/** Most live-help requests one user may make per minute (stops scripts from running up the bill). */
export const COMEBACKS_PER_MINUTE = 10;
