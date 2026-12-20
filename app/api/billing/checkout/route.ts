import { currentUser } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { canTrial, getOrCreateCustomer, getPlan, portalConfig, priceFor, stripe, trialFeePrice } from "@/lib/billing";
import { setupError, whoIs } from "@/lib/guard";
import { PAID, TRIAL, type PlanId } from "@/lib/plans";

// Starts a Stripe checkout for Mid or Premium. People who already pay are sent to the
// billing page instead, where they can switch plans.
// First time: the paid 3-day trial (fee charged now, card saved, plan billed when the trial ends).
// Anyone who has had a trial before pays for the plan straight away.
export async function POST(req: Request) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const body = await req.json().catch(() => ({}));
  const plan = body.plan as PlanId;
  if (!PAID.includes(plan)) return NextResponse.json({ error: "Pick Mid or Premium." }, { status: 400 });
  const origin = new URL(req.url).origin;
  try {
    const user = await currentUser();
    const customer = await getOrCreateCustomer(who.uid, user?.primaryEmailAddress?.emailAddress);
    const s = stripe();
    if ((await getPlan(who.uid, true)) !== "free") {
      const portal = await s.billingPortal.sessions.create({
        customer,
        configuration: await portalConfig(),
        return_url: `${origin}/?billing=done`,
      });
      return NextResponse.json({ url: portal.url });
    }
    const trial = await canTrial(who.uid);
    const fee = trial ? await trialFeePrice() : null;
    const session = await s.checkout.sessions.create({
      mode: "subscription",
      customer,
      client_reference_id: who.uid,
      // The trial fee is a one-time item, so Stripe charges it today on the first invoice.
      line_items: [{ price: await priceFor(plan), quantity: 1 }, ...(fee ? [{ price: fee, quantity: 1 }] : [])],
      ...(trial
        ? {
            payment_method_collection: "always" as const,
            subscription_data: {
              trial_period_days: TRIAL.days,
              trial_settings: { end_behavior: { missing_payment_method: "cancel" as const } },
              metadata: { trial: "1", userId: who.uid },
            },
          }
        : {}),
      allow_promotion_codes: true,
      success_url: `${origin}/?billing=done`,
      cancel_url: `${origin}/?billing=cancel`,
    });
    return NextResponse.json({ url: session.url });
  } catch (err) {
    return setupError(err);
  }
}
