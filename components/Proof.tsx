"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { ago, copyText, plain } from "@/components/Cards";
import { AskAboutButton } from "@/components/AskAbout";
import { proofText, type ProofClaim, type ProofMode, type ProofResult } from "@/lib/proof";

// "📎 Proof" on the user's own answers and "🔍 Prove it wrong" on what the opponent said:
// real, web-searched sources (publisher, date, the words on the page) the user can show on stream.

type Ctx = {
  topic: string;
  onUpgrade?: () => void;
  onUsed?: () => void;
  /** A new or changed result, so the debate can keep it in its history. */
  onResult?: (mode: ProofMode, text: string, data: ProofResult) => void;
};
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

  const post = async (body: object) => {
    const r = await fetch("/api/proof", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, topic: ctx?.topic ?? "", ...body }),
    });
    return { r, data: await r.json().catch(() => ({})) };
  };

  /** "Find a different source" for one claim: searches again, skipping every page already shown. */
  const another = async (i: number): Promise<string> => {
    const cur = state.data;
    const c = cur?.claims[i];
    if (!cur || !c) return "";
    const seen = [...new Set([...(c.seen ?? []), ...c.sources.map((s) => s.url)])];
    try {
      const { r, data } = await post({ text: `${c.claim}${c.says ? `\n(${c.says})` : ""}`, exclude: seen });
      if (!r.ok || !Array.isArray(data.claims)) return data.error || "Couldn't search again. Try again.";
      const found: ProofClaim | undefined = (data.claims as ProofClaim[]).find((x) => x.sources.length);
      if (!found) return "No other good source found. These are the best ones.";
      const next: ProofResult = { ...cur, claims: cur.claims.map((x, j) => (j === i ? { ...found, claim: c.claim, seen } : x)) };
      done.set(keyOf(mode, text), next);
      setState({ data: next });
      ctx?.onUsed?.();
      ctx?.onResult?.(mode, plain(text), next);
      return "";
    } catch {
      return "No connection. Try again.";
    }
  };

  const run = async () => {
    const k = keyOf(mode, text);
    const have = done.get(k);
    if (have) return setState({ data: have });
    setState({ busy: true });
    try {
      const { r, data } = await post({ text: plain(text) });
      if (!r.ok || !Array.isArray(data.claims)) {
        setState({ err: data.error || "Couldn't find sources. Try again.", upgrade: Boolean(data.upgrade) });
        return;
      }
      done.set(k, data);
      setState({ data });
      ctx?.onUsed?.();
      ctx?.onResult?.(mode, plain(text), data);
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
    another,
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

function ClaimProof({ c, onAnother }: { c: ProofClaim; onAnother?: () => Promise<string> }) {
  const [copied, setCopied] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const again = async () => {
    setBusy(true);
    setErr("");
    setErr((await onAnother?.()) ?? "");
    setBusy(false);
  };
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
      <div className="proof-acts">
        {c.sources.length > 0 && (
          <button type="button" className="btn small primary proof-copy" onClick={(e) => { e.stopPropagation(); copy("all", proofText(c)); }}>
            {copied === "all" ? "Copied ✓" : "📋 Copy line + source"}
          </button>
        )}
        {onAnother && (
          <button type="button" className="btn small proof-again" disabled={busy} onClick={(e) => { e.stopPropagation(); again(); }}>
            {busy ? "Searching…" : "🔄 Find a different source"}
          </button>
        )}
        <AskAboutButton text={proofText(c)} label="Reference" pill small />
      </div>
      {err && <p className="adj-err">{err}</p>}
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
          {data.claims.map((c, i) => <ClaimProof key={i} c={c} onAnother={() => p.another(i)} />)}
          <p className="hint proof-foot">Links come from a live web search: tap one to open it. Not a good source? Tap 🔄 to find a different one (uses 1 fact check).</p>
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

/** A saved result, for History: same look, no new searches. */
export function ProofSaved({ mode, text, claims }: { mode: ProofMode; text: string; claims: ProofClaim[] }) {
  return (
    <div className={`proof ${mode}`}>
      <div className="proof-head"><span>{mode === "back" ? "📎 References for" : "🔍 Proving wrong"}: <i style={{ fontWeight: 400 }}>{text.length > 160 ? text.slice(0, 160) + "…" : text}</i></span></div>
      {claims.map((c, i) => <ClaimProof key={i} c={c} />)}
    </div>
  );
}
