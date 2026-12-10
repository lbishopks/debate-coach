// "Proof": real, web-searched sources that back up the user's claims ("back")
// or show that the opponent's claim is wrong ("refute"). Shared by /api/proof and components/Proof.tsx.
import type Anthropic from "@anthropic-ai/sdk";

export type ProofMode = "back" | "refute";

export type ProofSource = {
  url: string;
  title: string;
  publisher: string; // e.g. "pewresearch.org"
  age?: string; // when the page is from, if the search knows
  quote?: string; // the words on that page the answer is based on
};

export type ProofClaim = {
  claim: string;
  /** back: YES | PARTLY | NO. refute: FALSE | MISLEADING | TRUE | UNPROVEN. */
  verdict: string;
  says: string; // one line the user can say, with the number or fact
  sources: ProofSource[];
  /** Pages the user already turned down with "Find a different source". */
  seen?: string[];
};

export type ProofResult = { mode: ProofMode; claims: ProofClaim[]; none?: string };

export const BACK_VERDICTS = ["YES", "PARTLY", "NO"];
export const REFUTE_VERDICTS = ["FALSE", "MISLEADING", "TRUE", "UNPROVEN"];

export function publisherOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "source";
  }
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Reads the AI's answer. Each claim's sources are only the pages the AI actually cited for it
 * (taken from the web search results, so the links are real, never typed in by the AI).
 */
export function parseProof(content: Anthropic.Beta.Messages.BetaContentBlock[], mode: ProofMode): ProofResult {
  const ages = new Map<string, string>();
  for (const b of content) {
    if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
      for (const r of b.content) if (r.page_age) ages.set(r.url, r.page_age);
    }
  }
  let text = "";
  const cites: { at: number; url: string; title: string; quote: string }[] = [];
  for (const b of content) {
    if (b.type !== "text") continue;
    text += b.text;
    for (const c of b.citations ?? []) {
      if (c.type === "web_search_result_location" && c.url) cites.push({ at: text.length, url: c.url, title: c.title || c.url, quote: clean(c.cited_text || "") });
    }
  }

  const none = text.match(/NONE:\s*(.+)/);
  const starts: number[] = [];
  for (const m of text.matchAll(/CLAIM:/g)) starts.push(m.index!);
  if (!starts.length) return { mode, claims: [], none: none ? clean(none[1]) : "No facts to check in this one." };

  const allowed = mode === "back" ? BACK_VERDICTS : REFUTE_VERDICTS;
  const claims: ProofClaim[] = starts.slice(0, 3).map((s, i) => {
    const end = starts[i + 1] ?? text.length;
    const part = text.slice(s, end);
    const get = (label: string) => {
      const m = part.match(new RegExp(`${label}:\\s*([\\s\\S]*?)(?=\\n\\s*[A-Z]+:|$)`));
      return m ? clean(m[1]) : "";
    };
    const v = get("VERDICT").toUpperCase();
    const verdict = allowed.find((a) => v.startsWith(a)) ?? (mode === "back" ? "PARTLY" : "UNPROVEN");
    const sources: ProofSource[] = [];
    for (const c of cites) {
      if (c.at <= s || c.at > end) continue;
      const have = sources.find((x) => x.url === c.url);
      if (have) {
        if (!have.quote && c.quote) have.quote = c.quote;
        continue;
      }
      sources.push({ url: c.url, title: c.title, publisher: publisherOf(c.url), age: ages.get(c.url), quote: c.quote ? c.quote.slice(0, 280) : undefined });
    }
    return { claim: get("CLAIM"), verdict, says: get("SAYS").replace(/\*\*/g, ""), sources: sources.slice(0, 3) };
  });
  return { mode, claims: claims.filter((c) => c.claim) };
}

/** Text to paste in a chat: the line, then each source with its publisher and date. */
export function proofText(c: ProofClaim) {
  const src = c.sources.map((s) => `${s.publisher}${s.age ? ` (${s.age})` : ""}: ${s.url}`).join("\n");
  return src ? `${c.says}\nSource: ${src}` : c.says;
}
