import { currentUser } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { claimGift } from "@/lib/admin";
import { whoIs } from "@/lib/guard";

/** After someone signs up from an invite: gives them the plan the owner gifted, if any. */
export async function POST() {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  try {
    const u = await currentUser();
    const emails = (u?.emailAddresses ?? []).filter((e) => e.verification?.status === "verified").map((e) => e.emailAddress);
    for (const email of emails) {
      const plan = await claimGift(who.uid, email);
      if (plan) return NextResponse.json({ gifted: plan });
    }
    return NextResponse.json({ gifted: null });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ gifted: null });
  }
}
