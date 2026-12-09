"use client";

import { useState } from "react";

/** Shown once after sign-up, and again whenever the Terms change: nothing works until they agree. */
export default function AcceptTerms({ version, onDone, onSignOut }: { version: string; onDone: () => void; onSignOut: () => void }) {
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const submit = async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await fetch("/api/terms", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agree: true, version }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Couldn't save. Try again.");
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wrap terms-gate" style={{ maxWidth: 520 }}>
      <header>
        <div className="logo">Debate<span>Coach</span></div>
      </header>
      <h1 className="screen-title">Before you start</h1>
      <p className="sub">Please read and accept our Terms of Service and Privacy Policy.</p>
      <div className="card stack">
        <ul className="hint" style={{ margin: 0, paddingLeft: 18, fontSize: 14 }}>
          <li>For educational purposes only. Not legal advice, and no lawyer-client relationship.</li>
          <li>AI answers can be wrong. You use them at your own risk and are responsible for what you say.</li>
          <li>We save what you send to the AI and its answers for 3 months, and our team can read them.</li>
          <li>We may report illegal activity to the authorities.</li>
          <li>You must be 18 or older. Disputes go to individual arbitration.</li>
        </ul>
        <label>
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>
            I am 18 or older and I agree to the{" "}
            <a href="/terms" target="_blank" rel="noreferrer">Terms of Service</a> and{" "}
            <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>.
          </span>
        </label>
        <button className="btn big primary" disabled={!agree || busy} onClick={submit}>{busy ? "Saving…" : "Agree and continue"}</button>
        {err && <p className="error">{err}</p>}
      </div>
      <p style={{ textAlign: "center" }}><button className="link" onClick={onSignOut}>Log out</button></p>
    </div>
  );
}
