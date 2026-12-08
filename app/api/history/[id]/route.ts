import { NextResponse } from "next/server";
import { setupError, whoIs } from "@/lib/guard";
import { deleteDebateFor, getDebateFor } from "@/lib/debates";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  try {
    const d = await getDebateFor(who.uid, (await params).id);
    if (!d) return NextResponse.json({ error: "Not found. It may have been deleted." }, { status: 404 });
    return NextResponse.json(d);
  } catch (err) {
    return setupError(err);
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  try {
    await deleteDebateFor(who.uid, (await params).id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return setupError(err);
  }
}
