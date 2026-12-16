import { NextResponse } from "next/server";
import { allow } from "@/lib/guard";
import { getUsage } from "@/lib/store";

// The live screen calls this once a minute while listening, so live time keeps counting
// between comebacks. Returns the minutes left this month.
export async function POST(req: Request) {
  // The page says whether it is listening through Deepgram right now (vs the browser's own listening).
  const body = await req.json().catch(() => ({}));
  const who = await allow("live", { deepgram: body.deepgram === true });
  if (who instanceof NextResponse) return who;
  const usage = await getUsage(who.uid);
  return NextResponse.json({ left: Math.max(0, who.plan.limits.live - usage.live) });
}
