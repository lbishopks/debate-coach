import { NextResponse } from "next/server";
import { beliefsText, cleanPrefs } from "@/lib/prefs";
import { SMART_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow } from "@/lib/guard";
import { addCost, refund } from "@/lib/store";
import { HOURS, answerKey, getAnswer, normalize, saveAnswer, withoutDate } from "@/lib/aicache";

export const maxDuration = 60;

const SYSTEM = `You are a debate coach preparing someone for a live debate (on TikTok, YouTube, Twitch, X Spaces, a podcast or in person) on politics or religion.
Write a short, scannable prep sheet in Markdown with these sections:
## Opening (30 seconds)
## Your 3 strongest points
(each with one supporting fact or example)
## What they'll say, and how to answer
(4-5 likely opponent arguments, each with a one-line comeback)
## Trap questions to ask them
(3 questions)
## Facts to double-check before going live
Keep every line short enough to read at a glance on a phone. Bold (**like this**) the 1-3 key words in each line. Be honest: do not invent statistics; when unsure, say "check this". Attack arguments, not people or groups.`;

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const topic = clip(body.topic, 500);
  const side = clip(body.side, 500);
  const notes = clip(body.notes, 4000);
  const prefs = cleanPrefs(body.prefs);
  if (!topic) return NextResponse.json({ error: "Add a topic first." }, { status: 400 });
  const who = await allow("prep");
  if (who instanceof NextResponse) return who;

  if (isDemo()) {
    return NextResponse.json({
      demo: true,
      sheet: `## Opening (30 seconds)\nDemo mode: add an API key to get a real prep sheet for "${topic}".\n\n## Your 3 strongest points\n- Point one\n- Point two\n- Point three`,
    });
  }

  const system = `${SYSTEM}\nToday is ${new Date().toDateString()}. Use the most recent facts you know, put the year in brackets after each number or fact (e.g. "[2025]"), and say "check for newer data" if it may be outdated.${prefs.beliefs ? `\n${beliefsText(prefs)}` : ""}`;
  const content = `Topic: ${topic}\nMy side: ${side || "(not given)"}${notes ? `\n\nNotes or a clip transcript to review:\n"""${notes}"""` : ""}`;
  // Popular topics get prepped again and again: reuse a sheet made for the same topic, side and notes.
  const key = answerKey("prep", withoutDate(system), normalize(content));
  const known = await getAnswer<{ sheet: string }>(key);
  if (known?.sheet) {
    await addCost(who.uid, 0, "prep-reused").catch(console.error);
    return NextResponse.json({ sheet: known.sheet, reused: true });
  }

  try {
    const res = await getClient().beta.messages.create({
      model: SMART_MODEL,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      system,
      messages: [{ role: "user", content }],
    });
    await addCost(who.uid, costOf(res.model, res.usage), "prep").catch(console.error);
    if (res.stop_reason === "refusal") {
      await refund(who.uid, "prep").catch(console.error);
      return NextResponse.json({ error: "The AI couldn't prepare that topic." }, { status: 422 });
    }
    const sheet = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    if (sheet.trim() && res.stop_reason === "end_turn") await saveAnswer(key, { sheet }, 3 * 24 * HOURS);
    return NextResponse.json({ sheet });
  } catch (err) {
    await refund(who.uid, "prep").catch(console.error);
    return errorResponse(err);
  }
}
