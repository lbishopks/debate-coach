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

/** Returns an error response if the access code is wrong, otherwise null. */
export function checkAccess(req: Request): NextResponse | null {
  const code = process.env.APP_ACCESS_CODE;
  if (!code) return null;
  if (req.headers.get("x-access-code") === code) return null;
  return NextResponse.json({ error: "Wrong or missing access code." }, { status: 401 });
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
