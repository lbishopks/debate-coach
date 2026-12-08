// Checks who is calling and whether their plan allows it, before any paid AI work runs.
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { getPlan } from "@/lib/billing";
import { COMEBACKS_PER_MINUTE, PLANS, type Meter, type Plan } from "@/lib/plans";
import { addCost, chargeLive, consume, getUsage, rateLimit } from "@/lib/store";

const DEEPGRAM_PER_MIN = 0.0048; // dollars, Deepgram nova-3 streaming

export type Who = { uid: string; plan: Plan };

const deny = (error: string, status: number, extra: object = {}) =>
  NextResponse.json({ error, ...extra }, { status });

/** Signed-in user and plan, or an error response. */
export async function whoIs(): Promise<Who | NextResponse> {
  const { userId } = await auth();
  if (!userId) return deny("Please log in first.", 401, { needLogin: true });
  try {
    return { uid: userId, plan: PLANS[await getPlan(userId)] };
  } catch (err) {
    return setupError(err);
  }
}

export function setupError(err: unknown) {
  const msg = (err as Error)?.message;
  if (msg === "STORE_NOT_SET_UP") return deny("Usage tracking isn't set up yet (Upstash Redis).", 503);
  if (msg === "BILLING_NOT_SET_UP") return deny("Payments aren't set up yet (Stripe).", 503);
  console.error(err);
  return deny("Something went wrong checking your plan.", 500);
}

const WHAT: Record<Meter, string> = { live: "live help", fact: "fact checks", prep: "prep sheets" };

/**
 * For fact checks and prep: uses one from this month's allowance.
 * For live help: charges the live minutes used since the last live request (see chargeLive).
 */
export async function allow(m: Meter): Promise<Who | NextResponse> {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const { uid, plan } = who;
  try {
    const limit = plan.limits[m];
    if (limit <= 0) {
      return deny(`${WHAT[m][0].toUpperCase() + WHAT[m].slice(1)} is on the paid plans. Upgrade to use it.`, 402, { upgrade: true });
    }
    const usage = await getUsage(uid);
    if (usage.cost >= plan.costCeiling) {
      return deny("You've reached this month's fair-use limit. It resets on the 1st.", 402, { upgrade: plan.id !== "premium" });
    }
    if (m === "live") {
      if (!(await rateLimit(`live:${uid}`, COMEBACKS_PER_MINUTE, 60))) {
        return deny("Slow down a little. Try again in a few seconds.", 429);
      }
      const minutes = await chargeLive(uid, limit);
      if (minutes === null) return deny("You've used all your live hours this month.", 402, { upgrade: plan.id !== "premium" });
      // Count listening cost for every live minute when speaker-aware listening is switched on.
      if (minutes && process.env.DEEPGRAM_API_KEY) await addCost(uid, minutes * DEEPGRAM_PER_MIN);
      return who;
    }
    if ((await consume(uid, m, limit)) === null) {
      return deny(`You've used all ${limit} ${WHAT[m]} for this month.`, 402, { upgrade: plan.id !== "premium" });
    }
    return who;
  } catch (err) {
    return setupError(err);
  }
}
