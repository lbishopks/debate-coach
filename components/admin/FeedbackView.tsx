"use client";

type Ev = { t: number; kind: string; vote: string; reason?: string; note?: string; text: string; label?: string; topic?: string; tone?: string; style?: string };
export type FeedbackData = { totals: Record<string, number>; recent: Ev[] };

const KINDS: [string, string][] = [["comeback", "Comebacks"], ["point", "Talking points"], ["fact", "Fact checks"], ["ask", "Ask anything"]];
const REASONS = ["Wrong", "Weak", "Too long", "Off topic", "Offensive"];

function when(t: number) {
  return new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** What users think of the AI answers (👍 / 👎 / copied). */
export default function FeedbackView({ data }: { data: FeedbackData }) {
  const n = (k: string) => data.totals[k] ?? 0;
  const copies = new Map<string, { text: string; label?: string; count: number }>();
  for (const e of data.recent) {
    if (e.vote !== "copy") continue;
    const c = copies.get(e.text) ?? { text: e.text, label: e.label, count: 0 };
    c.count++;
    copies.set(e.text, c);
  }
  const topCopied = [...copies.values()].sort((a, b) => b.count - a.count).slice(0, 8);
  const notes = data.recent.filter((e) => e.vote === "note" && e.note).slice(0, 40);
  const downs = data.recent.filter((e) => e.vote === "down").slice(0, 30);
  const reasonFor = (d: Ev) => data.recent.find((e) => e.vote === "reason" && e.text === d.text && e.t >= d.t && e.t - d.t < 120_000)?.reason;

  return (
    <div>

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
        <h2>Written feedback ✍ ({KINDS.reduce((a, [k]) => a + n(`${k}:note`), 0)})</h2>
        {notes.length === 0 && <p className="hint">Nobody has typed feedback yet.</p>}
        {notes.map((e, i) => (
          <p key={i} className="fb-row">
            <span className="hint">{when(e.t)} · {e.kind}{e.topic ? ` · ${e.topic}` : ""}</span>
            <br /><b>&ldquo;{e.note}&rdquo;</b>
            <br /><span className="hint">On: {e.text.length > 220 ? e.text.slice(0, 220) + "…" : e.text}</span>
          </p>
        ))}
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
