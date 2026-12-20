import { NextResponse } from "next/server";
import { logAi } from "@/lib/audit";
import { beliefsText, cleanPrefs } from "@/lib/prefs";
import { learnedText } from "@/lib/learn";
import { SMART_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow } from "@/lib/guard";
import { addCost, refund } from "@/lib/store";

export const maxDuration = 60;

const SYSTEM = `You are the debater's advocate, building their case for a live debate (on TikTok, YouTube, Twitch, X Spaces, a podcast or in person) on politics or religion.
Write a short, scannable prep sheet in Markdown with these sections:
## Opening (30 seconds)
## Your 3 strongest points
(each in their own voice, with one specific fact, number or study and its source and year)
## What they'll say, and how to answer
(4-5 likely opponent arguments, each with a one-line comeback that carries its evidence)
## Trap questions to ask them
(3 questions)
## Facts to double-check before going live
Keep every line short enough to read at a glance on a phone. Bold (**like this**) the 1-3 key words in each line. Argue only for the debater's side and bring the evidence yourself. Be honest: do not invent statistics, studies or quotes; when unsure of a number, say "check this". Attack arguments, not people or groups.`;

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

  try {
    const res = await getClient().beta.messages.create({
      model: SMART_MODEL,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      system: `${SYSTEM}\nToday is ${new Date().toDateString()}. Use the most recent facts you know, put the year in brackets after each number or fact (e.g. "[2025]"), and say "check for newer data" if it may be outdated.\n${beliefsText(prefs, await learnedText(who.uid))}`,
      messages: [
        {
          role: "user",
          content: `Topic: ${topic}\nMy side: ${side || "(not given)"}${notes ? `\n\nNotes or a clip transcript to review:\n"""${notes}"""` : ""}`,
        },
      ],
    });
    await addCost(who.uid, costOf(res.model, res.usage)).catch(console.error);
    if (res.stop_reason === "refusal") {
      await logAi(who.uid, "prep", { topic, side, notes }, `(no answer: ${res.stop_reason})`);
      await refund(who.uid, "prep").catch(console.error);
      return NextResponse.json({ error: "The AI couldn't prepare that topic." }, { status: 422 });
    }
    const sheet = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    await logAi(who.uid, "prep", { topic, side, notes }, sheet);
    return NextResponse.json({ sheet });
  } catch (err) {
    await refund(who.uid, "prep").catch(console.error);
    return errorResponse(err);
  }
}
