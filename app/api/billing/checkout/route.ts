import { currentUser } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { getOrCreateCustomer, getPlan, portalConfig, priceFor, stripe } from "@/lib/billing";
import { setupError, whoIs } from "@/lib/guard";
import { PAID, type PlanId } from "@/lib/plans";
import { acceptedTerms } from "@/lib/legal";

// Starts a Stripe checkout for Mid or Premium. People who already pay are sent to the
// billing page instead, where they can switch plans.
export async function POST(req: Request) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  if (!(await acceptedTerms(who.uid).catch(() => false))) {
    return NextResponse.json({ error: "Please accept the Terms of Service and Privacy Policy first.", needTerms: true }, { status: 403 });
  }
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
    const session = await s.checkout.sessions.create({
      mode: "subscription",
      customer,
      client_reference_id: who.uid,
      line_items: [{ price: await priceFor(plan), quantity: 1 }],
      allow_promotion_codes: true,
      success_url: `${origin}/?billing=done`,
      cancel_url: `${origin}/?billing=cancel`,
    });
    return NextResponse.json({ url: session.url });
  } catch (err) {
    return setupError(err);
  }
}
