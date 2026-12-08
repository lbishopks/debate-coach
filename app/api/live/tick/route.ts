import { NextResponse } from "next/server";
import { setupError, whoIs } from "@/lib/guard";
import { addCost, consume, getUsage } from "@/lib/store";

const DEEPGRAM_PER_MIN = 0.0048; // dollars, Deepgram nova-3 streaming

// The live screen calls this once a minute while listening. Each call uses one live minute.
export async function POST(req: Request) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const { uid, plan } = who;
  const body = await req.json().catch(() => ({}));
  try {
    const limit = plan.limits.live;
    const usage = await getUsage(uid);
    if (limit <= 0) return NextResponse.json({ error: "Live help is on the paid plans.", upgrade: true }, { status: 402 });
    if (usage.cost >= plan.costCeiling) {
      return NextResponse.json({ error: "You've reached this month's fair-use limit. It resets on the 1st.", left: 0 }, { status: 402 });
    }
    const used = await consume(uid, "live", limit);
    if (used === null) {
      return NextResponse.json({ error: "You've used all your live hours this month.", left: 0, upgrade: plan.id !== "premium" }, { status: 402 });
    }
    if (body.deepgram) await addCost(uid, DEEPGRAM_PER_MIN);
    return NextResponse.json({ left: limit - used });
  } catch (err) {
    return setupError(err);
  }
}
