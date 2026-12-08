import { NextResponse } from "next/server";
import { allow } from "@/lib/guard";
import { getUsage } from "@/lib/store";

// The live screen calls this once a minute while listening, so live time keeps counting
// between comebacks. Returns the minutes left this month.
export async function POST() {
  const who = await allow("live");
  if (who instanceof NextResponse) return who;
  const usage = await getUsage(who.uid);
  return NextResponse.json({ left: Math.max(0, who.plan.limits.live - usage.live) });
}
