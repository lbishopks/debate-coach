"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Comeback = { kind: string; text: string };
type Batch = { id: number; at: string; items: Comeback[] };
type Line = { t: number; text: string };
type Fact = { claim: string; verdict: string; why: string; sources: { title: string; url: string }[] };
type Tab = "live" | "fact" | "prep";

// The browser's built-in speech recognition (Chrome, Edge, Safari). Typed loosely on purpose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Recognizer = any;

const WINDOW_MS = 60_000; // send the last 60 seconds of speech

function useSaved(key: string, initial: string) {
  const [v, setV] = useState(initial);
  useEffect(() => {
    const s = localStorage.getItem(key);
    if (s !== null) setV(s);
  }, [key]);
  const set = (x: string) => {
    setV(x);
    localStorage.setItem(key, x);
  };
  return [v, set] as const;
}

async function api<T>(path: string, body: object, code: string): Promise<T & { demo?: boolean }> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-access-code": code },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: "Bad response from server." }));
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data;
}

async function copy(text: string) {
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

function CopyBtn({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn small"
      onClick={async () => {
        await copy(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

function verdictClass(v: string) {
  if (v.startsWith("TRUE") || v.startsWith("MOSTLY TRUE")) return "v-good";
  if (v.startsWith("FALSE") || v.startsWith("MOSTLY FALSE")) return "v-bad";
  if (v.startsWith("MISLEADING")) return "v-warn";
  return "v-none";
}

/** Tiny Markdown renderer for the prep sheet: headings, bullets, bold. */
function Sheet({ md }: { md: string }) {
  const bold = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
      p.startsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>
    );
  const out: React.ReactNode[] = [];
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

export default function Home() {
  const [tab, setTab] = useState<Tab>("live");
  const [topic, setTopic] = useSaved("dc.topic", "");
  const [side, setSide] = useSaved("dc.side", "");
  const [code, setCode] = useSaved("dc.code", "");
  const [every, setEvery] = useSaved("dc.every", "15");
  const [demo, setDemo] = useState(false);

  // ----- Live -----
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(true);
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState("");
  const [batches, setBatches] = useState<Batch[]>([]);
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveErr, setLiveErr] = useState("");
  const [typed, setTyped] = useState("");
  const recRef = useRef<Recognizer>(null);
  const wantRef = useRef(false);
  const linesRef = useRef<Line[]>([]);
  const lastSentRef = useRef(0);
  const busyRef = useRef(false);
  const wakeRef = useRef<WakeLockSentinel | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    setSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
  }, []);

  useEffect(() => {
    linesRef.current = lines;
    scrollRef.current?.scrollTo({ top: 1e9 });
  }, [lines, interim]);

  const recentText = useCallback(() => {
    const cutoff = Date.now() - WINDOW_MS;
    return linesRef.current.filter((l) => l.t >= cutoff).map((l) => l.text).join(" ");
  }, []);

  const getComebacks = useCallback(
    async (transcript: string) => {
      if (!transcript.trim() || busyRef.current) return;
      busyRef.current = true;
      setLiveBusy(true);
      setLiveErr("");
      try {
        const data = await api<{ comebacks: Comeback[] }>("/api/comebacks", { transcript, topic, side }, code);
        setDemo(Boolean(data.demo));
        setBatches((b) =>
          [{ id: Date.now(), at: new Date().toLocaleTimeString([], { minute: "2-digit", second: "2-digit" }), items: data.comebacks }, ...b].slice(0, 6)
        );
      } catch (e) {
        setLiveErr((e as Error).message);
      } finally {
        busyRef.current = false;
        setLiveBusy(false);
      }
    },
    [topic, side, code]
  );

  // Every N seconds, if new speech came in, ask for comebacks.
  useEffect(() => {
    if (!listening) return;
    const id = setInterval(() => {
      const newest = linesRef.current.at(-1)?.t ?? 0;
      if (newest > lastSentRef.current) {
        lastSentRef.current = newest;
        getComebacks(recentText());
      }
    }, Math.max(8, Number(every) || 15) * 1000);
    return () => clearInterval(id);
  }, [listening, every, getComebacks, recentText]);

  const start = async () => {
    const w = window as unknown as Record<string, new () => Recognizer>;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";
    rec.onresult = (ev: Recognizer) => {
      let live = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) {
          const text = r[0].transcript.trim();
          if (text) setLines((l) => [...l, { t: Date.now(), text }].slice(-200));
        } else live += r[0].transcript;
      }
      setInterim(live);
    };
    rec.onerror = (ev: Recognizer) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        setLiveErr("Microphone blocked. Allow mic access for this site in your browser settings.");
        wantRef.current = false;
        setListening(false);
      }
    };
    // Browsers stop listening every so often; restart while the user still wants it.
    rec.onend = () => {
      if (wantRef.current) {
        try {
          rec.start();
        } catch {
          /* already started */
        }
      }
    };
    recRef.current = rec;
    wantRef.current = true;
    lastSentRef.current = Date.now();
    setLiveErr("");
    rec.start();
    setListening(true);
    try {
      wakeRef.current = await navigator.wakeLock?.request("screen");
    } catch {
      /* keep-awake not available */
    }
  };

  const stop = () => {
    wantRef.current = false;
    recRef.current?.stop();
    setListening(false);
    setInterim("");
    wakeRef.current?.release().catch(() => {});
    wakeRef.current = null;
  };

  // ----- Fact check -----
  const [claim, setClaim] = useState("");
  const [fact, setFact] = useState<Fact | null>(null);
  const [factBusy, setFactBusy] = useState(false);
  const [factErr, setFactErr] = useState("");

  const runFact = async (text: string) => {
    if (!text.trim()) return;
    setFactBusy(true);
    setFactErr("");
    setFact(null);
    try {
      const data = await api<Fact>("/api/factcheck", { claim: text }, code);
      setDemo(Boolean(data.demo));
      setFact(data);
    } catch (e) {
      setFactErr((e as Error).message);
    } finally {
      setFactBusy(false);
    }
  };

  const factFromLive = () => {
    const last = linesRef.current.filter((l) => l.t >= Date.now() - 30_000).map((l) => l.text).join(" ");
    const text = last || linesRef.current.slice(-3).map((l) => l.text).join(" ");
    setClaim(text);
    setTab("fact");
    runFact(text);
  };

  // ----- Prep -----
  const [notes, setNotes] = useState("");
  const [sheet, setSheet] = useState("");
  const [prepBusy, setPrepBusy] = useState(false);
  const [prepErr, setPrepErr] = useState("");

  const runPrep = async () => {
    setPrepBusy(true);
    setPrepErr("");
    try {
      const data = await api<{ sheet: string }>("/api/prep", { topic, side, notes }, code);
      setDemo(Boolean(data.demo));
      setSheet(data.sheet);
    } catch (e) {
      setPrepErr((e as Error).message);
    } finally {
      setPrepBusy(false);
    }
  };

  const factCard = (
    <div className="card">
      <h2>Fact check</h2>
      <textarea
        placeholder="Paste or type what they claimed…"
        value={claim}
        onChange={(e) => setClaim(e.target.value)}
      />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn teal" disabled={factBusy || !claim.trim()} onClick={() => runFact(claim)}>
          {factBusy ? "Checking…" : "Check it"}
        </button>
      </div>
      {factErr && <div className="error">{factErr}</div>}
      {fact && (
        <div style={{ marginTop: 14 }}>
          <div className={`verdict ${verdictClass(fact.verdict)}`}>{fact.verdict || "RESULT"}</div>
          {fact.claim && <p className="hint">Claim: {fact.claim}</p>}
          <div className="comeback">
            <div className="body"><div className="text">{fact.why}</div></div>
            <CopyBtn text={fact.why} />
          </div>
          {fact.sources.length > 0 && (
            <div className="sources">
              {fact.sources.map((s) => (
                <a key={s.url} href={s.url} target="_blank" rel="noreferrer">↗ {s.title}</a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="wrap">
      <header>
        <div className="logo">Debate<span>Coach</span></div>
        {demo && <span className="badge">Demo mode: sample answers</span>}
      </header>

      <div className="tabs">
        <button className={tab === "live" ? "on" : ""} onClick={() => setTab("live")}>Live</button>
        <button className={tab === "fact" ? "on" : ""} onClick={() => setTab("fact")}>Fact check</button>
        <button className={tab === "prep" ? "on" : ""} onClick={() => setTab("prep")}>Prep</button>
      </div>

      {tab === "live" && (
        <div className="grid">
          <div>
            <div className="card">
              {!supported && (
                <p className="error">
                  This browser can&apos;t listen. Use Chrome (computer or Android) or Safari (iPhone/iPad). You can still type below.
                </p>
              )}
              {listening ? (
                <button className="btn big" onClick={stop}>■ Stop</button>
              ) : (
                <button className="btn big primary" disabled={!supported} onClick={start}>● Start listening</button>
              )}
              <div className="status">
                <span className={`dot ${listening ? "live" : ""}`} />
                {listening ? (liveBusy ? "Thinking of comebacks…" : `Listening. New comebacks every ${every}s.`) : "Not listening."}
              </div>
              <div className="row">
                <button className="btn" disabled={liveBusy || lines.length === 0} onClick={() => { lastSentRef.current = Date.now(); getComebacks(recentText()); }}>
                  Comebacks now
                </button>
                <button className="btn teal" disabled={factBusy || lines.length === 0} onClick={factFromLive}>
                  Fact check that
                </button>
              </div>
              {liveErr && <div className="error">{liveErr}</div>}
            </div>

            <div className="card">
              <h2>Comebacks</h2>
              {batches.length === 0 && (
                <p className="hint">Tap Start and put this device next to your phone&apos;s speaker. Comebacks show up here. Tap Copy and paste into TikTok, or just say them.</p>
              )}
              {batches.map((b, bi) => (
                <div key={b.id} className={bi > 0 ? "older" : ""}>
                  {bi === 1 && <p className="hint">Earlier</p>}
                  {(bi === 0 ? b.items : b.items.slice(0, 1)).map((c, i) => (
                    <div className="comeback" key={i}>
                      <div className="body">
                        <div className="kind">{c.kind}</div>
                        <div className="text">{c.text}</div>
                      </div>
                      <CopyBtn text={c.text} />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="card">
              <h2>What it hears</h2>
              <div className="transcript" ref={scrollRef}>
                {lines.slice(-30).map((l) => l.text).join(" ")}{" "}
                <span className="interim">{interim}</span>
                {lines.length === 0 && !interim && "Nothing yet."}
              </div>
              <label>Or type what they said</label>
              <div className="row">
                <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="e.g. Crime went up 50% last year"
                  onKeyDown={(e) => { if (e.key === "Enter" && typed.trim()) { getComebacks(typed); setTyped(""); } }} />
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <button className="btn" disabled={liveBusy || !typed.trim()} onClick={() => { getComebacks(typed); setTyped(""); }}>Get comebacks</button>
                <button className="btn" disabled={lines.length === 0} onClick={() => setLines([])}>Clear</button>
              </div>
            </div>

            <div className="card">
              <h2>Debate setup</h2>
              <label>Topic</label>
              <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Should the US ban TikTok?" />
              <label>My side</label>
              <input value={side} onChange={(e) => setSide(e.target.value)} placeholder="e.g. Against the ban" />
              <div className="row">
                <div>
                  <label>New comebacks every</label>
                  <select value={every} onChange={(e) => setEvery(e.target.value)}>
                    <option value="10">10 seconds</option>
                    <option value="15">15 seconds</option>
                    <option value="20">20 seconds</option>
                    <option value="30">30 seconds</option>
                  </select>
                </div>
                <div>
                  <label>Access code (if you have one)</label>
                  <input value={code} onChange={(e) => setCode(e.target.value)} type="password" />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "fact" && factCard}

      {tab === "prep" && (
        <div className="grid">
          <div className="card">
            <h2>Prep a debate</h2>
            <label>Topic</label>
            <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Is religion good for society?" />
            <label>My side</label>
            <input value={side} onChange={(e) => setSide(e.target.value)} placeholder="e.g. Yes" />
            <label>Notes or a clip transcript to review (optional)</label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Paste what your opponent said in a past debate…" />
            <button className="btn primary big" style={{ marginTop: 12 }} disabled={prepBusy || !topic.trim()} onClick={runPrep}>
              {prepBusy ? "Building your prep sheet…" : "Build prep sheet"}
            </button>
            {prepErr && <div className="error">{prepErr}</div>}
          </div>
          <div className="card">
            <h2>Prep sheet</h2>
            {sheet ? (
              <>
                <div style={{ textAlign: "right" }}><CopyBtn text={sheet} /></div>
                <Sheet md={sheet} />
              </>
            ) : (
              <p className="hint">Your opening, best points, likely attacks with answers, and trap questions show up here.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
