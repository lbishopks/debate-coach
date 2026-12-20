import { NextResponse } from "next/server";
import { logAction } from "@/lib/admin";
import { checkUnsubToken } from "@/lib/mail";
import { setMarketing } from "@/lib/profile";

export const dynamic = "force-dynamic";

/** Turns offer emails off. Called by the /unsubscribe page and by mail apps' one-click unsubscribe. */
export async function POST(req: Request) {
  const u = new URL(req.url);
  const uid = u.searchParams.get("u") || "";
  const s = u.searchParams.get("s") || "";
  if (!checkUnsubToken(uid, s)) return NextResponse.json({ error: "This unsubscribe link isn't valid. Email us and we'll take you off the list." }, { status: 400 });
  try {
    const found = await setMarketing(uid, false);
    if (found) await logAction(`A user unsubscribed from offer emails (${uid})`).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
