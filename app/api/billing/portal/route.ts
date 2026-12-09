import { NextResponse } from "next/server";
import { getCustomerId, portalConfig, stripe } from "@/lib/billing";
import { setupError, whoIs } from "@/lib/guard";

// Opens Stripe's page where people change plan, update their card, see receipts or cancel.
export async function POST(req: Request) {
  const who = await whoIs({ terms: false });
  if (who instanceof NextResponse) return who;
  try {
    const customer = await getCustomerId(who.uid);
    if (!customer) return NextResponse.json({ error: "You don't have a paid plan yet." }, { status: 400 });
    const portal = await stripe().billingPortal.sessions.create({
      customer,
      configuration: await portalConfig(),
      return_url: `${new URL(req.url).origin}/?billing=done`,
    });
    return NextResponse.json({ url: portal.url });
  } catch (err) {
    return setupError(err);
  }
}
