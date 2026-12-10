// Debate log for the owner: what each user sent to the AI and what the AI answered.
// Kept on the server in Redis, separate from the user's own history (users can't delete it),
// for LOG_RETENTION_DAYS (default 90). Shown only in the control panel (/admin, "Debate logs").
// The Privacy Policy tells users about this.
import { redis } from "@/lib/store";

export const LOG_DAYS = Number(process.env.LOG_RETENTION_DAYS) || 90;
const KEEP_MS = LOG_DAYS * 86_400_000;
const MAX = 8000; // characters kept per input or output

export type LogKind = "comebacks" | "ask" | "factcheck" | "prep" | "playbook" | "scorecard" | "checksource" | "adjust" | "proof";
export type LogEntry = { id: string; uid: string; t: number; kind: LogKind; input: string; output: string };

const entryKey = (uid: string, id: string) => `al:e:${uid}:${id}`;
const userIndex = (uid: string) => `al:u:${uid}`;
const ALL = "al:all"; // every entry, as "uid|id"
const USERS = "al:users"; // uid -> time of their latest entry

const text = (v: unknown) => {
  const s = typeof v === "string" ? v : JSON.stringify(v ?? "", null, 1);
  return s.length > MAX ? `${s.slice(0, MAX)}… (cut)` : s;
};

/** Saves one AI request and answer. Never throws: logging must not break the app. */
export async function logAi(uid: string, kind: LogKind, input: unknown, output: unknown) {
  try {
    const t = Date.now();
    const id = `${t.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const entry: LogEntry = { id, uid, t, kind, input: text(input), output: text(output) };
    const r = redis();
    const p = r.pipeline();
    p.set(entryKey(uid, id), JSON.stringify(entry), { ex: Math.ceil(KEEP_MS / 1000) });
    p.zadd(userIndex(uid), { score: t, member: id });
    p.zadd(ALL, { score: t, member: `${uid}|${id}` });
    p.zadd(USERS, { score: t, member: uid });
    // Drop index entries whose logs have expired.
    p.zremrangebyscore(userIndex(uid), 0, t - KEEP_MS);
    p.zremrangebyscore(ALL, 0, t - KEEP_MS);
    p.zremrangebyscore(USERS, 0, t - KEEP_MS);
    await p.exec();
  } catch (err) {
    console.error("debate log failed", err);
  }
}

const parse = (x: unknown): LogEntry | null => {
  if (!x) return null;
  try {
    return typeof x === "string" ? JSON.parse(x) : (x as LogEntry);
  } catch {
    return null;
  }
};

async function load(refs: { uid: string; id: string }[]): Promise<LogEntry[]> {
  if (!refs.length) return [];
  const rows = await redis().mget<unknown[]>(...refs.map((x) => entryKey(x.uid, x.id)));
  return rows.map(parse).filter((x): x is LogEntry => Boolean(x));
}

/** Newest entries, for one user or for everyone. `before` pages back in time. */
export async function readLogs(opts: { uid?: string; before?: number; limit?: number }): Promise<{ entries: LogEntry[]; more: boolean }> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const max: `(${number}` | "+inf" = opts.before ? `(${opts.before}` : "+inf";
  const key = opts.uid ? userIndex(opts.uid) : ALL;
  const members = await redis().zrange<string[]>(key, max, "-inf", { byScore: true, rev: true, offset: 0, count: limit + 1 });
  const refs = members.slice(0, limit).map((m) => (opts.uid ? { uid: opts.uid, id: m } : { uid: m.split("|")[0], id: m.split("|")[1] }));
  return { entries: await load(refs), more: members.length > limit };
}

/** Users who have logs, most recently active first. */
export async function loggedUsers(limit = 100): Promise<{ uid: string; last: number; count: number }[]> {
  const r = redis();
  const rows = await r.zrange<(string | number)[]>(USERS, 0, limit - 1, { rev: true, withScores: true });
  const out: { uid: string; last: number; count: number }[] = [];
  for (let i = 0; i < rows.length; i += 2) out.push({ uid: String(rows[i]), last: Number(rows[i + 1]), count: 0 });
  if (out.length) {
    const p = r.pipeline();
    for (const u of out) p.zcard(userIndex(u.uid));
    const counts = await p.exec<number[]>();
    out.forEach((u, i) => (u.count = Number(counts[i] ?? 0)));
  }
  return out;
}
