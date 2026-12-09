import { NextResponse } from "next/server";
import { requireAdmin, userAction, type UserAction } from "@/lib/admin";
import { PLANS } from "@/lib/plans";

/** One control-panel action on one user: gift a plan, reset usage, turn the account off or on. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const no = await requireAdmin(req);
  if (no) return no;
  const { id } = await ctx.params;
  const b = await req.json().catch(() => ({}));
  let a: UserAction | null = null;
  if (b.action === "gift" && (b.plan === null || b.plan in PLANS)) a = { action: "gift", plan: b.plan };
  else if (["resetUsage", "disable", "enable"].includes(b.action)) a = { action: b.action };
  if (!a || !/^user_[A-Za-z0-9]+$/.test(id)) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  try {
    await userAction(id, a);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't do that. " + ((err as Error).message || "") }, { status: 502 });
  }
}
