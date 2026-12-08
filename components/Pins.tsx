"use client";

import { createContext, useContext, useState } from "react";
import { Rich, copyText, plain } from "@/components/Cards";

// Pinned arguments: one tap to pin, always visible on the live screen, never replaced by refreshes.

export type Pin = { text: string; kind?: string };
type Ctx = { pins: Pin[]; toggle: (p: Pin) => void };
const PinCtx = createContext<Ctx | null>(null);
export const PinProvider = PinCtx.Provider;

export function usePin(text: string) {
  const ctx = useContext(PinCtx);
  if (!ctx) return null;
  const key = plain(text);
  return { pinned: ctx.pins.some((p) => plain(p.text) === key), toggle: (kind?: string) => ctx.toggle({ text, kind }) };
}

/** 📌 button. Renders nothing outside the live screen. */
export function PinButton({ text, kind, compact }: { text: string; kind?: string; compact?: boolean }) {
  const pin = usePin(text);
  if (!pin) return null;
  return (
    <button
      type="button"
      className={`pin-btn ${pin.pinned ? "on" : ""} ${compact ? "compact" : ""}`}
      aria-label={pin.pinned ? "Unpin" : "Pin"}
      onClick={(e) => {
        e.stopPropagation();
        pin.toggle(kind);
      }}
    >
      📌
    </button>
  );
}

/** The pinned strip: tap a pin to copy it, × to remove, + to add your own. */
export function PinnedStrip({ pins, onRemove, onAdd }: { pins: Pin[]; onRemove: (p: Pin) => void; onAdd: (text: string) => void }) {
  const [adding, setAdding] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <div className="pinned">
      <div className="pinned-head">
        📌 Pinned
        {adding === null && <button className="pin-add" onClick={() => setAdding("")}>+ Add my own</button>}
      </div>
      {adding !== null && (
        <form className="pin-form" onSubmit={(e) => { e.preventDefault(); if (adding.trim()) onAdd(adding.trim()); setAdding(null); }}>
          <input autoFocus value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Type an argument + Enter" enterKeyHint="done" maxLength={300} />
          <button type="button" className="x" onClick={() => setAdding(null)}>×</button>
        </form>
      )}
      {pins.length === 0 && adding === null && <p className="hint" style={{ margin: "2px 0 0" }}>Tap 📌 on any answer to keep it here.</p>}
      <div className="pin-list">
      {pins.map((p) => (
        <div key={p.text} className={`pin-item ${copied === p.text ? "copied" : ""}`}>
          <button className="pin-text" onClick={async () => { await copyText(plain(p.text)); setCopied(p.text); setTimeout(() => setCopied(null), 1200); }}>
            {copied === p.text ? "Copied ✓ " : ""}<Rich text={p.text} />
          </button>
          <button className="x" aria-label="Unpin" onClick={() => onRemove(p)}>×</button>
        </div>
      ))}
      </div>
    </div>
  );
}
