import { NextResponse } from "next/server";
import { recentActions, requireAdmin, setSwitches } from "@/lib/admin";
import { DEFAULT_DAILY_LIMIT, switches } from "@/lib/flags";

export const dynamic = "force-dynamic";

/** App-wide switches plus the recent control-panel actions. */
export async function GET(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  try {
    const [sw, log] = await Promise.all([switches(), recentActions()]);
    return NextResponse.json({ ...sw, defaultDailyLimit: DEFAULT_DAILY_LIMIT, log });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't load switches." }, { status: 502 });
  }
}

/** { paused?: boolean, dailyLimit?: number | null } — null puts the default back. */
export async function POST(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  const b = await req.json().catch(() => ({}));
  const patch: { paused?: boolean; dailyLimit?: number | null } = {};
  if (typeof b.paused === "boolean") patch.paused = b.paused;
  if (b.dailyLimit === null) patch.dailyLimit = null;
  else if (typeof b.dailyLimit === "number" && b.dailyLimit > 0 && b.dailyLimit <= 10000) patch.dailyLimit = Math.round(b.dailyLimit * 100) / 100;
  if (!Object.keys(patch).length) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  try {
    await setSwitches(patch);
    return NextResponse.json({ ok: true, ...(await switches()) });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't save." }, { status: 502 });
  }
}
