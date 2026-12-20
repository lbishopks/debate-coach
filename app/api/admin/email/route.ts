import { NextResponse } from "next/server";
import { z } from "zod";
import { allContacts, logAction, requireAdmin } from "@/lib/admin";
import { LEGAL } from "@/lib/legal";
import { buildEmail, businessAddress, mailFrom, mailMissing, recentCampaigns, recordCampaign, sendOffer, type Recipient } from "@/lib/mail";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** People with no plan (Free) who said yes to offer emails (and whose account is on). */
async function audience(): Promise<Recipient[]> {
  const rows = await allContacts();
  return rows
    .filter((u) => u.plan === "free" && !u.disabled && u.contact?.marketing && u.email)
    .map((u) => ({ uid: u.id, email: u.email, first: u.contact?.firstName ?? "" }));
}

/** Setup status, how many people without a plan would get an email, and past sends. */
export async function GET(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  try {
    const [people, campaigns] = await Promise.all([audience(), recentCampaigns()]);
    return NextResponse.json({ missing: mailMissing(), from: mailFrom(), address: businessAddress(), audience: people.length, campaigns, ownerEmail: LEGAL.email });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't load. " + ((err as Error).message || "") }, { status: 502 });
  }
}

const Body = z.object({
  subject: z.string().trim().min(1, "Type a subject.").max(150),
  message: z.string().trim().min(1, "Type a message.").max(5000),
  button: z.string().trim().min(1).max(40),
  plan: z.enum(["mid", "premium"]),
  code: z.string().trim().max(40).regex(/^[A-Za-z0-9_-]*$/, "Codes use only letters and numbers.").default(""),
  test: z.email().optional(),
  preview: z.literal(true).optional(),
  sendAll: z.literal(true).optional(),
  expect: z.number().int().optional(),
});

/** { test: "me@x.com" } sends one sample; { sendAll: true, expect: n } sends to every opted-in person without a plan. */
export async function POST(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the form." }, { status: 400 });
  const b = parsed.data;
  const origin = process.env.APP_URL || new URL(req.url).origin;
  const offer = { subject: b.subject, message: b.message, button: b.button, plan: b.plan, code: b.code };
  if (b.preview) {
    const e = buildEmail(offer, { uid: "user_preview", first: "Sam" }, origin);
    return NextResponse.json({ subject: e.subject, html: e.html });
  }
  const missing = mailMissing();
  if (missing.length) return NextResponse.json({ error: `Email isn't set up yet. Add ${missing.join(" and ")} in Vercel, then redeploy.` }, { status: 503 });
  try {
    if (b.test) {
      const r = await sendOffer({ ...offer, subject: `[TEST] ${offer.subject}` }, [{ uid: "user_test", email: b.test, first: "" }], origin);
      if (!r.sent) return NextResponse.json({ error: r.errors[0] || "Resend didn't send it." }, { status: 502 });
      return NextResponse.json({ sent: 1 });
    }
    if (!b.sendAll) return NextResponse.json({ error: "Bad request." }, { status: 400 });
    const people = await audience();
    if (b.expect !== undefined && Math.abs(people.length - b.expect) > 5) {
      return NextResponse.json({ error: `The list changed (now ${people.length} people). Refresh and check again.` }, { status: 409 });
    }
    if (!people.length) return NextResponse.json({ error: "Nobody to send to yet." }, { status: 400 });
    const r = await sendOffer(offer, people, origin);
    await recordCampaign({ id: r.campaign, t: Date.now(), subject: b.subject, plan: b.plan, code: b.code, sent: r.sent, failed: r.failed });
    await logAction(`Emailed an offer to ${r.sent} people without a plan: “${b.subject.slice(0, 80)}”${r.failed ? ` (${r.failed} failed)` : ""}`);
    return NextResponse.json({ sent: r.sent, failed: r.failed, errors: r.errors });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Couldn't send. " + ((err as Error).message || "") }, { status: 502 });
  }
}
