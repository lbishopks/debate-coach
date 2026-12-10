"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { SignInButton } from "@clerk/nextjs";
import { CopyCard, FactResult, ScorecardView, Sheet, SheetExport, copyText } from "@/components/Cards";
import { ProofSaved } from "@/components/Proof";
import {
  type Debate,
  subjectAt,
  type DebateSummary,
  debateAsText,
  deleteDebate,
  getDebate,
  listDebates,
  moveOldDebates,
  speakerName,
} from "@/lib/history";

function when(t: number) {
  const d = new Date(t);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" }) +
    " · " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

const minutes = (d: { startedAt: number; endedAt: number }) => `${Math.max(1, Math.round((d.endedAt - d.startedAt) / 60000))} min`;
const ICON = { live: "🎙", fact: "🔎", prep: "📝" } as const;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

type Group = {
  subject: string;
  asks: NonNullable<Debate["asks"]>;
  facts: Debate["facts"];
  comebacks: Debate["comebacks"];
  proofs: NonNullable<Debate["proofs"]>;
  chats: NonNullable<Debate["chats"]>;
};

/** Everything in a debate, grouped by the subject it was about (in the order the subjects came up). */
function groupBySubject(d: Debate): Group[] {
  const groups = new Map<string, Group>();
  const key = (s: string) => s.trim().toLowerCase();
  const get = (s: string) => {
    const k = key(s || d.topic);
    if (!groups.has(k)) groups.set(k, { subject: s || d.topic, asks: [], facts: [], comebacks: [], proofs: [], chats: [] });
    return groups.get(k)!;
  };
  for (const s of d.subjects ?? []) get(s.topic); // keep the order they came up in
  for (const a of d.asks ?? []) get(subjectAt(d, a.t)).asks.push(a);
  for (const f of d.facts) get(subjectAt(d, f.t)).facts.push(f);
  for (const b of d.comebacks) get(subjectAt(d, b.t)).comebacks.push(b);
  for (const p of d.proofs ?? []) get(p.subject || subjectAt(d, p.t)).proofs.push(p);
  for (const c of d.chats ?? []) get(c.subject || subjectAt(d, c.t)).chats.push(c);
  const all = [...groups.values()];
  const used = all.filter((g) => g.asks.length || g.facts.length || g.comebacks.length || g.proofs.length || g.chats.length);
  return used.length ? used : all.slice(0, 1);
}

function SubjectSection({ g, many, live }: { g: Group; many: boolean; live: boolean }) {
  const nComebacks = g.comebacks.reduce((n, b) => n + b.items.length, 0);
  return (
    <section className={many ? "subject-section" : ""}>
      {many && <h2 className="subject-head">🗂 {g.subject}</h2>}
      {g.asks.length > 0 && (
        <div className="card">
          <h2>Your questions and arguments ({g.asks.length})</h2>
          {g.asks.map((a, i) => (
            <div key={i} className="hist-fact">
              <p className="hint" style={{ margin: "0 0 4px" }}>{a.kind === "argument" ? "💪 You argued: " : "❓ You asked: "}<b>{a.question}</b></p>
              <CopyCard kind={a.date || (a.kind === "argument" ? "Stronger" : "Answer")} text={[a.answer, ...a.points.map((p) => "• " + p)].join("\n")} small />
              {a.sources.length > 0 && (
                <p className="hint" style={{ margin: "4px 0 0" }}>
                  {a.sources.map((s, j) => <a key={j} href={s.url} target="_blank" rel="noreferrer" style={{ marginRight: 8 }}>{s.title}</a>)}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
      {g.proofs.length > 0 && (
        <div className="card">
          <h2>References ({g.proofs.length})</h2>
          {g.proofs.map((p, i) => <div key={i} className="hist-fact"><ProofSaved mode={p.mode} text={p.text} claims={p.claims} /></div>)}
        </div>
      )}
      {g.chats.length > 0 && (
        <div className="card">
          <h2>Ask about this ({g.chats.length})</h2>
          {g.chats.map((c, i) => (
            <div key={i} className="hist-fact">
              <div className="about-box"><span className="about-label">💬 About · {c.about.label}</span><p>{c.about.text}</p></div>
              {c.turns.map((u, j) => (
                <div key={j} style={{ marginTop: 8 }}>
                  <p className="hint" style={{ margin: "0 0 4px" }}>❓ You asked: <b>{u.q}</b></p>
                  <CopyCard kind="Answer" text={u.a} small />
                  {u.sources.length > 0 && (
                    <p className="hint" style={{ margin: "4px 0 0" }}>
                      {u.sources.map((s, k) => <a key={k} href={s.url} target="_blank" rel="noreferrer" style={{ marginRight: 8 }}>{s.title}</a>)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {g.facts.length > 0 && (
        <div className="card">
          <h2>Fact checks ({g.facts.length})</h2>
          {g.facts.map((f, i) => <div key={i} className="hist-fact"><FactResult fact={f} /></div>)}
        </div>
      )}
      {live && (nComebacks > 0 || !many) && (
        <div className="card">
          <h2>Comebacks ({nComebacks})</h2>
          {g.comebacks.length === 0 && <p className="hint">No comebacks{many ? " on this subject" : " in this debate"}.</p>}
          {g.comebacks.map((b, i) => (
            <div key={i}>
              <p className="hint hist-time">
                {new Date(b.t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })}
                {b.claim ? <> · They said: <b>{b.claim}</b></> : null}
              </p>
              {b.items.map((c, j) => <CopyCard key={j} kind={c.kind} text={c.text} small best={j === 0 && b.items.length > 1} />)}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function details(d: DebateSummary) {
  if (d.kind === "fact") return "Fact check";
  if (d.kind === "prep") return "Prep sheet";
  const bits = [minutes(d), plural(d.lines, "line"), plural(d.comebacks, "comeback")];
  if (d.facts) bits.push(plural(d.facts, "fact check"));
  return bits.join(" · ");
}

/** Shows the search words in bold inside a snippet. */
function Marked({ text, q }: { text: string; q: string }) {
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  if (!words.length) return <>{text}</>;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return <>{text.split(re).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <span key={i}>{p}</span>))}</>;
}

export default function HistoryPage() {
  const [list, setList] = useState<DebateSummary[] | null>(null);
  const [keep, setKeep] = useState(0);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [needLogin, setNeedLogin] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [open, setOpen] = useState<Debate | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const moved = useRef(false);

  // Load (or search) the list. Typing waits a moment so every key press isn't a search.
  useEffect(() => {
    let stop = false;
    const id = setTimeout(async () => {
      try {
        if (!moved.current) {
          moved.current = true;
          await moveOldDebates();
        }
        const data = await listDebates(q);
        if (stop) return;
        setList(data.items);
        setKeep(data.keep);
        setErr("");
      } catch (e) {
        if (stop) return;
        const msg = (e as Error).message;
        setNeedLogin(/log in/i.test(msg));
        setErr(msg);
        setList([]);
      }
    }, q ? 350 : 0);
    return () => {
      stop = true;
      clearTimeout(id);
    };
  }, [q]);

  useEffect(() => {
    const fromHash = () => setOpenId(location.hash.slice(1) || null);
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  useEffect(() => {
    setOpen(null);
    if (!openId) return;
    getDebate(openId).then(setOpen, (e) => setErr((e as Error).message));
  }, [openId]);

  if (openId) {
    if (!open) {
      return (
        <div className="wrap" style={{ maxWidth: 760 }}>
          <header><button className="link" onClick={() => { location.hash = ""; }}>← All sessions</button></header>
          <p className="hint">{err || "Loading…"}</p>
        </div>
      );
    }
    const turns: { sp?: number; text: string }[] = [];
    for (const l of open.lines) {
      const prev = turns.at(-1);
      if (prev && prev.sp === l.speaker) prev.text += " " + l.text;
      else turns.push({ sp: l.speaker, text: l.text });
    }
    const kind = open.kind ?? "live";
    return (
      <div className="wrap" style={{ maxWidth: 760 }}>
        <header>
          <button className="link" onClick={() => { location.hash = ""; }}>← All sessions</button>
        </header>
        <h1 className="screen-title">{ICON[kind]} {open.topic || "Debate"}</h1>
        <p className="sub">
          {open.side ? `You: ${open.side} · ` : ""}{when(open.startedAt)}{kind === "live" ? ` · ${minutes(open)}` : ""}
        </p>
        {(open.subjects?.length ?? 0) > 1 && (
          <p className="hint subject-list">🗂 Subjects: {open.subjects!.map((x) => x.topic).join(" → ")}</p>
        )}
        {kind === "live" && (
          <a className="btn primary big" href={`/?continue=${encodeURIComponent(open.id)}`} style={{ display: "block", textAlign: "center", textDecoration: "none", marginBottom: 10 }}>
            ▶ Continue this debate
          </a>
        )}
        <div className="row" style={{ marginBottom: 12 }}>
          <button className="btn" onClick={async () => { await copyText(debateAsText(open)); setCopiedAll(true); setTimeout(() => setCopiedAll(false), 1500); }}>
            {copiedAll ? "Copied ✓" : "📋 Copy everything"}
          </button>
          <button className="btn" onClick={async () => {
            if (!confirm("Delete this? This can't be undone.")) return;
            await deleteDebate(open.id).catch(() => {});
            setList((l) => l?.filter((x) => x.id !== open.id) ?? l);
            location.hash = "";
          }}>🗑 Delete</button>
        </div>

        {open.scorecard && (
          <div className="card">
            <h2>Scorecard</h2>
            <ScorecardView card={open.scorecard} />
          </div>
        )}

        {open.prep && (
          <div className="card">
            <h2>Prep sheet</h2>
            {open.notes && <p className="hint">Your notes: {open.notes}</p>}
            <SheetExport md={open.prep} title={`${open.topic || "Debate"}${open.side ? ` (${open.side})` : ""}`} />
            <Sheet md={open.prep} />
          </div>
        )}

        {open.pins && open.pins.length > 0 && (
          <div className="card">
            <h2>Pinned ({open.pins.length})</h2>
            {open.pins.map((p, i) => <CopyCard key={i} text={p} small />)}
          </div>
        )}

        {groupBySubject(open).map((g) => (
          <SubjectSection key={g.subject} g={g} many={(open.subjects?.length ?? 0) > 1} live={kind === "live"} />
        ))}

        {kind === "live" && (
          <div className="card">
            <h2>Transcript</h2>
            <div className="transcript hist-transcript">
              {turns.length === 0 && "Nothing was heard in this debate."}
              {turns.map((tn, i) =>
                tn.sp === undefined ? (
                  <span key={i}>{tn.text} </span>
                ) : (
                  <div key={i} style={{ marginBottom: 4 }}>
                    <b style={{ color: tn.sp === open.me ? "var(--accent2)" : "var(--accent)" }}>{speakerName(tn.sp, open.me)}:</b> {tn.text}
                  </div>
                )
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="wrap" style={{ maxWidth: 640 }}>
      <header>
        <Link className="link" href="/">← Back</Link>
      </header>
      <h1 className="screen-title">Your history</h1>
      <p className="sub">Every debate is saved with its full transcript, plus your fact checks and prep sheets.</p>

      {needLogin ? (
        <div className="card empty">
          Log in to see your saved sessions.
          <br />
          <SignInButton mode="modal">
            <button className="btn primary" style={{ marginTop: 14 }}>Log in</button>
          </SignInButton>
        </div>
      ) : (
        <>
          <input
            className="hist-search"
            type="search"
            placeholder="🔍 Search words, topics or dates (e.g. abortion, march)"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus={false}
          />
          {err && <p className="error">{err}</p>}
          {list === null ? (
            <p className="hint">Loading…</p>
          ) : list.length === 0 ? (
            q ? (
              <p className="hint">Nothing matches “{q}”.</p>
            ) : (
              <div className="card empty">
                Nothing saved yet. Go live, run a fact check or build a prep sheet and it shows up here.
                <br />
                <Link className="btn primary" href="/" style={{ display: "inline-block", marginTop: 14, textDecoration: "none" }}>Start</Link>
              </div>
            )
          ) : (
            list.map((d) => (
              <a key={d.id} className="hist-item" href={`#${d.id}`}>
                <b>{ICON[d.kind]} {d.subjects?.length ? d.subjects.join(" → ") : d.topic || "Debate"}</b>
                <span>{when(d.startedAt)} · {details(d)}</span>
                {d.snippet && <span className="hist-snippet"><Marked text={d.snippet} q={q} /></span>}
              </a>
            ))
          )}
          {keep > 0 && keep < 1000 && (
            <p className="hint">Your plan keeps your last {keep} sessions. {keep <= 3 ? "Upgrade to keep more." : ""}</p>
          )}
        </>
      )}
    </div>
  );
}
