import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { archivedAccounts, eraseArchived, exportArchived } from "@/lib/accounts";

export const dynamic = "force-dynamic";

const UID = /^user_[A-Za-z0-9]+$/;

/** Deleted accounts whose history was kept. ?download=<uid> returns everything kept for one of them. */
export async function GET(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  const uid = new URL(req.url).searchParams.get("download");
  try {
    if (uid) {
      if (!UID.test(uid)) return NextResponse.json({ error: "Bad request." }, { status: 400 });
      return NextResponse.json(await exportArchived(uid));
    }
    return NextResponse.json({ accounts: await archivedAccounts() });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't load deleted accounts. " + ((err as Error).message || "") }, { status: 502 });
  }
}

/** {erase: uid} erases a deleted account's kept history for good. */
export async function POST(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  const b = await req.json().catch(() => ({}));
  if (typeof b.erase !== "string" || !UID.test(b.erase) || b.confirm !== true) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  try {
    await eraseArchived(b.erase);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't erase it. " + ((err as Error).message || "") }, { status: 502 });
  }
}
