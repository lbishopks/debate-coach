"use client";

import { createContext, useContext, useState } from "react";

// One-tap feedback on AI answers. Sending never waits and never shows errors: it must not slow the live screen.

type Ctx = { topic?: string; tone?: string; style?: string };
const FeedbackCtx = createContext<Ctx | null>(null);
export const FeedbackProvider = FeedbackCtx.Provider;
export const useFeedbackOn = () => useContext(FeedbackCtx) !== null;

const REASONS = ["Wrong", "Weak", "Too long", "Off topic", "Offensive"];

export type FbKind = "comeback" | "point" | "fact";

export function useSendFeedback() {
  const ctx = useContext(FeedbackCtx);
  return (body: { kind: FbKind; vote: "up" | "down" | "copy" | "reason"; text: string; label?: string; reason?: string }) => {
    if (!ctx) return;
    try {
      fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-access-code": localStorage.getItem("dc.code") ?? "" },
        body: JSON.stringify({ ...ctx, ...body }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      /* ignore */
    }
  };
}

/** 👍 👎 buttons; after 👎, optional reason chips (one tap, or ignore them). */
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
