import { NextResponse } from "next/server";
import { setupError, whoIs } from "@/lib/guard";
import { redis } from "@/lib/store";
import { cleanSettings } from "@/lib/settings";

// The signed-in user's app settings (debate style, mode, pins, saved arguments...), kept on their
// account so they follow them to a new phone or computer. Stored as one Redis hash: prefs:{userId}.
const key = (uid: string) => `prefs:${uid}`;

export async function GET() {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  try {
    const all = (await redis().hgetall<Record<string, unknown>>(key(who.uid))) ?? {};
    // Upstash may hand back JSON-looking strings already parsed; turn them back into strings.
    const items: Record<string, string> = {};
    for (const [k, v] of Object.entries(all)) items[k] = typeof v === "string" ? v : JSON.stringify(v);
    return NextResponse.json({ items: cleanSettings(items) });
  } catch (err) {
    return setupError(err);
  }
}

/** Body: { items: { "dc.mode": "ask", ... } }. Only the changed keys; others are kept. */
export async function POST(req: Request) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const body = await req.json().catch(() => ({}));
  const items = cleanSettings(body?.items);
  if (!Object.keys(items).length) return NextResponse.json({ ok: true });
  try {
    await redis().hset(key(who.uid), items);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return setupError(err);
  }
}
