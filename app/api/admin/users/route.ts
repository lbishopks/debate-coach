import { NextResponse } from "next/server";
import { listUsers, requireAdmin } from "@/lib/admin";

export const dynamic = "force-dynamic";

/** Users list for the control panel. ?q= searches email/name, ?page= pages by 50. */
export async function GET(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  const u = new URL(req.url);
  try {
    return NextResponse.json(await listUsers({ q: u.searchParams.get("q")?.slice(0, 100) || "", page: Number(u.searchParams.get("page")) || 0 }));
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't load users. " + ((err as Error).message || "") }, { status: 502 });
  }
}
