"use client";

// "Ask anything": a simple chat for questions and info requests (facts, numbers, background,
// sources, both sides). Follow-ups remember the conversation. Answers stream in as they are written.
import { Proof } from "@/components/Proof";
import { ABOUT_EXAMPLES, type AskAboutItem, withAbout } from "@/components/AskAbout";
import { useEffect, useRef, useState } from "react";
import { Rich, ago, copyText, plain } from "@/components/Cards";
import type { Source } from "@/lib/sources";
import { type Debate, newDebateId, saveDebate } from "@/lib/history";
import type { Prefs } from "@/lib/prefs";
import { WriteFeedback } from "@/components/Feedback";
import { Agree } from "@/components/Agree";

export type ChatTurn = { t: number; q: string; a: string; sources: Source[]; status?: "thinking" | "searching" | "streaming" | "error"; error?: string };

const STORE = "dc.chat";
const examples = (topic: string) => [
  `Key facts and numbers on ${topic}?`,
  `Strongest arguments for my side on ${topic}?`,
  `What will they say against me on ${topic}, and how do I answer?`,
  `What does the latest research say about ${topic}?`,
  `Common myths about ${topic}?`,
];

class ChatError extends Error {
  constructor(message: string, public upgrade = false) {
    super(message);
  }
}

/** Shows **bold**, paragraphs and "- " bullet lines. */
function Answer({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) {
      blocks.push({ list: false, lines: [] });
      continue;
    }
    const bullet = /^[-•*]\s+/.test(line);
    const last = blocks[blocks.length - 1];
    const clean = line.replace(/^[-•*]\s+/, "").replace(/^#+\s*/, "");
    if (last && last.list === bullet && last.lines.length) last.lines.push(clean);
    else blocks.push({ list: bullet, lines: [clean] });
  }
  return (
    <>
      {blocks.filter((b) => b.lines.length).map((b, i) =>
        b.list ? (
          <ul key={i}>{b.lines.map((l, j) => <li key={j}><Rich text={l} /></li>)}</ul>
        ) : (
          <p key={i}>{b.lines.map((l, j) => <span key={j}>{j > 0 && <br />}<Rich text={l} /></span>)}</p>
        )
      )}
    </>
  );
}

export function AskChat({ topic, side = "", setTopic, prefs, onBack, onUsed, onUpgrade, usage, about, onSaved }: {
  topic: string;
  /** The user's side in this debate, so answers argue for it. */
  side?: string;
  setTopic: (t: string) => void;
  prefs: Prefs;
  onBack: () => void;
  onUsed: () => void;
  onUpgrade: () => void;
  usage?: React.ReactNode;
  /** "Ask about this": the piece of info the questions are about. Starts a separate chat. */
  about?: AskAboutItem | null;
  /** Keep the chat somewhere else (inside the live debate) instead of as its own history entry. */
  onSaved?: (chat: { id: string; t: number; turns: { q: string; a: string; sources: { title: string; url: string }[] }[] }) => void;
}) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [chatId, setChatId] = useState("");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [upgrade, setUpgrade] = useState(false);
  const [copied, setCopied] = useState(0);
  // Questions stay on the subject being debated, so a subject is needed first.
  const [editing, setEditing] = useState(!topic.trim());
  const [subject, setSubject] = useState(topic);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const restored = useRef(false);

  // The current chat survives a reload or switching screens.
  useEffect(() => {
    if (about) return void inputRef.current?.focus(); // a chat about one item starts fresh
    try {
      const s = JSON.parse(localStorage.getItem(STORE) || "null");
      if (s && Array.isArray(s.turns)) {
        setTurns(s.turns.filter((t: ChatTurn) => !t.status));
        setChatId(s.id || "");
        // A saved chat about another subject is not continued.
        if (s.topic && s.topic !== topic.trim()) {
          setTurns([]);
          setChatId("");
        }
      }
    } catch {}
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    // Skip the first run: the saved chat hasn't reached state yet, so saving now would erase it.
    if (!restored.current) return void (restored.current = true);
    if (busy || about) return;
    try {
      localStorage.setItem(STORE, JSON.stringify({ id: chatId, topic: topic.trim(), turns: turns.filter((t) => !t.status).slice(-30) }));
    } catch {}
  }, [turns, chatId, busy, topic]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns.length, busy]);

  const update = (t: number, patch: Partial<ChatTurn>) => setTurns((l) => l.map((x) => (x.t === t ? { ...x, ...patch } : x)));

  const save = (id: string, list: ChatTurn[]) => {
    const done = list.filter((x) => !x.status);
    if (!done.length) return;
    if (onSaved) return onSaved({ id, t: done[0].t, turns: done.map((x) => ({ q: x.q, a: x.a, sources: x.sources.map(({ title, url }) => ({ title, url })) })) });
    const d: Debate = {
      id,
      kind: "fact",
      startedAt: done[0].t,
      endedAt: Date.now(),
      topic: `💬 ${topic.trim()}: ${done[0].q}`.slice(0, 200),
      side: "",
      me: null,
      lines: [],
      comebacks: [],
      facts: [],
      asks: done.map((x) => ({ t: x.t, kind: "question", question: x.q, answer: x.a, points: [], sources: x.sources.map(({ title, url }) => ({ title, url })) })),
    };
    saveDebate(d, true);
  };

  const send = async (text = q) => {
    const question = text.trim();
    if (!question || busy || !topic.trim()) return;
    const t = Date.now();
    const history = turns.filter((x) => !x.status).slice(-6).map((x) => ({ q: x.q, a: x.a }));
    const id = chatId || newDebateId();
    if (!chatId) setChatId(id);
    setTurns((l) => [...l.filter((x) => x.status !== "error"), { t, q: question, a: "", sources: [], status: "thinking" }]);
    setQ("");
    setBusy(true);
    setUpgrade(false);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: withAbout(about, question), history, topic, side, prefs }),
      });
      let final: { answer: string; sources: Source[] } | null = null;
      if (!res.ok || !res.body || (res.headers.get("content-type") ?? "").includes("application/json")) {
        const data = await res.json().catch(() => ({ error: "Bad response from server." }));
        if (!res.ok) throw new ChatError(data.error || "Request failed.", Boolean(data.upgrade));
        final = data; // demo mode answers all at once
      } else {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        let soFar = "";
        while (!final) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (!line.trim()) continue;
            const ev = JSON.parse(line);
            if (ev.t === "text") {
              soFar += ev.text;
              update(t, { a: soFar, status: "streaming" });
            } else if (ev.t === "searching") update(t, { status: "searching" });
            else if (ev.t === "error") throw new ChatError(ev.error);
            else if (ev.t === "done") final = ev;
          }
        }
        if (!final) throw new ChatError("The answer was cut off. Try again.");
      }
      const answer = final?.answer || "(No answer.)";
      setTurns((l) => {
        const next = l.map((x) => (x.t === t ? { t, q: question, a: answer, sources: final?.sources ?? [] } : x));
        save(id, next);
        return next;
      });
    } catch (e) {
      update(t, { status: "error", error: (e as Error).message });
      setUpgrade(e instanceof ChatError && e.upgrade);
      setQ(question); // so they can try again without retyping
    } finally {
      setBusy(false);
      onUsed();
    }
  };

  const startSubject = (e: React.FormEvent) => {
    e.preventDefault();
    const t = subject.trim();
    if (!t) return;
    if (t !== topic.trim()) newChat();
    setTopic(t);
    setEditing(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  const newChat = () => {
    setTurns([]);
    setChatId("");
    setQ("");
    setUpgrade(false);
    inputRef.current?.focus();
  };

  const copy = async (x: ChatTurn) => {
    await copyText(plain(x.a));
    setCopied(x.t);
    setTimeout(() => setCopied(0), 1500);
  };

  return (
    <div className="wrap chat-wrap">
      <header>
        <button className="link" onClick={onBack}>← Back</button>
        {turns.length > 0 && <button className="btn small" onClick={newChat} disabled={busy}>＋ New chat</button>}
      </header>
      <h1 className="screen-title">{about ? "💬 Ask about this" : "💬 Ask anything"}</h1>
      {editing ? (
        <form className="card chat-subject-edit" onSubmit={startSubject}>
          <label>What subject are you debating?</label>
          <p className="hint" style={{ margin: "0 0 8px" }}>Your questions stay on this subject.</p>
          <div className="chat-subject-row">
            <input autoFocus value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Gun control" />
            <button className="btn primary" disabled={!subject.trim()}>Start</button>
          </div>
        </form>
      ) : (
        <div className="chat-subject">
          <span>Subject: <b>{topic}</b></span>
          <button className="link" disabled={busy} onClick={() => { setSubject(topic); setEditing(true); }}>Change</button>
        </div>
      )}
      {about && (
        <div className="about-box">
          <span className="about-label">💬 Asking about · {about.label}</span>
          <p>{about.text.length > 400 ? about.text.slice(0, 400) + "…" : about.text}</p>
        </div>
      )}
      {about && !editing && turns.length === 0 && (
        <div className="chat-examples">
          {ABOUT_EXAMPLES.map((e) => (
            <button key={e} className="chip" onClick={() => send(e)}>{e}</button>
          ))}
        </div>
      )}
      {!about && !editing && turns.length === 0 && (
        <>
          <p className="sub">Ask a question or request any info about <b>{topic}</b>: facts, numbers, background, what a law or verse says, both sides, or sources. Ask follow-ups like a normal chat.</p>
          <div className="chat-examples">
            {examples(topic).map((e) => (
              <button key={e} className="chip" onClick={() => send(e)}>{e}</button>
            ))}
          </div>
        </>
      )}

      <div className="chat-log">
        {turns.map((x) => (
          <div key={x.t} className="chat-turn">
            <div className="chat-q">{x.q}</div>
            <div className="chat-a">
              {x.status === "error" ? (
                <p className="error">{x.error}</p>
              ) : (
                <>
                  {(x.status === "thinking" || x.status === "searching") && !x.a && (
                    <p className="thinking"><span className="dot live" /> {x.status === "searching" ? "Searching the web…" : "Thinking…"}</p>
                  )}
                  {x.a && <Answer text={x.a} />}
                  {x.status === "searching" && x.a && <p className="thinking"><span className="dot live" /> Searching the web…</p>}
                  {!x.status && <Agree text={plain(x.a).slice(0, 600)} wide />}
                  {!x.status && (
                    <div className="chat-meta">
                      <button className="btn small" onClick={() => copy(x)}>{copied === x.t ? "Copied ✓" : "Copy"}</button>
                      <WriteFeedback kind="ask" text={`Q: ${x.q}\nA: ${plain(x.a)}`} wide />
                      <Proof text={x.a} mode="back" />
                      {x.sources.map((s) => (
                        <a key={s.url} href={s.url} target="_blank" rel="noreferrer">↗ {s.title}{s.age ? <span className="age"> · {ago(s.age)}</span> : null}</a>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ))}
        {upgrade && <button className="btn primary" onClick={onUpgrade}>See plans</button>}
        <div ref={endRef} />
      </div>

      {!editing && <form className="chat-bar" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <textarea
          ref={inputRef}
          rows={1}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder={turns.length ? "Ask a follow-up…" : about ? "Type your question about this…" : `Ask anything about ${topic}…`}
        />
        <button className="btn primary" disabled={busy || !q.trim()}>{busy ? "…" : "Ask"}</button>
      </form>}
      <div className="chat-foot">
        <p className="hint">Each question uses 1 fact check from your plan. Answers can be wrong, so check the sources.</p>
        {usage}
      </div>
    </div>
  );
}
