import { NextResponse } from "next/server";
import { requireAdmin, userAction, type UserAction } from "@/lib/admin";
import { answerCancel, cancelSubscription, deleteAccount, undoCancel } from "@/lib/accounts";
import { PLANS } from "@/lib/plans";

/**
 * One control-panel action on one user: gift a plan, reset usage, turn the account off or on,
 * cancel or un-cancel their paid plan, delete the account, or answer "they cancelled, now what?".
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const no = await requireAdmin(req);
  if (no) return no;
  const { id } = await ctx.params;
  const b = await req.json().catch(() => ({}));
  if (!/^user_[A-Za-z0-9]+$/.test(id)) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  try {
    switch (b.action) {
      case "cancel":
        if (b.when !== "end" && b.when !== "now") break;
        await cancelSubscription(id, b.when);
        return NextResponse.json({ ok: true });
      case "undoCancel":
        await undoCancel(id);
        return NextResponse.json({ ok: true });
      case "delete":
        if (b.confirm !== true || typeof b.keepHistory !== "boolean") break;
        await deleteAccount(id, b.keepHistory);
        return NextResponse.json({ ok: true });
      case "keepAfterCancel":
        await answerCancel(id, "keep");
        return NextResponse.json({ ok: true });
      case "askLater":
        await answerCancel(id, "later");
        return NextResponse.json({ ok: true });
    }
    let a: UserAction | null = null;
    if (b.action === "gift" && (b.plan === null || b.plan in PLANS)) a = { action: "gift", plan: b.plan };
    else if (["resetUsage", "disable", "enable"].includes(b.action)) a = { action: b.action };
    if (!a) return NextResponse.json({ error: "Bad request." }, { status: 400 });
    await userAction(id, a);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't do that. " + ((err as Error).message || "") }, { status: 502 });
  }
}
