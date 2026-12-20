import { randomBytes } from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { COOKIE_DAYS, LAST_COOKIE, SRC_COOKIE, cookieOf, countVisit, readTouch, touchFrom, writeTouch } from "@/lib/traffic";
import { VID_COOKIE, cleanId, deviceOf, geoOf, ipOf, isBot, linkVisitor, logPage, logVisit } from "@/lib/visitors";

export const dynamic = "force-dynamic";

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);
const newId = () => randomBytes(12).toString("base64url");

async function signedIn(): Promise<string | null> {
  try {
    return (await auth()).userId ?? null;
  } catch {
    return null;
  }
}

/**
 * Sent by TrackVisit: once when a browser session starts (counts the visit, remembers where this
 * visitor first came from, and logs IP, location, device and first page), then { kind: "page" }
 * for each page they move to.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const ua = req.headers.get("user-agent") ?? "";
  const res = NextResponse.json({ ok: true });
  if (isBot(ua)) return res;
  const page = (str(body.page, 200) || "/").split("?")[0].slice(0, 80);

  if (body.kind === "page") {
    const sid = cleanId(body.sid);
    if (sid) {
      try {
        await logPage(sid, page, ipOf(req));
      } catch (err) {
        console.error("track page failed", err);
      }
    }
    return res;
  }

  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
  const touch = touchFrom(
    { src: str(body.src, 80), utm: str(body.utm, 80), campaign: str(body.campaign, 80), referrer: str(body.referrer, 500), page },
    host.split(":")[0].toLowerCase()
  );
  const first = readTouch(cookieOf(req, SRC_COOKIE));
  const opts = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: COOKIE_DAYS * 86_400 };
  let vid = cleanId(cookieOf(req, VID_COOKIE));
  const isNew = !vid && !first;
  if (!vid) {
    vid = newId();
    res.cookies.set(VID_COOKIE, vid, { ...opts, maxAge: 365 * 86_400 });
  }
  if (touch && !first) res.cookies.set(SRC_COOKIE, writeTouch(touch), opts);
  if (touch && touch.s !== "direct") res.cookies.set(LAST_COOKIE, writeTouch(touch), opts);
  try {
    const ip = ipOf(req);
    // touch is null when they came from another page of our own site (e.g. back from checkout):
    // that's logged as a visit but not counted again under a source.
    const ok = touch ? await countVisit(touch.s, !first, ip) : true;
    if (ok) {
      const uid = await signedIn();
      await logVisit(
        {
          id: cleanId(body.sid) ?? newId(),
          vid,
          t: Date.now(),
          ip,
          ...geoOf(req),
          ...deviceOf(ua),
          source: touch?.s ?? "",
          page,
          uid: uid ?? undefined,
          isNew,
        },
        touch
      );
    }
  } catch (err) {
    console.error("track failed", err); // never break the page over a counter
  }
  return res;
}

/** Links this browser's visits to the signed-in account (called once after sign-in). */
export async function PUT(req: Request) {
  const vid = cleanId(cookieOf(req, VID_COOKIE));
  const uid = await signedIn();
  if (vid && uid) {
    try {
      await linkVisitor(vid, uid);
    } catch (err) {
      console.error("link visitor failed", err);
    }
  }
  return NextResponse.json({ ok: true });
}
