"use client";

import { createContext, useContext } from "react";
import { plain } from "@/components/Cards";

// "💬 Ask about this": any piece of info the app shows (a SAY THIS line, a reference, a corner
// question, a fact check...) can be asked about. Opens the Ask anything chat over the current
// screen with that info attached, so the debate keeps running underneath.

export type AskAboutItem = { text: string; label: string };
type Ctx = { open: (item: AskAboutItem) => void };
const AskAboutCtx = createContext<Ctx | null>(null);
export const AskAboutProvider = AskAboutCtx.Provider;

export function useAskAbout() {
  return useContext(AskAboutCtx);
}

/** Small 💬 icon for a card's corner, or a labeled pill. */
export function AskAboutButton({ text, label, pill, small }: { text: string; label: string; pill?: boolean; small?: boolean }) {
  const ctx = useAskAbout();
  if (!ctx || !text.trim()) return null;
  const open = (e: React.MouseEvent) => {
    e.stopPropagation();
    ctx.open({ text: plain(text).trim(), label });
  };
  return pill ? (
    <button type="button" className={`ask-about-pill ${small ? "small" : ""}`} onClick={open}>💬 Ask about this</button>
  ) : (
    <button type="button" className="ask-about-btn" aria-label="Ask a question about this" title="💬 Ask about this" onClick={open}>💬</button>
  );
}

/** What gets sent with each question, so the AI knows what "this" is. */
export function withAbout(item: AskAboutItem | null | undefined, question: string) {
  if (!item) return question;
  return `The debate app showed me this (${item.label}):\n"""${item.text.slice(0, 1200)}"""\n\nMy question about it: ${question}`;
}

export const ABOUT_EXAMPLES = ["Is this true? Show me the evidence", "Explain this in simple words", "What will they say back to this?", "Give me a stronger version", "Where does this number come from?"];
