"use client";

import { useEffect, useState } from "react";

const STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME",
  "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
  "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY", "PR", "GU", "VI", "AS", "MP",
];

type Fields = { firstName: string; lastName: string; address: string; address2: string; city: string; state: string; zip: string; phone: string; marketing: boolean };
const EMPTY: Fields = { firstName: "", lastName: "", address: "", address2: "", city: "", state: "", zip: "", phone: "", marketing: true };

/**
 * Finish signing up: contact details (all required), the Terms agreement, and the offer-email choice.
 * Shown after sign-up for every plan (Free included), and again whenever the Terms change: nothing works until it's done.
 */
export default function AcceptTerms({ version, onDone, onSignOut }: { version: string; onDone: () => void; onSignOut: () => void }) {
  const [f, setF] = useState<Fields>(EMPTY);
  const [email, setEmail] = useState("");
  const [returning, setReturning] = useState(false);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [bad, setBad] = useState("");

  // Prefill from what we already know (their account email and name, or details they gave before).
  useEffect(() => {
    fetch("/api/profile", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setEmail(d.email || "");
        setReturning(Boolean(d.profileDone));
        const p = d.profile || {};
        setF((cur) => ({
          ...cur,
          ...Object.fromEntries(Object.entries(p).filter(([k, v]) => k in EMPTY && v !== undefined && v !== null)),
        }));
      })
      .catch(() => {});
  }, []);

  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setF({ ...f, [k]: e.target.value });
    if (bad === k) setBad("");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const r = await fetch("/api/profile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agree, version, profile: f }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (d.field) setBad(String(d.field));
        throw new Error(d.error || "Couldn't save. Try again.");
      }
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const cls = (k: keyof Fields) => (bad === k ? "bad" : undefined);

  return (
    <div className="wrap terms-gate" style={{ maxWidth: 560 }}>
      <header>
        <div className="logo">Debate<span>Coach</span></div>
      </header>
      <h1 className="screen-title">{returning ? "Please review and agree" : "Finish signing up"}</h1>
      <p className="sub">
        {returning
          ? "Our Terms changed. Check your details are still right, then agree to continue."
          : "Every account needs these details, including the Free plan. It takes a minute."}
      </p>
      <form className="card stack" onSubmit={submit}>
        <h2 style={{ margin: 0 }}>Your contact details</h2>
        <div className="row">
          <div>
            <label htmlFor="su-first">First name</label>
            <input id="su-first" className={cls("firstName")} value={f.firstName} onChange={set("firstName")} autoComplete="given-name" required maxLength={60} />
          </div>
          <div>
            <label htmlFor="su-last">Last name</label>
            <input id="su-last" className={cls("lastName")} value={f.lastName} onChange={set("lastName")} autoComplete="family-name" required maxLength={60} />
          </div>
        </div>
        <div>
          <label htmlFor="su-email">Email</label>
          <input id="su-email" value={email} readOnly disabled title="The email you signed up with" />
        </div>
        <div>
          <label htmlFor="su-phone">Phone</label>
          <input id="su-phone" className={cls("phone")} type="tel" value={f.phone} onChange={set("phone")} autoComplete="tel" placeholder="(555) 123-4567" required maxLength={25} />
        </div>
        <div>
          <label htmlFor="su-addr">Street address</label>
          <input id="su-addr" className={cls("address")} value={f.address} onChange={set("address")} autoComplete="address-line1" required maxLength={120} />
        </div>
        <div>
          <label htmlFor="su-addr2">Apt, suite, unit (optional)</label>
          <input id="su-addr2" value={f.address2} onChange={set("address2")} autoComplete="address-line2" maxLength={60} />
        </div>
        <div className="row">
          <div style={{ flex: "1 1 140px" }}>
            <label htmlFor="su-city">City</label>
            <input id="su-city" className={cls("city")} value={f.city} onChange={set("city")} autoComplete="address-level2" required maxLength={60} />
          </div>
          <div style={{ flex: "0 1 90px" }}>
            <label htmlFor="su-state">State</label>
            <select id="su-state" className={cls("state")} value={f.state} onChange={set("state")} autoComplete="address-level1" required>
              <option value="">—</option>
              {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div style={{ flex: "0 1 100px" }}>
            <label htmlFor="su-zip">ZIP code</label>
            <input id="su-zip" className={cls("zip")} value={f.zip} onChange={set("zip")} autoComplete="postal-code" inputMode="numeric" required maxLength={10} />
          </div>
        </div>

        <h2 style={{ margin: "8px 0 0" }}>Terms</h2>
        <ul className="hint" style={{ margin: 0, paddingLeft: 18, fontSize: 14 }}>
          <li>For educational purposes only. Not legal advice, and no lawyer-client relationship.</li>
          <li>AI answers can be wrong. You use them at your own risk and are responsible for what you say.</li>
          <li>We save what you send to the AI and its answers for 3 months, and our team can read them.</li>
          <li>We may report illegal activity to the authorities.</li>
          <li>You must be 18 or older. Disputes go to individual arbitration.</li>
        </ul>
        <label className="check">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>
            I am 18 or older, my details above are true, and I agree to the{" "}
            <a href="/terms" target="_blank" rel="noreferrer">Terms of Service</a> and{" "}
            <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>.
          </span>
        </label>
        <label className="check">
          <input type="checkbox" checked={f.marketing} onChange={(e) => setF({ ...f, marketing: e.target.checked })} />
          <span>Email me offers, discounts and news about Debate Coach. You can unsubscribe any time.</span>
        </label>
        <button className="btn big primary" disabled={!agree || busy}>{busy ? "Saving…" : "Agree and continue"}</button>
        {err && <p className="error">{err}</p>}
      </form>
      <p style={{ textAlign: "center" }}><button className="link" onClick={onSignOut}>Log out</button></p>
    </div>
  );
}
