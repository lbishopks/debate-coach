import { NextResponse } from "next/server";
import { checkAccess } from "@/lib/server";

// Hands the browser a short-lived Deepgram token (the real key never leaves the server).
// If DEEPGRAM_API_KEY isn't set, the app falls back to the browser's built-in listening.
export async function POST(req: Request) {
  const denied = checkAccess(req);
  if (denied) return denied;
  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) return NextResponse.json({ available: false });
  try {
    const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl_seconds: 60 }),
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
