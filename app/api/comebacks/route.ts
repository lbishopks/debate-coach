import { NextResponse } from "next/server";
import { logAi } from "@/lib/audit";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { cleanPrefs, comebackStyleText } from "@/lib/prefs";
import { learnedText } from "@/lib/learn";
import { LIVE_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow } from "@/lib/guard";
import { addCost } from "@/lib/store";

const Comebacks = z.object({
  comebacks: z.array(
    z.object({
      kind: z.string().describe("One or two words: e.g. Counter, Evidence, Turnaround, Reframe"),
      text: z.string(),
    })
  ),
  points: z
    .array(z.string())
    .describe("3 evidence points for MY side on the subject being argued now: a fact or number with its source and year, each under 14 words, key word in **bold**"),
  claim: z.string().describe("The opponent's latest claim in plain words, under 12 words. Empty if there is none yet."),
  topic_now: z
    .string()
    .describe("The subject being argued in the latest part of the transcript, 2-6 words, e.g. 'Gun control' or 'Does God exist?'"),
  side_now: z
    .string()
    .describe("The debater's position on topic_now as a plain statement under 10 words, e.g. 'Abortion should be legal'. The given side when it still fits, otherwise inferred from their ME lines and views."),
  kill_shot: z.string().describe("The single strongest line to say right now, under 20 words, spoken style, with its evidence, key word in **bold**"),
  fallacy: z.object({
    name: z.string().describe("Name of the logical fallacy in the opponent's latest claim, 1-3 words (e.g. Strawman). Empty if there is no clear fallacy."),
    counter: z.string().describe("One sentence that calls it out, under 20 words. Empty if no fallacy."),
  }),
  contradiction: z.object({
    then: z.string().describe("What the opponent said earlier, close to their own words. Empty if no contradiction."),
    now: z.string().describe("What they just said that contradicts it, close to their own words. Empty if none."),
    callout: z.string().describe("One sentence pointing out the contradiction, under 25 words. Empty if none."),
  }),
  gotchas: z.array(z.string()).describe("2 short questions that corner the opponent, each under 15 words"),
  winning: z.number().describe("0-100: how much the debater is winning right now (50 = even)"),
  push: z.string().describe("The one point or fact the debater should push next, under 12 words"),
});

const SYSTEM = `You are the debater's advocate in a live debate (a livestream, call or in person). You argue THEIR side for them and you bring the evidence; they read your lines and say them.
You get a speech-to-text transcript of recent speech: everything said since your last answer, plus some context before it. It may contain transcription errors.
Lines may be labeled: "ME:" is the debater you are helping, "OPPONENT 1:", "OPPONENT 2:" etc. are the other side, and "SPEAKER n:" means it's not known yet who is who. Unlabeled text may mix everyone.
Focus on the most recent claim from an OPPONENT (never rebut the debater's own lines) and give exactly 3 comebacks the debater can say or paste right now.
Rules:
- Each comeback is 1-2 short sentences in the debater's own voice (first person), spoken style, under 40 words.
- Every comeback makes the debater's case AND carries its proof: a specific number, study, law, ruling, report, historical event or quote, with who it comes from and the year in a few words (e.g. "per the 2023 FBI crime report"). No comeback is just a question or a demand for the opponent's source.
- Make them different: one direct counter-argument, one that leads with the hardest fact or number, and one that turns the opponent's point around with a real example.
- Stay honest: only real facts you are confident about, no made-up statistics, no invented quotes or studies. You have no web search here, so only cite a source and year you are certain of (well-established data, laws, rulings, landmark studies); for recent or less-known claims, give the fact or trend without a citation rather than guess one. The debater can tap References to get live links.
- Attack the argument, not the person. No slurs or insults about religion, race or identity.
- If the transcript has no clear claim yet, give 3 strong general points for the debater's side.
- The given topic and side may be out of date: live debates jump between subjects fast. Always answer what is being argued in the latest lines. If the subject changed, infer the debater's side from their own "ME:" lines (or from the old side) and set topic_now to the new subject.
- Order the 3 comebacks best first: the first one should be the one you'd say right now.
- In each comeback, wrap the 1-3 most important words in **double asterisks** so they can be read at a glance.
- points: 3 pieces of evidence for the debater's side on the subject being argued right now, strongest first: each a fact, number or finding with its source and year, under 14 words, key word in **bold**. Fresh evidence, not repeats of the comebacks.
- claim: the opponent's latest claim, under 12 words, plain words.
- kill_shot: the one line that wins this exchange, under 20 words, with its evidence. It can sharpen your best comeback but should hit harder and shorter.
- fallacy: only if the opponent's LATEST claim clearly commits a named logical fallacy (strawman, whataboutism, ad hominem, moving the goalposts, false dilemma, slippery slope, appeal to authority, hasty generalization, red herring, etc.). Be strict: if it's just a weak argument, leave both fields empty.
- contradiction: only if something an opponent says now clearly conflicts with something they said earlier (in the transcript or in "Opponent's earlier claims"). Quote both sides closely. Be strict: different emphasis is not a contradiction. When there are several opponents, the earlier claims may come from different people: only flag a contradiction when the same person said both (check the speaker labels in the transcript). Otherwise leave all fields empty.
- gotchas: 2 short questions that force the opponent to commit or concede, ideally built on a fact you just gave. No yes/no traps that are easy to dodge.
- winning: an honest read of who is ahead from the transcript (0 = losing badly, 50 = even, 100 = winning clearly). Use 50 if there is too little to judge.
- push: the opponent's weakest spot or the debater's strongest unanswered point or fact to press next.
- side_now: the debater's position on the subject being argued now, written as a plain statement (not "Yes" or "For"). If "My side" is given and the subject hasn't changed, restate it as a statement. If not given or the subject changed, infer it from what the debater (ME) said and their views.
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
  // The opponent's earlier claims in this debate (from past answers), so contradictions can be caught.
  const earlier = (Array.isArray(body.earlier) ? body.earlier : []).slice(-15).map((c: unknown) => clip(c, 200)).filter(Boolean);
  // "warmup": the debate just started or the topic changed; give talking points before anyone speaks.
  if (!transcript && body.warmup) transcript = "(The debate is just starting on this topic. No one has made a claim yet.)";
  if (!transcript) return NextResponse.json({ error: "Nothing heard yet." }, { status: 400 });

  if (isDemo()) {
    return NextResponse.json({
      demo: true,
      comebacks: [
        { kind: "Counter", text: "That's one story. The **national numbers** say the opposite (demo: a real answer names the report and year)." },
        { kind: "Evidence", text: "The **official data** for last year shows the trend going the other way (demo: real numbers with a real source)." },
        { kind: "Turnaround", text: "Your own example proves my point: it happened **because of** the policy you're defending (demo)." },
      ],
      points: ["Demo: a **fact** with its source and year", "Demo: a **number** from an official report", "Demo: a **study** that backs my side"],
      kill_shot: "One story isn't a trend. The **national data** says otherwise (demo).",
      fallacy: { name: "Hasty generalization", counter: "You're turning **one example** into a rule. That's not how evidence works." },
      contradiction: { then: "", now: "", callout: "" },
      gotchas: ["What **source** would change your mind?", "Can you name **one study** that shows that?"],
      winning: 58,
      push: "Hit them with the **national numbers**",
    });
  }

  try {
    const learned = await learnedText(who.uid);
    const res = await getClient().messages.parse({
      model: LIVE_MODEL,
      max_tokens: 2000,
      output_config: { effort: "low", format: zodOutputFormat(Comebacks) },
      system: `${SYSTEM}${newSubject ? `\n\n${NEW_SUBJECT}` : ""}\n\nThe debater's style preferences (these override the length and mix rules above):\n${comebackStyleText(prefs, learned)}`,
      messages: [
        {
          role: "user",
          content: `${newSubject ? "Old topic (no longer current)" : "Debate topic"}: ${topic || "(not given)"}\nMy side: ${side || "(not given)"}${earlier.length ? `\n\nOpponent's earlier claims in this debate (oldest first):\n${earlier.map((c: string) => `- ${c}`).join("\n")}` : ""}\n\nLatest transcript:\n"""${transcript}"""`,
        },
      ],
    });
    await addCost(who.uid, costOf(res.model, res.usage)).catch(console.error);
    if (res.stop_reason === "refusal" || !res.parsed_output) {
      await logAi(who.uid, "comebacks", { topic, side, newSubject, transcript }, `(no answer: ${res.stop_reason})`);
      return NextResponse.json({ error: "The AI couldn't answer that one. Try again." }, { status: 422 });
    }
    const o = res.parsed_output;
    await logAi(who.uid, "comebacks", { topic, side, newSubject, transcript }, o);
    return NextResponse.json({
      comebacks: res.parsed_output.comebacks.slice(0, 3),
      claim: res.parsed_output.claim,
      points: res.parsed_output.points.slice(0, 3),
      topic_now: res.parsed_output.topic_now,
      side_now: (o.side_now ?? "").trim().slice(0, 120),
      kill_shot: o.kill_shot,
      fallacy: o.fallacy.name.trim() && o.fallacy.counter.trim() ? o.fallacy : null,
      contradiction: o.contradiction.callout.trim() && o.contradiction.then.trim() ? o.contradiction : null,
      gotchas: o.gotchas.filter((g) => g.trim()).slice(0, 3),
      winning: Number.isFinite(Number(o.winning)) ? Math.max(0, Math.min(100, Math.round(Number(o.winning)))) : 50,
      push: o.push,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
