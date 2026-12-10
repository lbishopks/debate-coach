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
  // Every page the searches returned, wherever it sits in the answer (plain search results, or
  // results the AI filtered with code). Only these real pages are ever shown as sources.
  const found = new Map<string, { url: string; title: string; age?: string }>();
  const walk = (v: unknown, depth: number) => {
    if (!v || typeof v !== "object" || depth > 6) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    const o = v as Record<string, unknown>;
    if (typeof o.url === "string" && /^https?:\/\//.test(o.url) && !found.has(o.url)) {
      found.set(o.url, { url: o.url, title: typeof o.title === "string" && o.title ? o.title : o.url, age: typeof o.page_age === "string" ? o.page_age : undefined });
    }
    for (const k of Object.keys(o)) if (k !== "citations" && typeof o[k] === "object") walk(o[k], depth + 1);
  };
  for (const b of content) if (b.type !== "text") walk(b, 0);
  const ages = new Map<string, string>();
  for (const r of found.values()) if (r.age) ages.set(r.url, r.age);
  let text = "";
  const cites: { at: number; url: string; title: string; quote: string }[] = [];
  for (const b of content) {
    if (b.type !== "text") continue;
    text += b.text;
    for (const c of (b.citations ?? []) as unknown as Record<string, unknown>[]) {
      const url = typeof c.url === "string" ? c.url : typeof c.source === "string" && /^https?:\/\//.test(c.source) ? c.source : "";
      if (!url) continue;
      const title = typeof c.title === "string" && c.title ? c.title : found.get(url)?.title || url;
      cites.push({ at: text.length, url, title, quote: clean(typeof c.cited_text === "string" ? c.cited_text : "") });
    }
  }

  const none = text.match(/NONE:\s*(.+)/);
  const starts: number[] = [];
  for (const m of text.matchAll(/CLAIM:/g)) starts.push(m.index!);
  if (!starts.length) return { mode, claims: [], none: none ? clean(none[1]) : "No facts to check in this one." };

  const allowed = mode === "back" ? BACK_VERDICTS : REFUTE_VERDICTS;
  const used = new Set<string>();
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
    const says = get("SAYS").replace(/\*\*/g, "");
    // No citation for this claim: use the search results it names (e.g. "per Newsweek" -> newsweek.com).
    if (!sources.length) for (const r of pickByName(found, `${says} ${get("CLAIM")}`, used)) sources.push({ ...r, publisher: publisherOf(r.url) });
    for (const x of sources) used.add(x.url);
    return { claim: get("CLAIM"), verdict, says, sources: sources.slice(0, 3) };
  });
  // Still nothing for a claim: give it the unused search results that share the most words with it.
  for (const c of claims) {
    if (c.sources.length) continue;
    const said = new Set(words(`${c.claim} ${c.says}`));
    const ranked = [...found.values()]
      .filter((r) => !used.has(r.url))
      .map((r) => ({ r, n: words(`${r.title} ${publisherOf(r.url)}`).filter((w) => said.has(w)).length }))
      .filter((x) => x.n >= 2)
      .sort((a, b) => b.n - a.n)
      .map((x) => x.r);
    for (const r of ranked.slice(0, 2)) {
      used.add(r.url);
      c.sources.push({ url: r.url, title: r.title, publisher: publisherOf(r.url), age: r.age });
    }
  }
  return { mode, claims: claims.filter((c) => c.claim) };
}

const STOP = new Set(["www", "com", "org", "gov", "edu", "net", "news", "the", "and", "for", "with", "from", "that", "this", "law", "html"]);
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));

/** Search results whose site or title the line mentions, best match first (at most 2). */
function pickByName(found: Map<string, { url: string; title: string; age?: string }>, line: string, used: Set<string>) {
  const said = new Set(words(line));
  return [...found.values()]
    .filter((r) => !used.has(r.url))
    .map((r) => {
      const site = words(publisherOf(r.url)).filter((w) => said.has(w)).length * 3;
      const title = words(r.title).filter((w) => said.has(w)).length;
      return { r, score: site + title };
    })
    .filter((x) => x.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map((x) => x.r);
}

/** Text to paste in a chat: the line, then each source with its publisher and date. */
export function proofText(c: ProofClaim) {
  const src = c.sources.map((s) => `${s.publisher}${s.age ? ` (${s.age})` : ""}: ${s.url}`).join("\n");
  return src ? `${c.says}\nSource: ${src}` : c.says;
}
