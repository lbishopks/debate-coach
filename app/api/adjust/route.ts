import { NextResponse } from "next/server";
import type Anthropic from "@anthropic-ai/sdk";
import { logAi } from "@/lib/audit";
import { ADJUSTS, CUSTOM_MAX } from "@/lib/adjust";
import { cleanPrefs, beliefsText } from "@/lib/prefs";
import { learnedText } from "@/lib/learn";
import { LIVE_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow } from "@/lib/guard";
import { addCost, rateLimit } from "@/lib/store";

export const maxDuration = 30;

// "Adjust it": rewrites one answer the way the user wants (shorter, harsher, funnier, their own words...).
// Fast model, no web search unless they asked for a fact. Counts as live help (its AI cost counts too).
const SYSTEM = `You rewrite one line that a debater is about to say out loud in a live debate. Apply the change they ask for.
Rules:
- Reply with ONLY the rewritten line. No quotes, no labels, no preamble, no explanation.
- Keep their side and their main point, unless the change asks for something else.
- Ready to say out loud. Put 1-3 key words in **bold**.
- Unless the change asks for longer, keep it about as long as the original or shorter (under 45 words).
- Keep any evidence (facts, numbers, sources, years) the line already has, unless the change asks to drop it.
- Honest: never make up facts, numbers or quotes. If you add a fact, it must be real.
- Attack arguments, not people. No slurs or insults about religion, race or identity, even when asked to be harsh.
- If the change they typed is not about how to word this line, do your best to apply it to the line anyway.`;

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const text = clip(body.text, 1500);
  if (!text) return NextResponse.json({ error: "Nothing to adjust." }, { status: 400 });
  const preset = ADJUSTS.find((a) => a.id === body.change);
  const custom = typeof body.custom === "string" ? body.custom.replace(/[\r\n]+/g, " ").slice(0, CUSTOM_MAX).trim() : "";
  if (!preset && !custom) return NextResponse.json({ error: "Pick how to change it." }, { status: 400 });
  const topic = clip(body.topic, 300);
  const side = clip(body.side, 300);
  const they = clip(body.they, 800);
  const prefs = cleanPrefs(body.prefs);
  const who = await allow("live", { chargeTime: false });
  if (who instanceof NextResponse) return who;
  if (!(await rateLimit(`adjust:${who.uid}`, 12, 60))) {
    return NextResponse.json({ error: "Too many changes at once. Try again in a few seconds." }, { status: 429 });
  }

  if (isDemo()) {
    const short = text.split(/\s+/).slice(0, 10).join(" ");
    return NextResponse.json({ demo: true, text: preset?.id === "shorter" ? short : `Demo (${preset?.label ?? custom}): ${text}` });
  }

  const change = preset ? preset.how : `The debater typed how they want it changed (do this): """${custom}"""`;
  const withFacts = preset?.id === "facts" || /\b(fact|number|stat|source|data|evidence|study)/i.test(custom);
  try {
    const client = getClient();
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
      {
        role: "user",
        content:
          `Debate topic: ${topic || "(not given)"}\nMy side: ${side || "(not given)"}\n` +
          (they ? `What the opponent said: """${they}"""\n` : "") +
          `Write it in ${prefs.language}.\n\nThe line to rewrite: """${text.replace(/\*\*/g, "")}"""\n\nThe change: ${change}`,
      },
    ];
    const bg = beliefsText(prefs, await learnedText(who.uid));
    const system = `${SYSTEM}${bg ? `\n${bg}` : ""}${prefs.avoid ? `\nThe debater asked you to avoid: "${prefs.avoid}".` : ""}\nToday is ${new Date().toDateString()}.`;
    let res: Anthropic.Beta.Messages.BetaMessage | null = null;
    let spent = 0;
    for (let i = 0; i < 3; i++) {
      res = await client.beta.messages.create({
        model: LIVE_MODEL,
        max_tokens: withFacts ? 2000 : 400,
        output_config: { effort: "low" },
        system,
        ...(withFacts ? { tools: [{ type: "web_search_20260318" as const, name: "web_search" as const, max_uses: 2 }] } : {}),
        messages,
      });
      spent += costOf(res.model, res.usage);
      if (res.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: res.content });
    }
    await addCost(who.uid, spent).catch(console.error);
    // With web search the reply can come in several text pieces; the line is the text after the last search.
    const blocks = res?.content ?? [];
    let last = -1;
    blocks.forEach((b, i) => { if (b.type !== "text") last = i; });
    const out = blocks
      .slice(last + 1)
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim()
      .replace(/^["“]|["”]$/g, "");
    const input = { change: preset?.id ?? "custom", custom: custom || undefined, topic, side, they: they || undefined, text };
    if (!res || res.stop_reason === "refusal" || !out) {
      await logAi(who.uid, "adjust", input, `(no answer: ${res?.stop_reason})`);
      return NextResponse.json({ error: "The AI couldn't change that one. Try another way." }, { status: 422 });
    }
    await logAi(who.uid, "adjust", input, out);
    return NextResponse.json({ text: out });
  } catch (err) {
    return errorResponse(err);
  }
}
