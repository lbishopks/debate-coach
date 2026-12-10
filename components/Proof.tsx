"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { ago, copyText, plain } from "@/components/Cards";
import { proofText, type ProofClaim, type ProofMode, type ProofResult } from "@/lib/proof";

// "📎 Proof" on the user's own answers and "🔍 Prove it wrong" on what the opponent said:
// real, web-searched sources (publisher, date, the words on the page) the user can show on stream.

type Ctx = { topic: string; onUpgrade?: () => void; onUsed?: () => void };
const ProofCtx = createContext<Ctx | null>(null);
export const ProofProvider = ProofCtx.Provider;
export const useProofOn = () => useContext(ProofCtx) !== null;

type State = { busy?: boolean; err?: string; upgrade?: boolean; data?: ProofResult };

// Results stay for the whole visit, so opening the same proof again is instant and free.
const done = new Map<string, ProofResult>();
const keyOf = (mode: ProofMode, text: string) => `${mode}|${plain(text).trim().toLowerCase()}`;

/** Open/close state for one proof panel. Searching starts the first time it opens. */
export function useProof(text: string, mode: ProofMode) {
  const ctx = useContext(ProofCtx);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({});
  // A new answer in the same card starts fresh.
  useEffect(() => { setState({}); setOpen(false); }, [text]);

  const run = async () => {
    const k = keyOf(mode, text);
    const have = done.get(k);
    if (have) return setState({ data: have });
    setState({ busy: true });
    try {
      const r = await fetch("/api/proof", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: plain(text), mode, topic: ctx?.topic ?? "" }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !Array.isArray(data.claims)) {
        setState({ err: data.error || "Couldn't find sources. Try again.", upgrade: Boolean(data.upgrade) });
        return;
      }
      done.set(k, data);
      setState({ data });
      ctx?.onUsed?.();
    } catch {
      setState({ err: "No connection. Try again." });
    }
  };

  return {
    on: ctx !== null,
    open,
    state,
    toggle: () => {
      const next = !open;
      setOpen(next);
      if (next && !state.data && !state.busy) run();
    },
    retry: run,
    onUpgrade: ctx?.onUpgrade,
  };
}
export type ProofHandle = ReturnType<typeof useProof>;

/** Small icon button for a card's top-right corner. */
export function ProofIcon({ p }: { p: ProofHandle }) {
  return (
    <button type="button" className={`proof-btn ${p.open ? "on" : ""}`} aria-label="Find sources that back this up" title="📎 References: real sources that back this up" onClick={(e) => { e.stopPropagation(); p.toggle(); }}>
      📎
    </button>
  );
}

/** A labeled pill button: "📎 Proof" or "🔍 Prove it wrong". */
export function ProofPill({ p, mode }: { p: ProofHandle; mode: ProofMode }) {
  return (
    <button type="button" className={`proof-pill ${mode} ${p.open ? "on" : ""}`} onClick={(e) => { e.stopPropagation(); p.toggle(); }}>
      {p.state.busy ? "Searching…" : mode === "back" ? "📎 References" : "🔍 Prove it wrong"}
    </button>
  );
}

const LABELS: Record<string, { text: string; cls: string }> = {
  YES: { text: "✅ BACKED UP", cls: "v-good" },
  PARTLY: { text: "⚠ PARTLY TRUE", cls: "v-warn" },
  NO: { text: "❌ NOT BACKED UP · don't say it as fact", cls: "v-bad" },
  FALSE: { text: "❌ PROVEN FALSE", cls: "v-good" },
  MISLEADING: { text: "⚠ MISLEADING", cls: "v-warn" },
  TRUE: { text: "✅ THEY'RE RIGHT · attack something else", cls: "v-bad" },
  UNPROVEN: { text: "❓ UNPROVEN · ask for their source", cls: "v-none" },
};

function ClaimProof({ c }: { c: ProofClaim }) {
  const [copied, setCopied] = useState("");
  const copy = async (what: string, text: string) => {
    await copyText(text);
    setCopied(what);
    setTimeout(() => setCopied(""), 1500);
  };
  const l = LABELS[c.verdict] ?? LABELS.UNPROVEN;
  return (
    <div className="proof-claim">
      <div className={`verdict ${l.cls}`}>{l.text}</div>
      <p className="proof-what">{c.claim}</p>
      {c.says && <p className="proof-says">{c.says}</p>}
      {c.sources.length > 0 ? (
        <ul className="proof-srcs">
          {c.sources.map((s) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                <b>{s.publisher}</b>{s.age ? <span className="age"> · {ago(s.age)}</span> : null}
                <span className="proof-title">{s.title}</span>
              </a>
              {s.quote && <q>{s.quote}</q>}
              <button type="button" className="link" onClick={(e) => { e.stopPropagation(); copy(s.url, s.url); }}>{copied === s.url ? "Copied ✓" : "Copy link"}</button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">No source found for this one.</p>
      )}
      {c.sources.length > 0 && (
        <button type="button" className="btn small primary proof-copy" onClick={(e) => { e.stopPropagation(); copy("all", proofText(c)); }}>
          {copied === "all" ? "Copied ✓" : "📋 Copy line + source"}
        </button>
      )}
    </div>
  );
}

/** The sources, shown under the card. */
export function ProofPanel({ p, mode }: { p: ProofHandle; mode: ProofMode }) {
  if (!p.open) return null;
  const { busy, err, upgrade, data } = p.state;
  return (
    <div className={`proof ${mode}`} onClick={(e) => e.stopPropagation()}>
      <div className="proof-head">
        <span>{mode === "back" ? "📎 References" : "🔍 Proving it wrong"}</span>
        <button type="button" className="link" onClick={p.toggle} aria-label="Close">✕</button>
      </div>
      {busy && <p className="thinking"><span className="dot live" /> Searching for real sources…</p>}
      {err && (
        <div className="adj-err">
          {err}{" "}
          {upgrade && p.onUpgrade ? <button type="button" className="link" onClick={p.onUpgrade}>See plans</button> : <button type="button" className="link" onClick={p.retry}>Try again</button>}
        </div>
      )}
      {data && (data.claims.length === 0 ? (
        <p className="hint">{data.none || "No facts to check in this one."} No fact check used.</p>
      ) : (
        <>
          {data.claims.map((c, i) => <ClaimProof key={i} c={c} />)}
          <p className="hint proof-foot">Links come from a live web search. Open one before you rely on it.</p>
        </>
      ))}
    </div>
  );
}

/** Pill button plus its panel, for places that aren't answer cards (the SAY THIS card, "They said" lines). */
export function Proof({ text, mode }: { text: string; mode: ProofMode }) {
  const p = useProof(text, mode);
  if (!p.on || !text.trim()) return null;
  return (
    <>
      <ProofPill p={p} mode={mode} />
      <ProofPanel p={p} mode={mode} />
    </>
  );
}
