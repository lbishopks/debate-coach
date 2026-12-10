// Feedback on AI answers (👍 / 👎 / copied), stored in Upstash Redis over its REST API.
// Uses the same settings as the rest of the app (KV_REST_API_URL / KV_REST_API_TOKEN from the Vercel Marketplace).

export const KINDS = ["comeback", "point", "fact", "ask"] as const;
export const VOTES = ["up", "down", "copy"] as const;
export const REASONS = ["Wrong", "Weak", "Too long", "Off topic", "Offensive"] as const;

export type FeedbackEvent = {
  t: number;
  kind: (typeof KINDS)[number];
  vote: (typeof VOTES)[number] | "reason" | "note";
  reason?: string;
  /** What the user typed (vote "note"). */
  note?: string;
  text: string;
  label?: string; // e.g. "Counter", "MISLEADING"
  topic?: string;
  tone?: string;
  style?: string;
  plan?: string; // free / mid / premium
};

const EVENTS = "fb:events";
const COUNTS = "fb:counts";
const KEEP_EVENTS = 5000;

function conf() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}
export const storeReady = () => conf() !== null;

async function pipeline(cmds: (string | number)[][]) {
  const c = conf();
  if (!c) throw new Error("STORE_NOT_SET_UP");
  const res = await fetch(`${c.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Store error ${res.status}`);
  return (await res.json()) as { result?: unknown; error?: string }[];
}

export async function saveFeedback(e: FeedbackEvent) {
  const field = e.vote === "reason" ? `reason:${e.reason}` : `${e.kind}:${e.vote}`; // "note" counts as kind:note
  await pipeline([
    ["LPUSH", EVENTS, JSON.stringify(e)],
    ["LTRIM", EVENTS, 0, KEEP_EVENTS - 1],
    ["HINCRBY", COUNTS, field, 1],
  ]);
}

export async function feedbackSummary() {
  const [counts, events] = await pipeline([
    ["HGETALL", COUNTS],
    ["LRANGE", EVENTS, 0, 299],
  ]);
  const flat = (counts.result as string[] | null) ?? [];
  const totals: Record<string, number> = {};
  for (let i = 0; i + 1 < flat.length; i += 2) totals[flat[i]] = Number(flat[i + 1]);
  const recent = ((events.result as string[] | null) ?? []).flatMap((s) => {
    try {
      return [JSON.parse(s) as FeedbackEvent];
    } catch {
      return [];
    }
  });
  return { totals, recent };
}
