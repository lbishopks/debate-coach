// Opponent playbook: the arguments the other side usually makes on a topic, each with a ready
// answer. Made once per topic and side, then shared by everyone from the cache, so it shows instantly.
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { logAi } from "@/lib/audit";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { LIVE_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow, whoIs } from "@/lib/guard";
import { DEFAULT_PREFS, SIDE_RULES, cleanPrefs, voiceKey, voiceText } from "@/lib/prefs";
import { learnedText } from "@/lib/learn";
import { addCost, rateLimit, redis } from "@/lib/store";

const KEEP_SECONDS = 60 * 60 * 24 * 14; // two weeks, then it's made again with newer facts

const Playbook = z.object({
  items: z.array(
    z.object({
      they_say: z.string().describe("A common argument the other side makes, under 14 words, in their words"),
      answer: z.string().describe("The best short answer to it in the debater's own voice, 1-2 spoken sentences under 35 words, with one specific fact and its source and year, key words in **bold**"),
      keys: z.array(z.string()).describe("3-6 lowercase single words someone making this argument would likely say"),
      corner: z.string().describe("One short question (under 18 words) that corners them on this argument and is hard to answer"),
    })
  ),
});
export type PlaybookItem = { they_say: string; answer: string; keys: string[]; corner: string };

const SYSTEM = `You are the debater's advocate, getting their answers ready for a live debate on politics or religion.
List the 8 arguments the OTHER side most often makes on this topic, most common first, and the strongest short answer to each for the debater's side.
Rules: each answer is in the debater's own voice (first person), argues their side and carries one specific piece of evidence (a number, study, law, ruling or event, with who and the year). Never just demand the opponent's source. Honest: only real facts you are confident about, no made-up statistics, studies or quotes. Attack arguments, not people or groups.
corner: a sharp question that exposes the weak spot, e.g. "Then name one country where that worked."
keys: plain single words (no phrases) that would show up in speech when someone makes that argument, e.g. for "Guns don't kill people, people do" -> ["guns","people","kill","criminals","tool"].`;

// "They replied": what they are likely to say back after the debater's answer, each with the next answer.
const NEXT = `You are the debater's advocate in a LIVE debate on politics or religion.
The opponent made an argument and the debater answered it. List the 4 replies the opponent is most likely to come back with now, most likely first, and the strongest short answer to each for the debater's side.
Rules: each answer is in the debater's own voice (first person), argues their side and carries one specific piece of evidence (a number, study, law, ruling or event, with who and the year). Never just demand the opponent's source. Honest: only real facts you are confident about, no made-up statistics, studies or quotes. Attack arguments, not people or groups.
they_say: their likely reply in their words, under 14 words.
corner: a sharp question that exposes the weak spot of that reply.
keys: plain single words that would show up in speech when someone says that reply.`;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const topic = clip(body.topic, 200);
  const side = clip(body.side, 200);
  if (!topic) return NextResponse.json({ error: "Add a topic first." }, { status: 400 });
  // Optional: the exchange so far, to get their likely replies to the debater's answer.
  const after = body.after && typeof body.after === "object" ? { they_say: clip(body.after.they_say, 300), answer: clip(body.after.answer, 500) } : null;
  if (after && (!after.they_say || !after.answer)) return NextResponse.json({ error: "Missing the argument and answer." }, { status: 400 });

  if (isDemo()) {
    return NextResponse.json({
      demo: true,
      items: [
        { they_say: "It's just common sense", answer: "Demo: a real answer gives **the fact** that proves my side, with its source and year.", keys: ["common", "sense", "obvious"], corner: "Which study shows it?" },
        { they_say: "Everyone knows that", answer: "Demo: a real answer cites **the official numbers** that say otherwise.", keys: ["everyone", "knows"], corner: "Name one source." },
      ],
    });
  }

  // The debater's style and political position shape every answer. Default style keeps the shared cache.
  const prefs = cleanPrefs(body.prefs);
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  // What the user taught the app with "Do you agree?" makes their playbook their own (own cache entry).
  const learned = await learnedText(who.uid);
  const voice =
    voiceKey(prefs) === voiceKey(DEFAULT_PREFS) && !learned
      ? ""
      : `|v:${voiceKey(prefs)}${learned ? `|l:${createHash("sha256").update(learned).digest("hex").slice(0, 16)}` : ""}`;
  const id = `${norm(topic)}|${norm(side)}${after ? `|${norm(after.they_say)}|${norm(after.answer)}` : ""}${voice}`;
  const key = `${after ? "pbn3" : "pb4"}:${createHash("sha256").update(id).digest("hex").slice(0, 32)}`;
  // Cached: no AI cost, so only check that the plan includes live help.
  if (who.plan.limits.live <= 0) return NextResponse.json({ error: "The playbook is on the paid plans.", upgrade: true }, { status: 402 });
  const cached = await redis().get<PlaybookItem[]>(key).catch(() => null);
  if (cached) return NextResponse.json({ items: cached, cached: true });

  if (!(await rateLimit(`pb:${who.uid}`, 15, 60))) {
    return NextResponse.json({ error: "Slow down a little." }, { status: 429 });
  }
  // Not charged as live minutes: it can run from the setup screen before the debate starts.
  const paid = await allow("live", { chargeTime: false });
  if (paid instanceof NextResponse) return paid;
  try {
    const res = await getClient().messages.parse({
      model: LIVE_MODEL,
      max_tokens: 3000,
      output_config: { effort: "low", format: zodOutputFormat(Playbook) },
      system: [after ? NEXT : SYSTEM, voice ? `\nThe debater's style and worldview:\n${voiceText(prefs, learned)}` : `\n${SIDE_RULES}`].join(""),
      messages: [
        {
          role: "user",
          content:
            `Topic: ${topic}\nThe debater's side: ${side || "(not given: take the side their political position and beliefs would take; if unknown, the opposite of the most common view)"}` +
            (after ? `\n\nThe opponent said: ${after.they_say}\nThe debater answered: ${after.answer}` : ""),
        },
      ],
    });
    await addCost(who.uid, costOf(res.model, res.usage)).catch(console.error);
    if (res.stop_reason === "refusal" || !res.parsed_output) {
      await logAi(who.uid, "playbook", { topic, side, after }, `(no answer: ${res.stop_reason})`);
      return NextResponse.json({ error: "Couldn't make a playbook for that topic." }, { status: 422 });
    }
    const items: PlaybookItem[] = res.parsed_output.items.slice(0, after ? 4 : 8).map((i) => ({
      they_say: i.they_say.slice(0, 200),
      answer: i.answer.slice(0, 400),
      keys: i.keys.map((k) => norm(k)).filter((k) => k && !k.includes(" ")).slice(0, 6),
      corner: (i.corner ?? "").slice(0, 200),
    }));
    await redis().set(key, items, { ex: KEEP_SECONDS }).catch(console.error);
    await logAi(who.uid, "playbook", { topic, side, after }, items);
    return NextResponse.json({ items });
  } catch (err) {
    return errorResponse(err);
  }
}
