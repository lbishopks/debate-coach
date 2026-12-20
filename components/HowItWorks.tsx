"use client";

import { useRef, useState } from "react";
import { Rich } from "@/components/Cards";

// "How it works": 4 short cards that show the real live screen, step by step.
// No mic, no AI calls, no account needed. First visit lands here; the ☰ menu links back.

type Step = { title: string; text: string; show: React.ReactNode };

const ARGS = [
  "Capitalism only helps the rich",
  "Workers get nothing",
  "Look at the Nordic countries",
  "Healthcare should be free",
];

const STEPS: Step[] = [
  {
    title: "Pick what you're debating",
    text: "Choose a topic and your side, then tap Go live. Keep Debate Coach open on a second phone, tablet or laptop next to you.",
    show: (
      <div className="hw-mock">
        <label>Topic</label>
        <div className="chips" style={{ marginTop: 0 }}>
          <span className="chip on">Capitalism vs socialism</span>
          <span className="chip">God exists</span>
          <span className="chip">Abortion</span>
        </div>
        <label>Your side</label>
        <div className="hw-input">Capitalism works better</div>
        <span className="btn big primary hw-pulse">● Go live</span>
      </div>
    ),
  },
  {
    title: "Tap what they just said",
    text: "Debate Coach guesses the arguments your opponent will make. When they say one, tap that square. Said something else? Type it in the box at the bottom, or hold 🎙 while they talk.",
    show: (
      <div className="hw-mock">
        <p className="tf-q" style={{ fontSize: 16 }}>What did they just say? <span>Tap it.</span></p>
        <div className="tf-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
          {ARGS.map((a, i) => (
            <span key={a} className={`tf-arg ${i === 0 ? "hw-pulse hw-picked" : ""}`}>{a}</span>
          ))}
        </div>
      </div>
    ),
  },
  {
    title: "Say the 🎯 line",
    text: "You get one strong answer right away. Read it out, or tap it to copy and paste it. “Corner them” is a question that's hard for them to answer.",
    show: (
      <div className="hw-mock tf-card">
        <p className="tf-they"><span>They said</span> Capitalism only helps the rich</p>
        <span className="tf-kill hw-pulse">
          <span className="tf-kill-tag">🎯 SAY THIS · tap to copy</span>
          <span className="tf-kill-text" style={{ fontSize: 20 }}><Rich text="**Extreme poverty** fell from 36% to under 10% as markets opened up. That's not only the rich." /></span>
        </span>
        <span className="tf-corner" style={{ fontSize: 15 }}>
          <span className="tf-corner-tag">🪤 Corner them</span> <Rich text="Then why do millions **move to** market economies, not away?" />
        </span>
      </div>
    ),
  },
  {
    title: "They answered back? Tap “They replied”",
    text: "Pick what they said back and get your next answer. Keep going. When the debate is over, tap End to save it and see your scorecard.",
    show: (
      <div className="hw-mock">
        <div className="tf-actions">
          <span className="btn primary big hw-pulse">↩ They replied</span>
          <span className="btn">⌂ All arguments</span>
        </div>
        <p className="tf-q" style={{ fontSize: 16, marginTop: 14 }}>What did they say back?</p>
        <div className="tf-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <span className="tf-arg">That was China, not capitalism</span>
          <span className="tf-arg">The rich still got richer</span>
        </div>
      </div>
    ),
  },
];

export function HowItWorks({
  onDone, doneLabel = "Get started", overlay = false, onSkip, endHint = "See this again any time: ☰ menu → How it works.",
}: { onDone: () => void; doneLabel?: string; overlay?: boolean; onSkip?: () => void; endHint?: string }) {
  const [i, setI] = useState(0);
  const touchX = useRef<number | null>(null);
  const last = i === STEPS.length - 1;
  const step = STEPS[i];

  const finish = () => {
    localStorage.setItem("dc.seenDemo", "1");
    onDone();
  };
  const go = (d: number) => setI((x) => Math.max(0, Math.min(STEPS.length - 1, x + d)));

  return (
    <div
      className={`wrap hw ${overlay ? "hw-overlay" : ""}`}
      style={{ maxWidth: 520 }}
      onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        if (touchX.current === null) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        touchX.current = null;
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
      }}
    >
      <div className="demo-top">
        <span className="badge">How it works · {i + 1} of {STEPS.length}</span>
        <button className="link" onClick={onSkip ?? finish}>{overlay ? "Close ×" : "Skip →"}</button>
      </div>
      <div className="hw-dots">
        {STEPS.map((_, n) => (
          <button key={n} className={n === i ? "on" : ""} onClick={() => setI(n)} aria-label={`Step ${n + 1}`} />
        ))}
      </div>

      <div key={i} className="demo-in">
        <h1 className="screen-title hw-title"><span className="hw-num">{i + 1}</span> {step.title}</h1>
        <p className="sub hw-text">{step.text}</p>
        <div className="card hw-stage">{step.show}</div>
      </div>

      <div className="hw-nav">
        {i > 0 ? <button className="btn" onClick={() => go(-1)}>← Back</button> : <span />}
        {last ? (
          <button className="btn big primary" onClick={finish}>{doneLabel}</button>
        ) : (
          <button className="btn big primary" onClick={() => go(1)}>Next →</button>
        )}
      </div>
      {last && !overlay && endHint && <p className="hint" style={{ textAlign: "center" }}>{endHint}</p>}
    </div>
  );
}
