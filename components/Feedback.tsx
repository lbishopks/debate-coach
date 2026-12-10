"use client";

import { createContext, useContext, useState } from "react";

// One-tap feedback on AI answers. Sending never waits and never shows errors: it must not slow the live screen.

type Ctx = { topic?: string; tone?: string; style?: string };
const FeedbackCtx = createContext<Ctx | null>(null);
export const FeedbackProvider = FeedbackCtx.Provider;
export const useFeedbackOn = () => useContext(FeedbackCtx) !== null;
/** Debate topic etc. for feedback, or null when feedback is off (signed out / demo). */
export const useFeedbackCtx = () => useContext(FeedbackCtx);

const REASONS = ["Wrong", "Weak", "Too long", "Off topic", "Offensive"];

export type FbKind = "comeback" | "point" | "fact" | "ask";

export function useSendFeedback() {
  const ctx = useContext(FeedbackCtx);
  return (body: { kind: FbKind; vote: "up" | "down" | "copy" | "reason" | "note"; text: string; label?: string; reason?: string; note?: string }) => {
    if (!ctx) return;
    try {
      fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...ctx, ...body }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      /* ignore */
    }
  };
}

/** Opens a box where the user types their own feedback on one answer. */
export function WriteFeedback({ kind, text, label, wide }: { kind: FbKind; text: string; label?: string; wide?: boolean }) {
  const on = useFeedbackOn();
  const send = useSendFeedback();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  if (!on) return null;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!note.trim()) return;
    send({ kind, vote: "note", text, label, note: note.trim() });
    setSent(true);
    setOpen(false);
    setNote("");
  };
  return (
    <span className={`write-fb ${wide ? "wide" : ""}`} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={wide ? "btn small" : "pen"} aria-label="Write feedback" title="Write feedback" onClick={() => { setOpen((o) => !o); setSent(false); }}>
        {sent ? "✓ Sent" : wide ? "✍ Feedback" : "✍"}
      </button>
      {open && (
        <form className="write-box" onSubmit={submit}>
          <textarea autoFocus value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="What was good or wrong about this answer?" />
          <div>
            <button type="button" className="btn small" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn small primary" disabled={!note.trim()}>Send</button>
          </div>
        </form>
      )}
    </span>
  );
}

/** 👍 👎 buttons; after 👎, optional reason chips (one tap, or ignore them). ✍ opens a box to type feedback. */
export function Vote({ kind, text, label, compact }: { kind: FbKind; text: string; label?: string; compact?: boolean }) {
  const on = useFeedbackOn();
  const send = useSendFeedback();
  const [vote, setVote] = useState<"up" | "down" | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  if (!on) return null;
  const cast = (v: "up" | "down") => (e: React.MouseEvent) => {
    e.stopPropagation();
    if (vote === v) return;
    setVote(v);
    send({ kind, vote: v, text, label });
  };
  return (
    <span className={`vote ${compact ? "compact" : ""}`} onClick={(e) => e.stopPropagation()}>
      <button type="button" aria-label="Good answer" className={vote === "up" ? "on" : ""} onClick={cast("up")}>👍</button>
      <button type="button" aria-label="Bad answer" className={vote === "down" ? "on down" : ""} onClick={cast("down")}>👎</button>
      <WriteFeedback kind={kind} text={text} label={label} />
      {vote === "down" && !reason && (
        <span className="why">
          {REASONS.map((r) => (
            <button key={r} type="button" onClick={(e) => { e.stopPropagation(); setReason(r); send({ kind, vote: "reason", reason: r, text, label }); }}>{r}</button>
          ))}
        </span>
      )}
      {vote && (reason || vote === "up") && <span className="thanks">Thanks!</span>}
    </span>
  );
}
