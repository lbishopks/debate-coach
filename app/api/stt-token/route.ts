import { NextResponse } from "next/server";
import { allow } from "@/lib/guard";
import { rateLimit } from "@/lib/store";

// Hands the browser a short-lived Deepgram token (the real key never leaves the server).
// If DEEPGRAM_API_KEY isn't set, the app falls back to the browser's built-in listening.
export async function POST() {
  // Asking for a listening token means this browser listens through Deepgram.
  const who = await allow("live", { deepgram: Boolean(process.env.DEEPGRAM_API_KEY) });
  if (who instanceof NextResponse) return who;
  // A token is only needed to (re)connect. The live screen keeps one ready (refreshed every few
  // minutes) so the mic starts instantly on a tap, and hold-to-listen connects often.
  if (!(await rateLimit(`stt:${who.uid}`, 60, 3600))) {
    return NextResponse.json({ available: false, error: "Too many reconnects. Wait a minute." }, { status: 429 });
  }
  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) return NextResponse.json({ available: false });
  try {
    const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl_seconds: 300 }), // only needs to be valid when the connection opens
    });
    if (!res.ok) {
      console.error("Deepgram grant failed", res.status, await res.text().catch(() => ""));
      return NextResponse.json({ available: false, error: "Deepgram key not accepted." });
    }
    const data = (await res.json()) as { access_token: string };
    return NextResponse.json({ available: true, token: data.access_token });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ available: false, error: "Couldn't reach Deepgram." });
  }
}

// Lets the page know which listening mode is available, without creating a token.
export async function GET() {
  return NextResponse.json({ available: Boolean(process.env.DEEPGRAM_API_KEY) });
}
