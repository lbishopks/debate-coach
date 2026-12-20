import { NextResponse } from "next/server";
import { logAction, requireAdmin, trafficReport } from "@/lib/admin";
import { removeLink, saveLink } from "@/lib/traffic";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const RANGES = [1, 7, 30, 90, 365];

function origin(req: Request) {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || new URL(req.url).host;
  const proto = req.headers.get("x-forwarded-proto") || new URL(req.url).protocol.replace(":", "");
  return `${proto}://${host.replace(/^www\./, "")}`;
}

/** Visits, sign-ups and paying users per source, for the owner's Traffic tab. */
export async function GET(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  const want = Number(new URL(req.url).searchParams.get("days"));
  const days = RANGES.includes(want) ? want : 30;
  try {
    return NextResponse.json({ ...(await trafficReport(days)), origin: origin(req) });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't load traffic. " + ((err as Error).message || "") }, { status: 502 });
  }
}

/** Make, rename or remove a tracked link. */
export async function POST(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  const b = await req.json().catch(() => ({}));
  try {
    if (b.action === "remove" && typeof b.slug === "string") {
      await removeLink(b.slug);
      await logAction(`Removed tracked link "${b.slug}" from the list`);
      return NextResponse.json({ ok: true });
    }
    if (b.action === "save" && typeof b.label === "string") {
      const link = await saveLink(b.label, typeof b.slug === "string" ? b.slug : undefined, typeof b.note === "string" ? b.note : undefined);
      await logAction(`Saved tracked link "${link.label}" (/go/${link.slug})`);
      return NextResponse.json({ ok: true, link });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message || "Couldn't save." }, { status: 400 });
  }
}
