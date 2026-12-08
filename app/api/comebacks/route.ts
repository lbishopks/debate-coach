import { NextResponse } from "next/server";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { cleanPrefs, comebackStyleText } from "@/lib/prefs";
import { LIVE_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow } from "@/lib/guard";
import { addCost } from "@/lib/store";
import { answerKey, getAnswer, saveAnswer } from "@/lib/aicache";

const Comebacks = z.object({
  comebacks: z.array(
    z.object({
      kind: z.string().describe("One or two words: e.g. Counter, Question, Evidence, Reframe"),
      text: z.string(),
    })
  ),
  points: z
    .array(z.string())
    .describe("3 talking points for MY side on the subject being argued now, each under 9 words, key word in **bold**"),
  claim: z.string().describe("The opponent's latest claim in plain words, under 12 words. Empty if there is none yet."),
  topic_now: z
    .string()
    .describe("The subject being argued in the latest part of the transcript, 2-6 words, e.g. 'Gun control' or 'Does God exist?'"),
});

const SYSTEM = `You are a sharp debate coach whispering to a debater during a live debate (a livestream, call or in person).
You get a speech-to-text transcript of recent speech: everything said since your last answer, plus some context before it. It may contain transcription errors.
Lines may be labeled: "ME:" is the debater you are helping, "OPPONENT 1:", "OPPONENT 2:" etc. are the other side, and "SPEAKER n:" means it's not known yet who is who. Unlabeled text may mix everyone.
Focus on the most recent claim from an OPPONENT (never rebut the debater's own lines) and give exactly 3 comebacks the debater can say or paste right now.
Rules:
- Each comeback is 1-2 short sentences, spoken style, under 35 words.
- Make them different: one direct counter-argument, one pointed question that puts the burden back on the opponent, and one that uses a fact, example or reframe.
- Stay honest: no made-up statistics, no invented quotes. If you cite a fact, keep it general and well-known.
- Attack the argument, not the person. No slurs or insults about religion, race or identity.
- If the transcript has no clear claim yet, give 3 strong general points for the debater's side.
- The given topic and side may be out of date: live debates jump between subjects fast. Always answer what is being argued in the latest lines. If the subject changed, infer the debater's side from their own "ME:" lines (or from the old side) and set topic_now to the new subject.
- Order the 3 comebacks best first: the first one should be the one you'd say right now.
- In each comeback, wrap the 1-3 most important words in **double asterisks** so they can be read at a glance.
- points: 3 short talking points the debater can bring up next on the subject being argued right now, strongest first. Each under 9 words, with the key word in **bold**. Fresh angles, not repeats of the comebacks.
- claim: the opponent's latest claim, under 12 words, plain words.
- topic_now: a short name for the subject being argued right now. Judge by the LAST few lines, not the whole transcript: if the last lines argue a different subject than the given topic, name the new subject, even if earlier lines were on the given topic. Only repeat the given topic exactly when the last lines are still on it.`;

const NEW_SUBJECT = `The debater just tapped "New subject": the subject being argued has CHANGED. The given topic is the OLD subject; do not use it.
Set topic_now to the new subject from this transcript (2-6 words). Give comebacks and talking points for the new subject only.
If the debater's side on the new subject isn't clear, argue the side that fits their other views and the old side.`;

export async function POST(req: Request) {
  const who = await allow("live");
  if (who instanceof NextResponse) return who;
  const body = await req.json().catch(() => ({}));
  let transcript = clip(body.transcript, 6000);
  const topic = clip(body.topic, 300);
  const side = clip(body.side, 300);
  const prefs = cleanPrefs(body.prefs);
  const newSubject = body.newSubject === true;
  // "warmup": the debate just started or the topic changed; give talking points before anyone speaks.
  if (!transcript && body.warmup) transcript = "(The debate is just starting on this topic. No one has made a claim yet.)";
  if (!transcript) return NextResponse.json({ error: "Nothing heard yet." }, { status: 400 });

  if (isDemo()) {
    return NextResponse.json({
      demo: true,
      comebacks: [
        { kind: "Counter", text: "That's one example, not a pattern. Show me the numbers across the whole country, not one story." },
        { kind: "Question", text: "Okay, so what's your source for that? Name it, and I'll respond to it directly." },
        { kind: "Reframe", text: "Even if that were true, it doesn't prove your main point. It just changes the subject." },
      ],
      points: ["Ask for their **source** first", "One story is not **data**", "Bring it back to **your main point**"],
    });
  }

  const system = `${SYSTEM}${newSubject ? `\n\n${NEW_SUBJECT}` : ""}\n\nThe debater's style preferences (these override the length and mix rules above):\n${comebackStyleText(prefs)}`;
  const content = `${newSubject ? "Old topic (no longer current)" : "Debate topic"}: ${topic || "(not given)"}\nMy side: ${side || "(not given)"}\n\nLatest transcript:\n"""${transcript}"""`;
  // Nothing new was said since the last ask (silence, or a repeat tap): reuse the last answer for free.
  const repeatKey = answerKey(`live:${who.uid}`, system, content);
  const repeat = await getAnswer<Record<string, unknown>>(repeatKey);
  if (repeat) return NextResponse.json({ ...repeat, reused: true });

  try {
    const res = await getClient().messages.parse({
      model: LIVE_MODEL,
      // Comebacks are short, so they need no long thinking: faster and cheaper.
      max_tokens: 1200,
      thinking: { type: "disabled" },
      output_config: { effort: "low", format: zodOutputFormat(Comebacks) },
      // The long fixed instructions are cached and re-read at a tenth of the price on every call.
      system: [
        { type: "text", text: system.slice(0, SYSTEM.length), cache_control: { type: "ephemeral" } },
        { type: "text", text: system.slice(SYSTEM.length) || " " },
      ],
      messages: [{ role: "user", content }],
    });
    await addCost(who.uid, costOf(res.model, res.usage), "comebacks").catch(console.error);
    if (res.stop_reason === "refusal" || !res.parsed_output) {
      return NextResponse.json({ error: "The AI couldn't answer that one. Try again." }, { status: 422 });
    }
    const out = {
      comebacks: res.parsed_output.comebacks.slice(0, 3),
      claim: res.parsed_output.claim,
      points: res.parsed_output.points.slice(0, 3),
      topic_now: res.parsed_output.topic_now,
    };
    await saveAnswer(repeatKey, out, 2 * 60);
    return NextResponse.json(out);
  } catch (err) {
    return errorResponse(err);
  }
}
