import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import type Anthropic from "@anthropic-ai/sdk";
import { logAi } from "@/lib/audit";
import { allow, whoIs } from "@/lib/guard";
import { parseProof, type ProofMode, type ProofResult } from "@/lib/proof";
import { LIVE_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { addCost, rateLimit, redis, refund } from "@/lib/store";
import { SEARCH_RULES, searchErrors } from "@/lib/sources";

export const maxDuration = 60;

// "📎 Proof" (back up my claims) and "🔍 Prove it wrong" (their claim). Counts as 1 fact check.
// Every link comes from a real web search: the AI can only cite pages the search returned.

const FORMAT = `Reply in EXACTLY this format, nothing else. One block per claim, at most 3 claims, most important first:
CLAIM: <the factual claim, one short plain sentence>
VERDICT: <see below>
SAYS: <one short sentence the debater can say out loud, with the key number or fact and who found it, e.g. "Pew Research (2025) found 62% ...">

Write each SAYS line right after reading the sources, so it is cited to the exact pages that say it.
ALWAYS search and ALWAYS give at least one CLAIM with sources. If the text is mostly opinion, rhetoric or a question, take the factual point underneath it (e.g. "the border is a disaster" -> border crossing numbers; "his policies are racist" -> what the policies did and what courts or studies found) and find sources on that.
Only if the text is empty or pure gibberish, reply only: NONE: <why, under 12 words>
Search with the current year and prefer the most recent data. Prefer primary and reputable sources: government statistics, peer-reviewed studies, major research groups (Pew, Gallup), court records, major news outlets, encyclopedias. Avoid blogs, forums, social media and partisan advocacy sites when better sources exist.`;

const BACK = `You find real, citable sources for a debater during a LIVE debate. The text below is what the debater is about to say.
Find the factual claims in it (numbers, events, studies, quotes, history) and search the web for reputable sources that back each one up.
VERDICT is one of:
YES = reputable sources clearly support it.
PARTLY = sources support part of it, or the real number is different (say the correct number in SAYS).
NO = sources do not support it or say the opposite (say what the evidence really shows in SAYS, so the debater doesn't get caught out).
Be honest. Never stretch a source to say more than it does.
${FORMAT}`;

const REFUTE = `You help a debater during a LIVE debate prove their opponent wrong, with real, citable sources. The text below is what the OPPONENT said.
Find the opponent's factual claims (numbers, events, studies, quotes, history) and search the web for reputable sources that show whether each one is false.
VERDICT is one of:
FALSE = reputable sources clearly show it is wrong. SAYS gives the correct fact.
MISLEADING = partly true but leaves out or twists something important. SAYS gives the missing fact.
TRUE = the sources show the opponent is right. Say so honestly in SAYS, so the debater attacks something else.
UNPROVEN = no good evidence either way; SAYS tells the debater to ask them for their source.
Be honest and neutral. Never call a claim false unless the sources show it.
${FORMAT}`;

const KEEP_SECONDS = 60 * 60 * 24 * 3; // same text, same sources for 3 days

const norm = (s: string) => s.toLowerCase().replace(/\*\*/g, "").replace(/\s+/g, " ").trim();

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const text = clip(body.text, 1500);
  const topic = clip(body.topic, 200);
  const mode: ProofMode = body.mode === "refute" ? "refute" : "back";
  // "Find a different source": pages the user already saw and didn't like.
  const exclude: string[] = Array.isArray(body.exclude) ? body.exclude.filter((u: unknown) => typeof u === "string").slice(0, 12).map((u: string) => u.slice(0, 300)) : [];
  if (!text) return NextResponse.json({ error: "Nothing to find proof for." }, { status: 400 });

  if (isDemo()) {
    return NextResponse.json({
      demo: true,
      mode,
      claims: [{ claim: "Example claim from the demo.", verdict: mode === "back" ? "YES" : "FALSE", says: "This is demo mode, so no real search was done.", sources: [{ url: "https://example.com", title: "Example source", publisher: "example.com" }] }],
    } satisfies ProofResult & { demo: true });
  }

  // Someone already asked for proof of these exact words: show the same sources at no charge.
  const key = `proof:${mode}:${createHash("sha256").update(`${norm(topic)}\n${norm(text)}`).digest("hex").slice(0, 32)}`;
  const me = await whoIs();
  if (me instanceof NextResponse) return me;
  if (me.plan.limits.fact > 0 && !exclude.length) {
    const cached = await redis().get<ProofResult>(key).catch(() => null);
    if (cached) return NextResponse.json({ ...cached, cached: true });
  }
  if (!(await rateLimit(`proof:${me.uid}`, 10, 60).catch(() => true))) {
    return NextResponse.json({ error: "Slow down a little. Try again in a few seconds." }, { status: 429 });
  }
  const who = await allow("fact");
  if (who instanceof NextResponse) return who;

  try {
    const client = getClient();
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
      { role: "user", content: `${topic ? `Debate subject: ${topic}\n` : ""}${mode === "back" ? "What the debater will say" : "What the opponent said"}:\n"""${text}"""` +
          (exclude.length ? `\n\nThe debater did NOT like these sources. Find DIFFERENT reputable sources (other pages, ideally other publishers). Do not cite any of these:\n${exclude.join("\n")}` : "") },
    ];
    let res: Anthropic.Beta.Messages.BetaMessage | null = null;
    let spent = 0;
    const content: Anthropic.Beta.Messages.BetaContentBlock[] = [];
    for (let i = 0; i < 3; i++) {
      res = await client.beta.messages.create({
        model: LIVE_MODEL,
        max_tokens: 3000,
        output_config: { effort: "low" },
        system: `${mode === "back" ? BACK : REFUTE}\n${SEARCH_RULES}\nToday is ${new Date().toDateString()}.`,
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 6 }],
        messages,
      });
      spent += costOf(res.model, res.usage);
      content.push(...res.content);
      if (res.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: res.content });
    }
    await addCost(who.uid, spent).catch(console.error);
    if (!res || res.stop_reason === "refusal") {
      await logAi(who.uid, "proof", { mode, text }, `(no answer: ${res?.stop_reason})`);
      await refund(who.uid, "fact").catch(console.error);
      return NextResponse.json({ error: "Couldn't find sources for that one." }, { status: 422 });
    }
    const out = parseProof(content, mode);
    // Belt and braces: drop any page the user already turned down.
    if (exclude.length) for (const c of out.claims) c.sources = c.sources.filter((x) => !exclude.includes(x.url));
    // Which kinds of blocks came back and how many citations, to debug missing sources.
    const shape = content.map((b) => (b.type === "text" ? `text(${b.citations?.length ?? 0})` : b.type)).join(" ");
    await logAi(who.uid, "proof", { mode, text, shape, searchErrors: searchErrors(content) }, out);
    // Nothing to check, or no real source found: don't use up a fact check.
    if (!out.claims.some((c) => c.sources.length)) await refund(who.uid, "fact").catch(console.error);
    else if (!exclude.length) await redis().set(key, out, { ex: KEEP_SECONDS }).catch(console.error);
    return NextResponse.json(out);
  } catch (err) {
    await refund(who.uid, "fact").catch(console.error);
    return errorResponse(err);
  }
}
