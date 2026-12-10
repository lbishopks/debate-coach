import { NextResponse } from "next/server";
import { clip } from "@/lib/server";
import { whoIs } from "@/lib/guard";
import { rateLimit } from "@/lib/store";
import { addLesson, getLessons, removeLesson } from "@/lib/learn";

// "Do you agree?" on answers. Each reaction is saved to the user's account and shapes later answers.

/** The user's saved reactions (for "What the app learned about me"). */
export async function GET() {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  try {
    return NextResponse.json({ lessons: await getLessons(who.uid) });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ lessons: [], error: "Couldn't load what the app learned." }, { status: 502 });
  }
}

/** Saves one reaction: { agree: boolean, text, why?, topic? }. */
export async function POST(req: Request) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const b = await req.json().catch(() => ({}));
  const text = clip(b.text, 600);
  if (typeof b.agree !== "boolean" || !text) return NextResponse.json({ error: "Bad reaction." }, { status: 400 });
  try {
    if (!(await rateLimit(`learn:${who.uid}`, 30, 60))) return NextResponse.json({ error: "Slow down a little." }, { status: 429 });
    const lesson = await addLesson(who.uid, {
      agree: b.agree,
      text,
      why: clip(b.why, 500) || undefined,
      topic: clip(b.topic, 120) || undefined,
    });
    return NextResponse.json({ ok: true, lesson });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't save that." }, { status: 502 });
  }
}

/** Forgets one reaction (?id=...) or all of them (?id=all). */
export async function DELETE(req: Request) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const id = clip(new URL(req.url).searchParams.get("id"), 20);
  if (!id) return NextResponse.json({ error: "Which one?" }, { status: 400 });
  try {
    await removeLesson(who.uid, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't remove that." }, { status: 502 });
  }
}
