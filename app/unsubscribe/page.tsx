"use client";

import { useEffect, useState } from "react";

/** Landing page for the unsubscribe link in offer emails. A button (not the visit itself) unsubscribes, so link scanners can't. */
export default function Unsubscribe() {
  const [q, setQ] = useState("");
  const [state, setState] = useState<"ready" | "busy" | "done" | "error">("ready");
  const [err, setErr] = useState("");
  useEffect(() => setQ(window.location.search), []);

  const go = async () => {
    setState("busy");
    try {
      const r = await fetch(`/api/unsubscribe${q}`, { method: "POST" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Something went wrong.");
      setState("done");
    } catch (e) {
      setErr((e as Error).message);
      setState("error");
    }
  };

  return (
    <div className="wrap" style={{ maxWidth: 460, textAlign: "center" }}>
      <header style={{ justifyContent: "center" }}>
        <div className="logo">Debate<span>Coach</span></div>
      </header>
      {state === "done" ? (
        <>
          <h1 className="screen-title">You&apos;re unsubscribed</h1>
          <p className="sub">We won&apos;t send you offer emails any more. You&apos;ll still get emails about your account.</p>
        </>
      ) : (
        <>
          <h1 className="screen-title">Stop offer emails?</h1>
          <p className="sub">You&apos;ll stop getting offers and news from Debate Coach. Your account stays as it is.</p>
          <button className="btn big primary" disabled={state === "busy"} onClick={go}>{state === "busy" ? "…" : "Unsubscribe"}</button>
          {err && <p className="error">{err}</p>}
        </>
      )}
      <p><a className="link" href="/">Back to Debate Coach</a></p>
    </div>
  );
}
