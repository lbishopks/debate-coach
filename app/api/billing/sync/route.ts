import { NextResponse } from "next/server";
import { getPlan } from "@/lib/billing";
import { setupError, whoIs } from "@/lib/guard";

// Called when someone comes back from Stripe, so a new plan shows up right away.
export async function POST() {
  const who = await whoIs({ terms: false });
  if (who instanceof NextResponse) return who;
  try {
    return NextResponse.json({ plan: await getPlan(who.uid, true) });
  } catch (err) {
    return setupError(err);
  }
}
