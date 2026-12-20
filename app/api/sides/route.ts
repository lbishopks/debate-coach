// "Which side are you on?": two short, opposite positions on a topic, so the user can pick
// their side with one tap. Tiny fast-model call, cached per topic and shared by everyone.
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { LIVE_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow, whoIs } from "@/lib/guard";
import { addCost, rateLimit, redis } from "@/lib/store";

const KEEP_SECONDS = 60 * 60 * 24 * 30;

const Sides = z.object({
  sides: z.array(z.string().describe("One side of the debate as a plain statement someone would argue, under 8 words, e.g. 'Abortion should be legal'")),
});

const SYSTEM = `A debater picks which side they argue on a topic. Give the 2 main opposite positions on this topic, each as a short, plain statement someone would defend (under 8 words), most common first. Neutral wording, no loaded words. If the topic is a yes/no question, the statements are the yes answer and the no answer written out (e.g. "Does God exist?" -> "God exists", "God does not exist").`;

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const topic = clip(body.topic, 200);
  if (!topic) return NextResponse.json({ sides: [] });
  if (isDemo()) return NextResponse.json({ demo: true, sides: [`For: ${topic}`, `Against: ${topic}`] });
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const key = `sides:${createHash("sha256").update(norm(topic)).digest("hex").slice(0, 32)}`;
  const cached = await redis().get<string[]>(key).catch(() => null);
  if (cached) return NextResponse.json({ sides: cached, cached: true });
  // Cached picks are free; a new AI call is only for plans with live help (also checks pause and spend caps).
  if (who.plan.limits.live <= 0) return NextResponse.json({ sides: [] });
  if (!(await rateLimit(`sides:${who.uid}`, 20, 60))) return NextResponse.json({ error: "Slow down a little." }, { status: 429 });
  const paid = await allow("live", { chargeTime: false });
  if (paid instanceof NextResponse) return NextResponse.json({ sides: [] });
  try {
    const res = await getClient().messages.parse({
      model: LIVE_MODEL,
      max_tokens: 300,
      output_config: { effort: "low", format: zodOutputFormat(Sides) },
      system: SYSTEM,
      messages: [{ role: "user", content: `Topic: ${topic}` }],
    });
    await addCost(who.uid, costOf(res.model, res.usage)).catch(console.error);
    const sides = (res.parsed_output?.sides ?? []).map((s) => s.trim().slice(0, 80)).filter(Boolean).slice(0, 2);
    if (sides.length === 2) await redis().set(key, sides, { ex: KEEP_SECONDS }).catch(console.error);
    return NextResponse.json({ sides });
  } catch (err) {
    return errorResponse(err);
  }
}
