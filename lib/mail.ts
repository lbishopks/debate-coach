// Offer emails to people without a plan, sent through Resend (resend.com). Needs in Vercel:
//   RESEND_API_KEY    the API key from Resend (thedebate.app must be verified there as a sending domain)
//   BUSINESS_ADDRESS  the company's postal address, printed at the bottom of every offer email (US law, CAN-SPAM)
//   MAIL_FROM         optional, default "Debate Coach <offers@thedebate.app>"
// Every email has an unsubscribe link and a one-click unsubscribe header; unsubscribing turns off profile.marketing.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { LEGAL } from "@/lib/legal";
import { PLANS, type PlanId } from "@/lib/plans";
import { redis } from "@/lib/store";

export const mailFrom = () => process.env.MAIL_FROM || "Debate Coach <offers@thedebate.app>";
export const businessAddress = () => (process.env.BUSINESS_ADDRESS || "").trim();

/** What's still missing before offer emails can go out. */
export function mailMissing(): string[] {
  const m: string[] = [];
  if (!process.env.RESEND_API_KEY) m.push("RESEND_API_KEY");
  if (!businessAddress()) m.push("BUSINESS_ADDRESS");
  return m;
}

// ---------- unsubscribe links ----------

const secret = () => process.env.EMAIL_SECRET || process.env.CLERK_SECRET_KEY || "";

export function unsubToken(uid: string): string {
  return createHmac("sha256", secret()).update(`unsub:${uid}`).digest("base64url").slice(0, 24);
}
export function checkUnsubToken(uid: string, token: string): boolean {
  if (!secret() || !/^user_[A-Za-z0-9]+$/.test(uid)) return false;
  const a = Buffer.from(unsubToken(uid));
  const b = Buffer.from(token || "");
  return a.length === b.length && timingSafeEqual(a, b);
}
export const unsubUrl = (origin: string, uid: string) => `${origin}/unsubscribe?u=${encodeURIComponent(uid)}&s=${unsubToken(uid)}`;

// ---------- building the email ----------

export type Offer = {
  subject: string;
  message: string; // plain text; blank lines make paragraphs; {first} becomes their first name
  button: string;
  plan: PlanId; // the button opens payment for this plan
  code: string; // optional Stripe promotion code to show
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const personal = (s: string, first: string) => s.replace(/\{first\}/gi, first || "there");

export function buildEmail(o: Offer, to: { first: string; uid: string }, origin: string) {
  const link = `${origin}/?welcome=1&plan=${o.plan}`;
  const unsub = unsubUrl(origin, to.uid);
  const subject = personal(o.subject, to.first);
  const paras = personal(o.message, to.first).trim().split(/\n\s*\n/);
  const addr = businessAddress();
  const code = o.code.trim().toUpperCase();
  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#16181d">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<div style="font-size:22px;font-weight:800;margin-bottom:16px">Debate<span style="color:#ff3b5c">Coach</span></div>
<div style="background:#fff;border-radius:14px;padding:24px;font-size:16px;line-height:1.55">
${paras.map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, "<br>")}</p>`).join("\n")}
${code ? `<p style="margin:18px 0;text-align:center;font-size:15px">Use code <b style="font-size:20px;letter-spacing:1px;background:#fff2f4;border:2px dashed #ff3b5c;border-radius:8px;padding:4px 10px">${esc(code)}</b> at checkout</p>` : ""}
<p style="margin:22px 0 6px;text-align:center"><a href="${esc(link)}" style="display:inline-block;background:#ff3b5c;color:#fff;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:12px">${esc(o.button)}</a></p>
<p style="margin:0;text-align:center;font-size:13px;color:#6b7280">${esc(PLANS[o.plan].name)} plan, $${(PLANS[o.plan].priceCents / 100).toFixed(2)}/month. Cancel any time.</p>
</div>
<div style="font-size:12px;color:#6b7280;line-height:1.5;margin-top:16px;text-align:center">
You get this because you have a free Debate Coach account and said yes to offer emails.<br>
<a href="${esc(unsub)}" style="color:#6b7280">Unsubscribe</a> · ${esc(LEGAL.company)} · ${esc(addr)}
</div></div></body></html>`;
  const text = [
    ...paras,
    code ? `Use code ${code} at checkout.` : "",
    `${o.button}: ${link}`,
    `${PLANS[o.plan].name} plan, $${(PLANS[o.plan].priceCents / 100).toFixed(2)}/month. Cancel any time.`,
    "---",
    "You get this because you have a free Debate Coach account and said yes to offer emails.",
    `Unsubscribe: ${unsub}`,
    `${LEGAL.company}, ${addr}`,
  ].filter(Boolean).join("\n\n");
  return {
    from: mailFrom(),
    subject,
    html,
    text,
    reply_to: LEGAL.email,
    headers: {
      // Mail apps' one-click unsubscribe POSTs straight to the API; the link in the email opens a page with a button.
      "List-Unsubscribe": `<${unsub.replace("/unsubscribe?", "/api/unsubscribe?")}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

// ---------- sending ----------

type Built = ReturnType<typeof buildEmail> & { to: string[] };

async function resendBatch(emails: Built[], idem: string): Promise<{ ok: number; error?: string }> {
  const r = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json", "idempotency-key": idem },
    body: JSON.stringify(emails),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: 0, error: d?.message || `Resend said ${r.status}` };
  return { ok: Array.isArray(d?.data) ? d.data.length : emails.length };
}

export type Recipient = { uid: string; email: string; first: string };

/** Sends one offer to everyone in `to`, 100 per call. Returns how many went out. */
export async function sendOffer(o: Offer, to: Recipient[], origin: string, campaign = randomUUID()) {
  let sent = 0;
  const errors: string[] = [];
  for (let i = 0; i < to.length; i += 100) {
    const chunk = to.slice(i, i + 100).map((p) => ({ ...buildEmail(o, p, origin), to: [p.email] }));
    const res = await resendBatch(chunk, `${campaign}-${i}`);
    sent += res.ok;
    if (res.error) errors.push(res.error);
    if (i + 100 < to.length) await new Promise((r) => setTimeout(r, 600)); // Resend allows about 2 calls a second
  }
  return { sent, failed: to.length - sent, errors: [...new Set(errors)], campaign };
}

// ---------- history of sends ----------

const CAMPAIGNS = "mail:campaigns";
export type Campaign = { id: string; t: number; subject: string; plan: PlanId; code: string; sent: number; failed: number };

export async function recordCampaign(c: Campaign) {
  const r = redis();
  await r.lpush(CAMPAIGNS, JSON.stringify(c));
  await r.ltrim(CAMPAIGNS, 0, 49);
}
export async function recentCampaigns(): Promise<Campaign[]> {
  const rows = await redis().lrange<unknown>(CAMPAIGNS, 0, 19);
  return rows.flatMap((x) => {
    try {
      return [typeof x === "string" ? JSON.parse(x) : (x as Campaign)];
    } catch {
      return [];
    }
  });
}
