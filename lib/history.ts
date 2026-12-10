// Saved sessions ("history"): live debates with their full transcript, plus fact checks and prep
// sheets. Stored in the signed-in user's account (see lib/debates.ts and /api/history).

import type { SourceCheck } from "@/lib/sourcecheck";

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
  /** Set when this was a check of a link or file (📎), not a single claim. */
  src?: SourceCheck;
  url?: string;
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

/** 📎 References / 🔍 Prove it wrong results found during the debate. */
export type HistProofSource = { url: string; title: string; publisher: string; age?: string; quote?: string };
export type HistProof = {
  t: number;
  mode: "back" | "refute";
  text: string; // what the sources were found for
  subject?: string;
  claims: { claim: string; verdict: string; says: string; sources: HistProofSource[] }[];
};

/** A "💬 Ask about this" chat opened during the debate. */
export type HistChat = {
  t: number;
  id: string;
  about: { text: string; label: string };
  subject?: string;
  turns: { q: string; a: string; sources: { title: string; url: string }[] }[];
};

/** When the debate moved to each subject (the first entry is where it started). */
export type HistSubject = { t: number; topic: string; side?: string };

/** The AI's review of a live debate, made when it ends. */
export type HistScorecard = { grade: string; verdict: string; worked: string[]; missed: string[]; next_time: string[] };

export type Debate = {
  id: string;
  kind?: DebateKind; // missing = "live" (saved before fact checks and prep were kept)
  startedAt: number;
  endedAt: number;
  topic: string;
  side: string;
  me: number | null; // which speaker number was "me" (Deepgram mode), if picked
  lines: HistLine[];
  comebacks: HistBatch[];
  facts: HistFact[];
  prep?: string; // prep sheet text (kind "prep")
  notes?: string; // what the user typed for the prep sheet
  pins?: string[]; // arguments pinned during the debate
  asks?: HistAsk[]; // questions and arguments typed during the debate
  scorecard?: HistScorecard; // post-debate review
  subjects?: HistSubject[]; // every subject this debate covered, in order
  proofs?: HistProof[];
  chats?: HistChat[];
};

/** The subject in play at time t (from the debate's subject timeline). */
export function subjectAt(d: Debate, t: number): string {
  let s = d.subjects?.[0]?.topic ?? d.topic;
  for (const x of d.subjects ?? []) if (x.t <= t) s = x.topic;
  return s;
}

export const MAX_LINES = 1500;
export const MAX_BATCHES = 300;
export const MAX_FACTS = 100;

export type DebateKind = "live" | "fact" | "prep";

/** Short form of a saved session, for the list and search results. */
export type DebateSummary = {
  id: string;
  kind: DebateKind;
  startedAt: number;
  endedAt: number;
  topic: string;
  side: string;
  lines: number;
  comebacks: number;
  facts: number;
  subjects?: string[]; // when the debate covered more than one subject
  snippet?: string; // search results: the words around the match
};

export function summarize(d: Debate): DebateSummary {
  return {
    id: d.id,
    kind: d.kind ?? "live",
    startedAt: d.startedAt,
    endedAt: d.endedAt,
    topic: d.topic,
    side: d.side,
    lines: d.lines.length,
    comebacks: d.comebacks.reduce((n, b) => n + b.items.length, 0),
    facts: d.facts.length,
    ...(d.subjects && d.subjects.length > 1 ? { subjects: d.subjects.map((s) => s.topic) } : {}),
  };
}

// ----- In the browser: saved to the signed-in account (server) -----

const OLD_KEY = "dc.history"; // where debates were kept before accounts
const SAVE_EVERY_MS = 4000;

const pending = new Map<string, Debate>();
let timer: ReturnType<typeof setTimeout> | undefined;

/** Sends one whole session. True if the server saved it. */
async function post(d: Debate, keepalive = false): Promise<boolean> {
  const body = JSON.stringify(d);
  try {
    // keepalive (for closing tabs) only allows small bodies; bigger saves go the normal way.
    const res = await fetch("/api/history", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: keepalive && body.length < 60_000 });
    return res.ok;
  } catch {
    return false; // offline or closed: the next save sends the whole session again
  }
}

// One save at a time per session, so an older snapshot can't land after a newer one.
// (The server also ignores a snapshot older than the one it has.)
const inFlight = new Map<string, Promise<unknown>>();
function postInOrder(d: Debate) {
  const next = (inFlight.get(d.id) ?? Promise.resolve()).then(() => post(d));
  inFlight.set(d.id, next);
  next.finally(() => {
    if (inFlight.get(d.id) === next) inFlight.delete(d.id);
  });
  return next;
}

function flush(keepalive = false) {
  clearTimeout(timer);
  timer = undefined;
  const list = [...pending.values()];
  pending.clear();
  // When the tab is closing there is no time to wait in line: send now (newest snapshot wins on the server).
  return Promise.all(list.map((d) => (keepalive ? post(d, true) : postInOrder(d))));
}

/**
 * Saves (or updates) a session to the account. Saves are grouped every few seconds; pass
 * now=true when the session ends or the tab closes. Sessions with nothing in them are not saved.
 */
export function saveDebate(d: Debate, now = false) {
  if (!d.lines.length && !d.comebacks.length && !d.facts.length && !d.prep && !d.asks?.length && !d.proofs?.length && !d.chats?.length) return;
  pending.set(d.id, { ...d, lines: d.lines.slice(-MAX_LINES), comebacks: d.comebacks.slice(-MAX_BATCHES), facts: d.facts.slice(-MAX_FACTS) });
  if (now) flush(true);
  else if (!timer) timer = setTimeout(() => flush(), SAVE_EVERY_MS);
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Couldn't load your history.");
  return data as T;
}

/** Newest first. With a search, only sessions that contain every word. */
export async function listDebates(q = ""): Promise<{ items: DebateSummary[]; keep: number }> {
  return getJson(`/api/history${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`);
}

export async function getDebate(id: string): Promise<Debate> {
  return getJson(`/api/history/${encodeURIComponent(id)}`);
}

export async function deleteDebate(id: string) {
  await getJson(`/api/history/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Moves debates kept in this browser (before accounts) into the account, once. */
export async function moveOldDebates() {
  if (typeof window === "undefined") return;
  const raw = localStorage.getItem(OLD_KEY);
  if (!raw) return;
  let list: Debate[];
  try {
    list = JSON.parse(raw) as Debate[];
    if (!Array.isArray(list)) throw new Error();
  } catch {
    localStorage.removeItem(OLD_KEY); // unreadable: nothing to move
    return;
  }
  // Oldest first, so the newest stay if the plan keeps only a few. Keep any that didn't upload
  // (signed out, offline, busy) in this browser and try again next visit.
  const left: Debate[] = [];
  for (const d of [...list].sort((a, b) => a.startedAt - b.startedAt)) {
    if (!(await post({ ...d, kind: d.kind ?? "live" }))) left.push(d);
  }
  if (left.length) localStorage.setItem(OLD_KEY, JSON.stringify(left));
  else localStorage.removeItem(OLD_KEY);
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
  const label = d.kind === "fact" ? "Fact check" : d.kind === "prep" ? "Prep" : "Debate";
  out.push(`${label}: ${d.topic || "(no topic)"}`);
  if (d.side) out.push(`My side: ${d.side}`);
  out.push(new Date(d.startedAt).toLocaleString());
  if (d.prep) {
    if (d.notes) out.push("", `Notes: ${d.notes}`);
    out.push("", "PREP SHEET", d.prep.replace(/\*\*/g, ""));
  }
  if (d.scorecard) {
    const c = d.scorecard;
    out.push("", `SCORECARD: ${c.grade}`, c.verdict);
    for (const x of c.worked) out.push(`+ ${x}`);
    for (const x of c.missed) out.push(`- Missed: ${x}`);
    for (const x of c.next_time) out.push(`> Next time: ${x.replace(/\*\*/g, "")}`);
  }
  if (d.lines.length) out.push("", "TRANSCRIPT");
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
  if (d.pins?.length) {
    out.push("", "PINNED");
    for (const p of d.pins) out.push(`- ${p.replace(/\*\*/g, "")}`);
  }
  if (d.subjects && d.subjects.length > 1) out.splice(1, 0, `Subjects: ${d.subjects.map((s) => s.topic).join(" → ")}`);
  if (d.proofs?.length) {
    out.push("", "REFERENCES");
    for (const p of d.proofs) {
      out.push(`${p.mode === "back" ? "References for" : "Proving wrong"}: ${p.text}`);
      for (const c of p.claims) {
        out.push(`- ${c.verdict}: ${c.claim}`, `  ${c.says}`);
        for (const s of c.sources) out.push(`  ${s.publisher}${s.age ? ` (${s.age})` : ""}: ${s.url}`);
      }
    }
  }
  if (d.chats?.length) {
    out.push("", "ASK ABOUT THIS");
    for (const c of d.chats) {
      out.push(`About (${c.about.label}): ${c.about.text}`);
      for (const x of c.turns) {
        out.push(`Q: ${x.q}`, `  ${x.a.replace(/\*\*/g, "")}`);
        for (const s of x.sources) out.push(`  ${s.title} ${s.url}`);
      }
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
