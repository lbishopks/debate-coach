import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { TERMS_VERSION, acceptedTerms, recordAcceptance } from "@/lib/legal";
import { setupError } from "@/lib/guard";

export const dynamic = "force-dynamic";

/** Has the signed-in user accepted the current Terms of Service and Privacy Policy? */
export async function GET() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Please log in first.", needLogin: true }, { status: 401 });
  try {
    return NextResponse.json({ accepted: await acceptedTerms(userId), version: TERMS_VERSION });
  } catch (err) {
    return setupError(err);
  }
}

/** Records that the user ticked "I agree". */
export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Please log in first.", needLogin: true }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  if (body.agree !== true || (body.version && body.version !== TERMS_VERSION)) {
    return NextResponse.json({ error: "Please tick the box to agree." }, { status: 400 });
  }
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    await recordAcceptance(userId, ip, req.headers.get("user-agent") ?? "");
    return NextResponse.json({ accepted: true });
  } catch (err) {
    return setupError(err);
  }
}
