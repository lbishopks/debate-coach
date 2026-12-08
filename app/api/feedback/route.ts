import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { clip } from "@/lib/server";
import { whoIs } from "@/lib/guard";
import { rateLimit } from "@/lib/store";
import { KINDS, REASONS, VOTES, type FeedbackEvent, feedbackSummary, saveFeedback, storeReady } from "@/lib/feedback";

const oneOf = <T extends readonly string[]>(list: T, v: unknown): T[number] | null =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? v : null;

/** Records one 👍 / 👎 / copy / reason. Never blocks the app: always answers fast. */
export async function POST(req: Request) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const b = await req.json().catch(() => ({}));
  const kind = oneOf(KINDS, b.kind);
  const vote = b.vote === "reason" ? "reason" : oneOf(VOTES, b.vote);
  const reason = oneOf(REASONS, b.reason);
  const text = clip(b.text, 600);
  if (!kind || !vote || !text || (vote === "reason" && !reason)) {
    return NextResponse.json({ ok: false, error: "Bad feedback." }, { status: 400 });
  }
  const e: FeedbackEvent = {
    t: Date.now(),
    kind,
    vote,
    reason: reason ?? undefined,
    text,
    label: clip(b.label, 40) || undefined,
    topic: clip(b.topic, 120) || undefined,
    tone: clip(b.tone, 20) || undefined,
    style: clip(b.style, 20) || undefined,
    plan: who.plan.id,
  };
  if (!storeReady()) {
    console.log("feedback (store not set up):", JSON.stringify(e));
    return NextResponse.json({ ok: true, stored: false });
  }
  try {
    if (!(await rateLimit(`fb:${who.uid}`, 60, 60))) return NextResponse.json({ ok: false }, { status: 429 });
    await saveFeedback(e);
    return NextResponse.json({ ok: true, stored: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ ok: false }, { status: 502 });
  }
}

/** Summary for the private feedback page. Needs the ADMIN_PASSWORD set in Vercel. */
export async function GET(req: Request) {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return NextResponse.json({ error: "Set ADMIN_PASSWORD in Vercel first." }, { status: 503 });
  const given = Buffer.from(req.headers.get("x-admin-password") ?? "");
  const want = Buffer.from(pw);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return NextResponse.json({ error: "Wrong password." }, { status: 401 });
  if (!storeReady()) return NextResponse.json({ error: "Storage isn't connected yet (Upstash Redis in Vercel)." }, { status: 503 });
  try {
    return NextResponse.json(await feedbackSummary());
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't read feedback." }, { status: 502 });
  }
}
