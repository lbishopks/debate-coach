// Reuses AI answers instead of paying for the same answer twice.
// Fact checks and prep sheets for the same claim or topic are shared between users for a while;
// live comebacks are reused when the same user sends the exact same transcript again (e.g. during silence).
import { createHash } from "crypto";
import { redis } from "@/lib/store";

export const HOURS = 60 * 60;

/** A short, stable cache key from everything that shapes the answer. */
export function answerKey(kind: string, ...parts: string[]) {
  return `ai:${kind}:${createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 40)}`;
}

/** Lowercase, no punctuation, single spaces: "Most wars were caused by religion!" == "most wars were caused by religion". */
export function normalize(s: string) {
  return s.toLowerCase().replace(/[^\p{L}\p{N}%$.]+/gu, " ").replace(/\s+/g, " ").trim();
}

/** Drops the "Today is ..." line so an answer can be reused for a few days. */
export const withoutDate = (s: string) => s.replace(/Today is [^.\n]*\.?/g, "");

export async function getAnswer<T>(key: string): Promise<T | null> {
  try {
    return (await redis().get<T>(key)) ?? null;
  } catch {
    return null; // cache trouble never blocks the real answer
  }
}

export async function saveAnswer(key: string, value: unknown, ttlSec: number) {
  try {
    await redis().set(key, value, { ex: ttlSec });
  } catch {
    /* ignore */
  }
}
