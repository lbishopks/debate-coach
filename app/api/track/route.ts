import { NextResponse } from "next/server";
import { COOKIE_DAYS, LAST_COOKIE, SRC_COOKIE, cookieOf, countVisit, readTouch, touchFrom, writeTouch } from "@/lib/traffic";

export const dynamic = "force-dynamic";

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);

/** Counts a visit and remembers where this visitor first came from (sent once per browser session by TrackVisit). */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
  const touch = touchFrom(
    { src: str(body.src, 80), utm: str(body.utm, 80), campaign: str(body.campaign, 80), referrer: str(body.referrer, 500), page: str(body.page, 200) },
    host.split(":")[0].toLowerCase()
  );
  const res = NextResponse.json({ ok: true });
  if (!touch) return res; // moved around inside our own site
  const first = readTouch(cookieOf(req, SRC_COOKIE));
  const opts = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: COOKIE_DAYS * 86_400 };
  if (!first) res.cookies.set(SRC_COOKIE, writeTouch(touch), opts);
  if (touch.s !== "direct") res.cookies.set(LAST_COOKIE, writeTouch(touch), opts);
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    await countVisit(touch.s, !first, ip);
  } catch (err) {
    console.error("track failed", err); // never break the page over a counter
  }
  return res;
}
