"use client";

import { useEffect, useState } from "react";

type Ev = { t: number; kind: string; vote: string; reason?: string; text: string; label?: string; topic?: string; tone?: string; style?: string };
type Data = { totals: Record<string, number>; recent: Ev[] };

const KINDS: [string, string][] = [["comeback", "Comebacks"], ["point", "Talking points"], ["fact", "Fact checks"]];
const REASONS = ["Wrong", "Weak", "Too long", "Off topic", "Offensive"];

function when(t: number) {
  return new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Private page for the owner: what users think of the AI answers. */
export default function FeedbackAdmin() {
  const [pw, setPw] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async (password: string) => {
    setBusy(true);
    setErr("");
    try {
      const r = await fetch("/api/feedback", { headers: { "x-admin-password": password }, cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Couldn't load.");
      setData(d);
      sessionStorage.setItem("dc.adminpw", password);
    } catch (e) {
      setErr((e as Error).message);
      setData(null);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const saved = sessionStorage.getItem("dc.adminpw");
    if (saved) {
      setPw(saved);
      load(saved);
    }
  }, []);

  if (!data) {
    return (
      <div className="wrap" style={{ maxWidth: 420 }}>
        <h1 className="screen-title">Answer feedback</h1>
        <p className="sub">Private page. Type the admin password you set in Vercel.</p>
        <form className="card stack" onSubmit={(e) => { e.preventDefault(); load(pw); }}>
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Admin password" autoFocus />
          <button className="btn primary big" disabled={busy || !pw}>{busy ? "Loading…" : "Open"}</button>
          {err && <p className="error">{err}</p>}
        </form>
      </div>
    );
  }

  const n = (k: string) => data.totals[k] ?? 0;
  const copies = new Map<string, { text: string; label?: string; count: number }>();
  for (const e of data.recent) {
    if (e.vote !== "copy") continue;
    const c = copies.get(e.text) ?? { text: e.text, label: e.label, count: 0 };
    c.count++;
    copies.set(e.text, c);
  }
  const topCopied = [...copies.values()].sort((a, b) => b.count - a.count).slice(0, 8);
  const downs = data.recent.filter((e) => e.vote === "down").slice(0, 30);
  const reasonFor = (d: Ev) => data.recent.find((e) => e.vote === "reason" && e.text === d.text && e.t >= d.t && e.t - d.t < 120_000)?.reason;

  return (
    <div className="wrap" style={{ maxWidth: 900 }}>
      <header>
        <h1 className="screen-title" style={{ margin: 0 }}>Answer feedback</h1>
        <button className="btn small" onClick={() => load(pw)} disabled={busy}>{busy ? "…" : "↻ Refresh"}</button>
      </header>

      <div className="fb-grid">
        {KINDS.map(([k, name]) => {
          const up = n(`${k}:up`), down = n(`${k}:down`), copy = n(`${k}:copy`);
          const rate = up + down ? Math.round((up / (up + down)) * 100) : null;
          return (
            <div key={k} className="card fb-stat">
              <h2>{name}</h2>
              <div className="fb-rate">{rate === null ? "–" : `${rate}%`}<span>liked</span></div>
              <p>👍 {up} · 👎 {down} · 📋 {copy} copied</p>
            </div>
          );
        })}
      </div>

      <div className="card">
        <h2>Why people tapped 👎</h2>
        <div className="chips">
          {REASONS.map((r) => <span key={r} className="chip">{r}: <b>{n(`reason:${r}`)}</b></span>)}
        </div>
      </div>

      <div className="grid">
        <div className="card">
          <h2>Most copied (recent)</h2>
          {topCopied.length === 0 && <p className="hint">Nothing copied yet.</p>}
          {topCopied.map((c) => (
            <p key={c.text} className="fb-row"><b>{c.count}×</b> {c.label ? <span className="hint">[{c.label}] </span> : null}{c.text}</p>
          ))}
        </div>
        <div className="card">
          <h2>Latest 👎</h2>
          {downs.length === 0 && <p className="hint">No thumbs down yet.</p>}
          {downs.map((d, i) => (
            <p key={i} className="fb-row">
              <span className="hint">{when(d.t)} · {d.kind}{d.topic ? ` · ${d.topic}` : ""}{d.tone ? ` · ${d.tone}` : ""}{reasonFor(d) ? ` · ` : ""}</span>
              {reasonFor(d) && <b style={{ color: "var(--bad)" }}>{reasonFor(d)}</b>}
              <br />{d.text}
            </p>
          ))}
        </div>
      </div>
      <p className="hint">Totals count everything. Lists show the latest 300 events.</p>
    </div>
  );
}
