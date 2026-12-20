import { NextResponse } from "next/server";
import { billingReady, canTrial, planEndsAt } from "@/lib/billing";
import { setupError, whoIs } from "@/lib/guard";
import { PAID, PLANS, TRIAL } from "@/lib/plans";
import { getUsage } from "@/lib/store";

// The signed-in user's plan, what's left this month, and the plan list for the upgrade screen.
export async function GET() {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  try {
    const used = await getUsage(who.uid);
    const { limits, costCeiling } = who.plan;
    return NextResponse.json({
      plan: who.plan.id,
      used: { live: used.live, fact: used.fact, prep: used.prep },
      limits,
      paused: used.cost >= costCeiling,
      billing: billingReady(),
      endsAt: who.plan.id === "free" ? null : await planEndsAt(who.uid).catch(() => null),
      // On a trial: when it ends (the plan's first monthly charge). With no plan: whether a trial is still open to them.
      trialEnds: who.trialEnds,
      canTrial: who.plan.id === "free" && billingReady() ? await canTrial(who.uid).catch(() => false) : false,
      trial: { days: TRIAL.days, feeCents: TRIAL.feeCents, limits: TRIAL.limits },
      plans: PAID.map((id) => PLANS[id]).map((p) => ({ id: p.id, name: p.name, priceCents: p.priceCents, limits: p.limits, blurb: p.blurb })),
    });
  } catch (err) {
    return setupError(err);
  }
}
