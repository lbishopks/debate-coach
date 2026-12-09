import { NextResponse } from "next/server";
import { overview, requireAdmin } from "@/lib/admin";

export const dynamic = "force-dynamic";

/** Control panel numbers: users, plans, income, AI cost. */
export async function GET(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  try {
    return NextResponse.json(await overview());
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't load the overview. " + ((err as Error).message || "") }, { status: 502 });
  }
}
