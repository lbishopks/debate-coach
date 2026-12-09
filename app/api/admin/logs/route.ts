import { clerkClient } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { LOG_DAYS, loggedUsers, readLogs } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** Emails for a set of user ids (Clerk), so logs show who said what. */
async function emails(ids: string[]): Promise<Record<string, string> | null> {
  const out: Record<string, string> = {};
  const uniq = [...new Set(ids)].filter(Boolean);
  if (!uniq.length) return out;
  try {
    const clerk = await clerkClient();
    for (let i = 0; i < uniq.length; i += 100) {
      const res = await clerk.users.getUserList({ userId: uniq.slice(i, i + 100), limit: 100 });
      for (const u of res.data) out[u.id] = u.primaryEmailAddress?.emailAddress ?? u.emailAddresses[0]?.emailAddress ?? "(no email)";
    }
  } catch (err) {
    console.error(err);
    return null; // couldn't ask Clerk: show user ids instead
  }
  return out;
}

/**
 * Debate logs for the control panel.
 * ?users=1 lists who has logs; otherwise newest entries, for ?uid= or everyone, paging back with ?before=.
 */
export async function GET(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  const u = new URL(req.url);
  try {
    if (u.searchParams.get("users")) {
      const users = await loggedUsers(200);
      const em = await emails(users.map((x) => x.uid));
      return NextResponse.json({ days: LOG_DAYS, users: users.map((x) => ({ ...x, email: em ? (em[x.uid] ?? `(deleted user) ${x.uid}`) : x.uid })) });
    }
    const uid = u.searchParams.get("uid")?.slice(0, 100) || undefined;
    const before = Number(u.searchParams.get("before")) || undefined;
    const { entries, more } = await readLogs({ uid, before, limit: 50 });
    return NextResponse.json({ days: LOG_DAYS, entries, more, emails: (await emails(entries.map((e) => e.uid))) ?? {} });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't load debate logs. " + ((err as Error).message || "") }, { status: 502 });
  }
}
