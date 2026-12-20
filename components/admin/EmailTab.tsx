"use client";

import { useCallback, useEffect, useState } from "react";

type Call = <T>(path: string, body?: object) => Promise<T>;
type Campaign = { id: string; t: number; subject: string; plan: "mid" | "premium"; code: string; sent: number; failed: number };
type Status = { missing: string[]; from: string; address: string; audience: number; campaigns: Campaign[]; ownerEmail: string };

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const START = {
  subject: "{first}, win your next debate with live help",
  message:
    "Hi {first},\n\nThanks for signing up for Debate Coach.\n\nStart your 3-day trial and get live help while you debate: instant comebacks, fact checks with sources, and ready answers for whatever your opponent says next.\n\nStart today and be ready for your next debate.",
  button: "Upgrade now",
  plan: "mid" as "mid" | "premium",
  code: "",
};

/** Owner-only: email an offer to everyone without a plan who said yes to offer emails. */
export default function EmailTab({ call }: { call: Call }) {
  const [st, setSt] = useState<Status | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [f, setF] = useState(START);
  const [testTo, setTestTo] = useState("");
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [confirm, setConfirm] = useState(false);

  const load = useCallback(async () => {
    setLoadErr("");
    try {
      const d = await call<Status>("/api/admin/email");
      setSt(d);
      setTestTo((t) => t || d.ownerEmail);
    } catch (e) {
      setLoadErr((e as Error).message);
    }
  }, [call]);
  useEffect(() => { load(); }, [load]);

  // Live preview of the email, a moment after typing stops.
  useEffect(() => {
    const id = setTimeout(() => {
      if (!f.subject.trim() || !f.message.trim() || !f.button.trim()) return;
      call<{ html: string }>("/api/admin/email", { ...f, preview: true }).then((d) => setPreview(d.html)).catch(() => {});
    }, 500);
    return () => clearTimeout(id);
  }, [f, call]);

  const set = (k: keyof typeof START) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setF({ ...f, [k]: e.target.value });
    setConfirm(false);
  };

  const send = async (body: object, label: string) => {
    setBusy(label);
    setErr("");
    setMsg("");
    try {
      const d = await call<{ sent: number; failed?: number; errors?: string[] }>("/api/admin/email", { ...f, ...body });
      if (label === "test") setMsg(`Test email sent to ${testTo}. Check your inbox (and spam folder).`);
      else {
        setMsg(`Sent to ${d.sent} people.${d.failed ? ` ${d.failed} failed: ${d.errors?.join("; ")}` : ""}`);
        setConfirm(false);
        load();
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const ready = st && st.missing.length === 0;

  return (
    <>
      <div className="adm-bar">
        <span className="hint">Email people who signed up but have no plan an offer to start one. Only people who said yes to offer emails get it.</span>
        <button className="btn small" onClick={load}>↻ Refresh</button>
      </div>
      {loadErr && <p className="error">{loadErr}</p>}

      {st && !ready && (
        <div className="card">
          <h2>Set up email first (one time)</h2>
          <ol className="hint" style={{ paddingLeft: 18, lineHeight: 1.6 }}>
            {st.missing.includes("RESEND_API_KEY") && (
              <li>
                Make a free account at <a href="https://resend.com" target="_blank" rel="noreferrer" style={{ color: "var(--accent2)" }}>resend.com</a>, add the domain
                <b> thedebate.app</b> under Domains and add the DNS records it shows in Vercel (Domains → thedebate.app). Then create an
                API key and add it in Vercel as <b>RESEND_API_KEY</b>. Never paste the key in a chat or screenshot.
              </li>
            )}
            {st.missing.includes("BUSINESS_ADDRESS") && (
              <li>
                Add <b>BUSINESS_ADDRESS</b> in Vercel: your company&apos;s mailing address (a street address or P.O. box). US law
                (CAN-SPAM) says every offer email must show it.
              </li>
            )}
            <li>Tick Production when you add them, then redeploy.</li>
          </ol>
          <p className="hint">You can still write and preview an email below.</p>
        </div>
      )}

      <div className="card stack">
        <div className="adm-bar" style={{ margin: 0 }}>
          <h2 style={{ margin: 0 }}>New offer email</h2>
          {st && <span className="adm-pill free">{st.audience} people without a plan will get it</span>}
        </div>
        <div>
          <label>Subject</label>
          <input value={f.subject} onChange={set("subject")} maxLength={150} />
        </div>
        <div>
          <label>Message (a blank line starts a new paragraph; {"{first}"} becomes their first name)</label>
          <textarea value={f.message} onChange={set("message")} rows={8} maxLength={5000} />
        </div>
        <div className="row">
          <div>
            <label>Button text</label>
            <input value={f.button} onChange={set("button")} maxLength={40} />
          </div>
          <div>
            <label>Button opens payment for</label>
            <div className="adm-actions">
              {(["mid", "premium"] as const).map((p) => (
                <button type="button" key={p} className={`chip${f.plan === p ? " on" : ""}`} onClick={() => { setF({ ...f, plan: p }); setConfirm(false); }}>
                  {p === "mid" ? "Mid $14.99" : "Premium $29"}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div>
          <label>Discount code (optional)</label>
          <input value={f.code} onChange={set("code")} placeholder="e.g. WIN20" maxLength={40} />
          <p className="hint" style={{ margin: "4px 0 0" }}>
            Make the code first in Stripe (Product catalog → Coupons → make a coupon, then add a customer-facing promotion code with this name). People type it on the payment page.
          </p>
        </div>

        {preview && (
          <>
            <label>Preview (as “Sam” would see it)</label>
            <div className="adm-preview"><iframe title="Email preview" srcDoc={preview} sandbox="allow-same-origin" /></div>
          </>
        )}

        <h3 className="adm-h3">1. Send yourself a test</h3>
        <div className="adm-actions">
          <input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@example.com" style={{ flex: "1 1 220px" }} />
          <button className="btn small teal" disabled={!ready || Boolean(busy) || !testTo} onClick={() => send({ test: testTo }, "test")}>
            {busy === "test" ? "Sending…" : "Send test"}
          </button>
        </div>

        <h3 className="adm-h3">2. Send to everyone</h3>
        {confirm ? (
          <div className="adm-actions">
            <span className="hint">Email this to {st?.audience} people now? It can&apos;t be unsent.</span>
            <button className="btn small primary" disabled={Boolean(busy)} onClick={() => send({ sendAll: true, expect: st?.audience }, "all")}>
              {busy === "all" ? "Sending…" : `Yes, send to ${st?.audience}`}
            </button>
            <button className="btn small" onClick={() => setConfirm(false)}>Cancel</button>
          </div>
        ) : (
          <button className="btn primary big" disabled={!ready || Boolean(busy) || !st?.audience} onClick={() => setConfirm(true)}>
            ✉ Send to {st?.audience ?? 0} people
          </button>
        )}
        {msg && <p className="adm-ok">✓ {msg}</p>}
        {err && <p className="error">{err}</p>}
      </div>

      {st && st.campaigns.length > 0 && (
        <div className="card">
          <h2>Sent before</h2>
          {st.campaigns.map((c) => (
            <p key={c.id} className="fb-row">
              <span className="hint">{when(c.t)} · {c.sent} sent{c.failed ? `, ${c.failed} failed` : ""}{c.code ? ` · code ${c.code}` : ""}</span><br />
              {c.subject}
            </p>
          ))}
        </div>
      )}
    </>
  );
}
