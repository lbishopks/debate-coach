// Post-debate scorecard: what worked, what was missed, and what to say next time.
import { NextResponse } from "next/server";
import { logAi } from "@/lib/audit";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { SMART_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow } from "@/lib/guard";
import { addCost, rateLimit } from "@/lib/store";

export const maxDuration = 60;

const Card = z.object({
  grade: z.string().describe("Letter grade for the debater: A+, A, A-, B+, B, B-, C+, C, D or F"),
  verdict: z.string().describe("One sentence: who won and why, under 25 words"),
  worked: z.array(z.string()).describe("2-3 things the debater did well, each under 15 words"),
  missed: z.array(z.string()).describe("2-3 openings the debater missed (a weak claim not challenged, a fallacy not called out), each under 20 words"),
  next_time: z.array(z.string()).describe("2-3 lines to say next time on this topic, spoken style, each under 25 words, key words in **bold**"),
});
export type Scorecard = z.infer<typeof Card>;

const SYSTEM = `You are an honest debate judge reviewing a live debate transcript (speech-to-text, may have errors).
"ME:" is the debater you are coaching; "OPPONENT n:" is the other side. Unlabeled text may mix everyone.
Grade the debater fairly: reward clear claims, evidence, answering the opponent directly and staying calm; penalize dodging, insults and made-up facts.
Be specific and quote short phrases from the transcript. Do not invent facts.`;

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const transcript = clip(body.transcript, 14000);
  const topic = clip(body.topic, 300);
  const side = clip(body.side, 300);
  if (transcript.split(/\s+/).length < 40) return NextResponse.json({ error: "Too short to score." }, { status: 400 });
  // Counts as live help (paid plans), right after the debate, so it uses at most the minutes since then.
  const who = await allow("live");
  if (who instanceof NextResponse) return who;

  if (isDemo()) {
    return NextResponse.json({
      demo: true,
      card: { grade: "B", verdict: "Demo mode: add an API key for a real scorecard.", worked: ["Stayed calm"], missed: ["Didn't ask for a source"], next_time: ["Ask for **one source** first."] },
    });
  }
  if (!(await rateLimit(`score:${who.uid}`, 10, 60 * 60))) {
    return NextResponse.json({ error: "Too many scorecards this hour." }, { status: 429 });
  }
  try {
    const res = await getClient().messages.parse({
      model: SMART_MODEL,
      max_tokens: 3000,
      output_config: { effort: "low", format: zodOutputFormat(Card) },
      system: SYSTEM,
      messages: [{ role: "user", content: `Topic: ${topic || "(not given)"}\nMy side: ${side || "(not given)"}\n\nTranscript:\n"""${transcript}"""` }],
    });
    await addCost(who.uid, costOf(res.model, res.usage)).catch(console.error);
    if (res.stop_reason === "refusal" || !res.parsed_output) {
      await logAi(who.uid, "scorecard", { topic, side, transcript }, `(no answer: ${res.stop_reason})`);
      return NextResponse.json({ error: "Couldn't score that debate." }, { status: 422 });
    }
    const c = res.parsed_output;
    await logAi(who.uid, "scorecard", { topic, side, transcript }, c);
    const list = (a: string[], n: number) => a.filter((x) => x.trim()).slice(0, n).map((x) => x.slice(0, 300));
    return NextResponse.json({
      card: { grade: c.grade.slice(0, 3), verdict: c.verdict.slice(0, 300), worked: list(c.worked, 3), missed: list(c.missed, 3), next_time: list(c.next_time, 3) },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
