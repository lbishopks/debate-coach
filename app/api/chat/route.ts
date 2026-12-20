import { NextResponse } from "next/server";
import type Anthropic from "@anthropic-ai/sdk";
import { logAi } from "@/lib/audit";
import { beliefsText, cleanPrefs } from "@/lib/prefs";
import { learnedText } from "@/lib/learn";
import { LIVE_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow } from "@/lib/guard";
import { addCost, rateLimit } from "@/lib/store";
import { SEARCH_RULES, searchErrors, textAndSources } from "@/lib/sources";

export const maxDuration = 60;

// "Ask anything": a plain chat where users ask for any info (facts, numbers, background, sources,
// definitions, what a law or verse says) and can ask follow-ups. Fast model + web search, streamed.
// Each question uses one fact check from the plan (same allowance, so it works on every plan).
const SYSTEM = `You are the research helper inside a debate app. The user asks you questions and requests information: facts, numbers, background, history, what a law, study, verse or quote actually says, definitions, what the other side will argue, or where to find sources. You are on the user's side of the debate: you argue for them and you bring the evidence (numbers, studies, laws, quotes, with who and when) so they never have to go look it up.
How to answer:
- Start with the direct answer in the first sentence, with the key fact or number in **bold**.
- Then add what is useful, in short paragraphs or "- " bullet lines. Usually 60-180 words; go longer only if they ask for detail or a list.
- Search the web for anything that changes over time (numbers, laws, polls, news, people's current roles) and say how recent the data is (e.g. "as of Oct 2026"). Don't search for timeless facts.
- Facts and numbers must be accurate and sourced. Say clearly when facts are disputed or unknown. Never make up facts, quotes or sources.
- On matters of opinion, argue for the user's side (see WHOSE SIDE YOU ARE ON below), not "both sides". If they ask what the other side says, give it briefly and then how to answer it from their side.
- Follow-up questions refer to the earlier conversation; use it.
- Stay on the debate subject given below. Questions about anything that could help someone debate it (facts, history, people, laws, studies, religion, economics, opposing views, related issues) are on topic, so answer them. Only if a question clearly has nothing to do with the subject, do not answer it: reply in one sentence that it's off the subject and suggest a related question they could ask instead.
- Plain words, no headings, no tables, no preamble, no sign-off. Only **bold** for emphasis.`;

type Turn = { q: string; a: string };

function cleanHistory(raw: unknown): Turn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-6)
    .map((t) => ({ q: clip(t?.q, 600), a: clip(t?.a, 1500) }))
    .filter((t) => t.q && t.a);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const question = clip(body.question, 2000);
  if (!question) return NextResponse.json({ error: "Type a question first." }, { status: 400 });
  const topic = clip(body.topic, 300);
  if (!topic) return NextResponse.json({ error: "Pick the subject you're debating first." }, { status: 400 });
  const history = cleanHistory(body.history);
  const side = clip(body.side, 300);
  const prefs = cleanPrefs(body.prefs);
  const who = await allow("fact");
  if (who instanceof NextResponse) return who;
  if (!(await rateLimit(`chat:${who.uid}`, 8, 60))) {
    return NextResponse.json({ error: "Too many questions at once. Try again in a few seconds." }, { status: 429 });
  }

  if (isDemo()) {
    return NextResponse.json({ demo: true, question, answer: "Demo mode: **no real answer** without an API key. Add one in Vercel to get real answers with sources.", sources: [] });
  }

  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [];
  for (const t of history) {
    messages.push({ role: "user", content: t.q }, { role: "assistant", content: t.a });
  }
  messages.push({
    role: "user",
    content: `Answer in ${prefs.language}.\n\n${question}`,
  });
  const uid = who.uid;
  const learned = await learnedText(uid);
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctrl) {
      const send = (o: object) => ctrl.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      let res: Anthropic.Beta.Messages.BetaMessage | null = null;
      let spent = 0;
      const all: Anthropic.Beta.Messages.BetaContentBlock[] = []; // every round's blocks, for sources
      // Usage of the round in progress, so a request cut off midway is still counted.
      let partial: { input_tokens: number; output_tokens: number } | null = null;
      try {
        const client = getClient();
        for (let i = 0; i < 3; i++) {
          const s = client.beta.messages.stream({
            model: LIVE_MODEL,
            max_tokens: 3000,
            output_config: { effort: "low" },
            system: `${SYSTEM}\n${SEARCH_RULES}\n${beliefsText(prefs, learned)}\nThe debate subject: ${topic}\nThe user's side: ${side || "(not given: use their position and beliefs)"}\nToday is ${new Date().toDateString()}.`,
            tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 6 }],
            messages,
          });
          for await (const ev of s) {
            if (ev.type === "message_start") partial = { input_tokens: ev.message.usage.input_tokens, output_tokens: ev.message.usage.output_tokens };
            else if (ev.type === "message_delta" && partial) partial.output_tokens = ev.usage.output_tokens;
            if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") send({ t: "text", text: ev.delta.text });
            else if (ev.type === "content_block_start" && ev.content_block.type === "server_tool_use") send({ t: "searching" });
          }
          res = await s.finalMessage();
          all.push(...res.content);
          partial = null;
          spent += costOf(res.model, res.usage);
          if (res.stop_reason !== "pause_turn") break;
          messages.push({ role: "assistant", content: res.content });
        }
        await addCost(uid, spent).catch(console.error);
        if (!res || res.stop_reason === "refusal") {
          send({ t: "error", error: "The AI couldn't answer that one." });
          await logAi(uid, "ask", { kind: "chat", topic, question }, `(no answer: ${res?.stop_reason})`);
        } else {
          const { text, sources } = textAndSources(all, 5);
          send({ t: "done", question, answer: text.trim(), sources });
          await logAi(uid, "ask", { kind: "chat", topic, question, searchErrors: searchErrors(all) }, { answer: text, sources });
        }
      } catch (err) {
        await addCost(uid, spent + costOf(LIVE_MODEL, partial)).catch(console.error);
        errorResponse(err); // logs it
        send({ t: "error", error: "Couldn't get an answer. Try again." });
      }
      ctrl.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
