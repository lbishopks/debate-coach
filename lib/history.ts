// Saved debates ("history"). For now they are kept in this browser (localStorage).
// Once accounts are in, the same functions will also sync to the user's account.

export type HistLine = { t: number; text: string; speaker?: number };
export type HistComeback = { kind: string; text: string };
export type HistBatch = { t: number; items: HistComeback[]; claim?: string };
export type HistFact = {
  t: number;
  claim: string;
  verdict: string;
  key?: string;
  date?: string;
  why: string;
  sources: { title: string; url: string }[];
};

/** A question the user asked (or an argument they had strengthened) during the debate. */
export type HistAsk = {
  t: number;
  kind: "question" | "argument";
  question: string;
  answer: string;
  points: string[];
  date?: string;
  sources: { title: string; url: string }[];
};

export type Debate = {
  id: string;
  startedAt: number;
  endedAt: number;
  topic: string;
  side: string;
  me: number | null; // which speaker number was "me" (Deepgram mode), if picked
  lines: HistLine[];
  comebacks: HistBatch[];
  facts: HistFact[];
  asks?: HistAsk[];
};

const KEY = "dc.history";
const MAX_DEBATES = 50;
const MAX_LINES = 1500;

function readAll(): Debate[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as Debate[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeAll(list: Debate[]) {
  let keep = list.slice(0, MAX_DEBATES);
  // If the browser runs out of room, drop the oldest debates until it fits.
  while (keep.length) {
    try {
      localStorage.setItem(KEY, JSON.stringify(keep));
      return;
    } catch {
      keep = keep.slice(0, -1);
    }
  }
  localStorage.removeItem(KEY);
}

/** Newest first. */
export function listDebates(): Debate[] {
  return readAll().sort((a, b) => b.startedAt - a.startedAt);
}

export function getDebate(id: string): Debate | null {
  return readAll().find((d) => d.id === id) ?? null;
}

/** Saves (or updates) a debate. Debates with nothing in them are not saved. */
export function saveDebate(d: Debate) {
  if (!d.lines.length && !d.comebacks.length && !d.facts.length && !d.asks?.length) return;
  const trimmed: Debate = { ...d, lines: d.lines.slice(-MAX_LINES) };
  const others = readAll().filter((x) => x.id !== d.id);
  writeAll([trimmed, ...others].sort((a, b) => b.startedAt - a.startedAt));
}

export function deleteDebate(id: string) {
  writeAll(readAll().filter((d) => d.id !== id));
}

export function newDebateId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** "Speaker 2", "You", "Opponent 3", or "" when there are no speaker labels. */
export function speakerName(sp: number | undefined, me: number | null) {
  if (sp === undefined) return "";
  if (me === null) return `Speaker ${sp + 1}`;
  return sp === me ? "You" : `Opponent ${sp + 1}`;
}

/** Plain-text copy of a whole debate, for sharing or pasting into notes. */
export function debateAsText(d: Debate) {
  const out: string[] = [];
  out.push(`Debate: ${d.topic || "(no topic)"}`);
  if (d.side) out.push(`My side: ${d.side}`);
  out.push(new Date(d.startedAt).toLocaleString());
  out.push("", "TRANSCRIPT");
  let prev: number | undefined | null = null;
  for (const l of d.lines) {
    const name = speakerName(l.speaker, d.me);
    if (name && l.speaker === prev) out[out.length - 1] += " " + l.text;
    else out.push(name ? `${name}: ${l.text}` : l.text);
    prev = l.speaker;
  }
  if (d.asks?.length) {
    out.push("", "MY QUESTIONS AND ARGUMENTS");
    for (const a of d.asks) {
      out.push(a.kind === "argument" ? `My argument: ${a.question}` : `Q: ${a.question}`);
      out.push(`  ${a.answer.replace(/\*\*/g, "")}${a.date ? ` (${a.date})` : ""}`);
      for (const p of a.points) out.push(`  - ${p.replace(/\*\*/g, "")}`);
      for (const s of a.sources) out.push(`  ${s.title} ${s.url}`);
    }
  }
  if (d.comebacks.length) {
    out.push("", "COMEBACKS");
    for (const b of d.comebacks) {
      if (b.claim) out.push(`They said: ${b.claim}`);
      for (const c of b.items) out.push(`- [${c.kind}] ${c.text.replace(/\*\*/g, "")}`);
    }
  }
  if (d.facts.length) {
    out.push("", "FACT CHECKS");
    for (const f of d.facts) {
      out.push(`- ${f.verdict}: ${f.claim}`);
      if (f.key) out.push(`  Key: ${f.key}${f.date ? ` (${f.date})` : ""}`);
      out.push(`  ${f.why}`);
      for (const s of f.sources) out.push(`  ${s.title} ${s.url}`);
    }
  }
  return out.join("\n");
}
