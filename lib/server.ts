import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";

export const LIVE_MODEL = "claude-haiku-5-5"; // fast + cheap, for live comebacks
export const SMART_MODEL = "claude-sonnet-5-5"; // fact checks and prep

export const isDemo = () => !process.env.ANTHROPIC_API_KEY;

let client: Anthropic | null = null;
export function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

// Dollars per million tokens (Anthropic price list, checked Dec 2026).
const PRICES: Record<string, { in: number; out: number }> = {
  [LIVE_MODEL]: { in: 0.1, out: 0.5 },
  [SMART_MODEL]: { in: 2, out: 10 },
  "claude-sonnet-5": { in: 2, out: 10 }, // possible fallback model
  "claude-opus-5-5": { in: 4, out: 20 },
};
const WEB_SEARCH = 0.01; // dollars per search

type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
};

/** What one API response cost us, in dollars. Unknown models are priced like the smart model. */
export function costOf(model: string, u: Usage | null | undefined): number {
  if (!u) return 0;
  const p = PRICES[model] ?? PRICES[SMART_MODEL];
  const input =
    u.input_tokens + 1.25 * (u.cache_creation_input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0);
  return (input * p.in + u.output_tokens * p.out) / 1e6 + (u.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH;
}

export function errorResponse(err: unknown) {
  console.error(err);
  if (err instanceof Anthropic.AuthenticationError) {
    return NextResponse.json({ error: "The AI key on the server is not valid." }, { status: 500 });
  }
  if (err instanceof Anthropic.RateLimitError) {
    return NextResponse.json({ error: "Too many requests right now. Try again in a few seconds." }, { status: 429 });
  }
  if (err instanceof Anthropic.APIError) {
    return NextResponse.json({ error: `AI service error (${err.status}).` }, { status: 502 });
  }
  return NextResponse.json({ error: "Something went wrong." }, { status: 500 });
}

export function clip(s: unknown, max: number): string {
  return typeof s === "string" ? s.slice(-max).trim() : "";
}
