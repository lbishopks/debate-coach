import type Anthropic from "@anthropic-ai/sdk";

export type Source = { title: string; url: string; age?: string };

/** The text of a web-search answer, plus the sources it cited (or the top results if it cited none). */
export function textAndSources(content: Anthropic.Beta.Messages.BetaContentBlock[], max = 4) {
  let text = "";
  const sources: Source[] = [];
  const seen = new Set<string>();
  // How old each search result is (shown next to the source), when the search tool knows.
  const ages = new Map<string, string>();
  for (const block of content) {
    if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const r of block.content) if (r.page_age) ages.set(r.url, r.page_age);
    }
  }
  const add = (url?: string | null, title?: string | null) => {
    if (url && !seen.has(url)) {
      seen.add(url);
      sources.push({ url, title: title || url, age: ages.get(url) });
    }
  };
  for (const block of content) {
    if (block.type === "text") {
      text += block.text;
      for (const c of block.citations ?? []) {
        if (c.type === "web_search_result_location") add(c.url, c.title);
      }
    }
  }
  if (sources.length === 0) {
    // No citations: show the top search results, wherever they sit (plain search results, or
    // results the AI filtered with code).
    const walk = (v: unknown, depth: number) => {
      if (!v || typeof v !== "object" || depth > 6 || sources.length >= 3) return;
      if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
      const o = v as Record<string, unknown>;
      if (typeof o.url === "string" && /^https?:\/\//.test(o.url)) {
        if (typeof o.page_age === "string") ages.set(o.url, o.page_age);
        add(o.url, typeof o.title === "string" ? o.title : null);
      }
      for (const k of Object.keys(o)) if (typeof o[k] === "object") walk(o[k], depth + 1);
    };
    for (const block of content) if (block.type !== "text" && block.type !== "server_tool_use") walk(block, 0);
  }
  return { text, sources: sources.slice(0, max) };
}
