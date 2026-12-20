import { auth, clerkClient } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { TERMS_VERSION, recordAcceptance } from "@/lib/legal";
import { ProfileInput, getProfile, saveProfile, signupComplete } from "@/lib/profile";
import { setupError } from "@/lib/guard";
import { LAST_COOKIE, SRC_COOKIE, cookieOf, readTouch } from "@/lib/traffic";

export const dynamic = "force-dynamic";

async function accountEmail(uid: string) {
  const u = await (await clerkClient()).users.getUser(uid);
  return {
    email: u.primaryEmailAddress?.emailAddress ?? u.emailAddresses[0]?.emailAddress ?? "",
    firstName: u.firstName ?? "",
    lastName: u.lastName ?? "",
  };
}

/** Has the signed-in user finished signing up (contact details + current Terms)? Also what to prefill. */
export async function GET() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Please log in first.", needLogin: true }, { status: 401 });
  try {
    const [done, profile, acct] = await Promise.all([signupComplete(userId), getProfile(userId), accountEmail(userId)]);
    return NextResponse.json({
      accepted: done.terms && done.profile,
      terms: done.terms,
      profileDone: done.profile,
      version: TERMS_VERSION,
      email: acct.email,
      profile: profile ?? { firstName: acct.firstName, lastName: acct.lastName },
    });
  } catch (err) {
    return setupError(err);
  }
}

/** Saves contact details, the Terms agreement and the offer-email choice, all from the sign-up form. */
export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Please log in first.", needLogin: true }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  if (body.agree !== true || (body.version && body.version !== TERMS_VERSION)) {
    return NextResponse.json({ error: "Please tick the box to agree to the Terms and Privacy Policy." }, { status: 400 });
  }
  const parsed = ProfileInput.safeParse(body.profile ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return NextResponse.json({ error: first?.message || "Please check your details.", field: first?.path?.[0] }, { status: 400 });
  }
  try {
    const acct = await accountEmail(userId);
    if (!acct.email) return NextResponse.json({ error: "Your account has no email address. Log out and sign up again." }, { status: 400 });
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    await saveProfile(userId, parsed.data, acct.email, {
      first: readTouch(cookieOf(req, SRC_COOKIE)),
      last: readTouch(cookieOf(req, LAST_COOKIE)),
    });
    await recordAcceptance(userId, ip, req.headers.get("user-agent") ?? "");
    // Put the name on the login account too, so the control panel's search finds people by name.
    if (acct.firstName !== parsed.data.firstName || acct.lastName !== parsed.data.lastName) {
      await (await clerkClient()).users
        .updateUser(userId, { firstName: parsed.data.firstName, lastName: parsed.data.lastName })
        .catch((e) => console.error("Clerk name update failed", e));
    }
    return NextResponse.json({ accepted: true });
  } catch (err) {
    return setupError(err);
  }
}
