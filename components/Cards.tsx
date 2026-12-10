"use client";

import { useState, type ReactNode } from "react";
import { type FbKind, Vote, useFeedbackOn, useSendFeedback } from "@/components/Feedback";
import { Agree } from "@/components/Agree";
import { PinButton, usePin } from "@/components/Pins";
import type { SourceCheck } from "@/lib/sourcecheck";
import { AdjustButton, AdjustChips, useAdjustable } from "@/components/Adjust";
import { ProofIcon, ProofPanel, useProof } from "@/components/Proof";
import { AskAboutButton } from "@/components/AskAbout";

export type Fact = { claim: string; verdict: string; key?: string; date?: string; why: string; sources: { title: string; url: string; age?: string }[]; src?: SourceCheck; url?: string };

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
  // The search sometimes gives the age as "1752 days ago": show old pages as a month and year.
  const d = s.match(/^(\d+) days? ago$/);
  const t = d ? Date.now() - Number(d[1]) * 864e5 : Date.parse(s);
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
export function CopyCard({ kind, text: original, small, best, alt, forceCopied, fb = "comeback", label, badge, onUse }: { kind?: string; text: string; small?: boolean; best?: boolean; alt?: boolean; forceCopied?: boolean; fb?: FbKind; label?: string; badge?: string; onUse?: (text: string) => void }) {
  const [done, setDone] = useState(false);
  const adj = useAdjustable(original);
  const text = adj.current;
  const proof = useProof(text, "back");
  const copied = done || forceCopied;
  const voting = useFeedbackOn();
  const pinning = usePin(text) !== null;
  const send = useSendFeedback();
  return (
    <div className={`cb-wrap ${voting ? "has-vote" : ""} ${pinning ? "has-pin" : ""} ${adj.on ? "has-adj" : ""} ${proof.on ? "has-proof" : ""}`}>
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
      {adj.adjusted && <div className="adj-tag">✎ {adj.how}</div>}
    </button>
    <span className="card-actions">
      <AskAboutButton text={text} label={label ?? kind ?? "Answer"} />
      {proof.on && <ProofIcon p={proof} />}
      {adj.on && <AdjustButton open={adj.open} onClick={adj.toggle} />}
      <PinButton text={text} kind={label ?? kind} />
      <Vote kind={fb} text={plain(text)} label={label ?? kind} />
    </span>
    <Agree key={text} text={plain(text)} />
    {adj.open && <AdjustChips text={text} onDone={adj.push} onUndo={adj.adjusted ? adj.undo : undefined} />}
    <ProofPanel p={proof} mode="back" />
    </div>
  );
}

export function verdictClass(v: string) {
  if (v.startsWith("TRUE") || v.startsWith("MOSTLY TRUE")) return "v-good";
  if (v.startsWith("FALSE") || v.startsWith("MOSTLY FALSE")) return "v-bad";
  if (v.startsWith("MISLEADING")) return "v-warn";
  return "v-none";
}

const relClass = (r: string) => (r.startsWith("HIGH") ? "v-good" : r.startsWith("LOW") ? "v-bad" : r.startsWith("MIXED") ? "v-warn" : "v-none");

/** The result of checking a link or file: how trustworthy it is, its key claims checked, and a line to say. */
export function SourceResult({ src, url, sources }: { src: SourceCheck; url?: string; sources: Fact["sources"] }) {
  return (
    <div className="src-check">
      <div className="src-head">
        <span className="src-icon">{src.kind === "link" ? "🔗" : src.kind === "image" ? "🖼" : "📄"}</span>
        <div>
          {url ? <a href={url} target="_blank" rel="noreferrer" className="src-name">{src.name}</a> : <b className="src-name">{src.name}</b>}
          {src.bias && <small>{src.bias}</small>}
        </div>
      </div>
      <div className={`verdict ${relClass(src.reliability)}`}>{src.reliability === "UNKNOWN" ? "RELIABILITY UNKNOWN" : `${src.reliability} RELIABILITY`}</div>
      {src.summary && <p className="src-sum">{src.summary}</p>}
      {src.partial && <p className="hint src-sum">⚠ This file was very long, so only the first part (about 25,000 words) was checked.</p>}
      {src.comeback && <CopyCard text={src.comeback} small best fb="fact" label="Say this" />}
      {src.claims.length > 0 && (
        <ul className="src-claims">
          {src.claims.map((c, i) => (
            <li key={i}>
              <span className={`verdict ${verdictClass(c.verdict)}`}>{c.verdict}</span>
              <b>{c.text}</b>
              {c.why && <span className="src-why">{c.why}</span>}
            </li>
          ))}
        </ul>
      )}
      {sources.length > 0 && (
        <div className="sources">
          {sources.map((s) => (
            <a key={s.url} href={s.url} target="_blank" rel="noreferrer">↗ {s.title}{s.age ? <span className="age"> · {ago(s.age)}</span> : null}</a>
          ))}
        </div>
      )}
    </div>
  );
}

export function FactResult({ fact }: { fact: Fact }) {
  if (fact.src) return <SourceResult src={fact.src} url={fact.url} sources={fact.sources} />;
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

/** The prep (cheat) sheet as a clean printable page; the browser's print screen saves it as a PDF. */
function sheetHtml(title: string, md: string) {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const bold = (s: string) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  let html = "";
  let inList = false;
  for (const raw of md.split("\n")) {
    const line = raw.trim();
    const item = /^([-*]|\d+\.)\s/.test(line);
    if (inList && !item) { html += "</ul>"; inList = false; }
    if (/^#{1,4}\s/.test(line)) html += `<h2>${bold(line.replace(/^#+\s*/, ""))}</h2>`;
    else if (item) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${bold(line.replace(/^([-*]|\d+\.)\s*/, ""))}</li>`; }
    else if (line) html += `<p>${bold(line)}</p>`;
  }
  if (inList) html += "</ul>";
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:15px/1.45 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111;max-width:760px;margin:24px auto;padding:0 18px}h1{font-size:22px;margin:0 0 4px}.sub{color:#666;margin:0 0 16px;font-size:13px}h2{font-size:17px;margin:18px 0 6px;border-bottom:1px solid #ddd;padding-bottom:3px}ul{margin:4px 0 8px;padding-left:20px}li{margin:3px 0}strong{background:#fff3a8}@media print{body{margin:0}.noprint{display:none}h2{break-after:avoid}li{break-inside:avoid}}.noprint{margin:0 0 16px}.noprint button{font-size:15px;padding:8px 14px;border-radius:8px;border:1px solid #999;background:#f4f4f4}</style></head>
<body><div class="noprint"><button onclick="print()">Save as PDF / Print</button></div><h1>${esc(title)}</h1><p class="sub">Debate Coach cheat sheet · ${new Date().toLocaleDateString()}</p>${html}<script>setTimeout(function(){print()},400)</script></body></html>`;
}

export function SheetExport({ md, title }: { md: string; title: string }) {
  const name = (title || "cheat-sheet").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "cheat-sheet";
  const download = (data: string, type: string, ext: string) => {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const pdf = () => {
    const html = sheetHtml(title || "Cheat sheet", md);
    const w = window.open("", "_blank");
    if (w) {
      w.document.open();
      w.document.write(html);
      w.document.close();
    } else download(html, "text/html", "html"); // pop-ups blocked: save the page; open it and print to PDF
  };
  return (
    <div className="sheet-export">
      <button className="btn small primary" onClick={pdf}>📄 Save as PDF</button>
      <button className="btn small" onClick={() => download(`# ${title}\n\n${md}\n`, "text/plain", "txt")}>⬇ Download</button>
    </div>
  );
}
