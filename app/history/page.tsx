"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CopyCard, FactResult, copyText } from "@/components/Cards";
import { type Debate, debateAsText, deleteDebate, listDebates, speakerName } from "@/lib/history";

function when(t: number) {
  const d = new Date(t);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " · " +
    d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function minutes(d: Debate) {
  const m = Math.max(1, Math.round((d.endedAt - d.startedAt) / 60000));
  return `${m} min`;
}

function count(d: Debate) {
  return d.comebacks.reduce((n, b) => n + b.items.length, 0);
}

export default function HistoryPage() {
  const [list, setList] = useState<Debate[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);

  useEffect(() => {
    setList(listDebates());
    const fromHash = () => setOpenId(location.hash.slice(1) || null);
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  const open = list?.find((d) => d.id === openId) ?? null;

  if (open) {
    const turns: { sp?: number; text: string }[] = [];
    for (const l of open.lines) {
      const prev = turns.at(-1);
      if (prev && prev.sp === l.speaker) prev.text += " " + l.text;
      else turns.push({ sp: l.speaker, text: l.text });
    }
    return (
      <div className="wrap" style={{ maxWidth: 760 }}>
        <header>
          <button className="link" onClick={() => { location.hash = ""; }}>← All debates</button>
        </header>
        <h1 className="screen-title">{open.topic || "Debate"}</h1>
        <p className="sub">
          {open.side ? `You: ${open.side} · ` : ""}{when(open.startedAt)} · {minutes(open)}
        </p>
        <div className="row" style={{ marginBottom: 12 }}>
          <button className="btn" onClick={async () => { await copyText(debateAsText(open)); setCopiedAll(true); setTimeout(() => setCopiedAll(false), 1500); }}>
            {copiedAll ? "Copied ✓" : "📋 Copy everything"}
          </button>
          <button className="btn" onClick={() => {
            if (!confirm("Delete this debate? This can't be undone.")) return;
            deleteDebate(open.id);
            setList(listDebates());
            location.hash = "";
          }}>🗑 Delete</button>
        </div>

        {open.asks && open.asks.length > 0 && (
          <div className="card">
            <h2>Your questions and arguments ({open.asks.length})</h2>
            {open.asks.map((a, i) => (
              <div key={i} className="hist-fact">
                <p className="hint" style={{ margin: "0 0 4px" }}>{a.kind === "argument" ? "💪 You argued: " : "❓ You asked: "}<b>{a.question}</b></p>
                <CopyCard kind={a.date || (a.kind === "argument" ? "Stronger" : "Answer")} text={[a.answer, ...a.points.map((p) => "• " + p)].join("\n")} small />
                {a.sources.length > 0 && (
                  <p className="hint" style={{ margin: "4px 0 0" }}>
                    {a.sources.map((s, j) => <a key={j} href={s.url} target="_blank" rel="noreferrer" style={{ marginRight: 8 }}>{s.title}</a>)}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {open.facts.length > 0 && (
          <div className="card">
            <h2>Fact checks ({open.facts.length})</h2>
            {open.facts.map((f, i) => (
              <div key={i} className="hist-fact"><FactResult fact={f} /></div>
            ))}
          </div>
        )}

        <div className="card">
          <h2>Comebacks ({count(open)})</h2>
          {open.comebacks.length === 0 && <p className="hint">No comebacks in this debate.</p>}
          {open.comebacks.map((b, i) => (
            <div key={i}>
              <p className="hint hist-time">
                {new Date(b.t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })}
                {b.claim ? <> · They said: <b>{b.claim}</b></> : null}
              </p>
              {b.items.map((c, j) => <CopyCard key={j} kind={c.kind} text={c.text} small best={j === 0 && b.items.length > 1} />)}
            </div>
          ))}
        </div>

        <div className="card">
          <h2>Transcript</h2>
          <div className="transcript hist-transcript">
            {turns.length === 0 && "Nothing was heard in this debate."}
            {turns.map((tn, i) =>
              tn.sp === undefined ? (
                <span key={i}>{tn.text} </span>
              ) : (
                <div key={i} style={{ marginBottom: 4 }}>
                  <b style={{ color: tn.sp === open.me ? "var(--accent2)" : "var(--accent)" }}>{speakerName(tn.sp, open.me)}:</b> {tn.text}
                </div>
              )
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="wrap" style={{ maxWidth: 640 }}>
      <header>
        <Link className="link" href="/">← Back</Link>
      </header>
      <h1 className="screen-title">Your debates</h1>
      <p className="sub">Every live debate is saved here when you end it: what was said, your comebacks and fact checks.</p>
      {list === null ? null : list.length === 0 ? (
        <div className="card empty">
          No debates yet. Go live once and it shows up here.
          <br />
          <Link className="btn primary" href="/" style={{ display: "inline-block", marginTop: 14, textDecoration: "none" }}>Start a debate</Link>
        </div>
      ) : (
        list.map((d) => (
          <a key={d.id} className="hist-item" href={`#${d.id}`}>
            <b>{d.topic || "Debate"}</b>
            <span>{when(d.startedAt)} · {minutes(d)} · {count(d)} comebacks{d.asks?.length ? ` · ${d.asks.length} asked` : ""}{d.facts.length ? ` · ${d.facts.length} fact check${d.facts.length > 1 ? "s" : ""}` : ""}</span>
          </a>
        ))
      )}
      <p className="hint">Saved on this device only for now.</p>
    </div>
  );
}
