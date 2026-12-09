import { NextResponse } from "next/server";
import { changePlan, planEndsAt } from "@/lib/billing";
import { setupError, whoIs } from "@/lib/guard";
import { PLANS, type PlanId } from "@/lib/plans";
import { rateLimit } from "@/lib/store";

// Lets someone who already pays switch between Free, Mid and Premium without leaving the app.
export async function POST(req: Request) {
  const who = await whoIs({ terms: false });
  if (who instanceof NextResponse) return who;
  const body = await req.json().catch(() => ({}));
  const to = body.plan as PlanId;
  if (!(to in PLANS)) return NextResponse.json({ error: "Pick a plan." }, { status: 400 });
  try {
    if (!(await rateLimit(`planchange:${who.uid}`, 10, 3600))) {
      return NextResponse.json({ error: "Too many plan changes. Try again in an hour." }, { status: 429 });
    }
    const plan = await changePlan(who.uid, to);
    return NextResponse.json({ plan, endsAt: await planEndsAt(who.uid) });
  } catch (err) {
    if (err instanceof Error && err.message === "NO_SUBSCRIPTION") {
      return NextResponse.json({ error: "No paid plan found. Pick a plan to subscribe." }, { status: 400 });
    }
    if (err instanceof Error && err.message === "PAYMENT_NEEDED") {
      return NextResponse.json(
        { error: "Your card didn't go through, so your plan didn't change. Tap \"Change card or see invoices\" to fix it, then try again." },
        { status: 402 },
      );
    }
    return setupError(err);
  }
}
