"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { ADJUSTS, CUSTOM_MAX, MY_ADJUSTS_KEEP, MY_ADJUSTS_KEY, readMyAdjusts, type AdjustId } from "@/lib/adjust";
import type { Prefs } from "@/lib/prefs";
import { onSettingSynced, settingChanged } from "@/lib/syncClient";

// "Adjust it": one tap rewrites an answer the user's way (shorter, harsher, funnier... or typed in their own words).

type Ctx = { topic: string; side: string; prefs: Prefs; onUpgrade?: () => void };
const AdjustCtx = createContext<Ctx | null>(null);
export const AdjustProvider = AdjustCtx.Provider;
export const useAdjustOn = () => useContext(AdjustCtx) !== null;

/** The user's own saved "my way" instructions (also synced to their account). */
function useMyAdjusts() {
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    setList(readMyAdjusts(localStorage.getItem(MY_ADJUSTS_KEY)));
    return onSettingSynced(MY_ADJUSTS_KEY, (v) => setList(readMyAdjusts(v)));
  }, []);
  const remember = (s: string) => {
    const next = [s, ...list.filter((x) => x.toLowerCase() !== s.toLowerCase())].slice(0, MY_ADJUSTS_KEEP);
    setList(next);
    localStorage.setItem(MY_ADJUSTS_KEY, JSON.stringify(next));
    settingChanged();
  };
  const forget = (s: string) => {
    const next = list.filter((x) => x !== s);
    setList(next);
    localStorage.setItem(MY_ADJUSTS_KEY, JSON.stringify(next));
    settingChanged();
  };
  return { list, remember, forget };
}

/**
 * A row of one-tap changes for an answer. `onDone` gets the rewritten text.
 * `they` is what the opponent said, when known, so the rewrite still answers it.
 */
export function AdjustChips({ text, they, onDone, onUndo, undoLabel }: { text: string; they?: string; onDone: (text: string, how: string) => void; onUndo?: () => void; undoLabel?: string }) {
  const ctx = useContext(AdjustCtx);
  const mine = useMyAdjusts();
  const [busy, setBusy] = useState<string>("");
  const [err, setErr] = useState("");
  const [upgrade, setUpgrade] = useState(false);
  const [typing, setTyping] = useState(false);
  const [custom, setCustom] = useState("");
  if (!ctx) return null;

  const run = async (change: AdjustId, label: string, typed = "") => {
    if (busy) return;
    setBusy(label);
    setErr("");
    setUpgrade(false);
    try {
      const r = await fetch("/api/adjust", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, they, change, custom: typed, topic: ctx.topic, side: ctx.side, prefs: ctx.prefs }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.text) {
        setUpgrade(Boolean(data.upgrade));
        throw new Error(data.error || "Couldn't change it. Try again.");
      }
      if (typed) mine.remember(typed);
      setTyping(false);
      setCustom("");
      onDone(data.text, label);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const chip = (key: string, label: string, onClick: () => void, cls = "") => (
    <button key={key} type="button" className={`adj-chip ${cls} ${busy === label ? "busy" : ""}`} disabled={!!busy && busy !== label} onClick={(e) => { e.stopPropagation(); onClick(); }}>
      {busy === label ? "Changing…" : label}
    </button>
  );

  return (
    <div className="adj" onClick={(e) => e.stopPropagation()}>
      <div className="adj-row">
        {onUndo && chip("undo", undoLabel ?? "↶ Undo", onUndo, "undo")}
        {mine.list.map((m) => chip(`m:${m}`, `✍ ${m}`, () => run("custom", `✍ ${m}`, m), "mine"))}
        {ADJUSTS.slice(0, 4).map((a) => chip(a.id, a.label, () => run(a.id, a.label)))}
        {chip("type", typing ? "✕ Close" : "✍ My way…", () => setTyping((t) => !t), "type")}
        {ADJUSTS.slice(4).map((a) => chip(a.id, a.label, () => run(a.id, a.label)))}
      </div>
      {typing && (
        <form
          className="adj-form"
          onSubmit={(e) => {
            e.preventDefault();
            const s = custom.trim();
            if (s) run("custom", `✍ ${s}`, s);
          }}
        >
          <input
            autoFocus
            value={custom}
            maxLength={CUSTOM_MAX}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder="How should it change? e.g. mention the Bible, sound like a lawyer"
            enterKeyHint="send"
          />
          <button className="btn small primary" disabled={!custom.trim() || !!busy}>{busy ? "…" : "Go"}</button>
        </form>
      )}
      {err && (
        <div className="adj-err">
          {err} {upgrade && ctx.onUpgrade && <button type="button" className="link" onClick={ctx.onUpgrade}>See plans</button>}
        </div>
      )}
    </div>
  );
}

/** For any answer card: a small ✎ button that opens the change chips. Keeps the earlier versions for Undo. */
export function useAdjustable(text: string) {
  const on = useAdjustOn();
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<{ text: string; how: string }[]>([]);
  // A new answer in the same card starts fresh.
  useEffect(() => { setVersions([]); }, [text]);
  const current = versions.length ? versions[versions.length - 1].text : text;
  const how = versions.length ? versions[versions.length - 1].how : "";
  return {
    on,
    open,
    toggle: () => setOpen((o) => !o),
    current,
    how,
    adjusted: versions.length > 0,
    push: (t: string, h: string) => setVersions((v) => [...v, { text: t, how: h }]),
    undo: () => setVersions((v) => v.slice(0, -1)),
  };
}

export function AdjustButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`adj-btn ${open ? "on" : ""}`} aria-label="Change this answer" title="Change it: shorter, harsher, funnier, your way" onClick={(e) => { e.stopPropagation(); onClick(); }}>
      ✎
    </button>
  );
}
