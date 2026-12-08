// Opponent playbook: the arguments the other side usually makes on a topic, each with a ready
// answer. Made once per topic and side, then shared by everyone from the cache, so it shows instantly.
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { LIVE_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow, whoIs } from "@/lib/guard";
import { addCost, rateLimit, redis } from "@/lib/store";

const KEEP_SECONDS = 60 * 60 * 24 * 14; // two weeks, then it's made again with newer facts

const Playbook = z.object({
  items: z.array(
    z.object({
      they_say: z.string().describe("A common argument the other side makes, under 14 words, in their words"),
      answer: z.string().describe("The best short answer to it, 1-2 spoken sentences under 30 words, key words in **bold**"),
      keys: z.array(z.string()).describe("3-6 lowercase single words someone making this argument would likely say"),
    })
  ),
});
export type PlaybookItem = { they_say: string; answer: string; keys: string[] };

const SYSTEM = `You are a debate coach preparing a debater for a live debate on politics or religion.
List the 8 arguments the OTHER side most often makes on this topic, most common first, and the strongest short answer to each for the debater's side.
Rules: honest answers only, no made-up statistics or quotes; keep facts general and well-known. Attack arguments, not people or groups.
keys: plain single words (no phrases) that would show up in speech when someone makes that argument, e.g. for "Guns don't kill people, people do" -> ["guns","people","kill","criminals","tool"].`;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const topic = clip(body.topic, 200);
  const side = clip(body.side, 200);
  if (!topic) return NextResponse.json({ error: "Add a topic first." }, { status: 400 });

  if (isDemo()) {
    return NextResponse.json({
      demo: true,
      items: [
        { they_say: "It's just common sense", answer: "Common sense isn't **evidence**. What data are you using?", keys: ["common", "sense", "obvious"] },
        { they_say: "Everyone knows that", answer: "If everyone knows it, **one source** should be easy to name.", keys: ["everyone", "knows"] },
      ],
    });
  }

  const key = `pb:${createHash("sha256").update(`${norm(topic)}|${norm(side)}`).digest("hex").slice(0, 32)}`;
  // Cached: no AI cost, so only check that the plan includes live help.
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  if (who.plan.limits.live <= 0) return NextResponse.json({ error: "The playbook is on the paid plans.", upgrade: true }, { status: 402 });
  const cached = await redis().get<PlaybookItem[]>(key).catch(() => null);
  if (cached) return NextResponse.json({ items: cached, cached: true });

  if (!(await rateLimit(`pb:${who.uid}`, 6, 60))) {
    return NextResponse.json({ error: "Slow down a little." }, { status: 429 });
  }
  const paid = await allow("live");
  if (paid instanceof NextResponse) return paid;
  try {
    const res = await getClient().messages.parse({
      model: LIVE_MODEL,
      max_tokens: 3000,
      output_config: { effort: "low", format: zodOutputFormat(Playbook) },
      system: SYSTEM,
      messages: [{ role: "user", content: `Topic: ${topic}\nThe debater's side: ${side || "(not given: assume the opposite of the most common view)"}` }],
    });
    await addCost(who.uid, costOf(res.model, res.usage)).catch(console.error);
    if (res.stop_reason === "refusal" || !res.parsed_output) {
      return NextResponse.json({ error: "Couldn't make a playbook for that topic." }, { status: 422 });
    }
    const items: PlaybookItem[] = res.parsed_output.items.slice(0, 8).map((i) => ({
      they_say: i.they_say.slice(0, 200),
      answer: i.answer.slice(0, 400),
      keys: i.keys.map((k) => norm(k)).filter((k) => k && !k.includes(" ")).slice(0, 6),
    }));
    await redis().set(key, items, { ex: KEEP_SECONDS }).catch(console.error);
    return NextResponse.json({ items });
  } catch (err) {
    return errorResponse(err);
  }
}
