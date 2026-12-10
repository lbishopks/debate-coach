import { NextResponse } from "next/server";
import { logAi } from "@/lib/audit";
import type Anthropic from "@anthropic-ai/sdk";
import { cleanPrefs, factStyleText } from "@/lib/prefs";
import { learnedText } from "@/lib/learn";
import { SMART_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow } from "@/lib/guard";
import { addCost, refund } from "@/lib/store";
import { SEARCH_RULES, textAndSources } from "@/lib/sources";

export const maxDuration = 60;

const SYSTEM = `You are a fast, fair fact checker helping a debater during a live debate.
You get a claim (or a messy speech-to-text snippet containing one). Find the main factual claim, search the web, and judge it.
Reply in EXACTLY this format, nothing else:
CLAIM: <the claim in one plain sentence>
VERDICT: <one of: TRUE, MOSTLY TRUE, MISLEADING, MOSTLY FALSE, FALSE, UNPROVEN, OPINION>
KEY: <the single key number or fact, under 10 words, e.g. "Top 1% hold ~31% of US wealth">
DATE: <when that key fact is from, e.g. "Q2 2026" or "2025 census">
WHY: <2-3 short sentences a debater can say out loud, with the key number or fact>
Always use the MOST RECENT data you can find: search with the current year, prefer the latest official release, and say so if newer data might exist.
Use OPINION when it is a value judgment, not a checkable fact. Prefer primary and reputable sources. Be neutral on politics and religion.`;

function parse(text: string) {
  const get = (label: string) => {
    const m = text.match(new RegExp(`${label}:\\s*([\\s\\S]*?)(?=\\n[A-Z]+:|$)`));
    return m ? m[1].trim() : "";
  };
  return { claim: get("CLAIM"), verdict: get("VERDICT").toUpperCase(), key: get("KEY"), date: get("DATE"), why: get("WHY") || text.trim() };
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const claim = clip(body.claim, 1500);
  const prefs = cleanPrefs(body.prefs);
  if (!claim) return NextResponse.json({ error: "Type or capture a claim first." }, { status: 400 });
  const who = await allow("fact");
  if (who instanceof NextResponse) return who;

  if (isDemo()) {
    return NextResponse.json({
      demo: true,
      claim: "Example claim from the demo.",
      verdict: "MISLEADING",
      why: "This is demo mode, so no real check was done. Add an API key to get real verdicts with sources.",
      sources: [{ title: "Example source", url: "https://example.com" }],
    });
  }

  try {
    const client = getClient();
    const learned = await learnedText(who.uid);
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
      { role: "user", content: `Fact check this:\n"""${claim}"""` },
    ];
    let res: Anthropic.Beta.Messages.BetaMessage | null = null;
    let spent = 0;
    const all: Anthropic.Beta.Messages.BetaContentBlock[] = []; // every round's blocks, for sources
    for (let i = 0; i < 3; i++) {
      res = await client.beta.messages.create({
        model: SMART_MODEL,
        max_tokens: 4000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        system: [SYSTEM, SEARCH_RULES, `Today is ${new Date().toDateString()}.`, factStyleText(prefs, learned)].filter(Boolean).join("\n"),
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 4 }],
        messages,
      });
      spent += costOf(res.model, res.usage);
      all.push(...res.content);
      if (res.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: res.content });
    }
    await addCost(who.uid, spent).catch(console.error);
    if (!res || res.stop_reason === "refusal") {
      await logAi(who.uid, "factcheck", { claim }, `(no answer: ${res?.stop_reason})`);
      await refund(who.uid, "fact").catch(console.error);
      return NextResponse.json({ error: "The AI couldn't check that one." }, { status: 422 });
    }

    const { text, sources } = textAndSources(all);
    await logAi(who.uid, "factcheck", { claim }, { answer: text, sources });
    return NextResponse.json({ ...parse(text), sources });
  } catch (err) {
    await refund(who.uid, "fact").catch(console.error);
    return errorResponse(err);
  }
}
