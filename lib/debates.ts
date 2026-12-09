// Saved sessions per account, in Upstash Redis.
//   debs:{uid}       sorted set of session ids, scored by start time (newest = highest)
//   debmeta:{uid}    hash id -> short summary, for the list without loading every transcript
//   deb:{uid}:{id}   the whole session (transcript, comebacks, fact checks, prep sheet)
import { redis } from "@/lib/store";
import { clip } from "@/lib/server";
import {
  type Debate,
  type DebateKind,
  type DebateSummary,
  MAX_BATCHES,
  MAX_FACTS,
  MAX_LINES,
  summarize,
} from "@/lib/history";

const listKey = (uid: string) => `debs:${uid}`;
const metaKey = (uid: string) => `debmeta:${uid}`;
const bodyKey = (uid: string, id: string) => `deb:${uid}:${id}`;

const ID = /^[a-z0-9-]{6,40}$/;
const KINDS: DebateKind[] = ["live", "fact", "prep"];
const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

/** The extra fields of a link/file check (📎), kept so History shows the same card. */
function cleanSrc(v: unknown, u: unknown) {
  if (!v || typeof v !== "object") return {};
  const s = obj(v);
  const src = {
    name: clip(s.name, 200),
    kind: s.kind === "file" ? ("file" as const) : s.kind === "image" ? ("image" as const) : ("link" as const),
    reliability: clip(s.reliability, 30),
    bias: clip(s.bias, 200),
    summary: clip(s.summary, 1000),
    claims: arr(s.claims).slice(0, 4).map((x) => {
      const c = obj(x);
      return { text: clip(c.text, 500), verdict: clip(c.verdict, 30), why: clip(c.why, 600) };
    }),
    comeback: clip(s.comeback, 1000),
    partial: s.partial === true || undefined,
  };
  const url = /^https?:\/\//.test(String(u)) ? clip(u, 500) : undefined;
  return { src, url };
}

/** Checks and trims a session sent by the browser. Returns null if it isn't usable. */
export function cleanDebate(raw: unknown): Debate | null {
  const r = obj(raw);
  const id = typeof r.id === "string" && ID.test(r.id) ? r.id : null;
  if (!id) return null;
  const startedAt = num(r.startedAt, Date.now());
  const d: Debate = {
    id,
    kind: KINDS.includes(r.kind as DebateKind) ? (r.kind as DebateKind) : "live",
    startedAt,
    endedAt: Math.max(startedAt, num(r.endedAt, startedAt)),
    topic: clip(r.topic, 200),
    side: clip(r.side, 120),
    me: typeof r.me === "number" ? r.me : null,
    lines: arr(r.lines).slice(-MAX_LINES).map((x) => {
      const l = obj(x);
      return { t: num(l.t), text: clip(l.text, 2000), ...(typeof l.speaker === "number" ? { speaker: l.speaker } : {}) };
    }),
    comebacks: arr(r.comebacks).slice(-MAX_BATCHES).map((x) => {
      const b = obj(x);
      return {
        t: num(b.t),
        claim: clip(b.claim, 400) || undefined,
        items: arr(b.items).slice(0, 10).map((y) => {
          const c = obj(y);
          return { kind: clip(c.kind, 30), text: clip(c.text, 1200) };
        }),
      };
    }),
    facts: arr(r.facts).slice(-MAX_FACTS).map((x) => {
      const f = obj(x);
      return {
        t: num(f.t),
        claim: clip(f.claim, 1000),
        verdict: clip(f.verdict, 30),
        key: clip(f.key, 400) || undefined,
        date: clip(f.date, 60) || undefined,
        why: clip(f.why, 2000),
        sources: arr(f.sources).slice(0, 8).map((y) => {
          const s = obj(y);
          return { title: clip(s.title, 200), url: /^https?:\/\//.test(String(s.url)) ? clip(s.url, 500) : "" };
        }),
        ...cleanSrc(f.src, f.url),
      };
    }),
    prep: clip(r.prep, 20000) || undefined,
    notes: clip(r.notes, 2000) || undefined,
    pins: arr(r.pins).slice(0, 30).map((p) => clip(p, 600)).filter(Boolean),
    asks: arr(r.asks).slice(-100).map((x) => {
      const a = obj(x);
      return {
        t: num(a.t),
        kind: a.kind === "argument" ? ("argument" as const) : ("question" as const),
        question: clip(a.question, 600),
        answer: clip(a.answer, 1200),
        points: arr(a.points).slice(0, 4).map((p) => clip(p, 300)),
        date: clip(a.date, 60) || undefined,
        sources: arr(a.sources).slice(0, 4).map((y) => {
          const s = obj(y);
          return { title: clip(s.title, 200), url: /^https?:\/\//.test(String(s.url)) ? clip(s.url, 500) : "" };
        }),
      };
    }),
  };
  const sc = obj(r.scorecard);
  if (typeof sc.grade === "string" && sc.grade) {
    const list = (v: unknown) => arr(v).slice(0, 3).map((x) => clip(x, 300)).filter(Boolean);
    d.scorecard = { grade: clip(sc.grade, 3), verdict: clip(sc.verdict, 300), worked: list(sc.worked), missed: list(sc.missed), next_time: list(sc.next_time) };
  }
  if (!d.lines.length && !d.comebacks.length && !d.facts.length && !d.prep && !d.asks?.length) return null;
  return d;
}

/** Saves a session and removes the oldest ones beyond what the plan keeps. */
export async function storeDebate(uid: string, d: Debate, keep: number) {
  const r = redis();
  // Ignore a snapshot older than the saved one (saves can arrive out of order).
  const saved = await r.hget<DebateSummary>(metaKey(uid), d.id);
  if (saved && saved.endedAt > d.endedAt) return;
  await r
    .pipeline()
    .set(bodyKey(uid, d.id), d)
    .hset(metaKey(uid), { [d.id]: summarize(d) })
    .zadd(listKey(uid), { score: d.startedAt, member: d.id })
    .exec();
  const total = await r.zcard(listKey(uid));
  if (total > keep) {
    const old = await r.zrange<string[]>(listKey(uid), 0, total - keep - 1);
    if (old.length) await removeDebates(uid, old);
  }
}

async function removeDebates(uid: string, ids: string[]) {
  await redis()
    .pipeline()
    .del(...ids.map((id) => bodyKey(uid, id)))
    .hdel(metaKey(uid), ...ids)
    .zrem(listKey(uid), ...ids)
    .exec();
}

export const deleteDebateFor = (uid: string, id: string) => removeDebates(uid, [id]);

export async function getDebateFor(uid: string, id: string): Promise<Debate | null> {
  if (!ID.test(id)) return null;
  return (await redis().get<Debate>(bodyKey(uid, id))) ?? null;
}

/** Newest first. */
export async function listDebatesFor(uid: string): Promise<DebateSummary[]> {
  const all = (await redis().hgetall<Record<string, DebateSummary>>(metaKey(uid))) ?? {};
  return Object.values(all).sort((a, b) => b.startedAt - a.startedAt);
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Everything searchable in one session, in lower case. */
function haystack(d: Debate) {
  const dt = new Date(d.startedAt);
  const m = MONTHS[dt.getUTCMonth()];
  return [
    d.topic,
    d.side,
    d.kind ?? "live",
    `${m} ${m.slice(0, 3)} ${dt.getUTCDate()} ${dt.getUTCFullYear()} ${dt.toISOString().slice(0, 10)}`,
    ...d.lines.map((l) => l.text),
    ...d.comebacks.flatMap((b) => [b.claim ?? "", ...b.items.map((c) => c.text)]),
    ...d.facts.flatMap((f) => [f.claim, f.verdict, f.key ?? "", f.why]),
    d.notes ?? "",
    d.prep ?? "",
    ...(d.pins ?? []),
    ...(d.asks ?? []).flatMap((a) => [a.question, a.answer, ...a.points]),
  ]
    .join("\n")
    .replace(/\*\*/g, "")
    .toLowerCase();
}

/** The words around the first match, preferring the transcript. */
function snippet(d: Debate, word: string) {
  const texts = [...d.lines.map((l) => l.text), ...(d.asks ?? []).flatMap((a) => [a.question, a.answer]), ...d.facts.map((f) => f.claim), d.prep ?? "", ...d.comebacks.flatMap((b) => b.items.map((c) => c.text))];
  for (const t of texts) {
    const clean = t.replace(/[#*]+/g, "").replace(/\n\s*[-•]\s*/g, " ");
    const i = clean.toLowerCase().indexOf(word);
    if (i < 0) continue;
    const from = Math.max(0, i - 60);
    const to = Math.min(clean.length, i + word.length + 80);
    return (from > 0 ? "…" : "") + clean.slice(from, to).replace(/\s+/g, " ") + (to < clean.length ? "…" : "");
  }
  return undefined;
}

/**
 * Sessions that contain every word of the search (topic, transcript, comebacks, fact checks,
 * prep, date such as "march" or "2026-03-05"). Newest first, at most `limit` results.
 */
export async function searchDebatesFor(uid: string, q: string, limit = 40): Promise<DebateSummary[]> {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return listDebatesFor(uid);
  const r = redis();
  const ids = await r.zrange<string[]>(listKey(uid), 0, -1, { rev: true });
  const out: DebateSummary[] = [];
  for (let i = 0; i < ids.length && out.length < limit; i += 25) {
    const chunk = ids.slice(i, i + 25);
    const bodies = await r.mget<(Debate | null)[]>(...chunk.map((id) => bodyKey(uid, id)));
    for (const d of bodies) {
      if (!d || out.length >= limit) continue;
      const hay = haystack(d);
      if (words.every((w) => hay.includes(w))) out.push({ ...summarize(d), snippet: snippet(d, words[0]) ?? snippet(d, words.at(-1)!) });
    }
  }
  return out;
}
