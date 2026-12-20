import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { cancelsToDecide } from "@/lib/accounts";

export const dynamic = "force-dynamic";

/** People who cancelled their plan and that the owner hasn't decided about (keep or delete). */
export async function GET(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  try {
    return NextResponse.json({ cancels: await cancelsToDecide() });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't check for cancellations. " + ((err as Error).message || "") }, { status: 502 });
  }
}
