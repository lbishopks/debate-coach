"use client";

// The big answer window: the answer to the user's question in very large text, filling in word by
// word as it streams. Shown full screen over the live screen, or in its own window (/answer).
import { useState } from "react";
import { Rich, copyText, plain } from "@/components/Cards";

export const CHANNEL = "dc-answer"; // BroadcastChannel between the live screen and the pop-out window

export type BigState = {
  id: number;
  question: string;
  kind: "question" | "argument";
  text: string; // raw streamed text so far
  status: "thinking" | "searching" | "streaming" | "done" | "error";
  error?: string;
  final?: { answer: string; points: string[]; date: string; sources: { title: string; url: string }[] };
  kill?: string; // the latest kill shot from the live coach, if any
};

/** Reads the answer and bullet points out of the streamed text, even when it's only half there. */
export function liveParse(text: string) {
  const i = text.indexOf("ANSWER:");
  if (i < 0) return { answer: "", points: [] as string[], date: "" };
  const rest = text.slice(i + 7);
  const lines = rest.split("\n");
  const answer = lines[0].trim();
  const points = lines.slice(1).map((l) => l.trim()).filter((l) => /^[-•*]\s/.test(l)).map((l) => l.replace(/^[-•*]\s*/, "")).slice(0, 3);
  const dateLine = lines.find((l) => l.trim().startsWith("DATE:"));
  return { answer, points, date: dateLine ? dateLine.trim().slice(5).trim() : "" };
}

export function BigAnswer({ s, onClose, onPopOut }: { s: BigState | null; onClose?: () => void; onPopOut?: () => void }) {
  const [copied, setCopied] = useState(0);
  const view = s?.final ?? (s ? liveParse(s.text) : null);
  const copy = async () => {
    if (!view?.answer) return;
    await copyText([plain(view.answer), ...view.points.map((p) => "- " + plain(p))].join("\n"));
    setCopied(Date.now());
    setTimeout(() => setCopied(0), 1500);
  };
  return (
    <div className="big">
      <div className="big-bar">
        {onPopOut && <button className="btn small" onClick={onPopOut}>⧉ Own window</button>}
        <span style={{ flex: 1 }} />
        {onClose && <button className="btn small" onClick={onClose}>✕ Back</button>}
      </div>
      {!s ? (
        <div className="big-wait">Ask a question or type your argument in Debate Coach. The answer shows up here, big.</div>
      ) : (
        <button className="big-body" onClick={copy} title="Tap to copy">
          <div className="big-q">{s.kind === "argument" ? "💪 Your argument, stronger" : `❓ ${s.question}`}</div>
          {s.status === "error" ? (
            <div className="big-answer err">{s.error}</div>
          ) : view?.answer ? (
            <div className="big-answer"><Rich text={view.answer} />{s.status === "streaming" && <span className="caret" />}</div>
          ) : (
            <div className="big-answer dim"><span className="dot live" /> {s.status === "searching" ? "Checking the latest facts…" : "Thinking…"}</div>
          )}
          {view && view.points.length > 0 && (
            <ul className="big-points">{view.points.map((p, i) => <li key={i} className={/^watch out/i.test(plain(p)) ? "watch" : ""}><Rich text={p} /></li>)}</ul>
          )}
          <div className="big-meta">
            {view?.date && <span className="badge">{view.date}</span>}
            {s.final?.sources.map((x, i) => {
              let host = "source";
              try { host = new URL(x.url).hostname.replace(/^www\./, ""); } catch {}
              return <a key={i} href={x.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{host}</a>;
            })}
            <span className="big-tap">{copied ? "Copied ✓" : view?.answer ? "Tap to copy" : ""}</span>
          </div>
        </button>
      )}
      {s?.kill && (
        <div className="big-kill">
          <span>🎯 Kill shot</span>
          <Rich text={s.kill} />
        </div>
      )}
    </div>
  );
}
