"use client";

import { useState, type ReactNode } from "react";
import { type FbKind, Vote, useFeedbackOn, useSendFeedback } from "@/components/Feedback";
import { PinButton, usePin } from "@/components/Pins";

export type Fact = { claim: string; verdict: string; key?: string; date?: string; why: string; sources: { title: string; url: string; age?: string }[] };

/** Renders **bold** key words. */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
        p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>
      )}
    </>
  );
}
export const plain = (t: string) => t.replace(/\*\*/g, "");

/** "3 hours ago", "2 days ago", or the date. */
export function ago(s?: string) {
  if (!s) return "";
  const t = Date.parse(s);
  if (Number.isNaN(t)) return s;
  const h = (Date.now() - t) / 3.6e6;
  if (h < 1) return "just now";
  if (h < 24) return `${Math.round(h)}h ago`;
  if (h < 24 * 30) return `${Math.round(h / 24)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

/** A comeback card: tap anywhere on it to copy. */
export function CopyCard({ kind, text, small, best, alt, forceCopied, fb = "comeback", label, badge, onUse }: { kind?: string; text: string; small?: boolean; best?: boolean; alt?: boolean; forceCopied?: boolean; fb?: FbKind; label?: string; badge?: string; onUse?: (text: string) => void }) {
  const [done, setDone] = useState(false);
  const copied = done || forceCopied;
  const voting = useFeedbackOn();
  const pinning = usePin(text) !== null;
  const send = useSendFeedback();
  return (
    <div className={`cb-wrap ${voting ? "has-vote" : ""} ${pinning ? "has-pin" : ""}`}>
    <button
      className={`cb ${copied ? "copied" : ""} ${small ? "small" : ""} ${best ? "best" : ""} ${alt ? "alt" : ""}`}
      onClick={async () => {
        await copyText(plain(text));
        setDone(true);
        setTimeout(() => setDone(false), 1500);
        send({ kind: fb, vote: "copy", text: plain(text), label: label ?? kind });
        onUse?.(text);
      }}
    >
      <span className="tap">{copied ? (onUse ? "Used ✓ copied" : "Copied ✓") : onUse ? "Tap to use" : "Tap to copy"}</span>
      {best && <span className="best-badge">{badge ?? "★ BEST"}</span>}
      {kind && <div className="kind">{alt ? `Backup · ${kind}` : kind}</div>}
      <div className="text"><Rich text={text} /></div>
    </button>
    <span className="card-actions">
      <PinButton text={text} kind={label ?? kind} />
      <Vote kind={fb} text={plain(text)} label={label ?? kind} />
    </span>
    </div>
  );
}

export function verdictClass(v: string) {
  if (v.startsWith("TRUE") || v.startsWith("MOSTLY TRUE")) return "v-good";
  if (v.startsWith("FALSE") || v.startsWith("MOSTLY FALSE")) return "v-bad";
  if (v.startsWith("MISLEADING")) return "v-warn";
  return "v-none";
}

export function FactResult({ fact }: { fact: Fact }) {
  return (
    <>
      <div className={`verdict ${verdictClass(fact.verdict)}`}>{fact.verdict || "RESULT"}</div>
      {fact.key && (
        <div className="fact-key">
          {fact.key}
          {fact.date && <span>{fact.date}</span>}
        </div>
      )}
      {fact.claim && <p className="hint" style={{ marginTop: 0 }}>Claim: {fact.claim}</p>}
      <CopyCard text={fact.why} small fb="fact" label={fact.verdict} />
      {fact.sources.length > 0 && (
        <div className="sources">
          {fact.sources.map((s) => (
            <a key={s.url} href={s.url} target="_blank" rel="noreferrer">↗ {s.title}{s.age ? <span className="age"> · {ago(s.age)}</span> : null}</a>
          ))}
        </div>
      )}
    </>
  );
}


/** Tiny Markdown renderer for the prep sheet: headings, bullets, bold. */
export function Sheet({ md }: { md: string }) {
  const bold = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
      p.startsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>
    );
  const out: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) out.push(<ul key={out.length}>{list.map((l, i) => <li key={i}>{bold(l)}</li>)}</ul>);
    list = [];
  };
  for (const raw of md.split("\n")) {
    const line = raw.trim();
    if (/^#{1,4}\s/.test(line)) {
      flush();
      out.push(<h2 key={out.length}>{line.replace(/^#+\s*/, "")}</h2>);
    } else if (/^([-*]|\d+\.)\s/.test(line)) {
      list.push(line.replace(/^([-*]|\d+\.)\s*/, ""));
    } else if (line) {
      flush();
      out.push(<p key={out.length}>{bold(line)}</p>);
    }
  }
  flush();
  return <div className="sheet">{out}</div>;
}

export type ScorecardData = { grade: string; verdict: string; worked: string[]; missed: string[]; next_time: string[] };

/** Post-debate scorecard: grade, verdict, what worked, what was missed, lines for next time. */
export function ScorecardView({ card }: { card: ScorecardData }) {
  const g = card.grade.charAt(0);
  return (
    <div className="scorecard">
      <div className="sc-top">
        <span className={`sc-grade g-${g === "A" || g === "B" ? "good" : g === "C" ? "mid" : "bad"}`}>{card.grade}</span>
        <p className="sc-verdict">{card.verdict}</p>
      </div>
      {card.worked.length > 0 && (
        <>
          <h3>✅ What worked</h3>
          <ul>{card.worked.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </>
      )}
      {card.missed.length > 0 && (
        <>
          <h3>🎯 What you missed</h3>
          <ul>{card.missed.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </>
      )}
      {card.next_time.length > 0 && (
        <>
          <h3>💬 Say this next time</h3>
          {card.next_time.map((x, i) => <CopyCard key={i} text={x} small label="Next time" />)}
        </>
      )}
    </div>
  );
}
