"use client";

import { useEffect, useRef, useState } from "react";
import { CopyCard, FactResult, Rich } from "@/components/Cards";

// A 30-second, fully scripted sample debate. No mic, no AI calls, no account needed.

const TOPIC = "Capitalism vs socialism";
const SIDE = "Capitalism works better";

type Step = { at: number; caption?: string; line?: string; me?: boolean; do?: "points" | "thinking" | "comebacks" | "copy" | "checking" | "fact" | "end" };

const SCRIPT: Step[] = [
  { at: 0, caption: "You're live in a debate. Debate Coach listens from a second phone or laptop." },
  { at: 800, do: "points" },
  { at: 1200, line: "Capitalism only helps the rich, that's the whole point of it." },
  { at: 4200, line: "Regular people work harder than ever and get nothing." },
  { at: 6500, do: "thinking", caption: "While they talk, it writes your comebacks…" },
  { at: 8500, do: "comebacks", caption: "In seconds: what they said, and the ★ BEST comeback to use." },
  { at: 12500, do: "copy", caption: "Tap one to copy it, then paste or say it." },
  { at: 15500, line: "Look it up, the top 1% own like 90% of all the wealth in America." },
  { at: 18500, caption: "Heard a shaky stat? Tap “Fact check that”." },
  { at: 20000, do: "checking" },
  { at: 23000, do: "fact", caption: "It checks the web and gives you a verdict and a line to say." },
  { at: 29500, do: "end" },
];
const TOTAL = 29500;

const COMEBACKS = [
  { kind: "Counter", text: "**Extreme poverty** worldwide dropped massively as markets opened up. That's not only helping the rich." },
  { kind: "Question", text: "Then why do millions **move to** market economies, not away from them?" },
  { kind: "Reframe", text: "Your real issue is **inequality**, not markets. Nordic countries are market economies." },
];

const POINTS = ["Markets cut **global poverty** fastest", "**Innovation** comes from competition", "Fix inequality with **safety nets**, not bans"];

const FACT = {
  claim: "The top 1% own about 90% of US wealth.",
  verdict: "MISLEADING",
  key: "Top 1% hold about a third of US wealth",
  date: "Federal Reserve, 2025",
  why: "That number's way off. Federal Reserve data puts the top 1% at about a third of US household wealth, not 90%. Big gap, but your stat is wrong.",
  sources: [{ title: "Federal Reserve: Distributional Financial Accounts", url: "https://www.federalreserve.gov/releases/z1/dataviz/dfa/" }],
};

export default function Demo() {
  const [t, setT] = useState(0);
  const [run, setRun] = useState(0);
  const start = useRef(0);

  useEffect(() => {
    start.current = performance.now();
    let raf = 0;
    const tick = () => {
      const now = performance.now() - start.current;
      setT(Math.min(now, TOTAL));
      if (now < TOTAL) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [run]);

  const passed = SCRIPT.filter((s) => s.at <= t);
  const has = (d: Step["do"]) => passed.some((s) => s.do === d);
  const caption = [...passed].reverse().find((s) => s.caption)?.caption ?? "";
  const lines = passed.filter((s) => s.line);
  const showCards = has("comebacks");
  const thinking = has("thinking") && !showCards;
  const copied = has("copy") && !has("checking");
  const checking = has("checking") && !has("fact");
  const pulseFact = t >= 18500 && t < 20000;
  const done = has("end");

  const finish = (to: string) => {
    localStorage.setItem("dc.seenDemo", "1");
    window.location.href = to;
  };

  return (
    <div className="wrap live-wrap demo">
      <div className="demo-top">
        <span className="badge">Demo · sample debate</span>
        <button className="link" onClick={() => finish("/")}>Skip demo →</button>
      </div>
      <div className="demo-progress"><div style={{ width: `${(t / TOTAL) * 100}%` }} /></div>
      <p className="demo-caption" key={caption}>{caption}</p>

      <div className="livebar">
        <div className="topic">
          <b>{TOPIC}</b>
          <span>You: {SIDE}</span>
        </div>
        <span className="listen-btn on"><span className="sq" /> Stop listening</span>
      </div>

      <div className="grid demo-grid">
        <div className="demo-hears">
          <div className="card">
            <h2>What it hears</h2>
            <div className="transcript" ref={(el) => { el?.scrollTo({ top: 1e6 }); }}>
              {lines.map((l, i) => (
                <div key={i} className="demo-in" style={{ marginBottom: 4 }}>
                  <b style={{ color: "var(--accent)" }}>Opponent:</b> {l.line}
                </div>
              ))}
              {lines.length === 0 && "Nothing yet."}
            </div>
          </div>
        </div>
        <div>
          {(checking || has("fact")) && (
            <div className="factbox">
              <div className="top"><h2 style={{ margin: 0 }}>Fact check</h2></div>
              {checking && <p className="thinking"><span className="dot live" /> Checking what they said…</p>}
              {has("fact") && <div style={{ marginTop: 8 }} className="demo-in"><FactResult fact={FACT} /></div>}
            </div>
          )}
          {has("points") && (
            <div className="points demo-in">
              <div className="points-head"><span className="dot live" /> Your talking points</div>
              <ol>{POINTS.map((pt, i) => <li key={i}><Rich text={pt} /></li>)}</ol>
            </div>
          )}
          {thinking && <p className="thinking"><span className="dot live" /> Getting fresh comebacks…</p>}
          {showCards ? (
            <div className="demo-in">
              <div className="they-said"><span>They said</span>Capitalism only helps the rich</div>
              {COMEBACKS.map((c, i) => <CopyCard key={i} kind={c.kind} text={c.text} best={i === 0} alt={i > 0} forceCopied={copied && i === 0} />)}
            </div>
          ) : (
            !thinking && <div className="empty">Listening… comebacks show up here.</div>
          )}
        </div>
      </div>

      <div className="dock">
        <div className="inner">
          <span className="btn" style={{ textAlign: "center" }}>⚡ Comebacks now</span>
          <span className={`btn teal ${pulseFact || checking ? "demo-pulse" : ""}`} style={{ textAlign: "center" }}>✓ Fact check that</span>
        </div>
      </div>

      {done && (
        <div className="demo-end">
          <div className="card">
            <h1 className="screen-title" style={{ marginTop: 0 }}>That&apos;s Debate Coach.</h1>
            <p className="sub">Talking points and the best comeback while they talk, fact checks in one tap, and every debate saved so you can review it after.</p>
            <button className="btn big primary" onClick={() => finish("/")}>Try it on your next debate</button>
            <button className="link" style={{ display: "block", margin: "10px auto 0" }} onClick={() => { setT(0); setRun((r) => r + 1); }}>↻ Watch again</button>
          </div>
        </div>
      )}
    </div>
  );
}
