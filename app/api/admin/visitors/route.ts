import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { getProfiles } from "@/lib/profile";
import { getLinks, sourceName } from "@/lib/traffic";
import { recentVisits, visitsOfUser, type VisitRow } from "@/lib/visitors";

export const dynamic = "force-dynamic";

/** Visit log for the owner: newest visits (?before=<ms> for older ones), or one user's visits (?uid=). */
export async function GET(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  const q = new URL(req.url).searchParams;
  try {
    const uid = q.get("uid");
    let rows: VisitRow[];
    let more = false;
    if (uid) rows = await visitsOfUser(uid);
    else {
      const before = Number(q.get("before")) || undefined;
      ({ visits: rows, more } = await recentVisits({ before, limit: 50 }));
    }
    const uids = [...new Set(rows.map((v) => v.uid).filter(Boolean) as string[])];
    const [profiles, links] = await Promise.all([getProfiles(uids), getLinks()]);
    const who = new Map(uids.map((u, i) => [u, profiles[i] ? `${profiles[i]!.firstName} ${profiles[i]!.lastName}`.trim() || profiles[i]!.email : "Signed-up user"]));
    const visits = rows.map((v) => ({
      ...v,
      sourceName: v.source ? sourceName(v.source, links) : "From inside the site",
      account: v.uid ? who.get(v.uid) : undefined,
    }));
    return NextResponse.json({ visits, more });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't load visits. " + ((err as Error).message || "") }, { status: 502 });
  }
}
