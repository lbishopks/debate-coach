// The three plans and their monthly limits. Change numbers here; nothing else needs editing.
// Prices are in cents (USD per month). If you change a price, the app creates the new Stripe
// price on the next checkout and moves the plan over to it (existing subscribers keep their old price).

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
  // "free" is the state of an account with no plan (never paid, or cancelled). There is no free
  // plan any more: new people start with the paid 3-day trial (TRIAL below).
  free: {
    id: "free",
    name: "No plan",
    priceCents: 0,
    limits: { live: 0, fact: 0, prep: 0 },
    costCeiling: 0,
    keepHistory: 3,
    blurb: "Start a 3-day trial to use Debate Coach",
  },
  mid: {
    id: "mid",
    name: "Mid",
    priceCents: 1499,
    limits: { live: 6 * 60, fact: 50, prep: 15 },
    costCeiling: 0.75 * 14.99,
    keepHistory: 200,
    blurb: "For debaters who go live a few times a week",
  },
  premium: {
    id: "premium",
    name: "Premium",
    priceCents: 2900,
    limits: { live: 15 * 60, fact: 75, prep: 40 },
    costCeiling: 0.75 * 29,
    keepHistory: 1000,
    blurb: "For daily live debaters",
  },
};

export const PAID: PlanId[] = ["mid", "premium"];

/**
 * The 3-day trial of Mid or Premium. People pay the fee at checkout with a card, get smaller
 * limits for `days`, then Stripe bills the plan's monthly price unless they cancel first.
 * One trial per account. Set feeCents to 0 for a free trial that still needs a card.
 */
export const TRIAL = {
  days: 3,
  feeCents: 100,
  /** Limits during the trial (the plan's own limits apply once it turns into a paid month). */
  limits: { live: 60, fact: 10, prep: 3 } as Record<Meter, number>,
  /** Most AI cost (US dollars) one trial may run up. */
  costCeiling: 2,
};

/** "$1", "$14.99" */
export const dollars = (cents: number) => `$${(cents / 100).toFixed(2).replace(/\.00$/, "")}`;

/** The plan as it applies right now: during a trial, the smaller trial limits. */
export function effectivePlan(plan: Plan, trialing: boolean): Plan {
  if (!trialing || plan.priceCents === 0) return plan;
  const limits = { ...plan.limits };
  for (const m of Object.keys(limits) as Meter[]) limits[m] = Math.min(limits[m], TRIAL.limits[m]);
  return { ...plan, limits, costCeiling: Math.min(plan.costCeiling, TRIAL.costCeiling) };
}

/** Stripe lookup key for each paid plan's monthly price. */
export const lookupKey = (id: PlanId) => `debatecoach_${id}_monthly`;

/** Most live-help requests one user may make per minute (stops scripts from running up the bill). */
export const COMEBACKS_PER_MINUTE = 10;
