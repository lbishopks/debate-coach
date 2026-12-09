import { NextResponse } from "next/server";
import { clerkErrorText, inviteUser, pendingInvites, requireAdmin, revokeInvite, type InviteMode } from "@/lib/admin";
import { PLANS, type PlanId } from "@/lib/plans";

export const dynamic = "force-dynamic";

/** Invites not used yet. */
export async function GET(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  try {
    return NextResponse.json({ invites: await pendingInvites() });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't load invites." }, { status: 502 });
  }
}

/** { email, plan, mode: "pay" | "gift" | "free" } sends an invite. { revoke: id } cancels one. */
export async function POST(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  const b = await req.json().catch(() => ({}));
  try {
    if (typeof b.revoke === "string") {
      if (!/^inv_[A-Za-z0-9]+$/.test(b.revoke)) return NextResponse.json({ error: "Bad request." }, { status: 400 });
      await revokeInvite(b.revoke);
      return NextResponse.json({ ok: true });
    }
    const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
      return NextResponse.json({ error: "Type a real email address." }, { status: 400 });
    }
    const mode: InviteMode = b.mode === "pay" || b.mode === "gift" ? b.mode : "free";
    const plan: PlanId = typeof b.plan === "string" && b.plan in PLANS ? b.plan : "free";
    if (mode !== "free" && plan === "free") return NextResponse.json({ error: "Pick Mid or Premium." }, { status: 400 });
    await inviteUser({ email, plan, mode, origin: new URL(req.url).origin });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: clerkErrorText(err) }, { status: 400 });
  }
}
