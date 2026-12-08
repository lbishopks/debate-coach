import { NextResponse } from "next/server";
import { setupError, whoIs } from "@/lib/guard";
import { redis } from "@/lib/store";
import { clip } from "@/lib/server";

// Bookmarked subjects, saved to the signed-in account: [{ topic, side }], newest first.
const key = (uid: string) => `stars:${uid}`;
const MAX = 30;
type Star = { topic: string; side: string };

export async function GET() {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  try {
    return NextResponse.json({ items: (await redis().get<Star[]>(key(who.uid))) ?? [] });
  } catch (err) {
    return setupError(err);
  }
}

export async function PUT(req: Request) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const body = await req.json().catch(() => ({}));
  const seen = new Set<string>();
  const items: Star[] = (Array.isArray(body.items) ? body.items : [])
    .map((x: { topic?: unknown; side?: unknown }) => ({ topic: clip(x?.topic, 120), side: clip(x?.side, 120) }))
    .filter((s: Star) => s.topic && !seen.has(s.topic.toLowerCase()) && seen.add(s.topic.toLowerCase()))
    .slice(0, MAX);
  try {
    await redis().set(key(who.uid), items);
    return NextResponse.json({ items });
  } catch (err) {
    return setupError(err);
  }
}
