import { NextResponse } from "next/server";
import { setupError, whoIs } from "@/lib/guard";
import { cleanDebate, listDebatesFor, searchDebatesFor, storeDebate } from "@/lib/debates";
import { rateLimit } from "@/lib/store";

// The signed-in user's saved sessions. GET lists them (or searches with ?q=), POST saves one.
export async function GET(req: Request) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 200);
  try {
    if (q.trim() && !(await rateLimit(`hsearch:${who.uid}`, 30, 60))) {
      return NextResponse.json({ error: "Too many searches. Wait a few seconds." }, { status: 429 });
    }
    const items = q.trim() ? await searchDebatesFor(who.uid, q) : await listDebatesFor(who.uid);
    return NextResponse.json({ items, keep: who.plan.keepHistory });
  } catch (err) {
    return setupError(err);
  }
}

export async function POST(req: Request) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const d = cleanDebate(await req.json().catch(() => null));
  if (!d) return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
  try {
    if (!(await rateLimit(`hsave:${who.uid}`, 60, 60))) return NextResponse.json({ error: "Saving too often." }, { status: 429 });
    await storeDebate(who.uid, d, who.plan.keepHistory);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return setupError(err);
  }
}
