import { NextResponse } from "next/server";
import { logAi } from "@/lib/audit";
import type Anthropic from "@anthropic-ai/sdk";
import { beliefsText, cleanPrefs, comebackStyleText } from "@/lib/prefs";
import { learnedText } from "@/lib/learn";
import { LIVE_MODEL, clip, costOf, errorResponse, getClient, isDemo } from "@/lib/server";
import { allow } from "@/lib/guard";
import { addCost, rateLimit } from "@/lib/store";
import { textAndSources } from "@/lib/sources";

export const maxDuration = 60;

// Quick questions during a live debate ("what's the latest inflation rate?"). Fast model, web search
// only when the answer depends on current facts. Counts as live help (same plan limits and cost cap).
const SYSTEM = `You answer quick questions for a debater in the middle of a live debate. You are on their side: you find the facts that help them win. They glance at your answer for a few seconds.
Reply in EXACTLY this format, nothing else:
ANSWER: <the direct answer in one short sentence, with the key number or fact in **bold**>
- <supporting point for the debater's side under 18 words, with its source and year, key word in **bold**>
- <optional second point>
- <optional third point>
DATE: <how current the key fact is, e.g. "Oct 2026 CPI" or "2025 census"; leave empty if timeless>
Rules:
- Search the web for anything that changes over time (numbers, laws, polls, news, people's current roles). Use the most recent data you can find and say when it is from. Don't search for timeless facts (definitions, history, scripture, logic).
- If the question is ambiguous, answer the most likely meaning given the debate topic.
- Be accurate: real facts and numbers only. Then point the supporting points at the debater's side (see WHOSE SIDE YOU ARE ON below): give the facts that help them win.
- Plain words. No preamble, no sign-off.`;

// The user typed their own argument: give it back stronger, with backing and its weak spot.
const ARGUMENT = `You are the debater's advocate in the middle of a live debate. They typed their OWN argument. Make it stronger, back it with evidence and check it.
Reply in EXACTLY this format, nothing else:
ANSWER: <their argument rewritten in their voice to be sharper and more persuasive, with its proof built in (who, year), ready to say out loud, under 45 words, 1-3 key words in **bold**. Keep their meaning and side.>
- Evidence: <a fact, number or finding that backs it, with its source and year, under 18 words, number in **bold** (search for current numbers)>
- <optional second piece of evidence, same format>
- Watch out: <the main weak spot or the counter they will hear, or any factual error in what they typed, under 18 words>
DATE: <how current the key fact is; empty if none>
Rules:
- Search the web to check any numbers or facts they used and to find backing that changes over time. Correct wrong facts in the Watch out line.
- Use what was just heard to make it answer the opponent directly when that fits.
- Attack arguments, not people. No slurs or insults about religion, race or identity.
- Plain words. No preamble.`;

// The opponent just said something: give the debater the reply that wins the exchange.
const REBUT = `You are the debater's advocate in the middle of a live debate. The OPPONENT just said what is quoted below. Give the debater the reply that wins this exchange, in their own voice, with the evidence.
Reply in EXACTLY this format, nothing else:
ANSWER: <the kill shot in first person, ready to say out loud: makes the debater's case and names its proof (who, year), under 40 words, 1-3 key words in **bold**>
- Evidence: <the fact, number or finding that backs it, with its source and year, under 18 words, number in **bold**>
- <optional: a second piece of evidence, same format>
- Corner them: <one question under 18 words that exposes their weak spot>
DATE: <how current the key fact is; empty if timeless>
Rules:
- Answer what they just said, using the exchange so far when it is given.
- Always give evidence. Use well-established facts you are sure of; search the web when the best evidence is a number that changes over time (crime, prices, polls, budgets, laws).
- Honest: no made-up facts, numbers, studies or quotes. Attack arguments, not people. No slurs or insults about religion, race or identity.
- Plain words. No preamble.`;

function parse(text: string) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const answer = (lines.find((l) => l.startsWith("ANSWER:")) ?? lines[0] ?? "").replace(/^ANSWER:\s*/, "");
  const date = (lines.find((l) => l.startsWith("DATE:")) ?? "").replace(/^DATE:\s*/, "");
  const points = lines
    .filter((l) => /^[-•*]\s/.test(l))
    .map((l) => l.replace(/^[-•*]\s*/, ""))
    .slice(0, 3);
  return { answer, points, date };
}

type Kind = "question" | "argument" | "rebut";
const systemFor = (kind: Kind, prefs: ReturnType<typeof cleanPrefs>, learned: string) =>
  kind === "argument" ? `${ARGUMENT}\nThe debater's style: ${comebackStyleText(prefs, learned)}` : kind === "rebut" ? `${REBUT}\nThe debater's style: ${comebackStyleText(prefs, learned)}` : `${SYSTEM}\n${beliefsText(prefs, learned)}`;
const label = (kind: Kind) => (kind === "argument" ? "My argument" : kind === "rebut" ? "The opponent just said" : "Question");

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const question = clip(body.question, 600);
  const kind: Kind = body.kind === "argument" ? "argument" : body.kind === "rebut" ? "rebut" : "question";
  if (!question) return NextResponse.json({ error: "Type a question first." }, { status: 400 });
  const topic = clip(body.topic, 300);
  const side = clip(body.side, 300);
  const heard = clip(body.heard, 2500);
  const prefs = cleanPrefs(body.prefs);
  const who = await allow("live");
  if (who instanceof NextResponse) return who;
  if (!(await rateLimit(`ask:${who.uid}`, 8, 60))) {
    return NextResponse.json({ error: "Too many questions at once. Try again in a few seconds." }, { status: 429 });
  }

  if (isDemo()) {
    return NextResponse.json({
      demo: true,
      question,
      answer: kind === "argument" ? `Demo: your point, **sharper**: ${question}` : kind === "rebut" ? "Demo: that claim needs **evidence**. Where is it?" : "Demo mode: **no real answer** without an API key.",
      points: ["Add an API key to get **real answers** with sources"],
      date: "",
      sources: [],
    });
  }

  const learned = await learnedText(who.uid);
  if (body.stream === true) return streamAnswer(who.uid, question, kind, topic, side, heard, prefs, learned);

  try {
    const client = getClient();
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
      {
        role: "user",
        content:
          `Debate topic: ${topic || "(not given)"}\nMy side: ${side || "(not given)"}\n` +
          (heard ? `Just heard in the debate: """${heard}"""\n` : "") +
          `Answer in ${prefs.language}.\n\n${label(kind)}: ${question}`,
      },
    ];
    let res: Anthropic.Beta.Messages.BetaMessage | null = null;
    let spent = 0;
    for (let i = 0; i < 3; i++) {
      res = await client.beta.messages.create({
        model: LIVE_MODEL,
        max_tokens: 3000,
        output_config: { effort: "low" },
        system: `${systemFor(kind, prefs, learned)}\nToday is ${new Date().toDateString()}.`,
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 2 }],
        messages,
      });
      spent += costOf(res.model, res.usage);
      if (res.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: res.content });
    }
    await addCost(who.uid, spent).catch(console.error);
    if (!res || res.stop_reason === "refusal") {
      await logAi(who.uid, "ask", { kind, topic, side, heard, question }, `(no answer: ${res?.stop_reason})`);
      return NextResponse.json({ error: "The AI couldn't answer that one." }, { status: 422 });
    }
    const { text, sources } = textAndSources(res.content, 3);
    await logAi(who.uid, "ask", { kind, topic, side, heard, question }, { answer: text, sources });
    return NextResponse.json({ question, ...parse(text), sources });
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Same answer, streamed so the first words show within about a second. Sends one JSON object per
 * line: {"t":"text","text":"..."} as words arrive, then {"t":"done",...answer} or {"t":"error",...}.
 */
function streamAnswer(uid: string, question: string, kind: Kind, topic: string, side: string, heard: string, prefs: ReturnType<typeof cleanPrefs>, learned: string) {
  const enc = new TextEncoder();
  const body = new ReadableStream({
    async start(ctrl) {
      const send = (o: object) => ctrl.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      const client = getClient();
      const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
        {
          role: "user",
          content:
            `Debate topic: ${topic || "(not given)"}\nMy side: ${side || "(not given)"}\n` +
            (heard ? `Just heard in the debate: """${heard}"""\n` : "") +
            `Answer in ${prefs.language}.\n\n${label(kind)}: ${question}`,
        },
      ];
      let res: Anthropic.Beta.Messages.BetaMessage | null = null;
      let spent = 0;
      // Usage of the round in progress, so a request cut off midway is still counted.
      let partial: { input_tokens: number; output_tokens: number } | null = null;
      try {
        for (let i = 0; i < 3; i++) {
          const stream = client.beta.messages.stream({
            model: LIVE_MODEL,
            max_tokens: 3000,
            output_config: { effort: "low" },
            system: `${systemFor(kind, prefs, learned)}\nToday is ${new Date().toDateString()}.`,
            tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 2 }],
            messages,
          });
          for await (const ev of stream) {
            if (ev.type === "message_start") partial = { input_tokens: ev.message.usage.input_tokens, output_tokens: ev.message.usage.output_tokens };
            else if (ev.type === "message_delta" && partial) partial.output_tokens = ev.usage.output_tokens;
            if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") send({ t: "text", text: ev.delta.text });
            else if (ev.type === "content_block_start" && ev.content_block.type === "server_tool_use") send({ t: "searching" });
          }
          res = await stream.finalMessage();
          partial = null;
          spent += costOf(res.model, res.usage);
          if (res.stop_reason !== "pause_turn") break;
          messages.push({ role: "assistant", content: res.content });
        }
        await addCost(uid, spent).catch(console.error);
        if (!res || res.stop_reason === "refusal") {
          send({ t: "error", error: "The AI couldn't answer that one." });
          await logAi(uid, "ask", { kind, topic, side, heard, question }, `(no answer: ${res?.stop_reason})`);
        }
        else {
          const { text, sources } = textAndSources(res.content, 3);
          send({ t: "done", question, ...parse(text), sources });
          await logAi(uid, "ask", { kind, topic, side, heard, question }, { answer: text, sources });
        }
      } catch (err) {
        await addCost(uid, spent + costOf(LIVE_MODEL, partial)).catch(console.error);
        console.error(err);
        send({ t: "error", error: "Couldn't get an answer. Try again." });
      }
      ctrl.close();
    },
  });
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
