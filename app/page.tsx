"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SignInButton, SignUpButton, UserButton, useAuth, useClerk } from "@clerk/nextjs";
import Link from "next/link";
import { CopyCard, FactResult, Rich, ScorecardView, type ScorecardData, Sheet, copyText, plain, type Fact } from "@/components/Cards";
import { FeedbackProvider, Vote } from "@/components/Feedback";
import { BigAnswer, CHANNEL, type BigState, liveParse } from "@/components/BigAnswer";
import { type Pin, PinButton, PinProvider, PinnedStrip } from "@/components/Pins";
import { DeepgramListener, type Segment } from "@/lib/deepgram";
import { BELIEFS_MAX, DEFAULT_PREFS, LANGUAGES, LENGTHS, STYLES, STYLE_HELP, TONES, TONE_HELP, type Prefs, cleanPrefs } from "@/lib/prefs";
import { type Debate, newDebateId, saveDebate } from "@/lib/history";

type Comeback = { kind: string; text: string };
type Fallacy = { name: string; counter: string };
type Contradiction = { then: string; now: string; callout: string };
type Coach = { kill_shot?: string; fallacy?: Fallacy | null; contradiction?: Contradiction | null; gotchas?: string[]; winning?: number; push?: string };
type PlayItem = { they_say: string; answer: string; keys: string[] };
type Batch = { id: number; items: Comeback[]; claim?: string } & Coach;
type Line = { t: number; text: string; speaker?: number };

type Screen = "setup" | "live" | "prep" | "fact" | "style" | "plans";
type Limits = { live: number; fact: number; prep: number };
type PlanInfo = { id: string; name: string; priceCents: number; limits: Limits; blurb: string };
type Me = { plan: string; used: Limits; limits: Limits; paused: boolean; billing: boolean; endsAt?: number | null; plans: PlanInfo[] };

// The browser's built-in speech recognition (Chrome, Edge, Safari). Typed loosely on purpose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Recognizer = any;

const SPEEDS = ["Normal", "Fast"] as const;
const WINDOW_MS = 60_000; // send the last 60 seconds of speech
const MIN_GAP_MS = 6_000; // live answers at most every 6 s (server allows 10 a minute)

const SUGGESTED = [
  "Does God exist?",
  "Abortion",
  "Gun control",
  "Immigration",
  "Christianity vs Islam",
  "Trump",
  "Capitalism vs socialism",
];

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

/** An error from our server. `upgrade` means a higher plan would allow it. */
class ApiError extends Error {
  upgrade: boolean;
  constructor(message: string, upgrade = false) {
    super(message);
    this.upgrade = upgrade;
  }
}

async function api<T>(path: string, body: object = {}): Promise<T & { demo?: boolean }> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: "Bad response from server." }));
  if (!res.ok) throw new ApiError(data.error || "Request failed.", Boolean(data.upgrade));
  return data;
}

const hours = (min: number) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
};
const money = (cents: number) => (cents ? `$${(cents / 100).toFixed(2).replace(/\.00$/, "")}` : "$0");


export default function Home() {
  const { isLoaded, isSignedIn } = useAuth();
  const clerk = useClerk();
  const [screen, setScreen] = useState<Screen>("setup");
  const [me, setMeInfo] = useState<Me | null>(null);
  const [meErr, setMeErr] = useState("");
  const [planNote, setPlanNote] = useState("");
  const [billingBusy, setBillingBusy] = useState("");
  const [pickedPlan, setPickedPlan] = useState("");

  // Coming back from Stripe with the browser's Back button restores the old page,
  // so clear "Opening…" or every plan button would stay locked.
  useEffect(() => {
    const reset = () => setBillingBusy("");
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  const [topic, setTopic] = useSaved("dc.topic", "");
  const [side, setSide] = useSaved("dc.side", "");
  const [every, setEvery] = useSaved("dc.every", "15");
  // "ask": it listens for context and answers what the user asks or types (default).
  // "auto": it also sends comebacks and talking points on its own as they talk.
  const [mode, setMode] = useSaved("dc.mode", "ask");
  const auto = mode === "auto";
  const [demo, setDemo] = useState(false);
  const [prefsRaw, setPrefsRaw] = useSaved("dc.prefs", "");
  const prefs: Prefs = (() => {
    try {
      return cleanPrefs(prefsRaw ? JSON.parse(prefsRaw) : DEFAULT_PREFS);
    } catch {
      return DEFAULT_PREFS;
    }
  })();
  const setPref = (p: Partial<Prefs>) => setPrefsRaw(JSON.stringify({ ...prefs, ...p }));

  // ----- Fast topic switching -----
  const [recentRaw, setRecentRaw] = useSaved("dc.recent", "[]");
  const [autoTopic, setAutoTopic] = useSaved("dc.autoTopic", "1");
  const [heardTopic, setHeardTopic] = useState(""); // a new subject the AI noticed
  const [quickTopic, setQuickTopic] = useState<string | null>(null); // the quick type box
  const [switched, setSwitched] = useState<{ from: string; side: string } | null>(null);
  const dismissedRef = useRef(new Set<string>());
  const cutRef = useRef(0); // speech before this time is about an old subject: don't send it
  const subjectGenRef = useRef(0); // goes up on every subject change; answers asked earlier are dropped
  const skipWarmupRef = useRef(false); // the New subject answer already brought fresh points
  const recent: { topic: string; side: string }[] = (() => {
    try {
      return JSON.parse(recentRaw);
    } catch {
      return [];
    }
  })();
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();

  /**
   * Switch subject instantly. Listening keeps going. Speech from before the switch is no longer
   * sent (`keepMs` keeps the last few seconds, for switches the AI noticed from what was just said).
   */
  const switchTopic = (t: string, newSide?: string, keepMs = 0) => {
    t = t.trim();
    if (!t || norm(t) === norm(topic)) return;
    cutRef.current = Date.now() - keepMs;
    subjectGenRef.current++;
    const remembered = recent.find((r) => norm(r.topic) === norm(t))?.side;
    const list = [{ topic, side }, ...recent].filter((r, i, a) => r.topic && norm(r.topic) !== norm(t) && a.findIndex((x) => norm(x.topic) === norm(r.topic)) === i);
    setRecentRaw(JSON.stringify(list.slice(0, 6)));
    setSwitched({ from: topic, side });
    setTopic(t);
    setSide(newSide ?? remembered ?? "");
    setHeardTopic("");
    setQuickTopic(null);
  };

  useEffect(() => {
    if (!switched) return;
    const id = setTimeout(() => setSwitched(null), 8000);
    return () => clearTimeout(id);
  }, [switched]);

  const onTopicHeard = (t?: string) => {
    if (!t || norm(t) === norm(topic) || dismissedRef.current.has(norm(t))) return;
    // Ignore rewordings of the current topic ("Gun control" vs "Gun control laws"):
    // most of the new topic's main words are already in the old one.
    const stem = (w: string) => w.slice(0, 5);
    const old = new Set(norm(topic).split(" ").filter((w) => w.length > 3).map(stem));
    const fresh = norm(t).split(" ").filter((w) => w.length > 3).map(stem);
    if (topic && fresh.length && fresh.filter((w) => old.has(w)).length / fresh.length > 0.5) return;
    if (autoTopic) switchTopic(t, undefined, 20_000);
    else setHeardTopic(t);
  };

  // ----- Listening + comebacks -----
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(true);
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState("");
  const [batches, setBatches] = useState<Batch[]>([]);
  const claimsRef = useRef<string[]>([]); // the opponent's claims so far this debate (for the contradiction catcher)
  // Opponent playbook: their usual arguments with ready answers, loaded once per topic (shared cache).
  const [playbook, setPlaybook] = useState<{ key: string; items: PlayItem[] } | null>(null);
  const playCacheRef = useRef(new Map<string, PlayItem[]>());
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveErr, setLiveErr] = useState("");
  const [points, setPoints] = useState<string[]>([]);
  const [pointsAt, setPointsAt] = useState(0);
  const [typed, setTyped] = useState("");
  const [dgAvailable, setDgAvailable] = useState(false);
  const [mine, setMe] = useState<number | null>(null);
  const meRef = useRef<number | null>(null);
  const dgRef = useRef<DeepgramListener | null>(null);
  const recRef = useRef<Recognizer>(null);
  const wantRef = useRef(false);
  const linesRef = useRef<Line[]>([]);
  const lastSentRef = useRef(0); // time of the newest line already sent to the AI
  const lastCallRef = useRef(0);
  const pendingRef = useRef(false);
  const sendFreshRef = useRef<() => void>(() => {});
  const laterRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const busyRef = useRef(false);
  const wakeRef = useRef<WakeLockSentinel | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    const browserOk = Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
    setSupported(browserOk);
    fetch("/api/stt-token")
      .then((r) => r.json())
      .then((d) => {
        if (d.available && navigator.mediaDevices && "AudioWorkletNode" in window) {
          setDgAvailable(true);
          setSupported(true);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    meRef.current = mine;
  }, [mine]);

  // ----- Account, plan and what's left this month -----
  const refreshMe = useCallback(async () => {
    try {
      const r = await fetch("/api/me");
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Couldn't load your plan.");
      setMeInfo(d);
      setMeErr("");
    } catch (e) {
      setMeErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!isSignedIn) {
      setMeInfo(null);
      return;
    }
    const url = new URL(window.location.href);
    const back = url.searchParams.get("billing");
    if (back) window.history.replaceState(null, "", url.pathname);
    // Left Stripe without paying: reopen Plans so they can pick again.
    if (back === "cancel") {
      setPlanNote("No payment made. Pick a plan, or tap Back.");
      setScreen("plans");
    }
    // Coming back from Stripe: ask Stripe for the new plan right away.
    (back === "done" ? api("/api/billing/sync").catch(() => {}) : Promise.resolve()).then(refreshMe);
  }, [isSignedIn, refreshMe]);

  // ----- Bookmarked subjects (saved to the account; kept in this browser too for instant start) -----
  type Star = { topic: string; side: string };
  const [starsRaw, setStarsRaw] = useSaved("dc.stars", "[]");
  const stars: Star[] = (() => {
    try {
      const v = JSON.parse(starsRaw);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  })();
  useEffect(() => {
    if (!isSignedIn) return;
    fetch("/api/bookmarks")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.items)) setStarsRaw(JSON.stringify(d.items));
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSignedIn]);
  const isStarred = (t: string) => stars.some((s) => s.topic.trim().toLowerCase() === t.trim().toLowerCase());
  const toggleStar = (t: string, sd: string) => {
    t = t.trim();
    if (!t) return;
    const next = isStarred(t) ? stars.filter((s) => s.topic.trim().toLowerCase() !== t.toLowerCase()) : [{ topic: t, side: sd.trim() }, ...stars].slice(0, 30);
    setStarsRaw(JSON.stringify(next));
    fetch("/api/bookmarks", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: next }) }).catch(() => {});
  };
  const starBtn = (t: string, sd: string) =>
    t.trim() ? (
      <button type="button" className={`star-btn ${isStarred(t) ? "on" : ""}`} onClick={() => toggleStar(t, sd)} title={isStarred(t) ? "Remove bookmark" : "Bookmark this subject"} aria-pressed={isStarred(t)}>
        {isStarred(t) ? "★" : "☆"}
      </button>
    ) : null;

  const openBilling = async (plan?: string) => {
    setBillingBusy(plan || "portal");
    setPlanNote("");
    try {
      const d = await api<{ url: string }>(plan ? "/api/billing/checkout" : "/api/billing/portal", plan ? { plan } : {});
      window.location.href = d.url;
    } catch (e) {
      setPlanNote((e as Error).message);
      setBillingBusy("");
    }
  };

  /** Someone who already pays switches plan (or moves to Free) without leaving the app. */
  const changePlan = async (plan: string) => {
    setBillingBusy(plan);
    setPlanNote("");
    try {
      await api("/api/billing/change", { plan });
      setPickedPlan("");
      await refreshMe();
      setPlanNote("");
    } catch (e) {
      setPlanNote((e as Error).message);
    } finally {
      setBillingBusy("");
    }
  };

  const showPlans = (note = "") => {
    setPlanNote(note);
    setScreen("plans");
    window.scrollTo({ top: 0 });
  };

  /** Name for a speaker number, given who "me" is. */
  const label = useCallback((sp: number | undefined, mine: number | null) => {
    if (sp === undefined) return "";
    if (mine === null) return `SPEAKER ${sp + 1}`;
    if (sp === mine) return "ME";
    return `OPPONENT ${sp + 1}`;
  }, []);

  useEffect(() => {
    linesRef.current = lines;
    scrollRef.current?.scrollTo({ top: 1e9 });
  }, [lines, interim]);

  // Recent speech as text. With speaker labels: one "NAME: words" line per turn.
  const recentText = useCallback(
    (ms = WINDOW_MS, opponentsOnly = false) => {
      const cutoff = Math.max(Date.now() - ms, cutRef.current);
      let recent = linesRef.current.filter((l) => l.t >= cutoff);
      const mine = meRef.current;
      if (opponentsOnly && mine !== null) recent = recent.filter((l) => l.speaker !== mine);
      if (!recent.some((l) => l.speaker !== undefined)) return recent.map((l) => l.text).join(" ");
      const out: string[] = [];
      let prev: number | undefined = -1;
      for (const l of recent) {
        if (l.speaker === prev) out[out.length - 1] += " " + l.text;
        else out.push(`${label(l.speaker, mine)}: ${l.text}`);
        prev = l.speaker;
      }
      return out.join("\n");
    },
    [label]
  );

  const getComebacks = useCallback(
    async (transcript: string, warmup = false, newSubject = false) => {
      if ((!transcript.trim() && !warmup) || busyRef.current) return;
      const askedIn = debateRef.current?.id; // results belong to the debate that asked
      const gen = subjectGenRef.current;
      busyRef.current = true;
      if (transcript.trim()) setLiveBusy(true);
      setLiveErr("");
      try {
        const earlier = claimsRef.current.slice(-15);
        const data = await api<{ comebacks: Comeback[]; claim?: string; points?: string[]; topic_now?: string } & Coach>("/api/comebacks", { transcript, topic, side, prefs, warmup, newSubject, earlier });
        if (gen !== subjectGenRef.current) return; // the subject changed while this was running
        if (data.points?.length) {
          setPoints(data.points);
          setPointsAt(Date.now());
        }
        setDemo(Boolean(data.demo));
        if (transcript.trim()) {
          const batch: Batch = {
            id: Date.now(),
            items: data.comebacks,
            claim: data.claim,
            kill_shot: data.kill_shot,
            fallacy: data.fallacy,
            contradiction: data.contradiction,
            gotchas: data.gotchas,
            winning: data.winning,
            push: data.push,
          };
          if (data.claim?.trim() && claimsRef.current.at(-1) !== data.claim.trim()) claimsRef.current = [...claimsRef.current, data.claim.trim()].slice(-30);
          if (askedIn) ownerRef.current.set(batch, askedIn);
          setBatches((b) => [batch, ...b].slice(0, 8));
          if (newSubject && data.topic_now) {
            // The user said the subject changed: take the AI's new subject without second-guessing it.
            if (norm(data.topic_now) !== norm(topic)) skipWarmupRef.current = true;
            dismissedRef.current.delete(norm(data.topic_now));
            switchTopic(data.topic_now, undefined, 20_000);
          } else onTopicHeard(data.topic_now);
        }
      } catch (e) {
        setLiveErr((e as Error).message);
      } finally {
        busyRef.current = false;
        setLiveBusy(false);
        if (pendingRef.current) {
          pendingRef.current = false;
          setTimeout(() => sendFreshRef.current(), 0);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [topic, side, prefsRaw]
  );

  // Sends everything said since the last request (plus some context before it), so nothing is skipped.
  // If a request is still running, it waits and sends right after it finishes.
  const sendFresh = useCallback(() => {
    if (busyRef.current) {
      pendingRef.current = true;
      return;
    }
    const mine = meRef.current;
    const others = mine === null ? linesRef.current : linesRef.current.filter((l) => l.speaker !== mine);
    const newest = others.at(-1)?.t ?? 0;
    if (newest <= lastSentRef.current) return;
    // Stay under the server's limit (COMEBACKS_PER_MINUTE = 10): at most one call every 6 s.
    const wait = MIN_GAP_MS - (Date.now() - lastCallRef.current);
    if (wait > 0) {
      clearTimeout(laterRef.current);
      laterRef.current = setTimeout(() => sendFreshRef.current(), wait);
      return;
    }
    const ms = Math.min(5 * 60_000, Math.max(WINDOW_MS, Date.now() - lastSentRef.current + 20_000));
    lastSentRef.current = newest;
    lastCallRef.current = Date.now();
    getComebacks(recentText(ms));
  }, [getComebacks, recentText]);
  useEffect(() => {
    sendFreshRef.current = sendFresh;
  }, [sendFresh]);

  // Answer as soon as the other side pauses (about 1 second of quiet), not only on the timer.
  useEffect(() => {
    if (!listening || !auto) return;
    const last = lines.at(-1);
    if (!last || (meRef.current !== null && last.speaker === meRef.current)) return;
    const gap = Math.max(1200, MIN_GAP_MS - (Date.now() - lastCallRef.current));
    const id = setTimeout(sendFresh, gap);
    return () => clearTimeout(id);
  }, [lines, listening, auto, sendFresh]);

  // Safety net: every N seconds, send anything new that hasn't been answered yet.
  useEffect(() => {
    if (!listening || !auto) return;
    const id = setInterval(sendFresh, Math.max(5, Number(every) || 15) * 1000);
    return () => {
      clearInterval(id);
      clearTimeout(laterRef.current);
    };
  }, [listening, every, auto, sendFresh]);

  // While listening, use one minute of live time each minute. Stops when time runs out.
  const stopListeningRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!listening) return;
    const tick = async () => {
      try {
        const d = await api<{ left: number }>("/api/live/tick", { deepgram: Boolean(dgRef.current) });
        setMeInfo((m) => (m ? { ...m, used: { ...m.used, live: m.limits.live - d.left } } : m));
      } catch (e) {
        if (e instanceof ApiError && /live|fair-use|log in/i.test(e.message)) {
          stopListeningRef.current();
          setLiveErr(e.message);
        }
      }
    };
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [listening]);

  const keepAwake = async () => {
    try {
      wakeRef.current = await navigator.wakeLock?.request("screen");
    } catch {
      /* keep-awake not available */
    }
  };

  const startListening = async () => {
    if (wantRef.current) return;
    const fetchToken = async (): Promise<string | null> => {
      try {
        const r = await fetch("/api/stt-token", { method: "POST" });
        const d = await r.json();
        return d.token ?? null;
      } catch {
        return null;
      }
    };
    // Create the audio context right away, while we still have the tap (iPhone needs this).
    const audioCtx = dgAvailable ? new AudioContext() : null;
    audioCtx?.resume().catch(() => {});
    // If Deepgram is set up but not working, fall back to the browser's own listening.
    let firstToken: string | null = null;
    if (dgAvailable) {
      firstToken = await fetchToken();
      if (!firstToken) {
        setDgAvailable(false);
        audioCtx?.close().catch(() => {});
      }
    }
    if (dgAvailable && firstToken) {
      wantRef.current = true;
      lastSentRef.current = Date.now();
      setLiveErr("");
      const dg = new DeepgramListener({
        getToken: async () => {
          const t = firstToken ?? (await fetchToken());
          firstToken = null;
          return t;
        },
        onSegments: (segs: Segment[]) => {
          const t = Date.now();
          setLines((l) => [...l, ...segs.map((sg) => ({ t, text: sg.text, speaker: sg.speaker }))].slice(-300));
        },
        onInterim: setInterim,
        onError: (msg) => setLiveErr(msg),
      });
      dgRef.current = dg;
      try {
        await dg.start(audioCtx!);
        setListening(true);
        keepAwake();
      } catch {
        wantRef.current = false;
        dg.stop();
        setLiveErr("Microphone blocked. Allow mic access for this site in your browser settings, then tap Start listening.");
      }
      return;
    }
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
        setLiveErr("Microphone blocked. Allow mic access for this site in your browser settings, then tap Start listening.");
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
    keepAwake();
  };

  const stopListening = () => {
    wantRef.current = false;
    recRef.current?.stop();
    recRef.current = null;
    dgRef.current?.stop();
    dgRef.current = null;
    setListening(false);
    setInterim("");
    wakeRef.current?.release().catch(() => {});
    wakeRef.current = null;
  };

  stopListeningRef.current = stopListening;

  const liveLeft = me ? me.limits.live - me.used.live : 0;

  // Fresh talking points when the debate starts and whenever the topic changes.
  useEffect(() => {
    if (screen !== "live" || !auto) return;
    if (skipWarmupRef.current) {
      skipWarmupRef.current = false;
      return;
    }
    const id = setTimeout(() => getComebacks(recentText(), true), 1200);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, topic, auto]);

  const goLive = () => {
    if (me && me.limits.live <= 0) return showPlans("Live comebacks are on Mid and Premium. Pick a plan to go live.");
    if (me && liveLeft <= 0) return showPlans("You've used all your live hours this month. They reset on the 1st.");
    startHistory();
    setScreen("live");
    if (supported) startListening();
    window.scrollTo({ top: 0 });
  };

  // ----- Post-debate scorecard -----
  const [score, setScore] = useState<{ topic: string; card?: ScorecardData; err?: string } | null>(null);
  const scoreDebate = (d: Debate) => {
    if (!me || me.limits.live <= 0 || d.lines.length < 6) return;
    let prev: number | undefined | null = null;
    const out: string[] = [];
    for (const l of d.lines) {
      if (l.speaker !== undefined && l.speaker === prev) out[out.length - 1] += " " + l.text;
      else out.push(l.speaker === undefined ? l.text : `${label(l.speaker, d.me)}: ${l.text}`);
      prev = l.speaker;
    }
    const transcript = out.join("\n");
    if (transcript.split(/\s+/).length < 40) return;
    setScore({ topic: d.topic });
    api<{ card: ScorecardData }>("/api/scorecard", { transcript, topic: d.topic, side: d.side })
      .then((r) => {
        setScore({ topic: d.topic, card: r.card });
        d.scorecard = r.card;
        saveDebate(d, true);
      })
      .catch((e) => setScore({ topic: d.topic, err: (e as Error).message }));
  };

  const endDebate = () => {
    stopListening();
    saveHistory(true);
    if (debateRef.current) scoreDebate(debateRef.current);
    debateRef.current = null;
    setScreen("setup");
  };

  // Typed words count as something the opponent said: shown in the transcript and saved in history.
  const sendTyped = () => {
    const text = typed.trim();
    if (!text) return;
    const t = Date.now();
    setLines((l) => [...l, { t, text }].slice(-300));
    if (busyRef.current) {
      pendingRef.current = true; // sent right after the current answer arrives
      return;
    }
    lastSentRef.current = t;
    lastCallRef.current = t;
    getComebacks(text);
  };

  // "New subject" button: forget the old subject's speech and answers, and let the AI name the
  // new subject from the last ~20 seconds. If nothing was said yet, it waits for the next words.
  const [newSubjectWait, setNewSubjectWait] = useState<"" | "wait" | "find">("");
  const newSubjectRef = useRef(false);
  const newSubjectNow = () => {
    cutRef.current = Date.now() - 20_000;
    subjectGenRef.current++; // answers still on their way are about the old subject
    lastSentRef.current = Date.now();
    setPoints([]);
    setBatches([]);
    setHeardTopic("");
    const text = recentText(20_000);
    if (!text.trim()) {
      newSubjectRef.current = true;
      setNewSubjectWait("wait");
      return;
    }
    newSubjectRef.current = false;
    setNewSubjectWait("find");
    // Wait for any answer still running (it will be dropped), then ask about the new subject.
    const tryNow = () => {
      if (busyRef.current) return void setTimeout(tryNow, 300);
      getComebacks(text, false, true).finally(() => setNewSubjectWait(""));
    };
    tryNow();
  };

  // Waiting for words on the new subject: ask as soon as they pause.
  useEffect(() => {
    if (!newSubjectRef.current || !lines.length) return;
    const id = setTimeout(() => {
      if (newSubjectRef.current) newSubjectNow();
    }, 1500);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines]);

  const comebacksNow = () => {
    lastSentRef.current = Date.now();
    getComebacks(recentText() || linesRef.current.filter((l) => l.t >= cutRef.current).slice(-5).map((l) => l.text).join(" "));
  };

  /** Saves a fact check or prep sheet made outside a live debate as its own history entry. */
  const saveSingle = (kind: "fact" | "prep", title: string, extra: Partial<Debate>) => {
    const now = Date.now();
    saveDebate({ id: newDebateId(), kind, startedAt: now, endedAt: now, topic: title.slice(0, 200), side: kind === "prep" ? side : "", me: null, lines: [], comebacks: [], facts: [], ...extra }, true);
  };

  // ----- Fact check -----
  const [claim, setClaim] = useState("");
  const [fact, setFact] = useState<Fact | null>(null);
  const [factBusy, setFactBusy] = useState(false);
  const [factErr, setFactErr] = useState("");
  const [factUpgrade, setFactUpgrade] = useState(false);

  const runFact = async (text: string) => {
    if (!text.trim()) return;
    setFactBusy(true);
    setFactErr("");
    setFactUpgrade(false);
    setFact(null);
    // Only checks started on the live screen are saved to that debate's history.
    const askedIn = screen === "live" ? debateRef.current?.id : undefined;
    try {
      const data = await api<Fact>("/api/factcheck", { claim: text, prefs });
      setDemo(Boolean(data.demo));
      if (askedIn) ownerRef.current.set(data, askedIn);
      else saveSingle("fact", data.claim || text, { facts: [{ t: Date.now(), claim: data.claim || text, verdict: data.verdict, key: data.key, date: data.date, why: data.why, sources: data.sources }] });
      setFact(data);
    } catch (e) {
      setFactErr((e as Error).message);
      setFactUpgrade(e instanceof ApiError && e.upgrade);
    } finally {
      setFactBusy(false);
      refreshMe();
    }
  };

  // ----- Quick question (live screen) -----
  type AskKind = "question" | "argument";
  type AskAnswer = { id: number; kind: AskKind; question: string; answer: string; points: string[]; date: string; sources: { title: string; url: string; age?: string }[]; demo?: boolean };
  const [ask, setAsk] = useState("");
  const [askBusy, setAskBusy] = useState<AskKind | "">("");
  const [askLog, setAskLog] = useState<AskAnswer[]>([]); // newest first
  const [askOpen, setAskOpen] = useState(false); // the pop-up (Auto mode)
  const [askErr, setAskErr] = useState("");
  const [askCopied, setAskCopied] = useState(0);
  const askRes = askLog[0] ?? null;
  // ----- Big answer window: large, instant (streamed) answer, full screen or in its own window -----
  const [big, setBig] = useState<BigState | null>(null);
  const [bigOpen, setBigOpen] = useState(false);
  const [bigAuto, setBigAuto] = useSaved("dc.bigAuto", "1"); // open the big view on every ask
  const chanRef = useRef<BroadcastChannel | null>(null);
  const popAliveRef = useRef(0); // last ping from a pop-out window
  const bigRef = useRef<BigState | null>(null);
  const pairRef = useRef("");
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    // One channel per live tab, so a pop-out only shows answers from the tab that opened it.
    pairRef.current = Math.random().toString(36).slice(2, 10);
    const ch = new BroadcastChannel(`${CHANNEL}:${pairRef.current}`);
    chanRef.current = ch;
    ch.onmessage = (e) => {
      if (e.data?.type === "hello" || e.data?.type === "ping") {
        if (e.data.type === "hello") ch.postMessage({ type: "state", state: bigRef.current });
        popAliveRef.current = Date.now();
      }
    };
    return () => ch.close();
  }, []);
  const pushBig = (st: BigState | null) => {
    bigRef.current = st;
    setBig(st);
    chanRef.current?.postMessage({ type: "state", state: st });
  };
  const popOut = () => {
    window.open(`/answer?k=${pairRef.current}`, `dc-answer-${pairRef.current}`, "popup,width=560,height=760");
    setBigOpen(false);
  };
  const popAlive = () => Date.now() - popAliveRef.current < 5000;
  const latestKill = batches[0]?.kill_shot;
  useEffect(() => {
    if (bigRef.current && latestKill && bigRef.current.kill !== latestKill) pushBig({ ...bigRef.current, kill: latestKill });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestKill]);

  /** Streams the answer so the first words show in about a second. Returns the finished answer. */
  const askStream = async (body: object, onText: (text: string, searching: boolean) => void) => {
    const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, stream: true }) });
    if (!res.ok || !res.body || (res.headers.get("content-type") ?? "").includes("application/json")) {
      const data = await res.json().catch(() => ({ error: "Bad response from server." }));
      if (!res.ok) throw new ApiError(data.error || "Request failed.", Boolean(data.upgrade));
      return data as AskAnswer; // demo mode answers all at once
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let text = "";
    for (;;) {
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
          text += ev.text;
          onText(text, false);
        } else if (ev.t === "searching") onText(text, true);
        else if (ev.t === "error") throw new ApiError(ev.error);
        else if (ev.t === "done") return ev as AskAnswer;
      }
    }
    throw new ApiError("The answer was cut off. Try again.");
  };

  const askNow = async (kind: AskKind = "question") => {
    const q = ask.trim();
    if (!q || askBusy) return;
    setAskBusy(kind);
    setAskErr("");
    setAskOpen(true);
    const id = Date.now();
    const kill = batches[0]?.kill_shot;
    let st: BigState = { id, question: q, kind, text: "", status: "thinking", kill };
    pushBig(st);
    if (bigAuto && !popAlive()) setBigOpen(true);
    try {
      const data = await askStream({ question: q, kind, topic, side, prefs, heard: recentText(60_000) }, (text, searching) => {
        st = { ...st, text, status: searching ? "searching" : liveParse(text).answer ? "streaming" : st.status };
        pushBig(st);
      });
      pushBig({ ...st, status: "done", final: { answer: data.answer, points: data.points, date: data.date, sources: data.sources } });
      setDemo(Boolean(data.demo));
      setAskLog((l) => [{ ...data, kind, question: q, id: Date.now() }, ...l].slice(0, 20));
      // Saved with this debate, so it shows up in history (and search).
      const d = debateRef.current;
      if (d) {
        (d.asks ??= []).push({ t: Date.now(), kind, question: q, answer: data.answer, points: data.points, date: data.date || undefined, sources: data.sources.map(({ title, url }) => ({ title, url })) });
        saveHistory();
      }
      setAsk("");
    } catch (e) {
      setAskErr((e as Error).message);
      pushBig({ ...st, status: "error", error: (e as Error).message });
    } finally {
      setAskBusy("");
    }
  };
  const copyAsk = async (a: AskAnswer) => {
    await copyText([plain(a.answer), ...a.points.map((p) => "- " + plain(p))].join("\n"));
    setAskCopied(a.id);
    setTimeout(() => setAskCopied(0), 1500);
  };
  const askCard = (a: AskAnswer, small = false) => (
    <button key={a.id} className={`ask-body ${small ? "small" : ""}`} onClick={() => copyAsk(a)} title="Tap to copy">
      <span className="tap">{askCopied === a.id ? "Copied ✓" : "Tap to copy"}</span>
      <div className="ask-q">{a.kind === "argument" ? "💪 Your argument, stronger" : "❓"} {a.kind === "argument" ? "" : a.question}</div>
      <div className="ask-answer"><Rich text={a.answer} /></div>
      {a.points.length > 0 && (
        <ul>{a.points.map((p, i) => <li key={i} className={/^watch out/i.test(plain(p)) ? "watch" : ""}><Rich text={p} /></li>)}</ul>
      )}
      {(a.date || a.sources.length > 0) && (
        <div className="ask-meta">
          {a.date && <span className="badge">{a.date}</span>}
          {a.sources.map((s, i) => (
            <a key={i} href={s.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              {(() => { try { return new URL(s.url).hostname.replace(/^www\./, ""); } catch { return "source"; } })()}
            </a>
          ))}
        </div>
      )}
    </button>
  );

  // ----- Say the claim out loud (Fact check screen) -----
  const [dictating, setDictating] = useState(false);
  const [dictInterim, setDictInterim] = useState("");
  const dictRef = useRef<Recognizer | null>(null);
  const LANG_CODES: Record<string, string> = { English: "en-US", Spanish: "es-ES", Portuguese: "pt-BR", French: "fr-FR", Arabic: "ar-SA", Hindi: "hi-IN", German: "de-DE" };
  const [canDictate, setCanDictate] = useState(true);
  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    setCanDictate(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
  }, []);
  const stopDictation = () => {
    dictRef.current?.stop();
    dictRef.current = null;
    setDictating(false);
    setDictInterim("");
  };
  const toggleDictation = () => {
    if (dictating) return stopDictation();
    const w = window as unknown as Record<string, new () => Recognizer>;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = LANG_CODES[prefs.language] ?? "en-US";
    rec.onresult = (ev: Recognizer) => {
      let live = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) {
          const text = r[0].transcript.trim();
          if (text) setClaim((c) => (c.trim() ? c.trim() + " " : "") + text);
        } else live += r[0].transcript;
      }
      setDictInterim(live);
    };
    rec.onerror = (ev: Recognizer) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        setFactErr("Microphone blocked. Allow mic access for this site in your browser settings, then tap the mic again.");
      }
      stopDictation();
    };
    rec.onend = () => { setDictating(false); setDictInterim(""); dictRef.current = null; };
    setFactErr("");
    dictRef.current = rec;
    rec.start();
    setDictating(true);
  };

  // Leaving the Fact check screen turns the mic off.
  useEffect(() => {
    if (screen !== "fact" && dictRef.current) {
      dictRef.current.stop();
      dictRef.current = null;
      setDictating(false);
      setDictInterim("");
    }
  }, [screen]);

  // Checks the last ~30 seconds of what it heard, and shows the answer right on the live screen.
  const factFromLive = () => {
    const text =
      recentText(30_000, true) ||
      linesRef.current.filter((l) => l.t >= cutRef.current && (meRef.current === null || l.speaker !== meRef.current)).slice(-3).map((l) => l.text).join(" ");
    if (!text) {
      setFactErr("Nothing heard yet to check.");
      return;
    }
    setClaim(text);
    runFact(text);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // ----- Prep -----
  const [notes, setNotes] = useState("");
  const [sheet, setSheet] = useState("");
  const [prepBusy, setPrepBusy] = useState(false);
  const [prepErr, setPrepErr] = useState("");
  const [prepUpgrade, setPrepUpgrade] = useState(false);

  const runPrep = async () => {
    setPrepBusy(true);
    setPrepErr("");
    try {
      const data = await api<{ sheet: string }>("/api/prep", { topic, side, notes, prefs });
      setDemo(Boolean(data.demo));
      setSheet(data.sheet);
      saveSingle("prep", topic, { prep: data.sheet, notes: notes.trim() || undefined });
    } catch (e) {
      setPrepErr((e as Error).message);
      setPrepUpgrade(e instanceof ApiError && e.upgrade);
    } finally {
      setPrepBusy(false);
      refreshMe();
    }
  };

  const [editing, setEditing] = useState(false);
  const [showHowTo, setShowHowTo] = useState(false);
  useEffect(() => {
    if (!localStorage.getItem("dc.howto")) setShowHowTo(true);
  }, []);

  // Speakers heard so far (Deepgram mode), with the last thing each one said.
  const speakers: { sp: number; last: string }[] = [];
  for (const l of lines) {
    if (l.speaker === undefined) continue;
    const found = speakers.find((x) => x.sp === l.speaker);
    if (found) found.last = l.text;
    else speakers.push({ sp: l.speaker, last: l.text });
  }
  speakers.sort((a, b) => a.sp - b.sp);

  // Transcript turns for display.
  const turns: { sp?: number; text: string }[] = [];
  for (const l of lines.slice(-60)) {
    const prev = turns.at(-1);
    if (prev && prev.sp === l.speaker) prev.text += " " + l.text;
    else turns.push({ sp: l.speaker, text: l.text });
  }

  const whoCard = dgAvailable && speakers.length > 0 && mine === null && (
    <div className="factbox" style={{ borderLeftColor: "var(--accent)" }}>
      <h2 style={{ margin: "0 0 4px" }}>Which one is you?</h2>
      <p className="hint" style={{ marginTop: 0 }}>Tap your voice once. Then comebacks only answer the other side.</p>
      {speakers.map((x) => (
        <button key={x.sp} className="cb small" onClick={() => setMe(x.sp)}>
          <span className="tap">That&apos;s me</span>
          <div className="kind">Speaker {x.sp + 1}</div>
          <div className="text">“{x.last.length > 90 ? "…" + x.last.slice(-90) : x.last}”</div>
        </button>
      ))}
    </div>
  );
  // Load the playbook when the debate starts or the topic changes (cached per topic and side).
  useEffect(() => {
    if (screen !== "live" || !topic.trim() || !me || me.limits.live <= 0) return;
    const key = `${norm(topic)}|${norm(side)}`;
    if (playbook?.key === key) return;
    const have = playCacheRef.current.get(key);
    if (have) return void setPlaybook({ key, items: have });
    const id = setTimeout(() => {
      api<{ items: PlayItem[] }>("/api/playbook", { topic, side })
        .then((r) => {
          playCacheRef.current.set(key, r.items);
          setPlaybook({ key, items: r.items });
        })
        .catch(() => {}); // optional: the rest of the screen works without it
    }, 800);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, topic, side, me?.limits.live]);
  const playbookNow = playbook && playbook.key === `${norm(topic)}|${norm(side)}` ? playbook.items : [];
  // Instant answer: if the opponent's last ~20 seconds match a playbook argument, show its answer right away.
  const ready = (() => {
    if (!playbookNow.length) return null;
    const words = new Set(norm(recentText(20_000, true)).split(/\s+/).filter(Boolean));
    if (!words.size) return null;
    let best: PlayItem | null = null;
    let bestHits = 1;
    for (const it of playbookNow) {
      const hits = it.keys.filter((k) => words.has(k)).length;
      if (hits > bestHits) {
        best = it;
        bestHits = hits;
      }
    }
    return best;
  })();

  const latest = batches[0];
  const earlier = batches.slice(1);
  const demoBadge = demo && <span className="badge">Demo: sample answers</span>;

  // ----- History: record this debate so it can be reviewed later -----
  const debateRef = useRef<Debate | null>(null);
  const loggedRef = useRef<WeakSet<object>>(new WeakSet());
  const ownerRef = useRef(new WeakMap<object, string>()); // which debate asked for each result

  const startHistory = () => {
    if (debateRef.current) return;
    claimsRef.current = [];
    const now = Date.now();
    debateRef.current = { id: newDebateId(), kind: "live", startedAt: now, endedAt: now, topic, side, me: mine, lines: [], comebacks: [], facts: [], pins: pins.map((p) => p.text) };
  };
  const saveHistory = useCallback((now = false) => {
    const d = debateRef.current;
    if (!d) return;
    d.endedAt = Date.now();
    saveDebate(d, now);
  }, []);

  useEffect(() => {
    const d = debateRef.current;
    if (!d) return;
    let added = false;
    for (const l of lines) {
      if (loggedRef.current.has(l)) continue;
      loggedRef.current.add(l);
      d.lines.push({ t: l.t, text: l.text, speaker: l.speaker });
      added = true;
    }
    if (added) saveHistory(); // grouped: sent every few seconds at most
  }, [lines, saveHistory]);

  useEffect(() => {
    const d = debateRef.current;
    if (!d) return;
    let added = false;
    for (const b of [...batches].reverse()) {
      if (loggedRef.current.has(b) || ownerRef.current.get(b) !== d.id) continue;
      loggedRef.current.add(b);
      const extra: Comeback[] = [];
      if (b.kill_shot) extra.push({ kind: "Kill shot", text: b.kill_shot });
      if (b.fallacy) extra.push({ kind: `Fallacy: ${b.fallacy.name}`, text: b.fallacy.counter });
      if (b.contradiction) extra.push({ kind: "Contradiction", text: b.contradiction.callout });
      for (const g of b.gotchas ?? []) extra.push({ kind: "Gotcha", text: g });
      d.comebacks.push({ t: b.id, items: [...extra.slice(0, 1), ...b.items, ...extra.slice(1)], claim: b.claim });
      added = true;
    }
    if (added) saveHistory();
  }, [batches, saveHistory]);

  useEffect(() => {
    const d = debateRef.current;
    if (!d || !fact || loggedRef.current.has(fact) || ownerRef.current.get(fact) !== d.id) return;
    loggedRef.current.add(fact);
    d.facts.push({ t: Date.now(), claim: fact.claim || claim, verdict: fact.verdict, key: fact.key, date: fact.date, why: fact.why, sources: fact.sources });
    saveHistory();
  }, [fact, screen, claim, saveHistory]);

  useEffect(() => {
    const d = debateRef.current;
    if (d) {
      d.me = mine;
      d.topic = topic;
      d.side = side;
    }
  }, [mine, topic, side]);

  // Save if the tab is closed or hidden mid-debate.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") saveHistory(true);
    };
    const onClose = () => saveHistory(true);
    window.addEventListener("pagehide", onClose);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", onClose);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [saveHistory]);

  // First visit: show the 30-second demo before anything else.
  const [showDemoTip, setShowDemoTip] = useState(false);
  useEffect(() => {
    if (localStorage.getItem("dc.seenDemo")) return;
    if (localStorage.getItem("dc.history") || localStorage.getItem("dc.topic")) {
      setShowDemoTip(true); // existing user: just offer it
      return;
    }
    window.location.replace("/demo");
  }, []);

  // ----- Pins: kept on this device until removed, and saved with each debate -----
  const [pinsRaw, setPinsRaw] = useSaved("dc.pins", "[]");
  const pins: Pin[] = (() => {
    try {
      return JSON.parse(pinsRaw);
    } catch {
      return [];
    }
  })();
  const setPins = (list: Pin[]) => setPinsRaw(JSON.stringify(list.slice(0, 20)));
  const samePin = (a: Pin, b: Pin) => a.text.replace(/\*\*/g, "") === b.text.replace(/\*\*/g, "");
  const togglePin = (p: Pin) => (pins.some((x) => samePin(x, p)) ? setPins(pins.filter((x) => !samePin(x, p))) : setPins([p, ...pins]));
  const pinCtx = { pins, toggle: togglePin };
  useEffect(() => {
    if (debateRef.current) debateRef.current.pins = pins.map((p) => p.text);
  }, [pinsRaw]); // eslint-disable-line react-hooks/exhaustive-deps

  // Context sent with 👍 / 👎 so feedback can be grouped by topic and style.
  const fbCtx = { topic, tone: prefs.tone, style: prefs.style };

  // ================= SCREENS =================

  const planName = me ? me.plans.find((p) => p.id === me.plan)?.name ?? me.plan : "";
  const left = me && {
    live: Math.max(0, me.limits.live - me.used.live),
    fact: Math.max(0, me.limits.fact - me.used.fact),
    prep: Math.max(0, me.limits.prep - me.used.prep),
  };
  const account = (
    <div className="acct">
      {me && (
        <button className="badge plan" onClick={() => showPlans()} title="See plans">
          {planName}
        </button>
      )}
      <UserButton />
    </div>
  );
  const usageLine = me && left && (
    <p className="hint usage">
      Left this month:{" "}
      {me.limits.live > 0 && <><b>{hours(left.live)}</b> live · </>}
      <b>{left.fact}</b> fact checks · <b>{left.prep}</b> prep sheets
      {me.paused && <> · <span className="error-inline">paused until the 1st (fair-use limit)</span></>}
      {" · "}
      <button className="link" onClick={() => showPlans()}>{me.plan === "free" ? "Upgrade" : "Plan & billing"}</button>
    </p>
  );
  const upgradeBtn = (
    <button className="btn primary" style={{ marginTop: 8 }} onClick={() => showPlans()}>See plans</button>
  );

  if (!isLoaded) {
    return <div className="wrap" style={{ maxWidth: 560 }}><p className="hint">Loading…</p></div>;
  }

  if (!isSignedIn) {
    return (
      <div className="wrap" style={{ maxWidth: 560 }}>
        <header>
          <div className="logo">Debate<span>Coach</span></div>
        </header>
        <h1 className="screen-title">Win your live debates</h1>
        <p className="sub">
          Live comebacks while you debate, instant fact checks with sources, and prep sheets before you go live. Works for TikTok, YouTube, Twitch, X Spaces, Discord, podcasts or in person.
        </p>
        <div className="card stack">
          <SignUpButton mode="modal">
            <button className="btn big primary">Create a free account</button>
          </SignUpButton>
          <SignInButton mode="modal">
            <button className="btn big">Log in</button>
          </SignInButton>
          <p className="hint">Free includes 5 fact checks and 2 prep sheets a month. Live help is on Mid and Premium.</p>
        </div>
      </div>
    );
  }

  if (screen === "plans") {
    return (
      <div className="wrap" style={{ maxWidth: 900 }}>
        <header>
          <button className="link" onClick={() => setScreen("setup")}>← Back</button>
          {account}
        </header>
        <h1 className="screen-title">Plans</h1>
        <p className="sub">Monthly limits reset on the 1st. Cancel any time.</p>
        {planNote && <p className="error">{planNote}</p>}
        {meErr && <p className="error">{meErr}</p>}
        {me && !me.billing && <p className="error">Payments aren&apos;t switched on yet.</p>}
        <div className="plans">
          {(me?.plans ?? []).map((p) => {
            const current = me?.plan === p.id;
            const paying = Boolean(me && me.plan !== "free");
            const ending = Boolean(me?.endsAt);
            // Free users pick a paid plan. Paying users can pick any other plan, incl. Free,
            // or their own plan again to undo a pending cancel.
            const canPick =
              Boolean(me?.billing) && !billingBusy &&
              (paying ? (!current || ending) && !(p.id === "free" && ending) : p.priceCents > 0 && !current);
            const picked = pickedPlan === p.id;
            return (
              <button
                key={p.id}
                type="button"
                className={`card plancard ${current ? "current" : ""} ${picked ? "picked" : ""}`}
                disabled={!canPick}
                aria-pressed={picked}
                onClick={() => setPickedPlan(picked ? "" : p.id)}
              >
                <h2>{p.name}</h2>
                <div className="price">{money(p.priceCents)}<span>{p.priceCents ? " / month" : ""}</span></div>
                <p className="hint">{p.blurb}</p>
                <ul>
                  <li>{p.limits.live > 0 ? `${hours(p.limits.live)} of live comebacks` : "No live comebacks"}</li>
                  <li>{p.limits.fact} fact checks</li>
                  <li>{p.limits.prep} prep sheets</li>
                </ul>
                {current && !canPick ? <span className="badge">{ending && me?.endsAt ? `Your plan until ${new Date(me.endsAt).toLocaleDateString()}` : "Your plan"}</span> : canPick ? <span className="pick">{picked ? "✓ Selected" : "Tap to select"}</span> : null}
              </button>
            );
          })}
        </div>
        {(() => {
          const chosen = me?.plans.find((p) => p.id === pickedPlan);
          if (!chosen) return me ? <p className="hint">Tap a plan to select it. Tap again to unselect.</p> : null;
          const paying = me?.plan !== "free";
          const label = !paying
            ? `Continue with ${chosen.name} · ${money(chosen.priceCents)}/month`
            : chosen.id === me?.plan
              ? `Keep ${chosen.name}`
              : chosen.id === "free"
                ? "Move to Free when this month ends"
                : `Switch to ${chosen.name} · ${money(chosen.priceCents)}/month`;
          return (
            <div className="plan-go">
              <button className="btn big primary" disabled={Boolean(billingBusy)} onClick={() => (paying ? changePlan(chosen.id) : openBilling(chosen.id))}>
                {billingBusy ? (paying ? "Saving…" : "Opening…") : label}
              </button>
              {paying && chosen.id !== "free" && chosen.id !== me?.plan && (
                <p className="hint">Takes effect now. Stripe charges or credits the difference for the rest of the month.</p>
              )}
              <button className="link" disabled={Boolean(billingBusy)} onClick={() => setPickedPlan("")}>Change plan</button>
            </div>
          );
        })()}
        {me && me.plan !== "free" && (
          <button className="btn" disabled={Boolean(billingBusy)} onClick={() => openBilling()}>
            {billingBusy === "portal" ? "Opening…" : "Change card or see invoices"}
          </button>
        )}
      </div>
    );
  }

  if (screen === "setup") {
    return (
      <div className="wrap" style={{ maxWidth: 560 }}>
        <header>
          <div className="logo">Debate<span>Coach</span></div>
          {demoBadge}
          {account}
        </header>
        <h1 className="screen-title">What are you debating?</h1>
        <p className="sub">Set this once. Then tap Go live and put this device next to your phone.</p>
        {usageLine}
        {meErr && <p className="error">{meErr}</p>}
        {score && (
          <div className="card score-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <h2>Your last debate{score.topic ? `: ${score.topic}` : ""}</h2>
              <button className="x" onClick={() => setScore(null)} title="Close">×</button>
            </div>
            {!score.card && !score.err && <p className="thinking"><span className="dot live" /> Scoring your debate…</p>}
            {score.err && <p className="hint">No scorecard this time: {score.err}</p>}
            {score.card && <ScorecardView card={score.card} />}
          </div>
        )}
        {showDemoTip && (
          <Link className="demo-tip" href="/demo">
            ▶ New here? Watch a 30-second demo
          </Link>
        )}

        <div className="card stack">
          <div>
            <label>Topic</label>
            <div className="topic-input">
              <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Type any topic, or pick one below" />
              {starBtn(topic, side)}
            </div>
            <div className="chips">
              {stars.map((st) => (
                <button key={"★" + st.topic} className={`chip starred ${topic === st.topic ? "on" : ""}`} onClick={() => { setTopic(st.topic); if (st.side) setSide(st.side); }}>★ {st.topic}</button>
              ))}
              {SUGGESTED.filter((t) => !isStarred(t)).map((t) => (
                <button key={t} className={`chip ${topic === t ? "on" : ""}`} onClick={() => setTopic(t)}>{t}</button>
              ))}
            </div>
            {stars.length === 0 && topic.trim() && <p className="hint" style={{ margin: "6px 0 0" }}>Tap ☆ to bookmark this subject for one-tap access.</p>}
          </div>
          <div>
            <label>Your side</label>
            <input value={side} onChange={(e) => setSide(e.target.value)} placeholder="e.g. Yes, God exists" />
          </div>

          <button className="btn big primary" onClick={goLive} style={{ marginTop: 16 }}>
            {me && me.limits.live <= 0 ? "● Go live (Mid & Premium)" : "● Go live"}
          </button>
          {!supported && (
            <p className="error">
              This browser can&apos;t listen. Use Chrome (computer or Android) or Safari (iPhone/iPad). You can still type what they say.
            </p>
          )}
          {sheet && <p className="hint">✓ Prep sheet ready. You&apos;ll see it on the live screen.</p>}

          <details className="more">
            <summary>Settings</summary>
            <div className="row">
              <div>
                <label>New comebacks every</label>
                <select value={every} onChange={(e) => setEvery(e.target.value)}>
                  <option value="5">5 seconds (Fast)</option>
                  <option value="10">10 seconds</option>
                  <option value="15">15 seconds</option>
                  <option value="20">20 seconds</option>
                  <option value="30">30 seconds</option>
                </select>
              </div>
            </div>
          </details>
        </div>

        <div className="row">
          <button className="btn" onClick={() => setScreen("prep")}>📝 Prep this topic first</button>
          <button className="btn" onClick={() => { setFact(null); setFactErr(""); setScreen("fact"); }}>✓ Fact check something</button>
        </div>
        <button className="btn style-link" onClick={() => setScreen("style")}>
          🎯 My debate style <span>{prefs.tone} · {prefs.length} · {prefs.style}{prefs.language !== "English" ? ` · ${prefs.language}` : ""}{prefs.beliefs ? " · ✓ Beliefs" : ""}</span>
        </button>
        <Link className="btn hist-link" href="/history">🕘 Past debates</Link>
        <div className="row account-row">
          <button className="btn" onClick={() => clerk.openUserProfile()}>👤 My account</button>
          <button className="btn" onClick={() => showPlans()}>💳 Plan &amp; billing</button>
        </div>
        <p className="hint" style={{ textAlign: "center" }}>
          Name, email, password and photo are in My account.{" "}
          <button className="link" onClick={() => clerk.signOut({ redirectUrl: "/" })}>Log out</button>
        </p>
      </div>
    );
  }

  if (screen === "prep") {
    return (
      <div className="wrap">
        <header>
          <button className="link" onClick={() => setScreen("setup")}>← Back</button>
          {demoBadge}
        </header>
        <h1 className="screen-title">Prep your debate</h1>
        <p className="sub">Get your opening, best points, their likely attacks with answers, and trap questions.</p>
        <div className="grid">
          <div className="card stack">
            <div>
              <label>Topic</label>
              <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Is religion good for society?" />
            </div>
            <div>
              <label>Your side</label>
              <input value={side} onChange={(e) => setSide(e.target.value)} placeholder="e.g. Yes" />
            </div>
            <div>
              <label>Paste what an opponent said before (optional)</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="A past debate, a clip transcript, their usual arguments…" />
            </div>
            <button className="btn primary big" disabled={prepBusy || !topic.trim()} onClick={runPrep}>
              {prepBusy ? "Building your prep sheet…" : "Build prep sheet"}
            </button>
            {prepErr && <div className="error">{prepErr}</div>}
            {prepUpgrade && upgradeBtn}
            {usageLine}
          </div>
          <div className="card">
            <h2>Prep sheet</h2>
            {sheet ? (
              <>
                <Sheet md={sheet} />
                <button className="btn big primary" style={{ marginTop: 16 }} onClick={goLive}>● Go live with this</button>
              </>
            ) : (
              <p className="hint">Your sheet shows up here. It stays with you on the live screen.</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (screen === "style") {
    const Group = <T extends string>({ label, options, value, help, best, onPick }: { label: string; options: readonly T[]; value: T; help?: Record<T, string>; best: T; onPick: (v: T) => void }) => (
      <div>
        <label>{label}</label>
        <div className="seg">
          {options.map((o) => (
            <button key={o} className={value === o ? "on" : ""} onClick={() => onPick(o)}>
              {o}
              {o === best && <small>★ Best</small>}
            </button>
          ))}
        </div>
        {help && <p className="hint" style={{ margin: "4px 0 0" }}>{help[value]}</p>}
      </div>
    );
    return (
      <div className="wrap" style={{ maxWidth: 560 }}>
        <header>
          <button className="link" onClick={() => setScreen("setup")}>← Back</button>
        </header>
        <h1 className="screen-title">My debate style</h1>
        <p className="sub">Tap to choose. ★ Best = what works for most debaters. Saved automatically.</p>
        <div className="card stack">
          <Group label="Tone" options={TONES} value={prefs.tone} help={TONE_HELP} best="Sharp" onPick={(tone) => setPref({ tone })} />
          <Group label="Comeback length" options={LENGTHS} value={prefs.length} best="Short" onPick={(length) => setPref({ length })} />
          <Group label="Style" options={STYLES} value={prefs.style} help={STYLE_HELP} best="Mix" onPick={(style) => setPref({ style })} />
          <Group
            label="Refresh speed"
            options={SPEEDS}
            value={every === "5" ? "Fast" : "Normal"}
            help={{ Normal: "new comebacks and points about every 15 seconds", Fast: "about every 6 seconds while they talk" }}
            best="Normal"
            onPick={(v) => setEvery(v === "Fast" ? "5" : "15")}
          />
          <div>
            <label>Language</label>
            <select value={prefs.language} onChange={(e) => setPref({ language: e.target.value })}>
              {LANGUAGES.map((l) => <option key={l}>{l}</option>)}
            </select>
          </div>
          <div>
            <label>What I believe (optional)</label>
            <textarea
              className="beliefs"
              value={prefs.beliefs}
              onChange={(e) => setPref({ beliefs: e.target.value })}
              maxLength={BELIEFS_MAX}
              placeholder="Your faith, your politics, the values you care about most. In your own words."
            />
            <p className="hint" style={{ margin: "4px 0 0" }}>
              A sentence or two. Comebacks, talking points and prep will argue from this. {prefs.beliefs.length}/{BELIEFS_MAX}
            </p>
          </div>
          <div>
            <label>Anything to avoid? (optional)</label>
            <input value={prefs.avoid} onChange={(e) => setPref({ avoid: e.target.value })} maxLength={200} placeholder="e.g. no swearing, don't mention my religion" />
          </div>
          <button className="btn big primary" onClick={() => setScreen("setup")} style={{ marginTop: 16 }}>Done</button>
        </div>
      </div>
    );
  }

  if (screen === "fact") {
    return (
      <FeedbackProvider value={fbCtx}>
      <div className="wrap" style={{ maxWidth: 640 }}>
        <header>
          <button className="link" onClick={() => setScreen("setup")}>← Back</button>
          {demoBadge}
        </header>
        <h1 className="screen-title">Fact check</h1>
        <p className="sub">Say, paste or type a claim. You get a verdict, a line to say, and sources.</p>
        <div className="card stack">
          <textarea placeholder="e.g. Most wars in history were caused by religion" value={claim} onChange={(e) => setClaim(e.target.value)} />
          {dictating && <p className="hint" style={{ margin: 0 }}>🎙️ Listening… {dictInterim && <i>{dictInterim}</i>}</p>}
          {canDictate ? (
            <button className={`btn big ${dictating ? "primary" : ""}`} onClick={toggleDictation}>
              {dictating ? "■ Stop mic" : "🎙️ Say it instead"}
            </button>
          ) : (
            <p className="hint" style={{ margin: 0 }}>To speak the claim, use Chrome or Safari.</p>
          )}
          <button className="btn teal big" disabled={factBusy || !claim.trim()} onClick={() => { stopDictation(); runFact(claim); }}>
            {factBusy ? "Checking…" : "Check it"}
          </button>
          {factErr && <div className="error">{factErr}</div>}
          {factUpgrade && upgradeBtn}
          {fact && <div style={{ marginTop: 6 }}><FactResult fact={fact} /></div>}
          {usageLine}
        </div>
      </div>
      </FeedbackProvider>
    );
  }

  // ----- LIVE -----
  return (
    <FeedbackProvider value={fbCtx}>
    <PinProvider value={pinCtx}>
    <div className="wrap live-wrap">
      {bigOpen && (
        <div className="big-overlay" role="dialog" aria-label="Big answer">
          <BigAnswer s={big} onClose={() => setBigOpen(false)} onPopOut={popOut} />
          <form className="ask-bar big-ask" onSubmit={(e) => { e.preventDefault(); askNow("question"); }}>
            <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Ask another…" enterKeyHint="search" maxLength={600} />
            <button className="btn small primary" disabled={!!askBusy || !ask.trim()}>{askBusy === "question" ? "…" : "❓ Ask"}</button>
            <button type="button" className="btn small teal" disabled={!!askBusy || !ask.trim()} onClick={() => askNow("argument")}>{askBusy === "argument" ? "…" : "💪 Stronger"}</button>
          </form>
          <label className="hint big-auto">
            <input type="checkbox" checked={!!bigAuto} onChange={(e) => setBigAuto(e.target.checked ? "1" : "")} /> Open this big view every time I ask
          </label>
        </div>
      )}
      <div className="livebar">
        <button className="topic link" style={{ textAlign: "left", color: "inherit" }} onClick={() => setEditing((e) => !e)}>
          <b>{topic || "Live debate"}</b>
          <span>
            {side ? `You: ${side} · ` : ""}✎ change topic{me && me.limits.live > 0 ? ` · ${hours(Math.max(0, liveLeft))} left` : ""}
          </span>
        </button>
        {starBtn(topic, side)}
        {supported && (
          <button
            className={`listen-btn ${listening ? "on" : ""}`}
            onClick={listening ? stopListening : startListening}
            aria-label={listening ? "Stop listening" : "Start listening"}
          >
            {listening ? <><span className="sq" /> Stop listening</> : <>● Start listening</>}
          </button>
        )}
        <button className="end-btn" onClick={endDebate} title="End debate">End</button>
      </div>
      {supported && (
        <div className={`listen-status ${listening ? "on" : ""}`}>
          <span className={`dot ${listening ? "live" : ""}`} />
          {listening
            ? "Listening. Tap Stop listening to turn the mic off."
            : "Mic is off. Tap Start listening to turn it on."}
        </div>
      )}
      <div className="mode-switch" role="group" aria-label="How it helps">
        <button className={!auto ? "on" : ""} onClick={() => setMode("ask")}>🙋 I ask</button>
        <button className={auto ? "on" : ""} onClick={() => setMode("auto")}>⚡ Auto comebacks</button>
        <button className="big-btn" onClick={() => setBigOpen(true)} title="Show the answer big">⛶ Big answer</button>
        <button className="big-btn" onClick={popOut} title="Open the answer in its own window">⧉</button>
        <span className="hint">{auto ? "Sends comebacks on its own as they talk." : "Listens for context. Answers when you ask."}</span>
      </div>
      <div className="topic-strip">
        {quickTopic === null ? (
          <button className="chip type-chip" onClick={() => setQuickTopic("")}>✎ New topic</button>
        ) : (
          <form className="quick-topic" onSubmit={(e) => { e.preventDefault(); switchTopic(quickTopic); }}>
            <input autoFocus value={quickTopic} onChange={(e) => setQuickTopic(e.target.value)} placeholder="New topic + Enter" enterKeyHint="go" />
            <button type="button" className="x" onClick={() => setQuickTopic(null)}>×</button>
          </form>
        )}
        {stars
          .filter((st) => norm(st.topic) !== norm(topic))
          .map((st) => (
            <button key={"★" + st.topic} className="chip starred" onClick={() => switchTopic(st.topic, st.side || undefined)}>★ {st.topic}</button>
          ))}
        {[...recent.map((r) => r.topic), ...SUGGESTED]
          .filter((t, i, a) => norm(t) !== norm(topic) && !isStarred(t) && a.findIndex((x) => norm(x) === norm(t)) === i)
          .map((t) => (
            <button key={t} className="chip" onClick={() => switchTopic(t)}>{t}</button>
          ))}
      </div>
      {heardTopic && (
        <div className="topic-heard">
          <span>Sounds like the topic changed:</span>
          <button className="btn small teal" onClick={() => switchTopic(heardTopic)}>Switch to “{heardTopic}”</button>
          <button className="x" onClick={() => { dismissedRef.current.add(norm(heardTopic)); setHeardTopic(""); }} title="No, keep the topic">×</button>
          <label className="auto-topic">
            <input type="checkbox" checked={!!autoTopic} onChange={(e) => { setAutoTopic(e.target.checked ? "1" : ""); if (e.target.checked) switchTopic(heardTopic); }} />
            Always switch automatically
          </label>
        </div>
      )}
      {switched && !heardTopic && (
        <div className="topic-switched">
          <span>Topic now: <b>{topic}</b></span>
          <button className="link" onClick={() => { const s = switched; setSwitched(null); setTopic(s.from); setSide(s.side); if (autoTopic) dismissedRef.current.add(norm(topic)); }}>Undo</button>
          {autoTopic && <button className="link" onClick={() => { setAutoTopic(""); setSwitched(null); }}>Turn off auto</button>}
        </div>
      )}
      {showHowTo && (
        <div className="howto">
          <b>How this screen works</b>
          <ul>
            <li><b>Stop listening</b> (top right) turns the mic off. Tap again to turn it on.</li>
            <li><b>Tap a comeback</b> to copy it.</li>
            <li><b>🎯 Kill shot</b> is the one line to say now. ⚠️ flags a fallacy, 🔁 catches them contradicting themselves, 🪤 gives questions that corner them.</li>
            <li><b>Type at the bottom:</b> ❓ Ask for a quick answer, or 💪 Stronger to sharpen your own argument.</li>
            <li><b>⚡ Auto comebacks</b> (top) makes it suggest comebacks on its own.</li>
            <li><b>Subject changed?</b> Tap <b>🔄 New subject</b> at the bottom. It finds the new subject from what was just said.</li>
          </ul>
          <button className="btn small" onClick={() => { setShowHowTo(false); localStorage.setItem("dc.howto", "1"); }}>Got it</button>
        </div>
      )}

      {demo && <p style={{ margin: "0 0 10px" }}>{demoBadge}</p>}
      {editing && (
        <div className="card stack">
          <p className="hint" style={{ margin: 0 }}>Change the topic any time. It keeps listening.</p>
          <div className="row">
            <div>
              <label>Topic</label>
              <input autoFocus value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Type the new topic" />
            </div>
            <div>
              <label>Your side</label>
              <input value={side} onChange={(e) => setSide(e.target.value)} placeholder="e.g. Against" />
            </div>
          </div>
          <div className="chips">
            {SUGGESTED.map((t) => (
              <button key={t} className={`chip ${topic === t ? "on" : ""}`} onClick={() => setTopic(t)}>{t}</button>
            ))}
          </div>
          <button className="btn primary" onClick={() => setEditing(false)}>Done</button>
        </div>
      )}

      <div className="grid">
        <div>
          {(factBusy || fact || factErr) && (
            <div className="factbox">
              <div className="top">
                <h2 style={{ margin: 0 }}>Fact check</h2>
                <button className="x" onClick={() => { setFact(null); setFactErr(""); }}>×</button>
              </div>
              {factBusy && <p className="thinking"><span className="dot live" /> Checking what they said…</p>}
              {factErr && <div className="error">{factErr}</div>}
              {factUpgrade && upgradeBtn}
              {fact && <div style={{ marginTop: 8 }}><FactResult fact={fact} /></div>}
            </div>
          )}

          {whoCard}
          {!auto && (
            <div className="ask-list">
              {askBusy && <p className="thinking"><span className="dot live" /> {askBusy === "argument" ? "Making your argument stronger…" : "Finding a quick answer…"}</p>}
              {askErr && <div className="error">{askErr}</div>}
              {askLog.length === 0 && !askBusy && (
                <div className="empty">
                  {listening ? "Listening for context." : "Mic is off."} Type a question or your argument at the bottom.
                  <br />❓ <b>Ask</b> gets a quick answer. 💪 <b>Stronger</b> sharpens your argument and checks it.
                  <br />⚡ <b>Comebacks now</b> gives you a 🎯 kill shot and flags fallacies and contradictions.
                </div>
              )}
              {askLog[0] && <div className="ask-main">{askCard(askLog[0])}</div>}
              {askLog.length > 1 && (
                <details className="more earlier">
                  <summary>Earlier answers ({askLog.length - 1})</summary>
                  {askLog.slice(1).map((a) => <div key={a.id} className="ask-old">{askCard(a, true)}</div>)}
                </details>
              )}
            </div>
          )}
          {liveBusy && <p className="thinking"><span className="dot live" /> Getting fresh comebacks…</p>}
          {liveErr && <p className="error">{liveErr}</p>}
          {liveErr && /live hours|fair-use|paid plans/.test(liveErr) && me?.plan !== "premium" && upgradeBtn}

          <PinnedStrip pins={pins} onRemove={(p) => setPins(pins.filter((x) => !samePin(x, p)))} onAdd={(text) => togglePin({ text, kind: "Mine" })} />
          {points.length > 0 && (
            <div className="points">
              <div className="points-head">
                <span className="dot live" /> Your talking points
                <button className="refresh" disabled={liveBusy} onClick={() => { lastSentRef.current = Date.now(); getComebacks(recentText(), true); }}>
                  {liveBusy ? "…" : "↻ New"}
                </button>
              </div>
              <ol>
                {points.map((pt, i) => (
                  <li key={pt}>
                    <span className="pt-text"><Rich text={pt} /></span>
                    <PinButton text={pt} kind="Talking point" compact />
                    <Vote kind="point" text={pt.replace(/\*\*/g, "")} compact />
                  </li>
                ))}
              </ol>
            </div>
          )}
          {ready && (
            <div className="ready">
              <div className="ready-head">📖 Ready answer · they&apos;re saying “{ready.they_say}”</div>
              <CopyCard text={ready.answer} small label="Playbook" />
            </div>
          )}
          {latest ? (
            <div className="quick">
              {typeof latest.winning === "number" && (
                <div className="meter">
                  <div className="meter-top">
                    <b className={latest.winning >= 55 ? "up" : latest.winning <= 45 ? "down" : ""}>
                      {latest.winning >= 55 ? "You're ahead" : latest.winning <= 45 ? "You're behind" : "Even"} · {latest.winning}%
                    </b>
                    {latest.push && <span className="push">Push: <Rich text={latest.push} /></span>}
                  </div>
                  <div className="meter-bar"><span style={{ width: `${latest.winning}%` }} /></div>
                </div>
              )}
              {latest.claim && (
                <div className="they-said">
                  <span>They said</span>
                  {latest.claim}
                  <em>{Math.max(0, Math.round((Date.now() - latest.id) / 1000))}s ago</em>
                </div>
              )}
              {latest.kill_shot && <CopyCard key={`${latest.id}-k`} kind="Say this now" text={latest.kill_shot} best badge="🎯 KILL SHOT" label="Kill shot" />}
              {latest.contradiction && (
                <div className="alert contra">
                  <div className="alert-head">🔁 They contradicted themselves</div>
                  <p className="quote">Before: “{latest.contradiction.then}”<br />Now: “{latest.contradiction.now}”</p>
                  <CopyCard kind="Call it out" text={latest.contradiction.callout} small label="Contradiction" />
                </div>
              )}
              {latest.fallacy && (
                <div className="alert fallacy">
                  <div className="alert-head">⚠️ Fallacy: {latest.fallacy.name}</div>
                  <CopyCard kind="Call it out" text={latest.fallacy.counter} small label={`Fallacy: ${latest.fallacy.name}`} />
                </div>
              )}
              {latest.items.map((c, i) => <CopyCard key={`${latest.id}-${i}`} kind={c.kind} text={c.text} best={!latest.kill_shot && i === 0} alt={!!latest.kill_shot || i > 0} />)}
              {!!latest.gotchas?.length && (
                <div className="gotchas">
                  <div className="gotcha-head">🪤 Corner them</div>
                  {latest.gotchas.map((g, i) => <CopyCard key={`${latest.id}-g${i}`} text={g} small label="Gotcha" />)}
                </div>
              )}
            </div>
          ) : !auto ? null : (
            <div className="empty">
              {listening
                ? `Listening… Your first comebacks show up within ${every} seconds of them talking.`
                : "Type what they said below, or tap Start listening."}
              <br />Tap any comeback to copy it.
            </div>
          )}

          {playbookNow.length > 0 && (
            <details className="more playbook">
              <summary>📖 Their usual arguments ({playbookNow.length})</summary>
              {playbookNow.map((it, i) => (
                <div key={i}>
                  <p className="hint" style={{ margin: "10px 0 6px" }}>They say: {it.they_say}</p>
                  <CopyCard text={it.answer} small label="Playbook" />
                </div>
              ))}
            </details>
          )}
          {earlier.length > 0 && (
            <details className="more earlier">
              <summary>Earlier comebacks ({earlier.length * 3})</summary>
              {earlier.map((b) => (
                <div key={b.id}>
                  {b.claim && <p className="hint" style={{ margin: "10px 0 6px" }}>They said: {b.claim}</p>}
                  {b.items.map((c, i) => <CopyCard key={`${b.id}-${i}`} kind={c.kind} text={c.text} small />)}
                </div>
              ))}
            </details>
          )}
        </div>

        <div>
          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <h2>What it hears</h2>
              {mine !== null && (
                <button className="link" onClick={() => setMe(null)}>You = Speaker {mine + 1} · change</button>
              )}
            </div>
            <div className="transcript" ref={scrollRef}>
              {turns.map((tn, i) =>
                tn.sp === undefined ? (
                  <span key={i}>{tn.text} </span>
                ) : (
                  <div key={i} style={{ marginBottom: 4 }}>
                    <b style={{ color: tn.sp === mine ? "var(--accent2)" : "var(--accent)" }}>
                      {mine === null ? `Speaker ${tn.sp + 1}` : tn.sp === mine ? "You" : `Opponent ${tn.sp + 1}`}:
                    </b>{" "}
                    {tn.text}
                  </div>
                )
              )}{" "}
              <span className="interim">{interim}</span>
              {lines.length === 0 && !interim && "Nothing yet."}
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="Or type what they said + Enter"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && typed.trim()) {
                    sendTyped();
                    setTyped("");
                  }
                }}
              />
            </div>
          </div>

          {sheet && (
            <div className="card">
              <details>
                <summary style={{ cursor: "pointer", fontWeight: 700 }}>📝 My prep sheet</summary>
                <Sheet md={sheet} />
              </details>
            </div>
          )}
        </div>
      </div>

      <div className="dock">
        {auto && askOpen && (askRes || askBusy || askErr) && (
          <div className="ask-panel" role="dialog" aria-label="Answer">
            <div className="ask-head">
              <span className="ask-q">{askBusy ? "Looking it up…" : "Your answer"}</span>
              <button className="x" onClick={() => { setAskOpen(false); setAskErr(""); }} title="Close">×</button>
            </div>
            {askErr && <div className="error">{askErr}</div>}
            {askBusy && <div className="ask-loading"><span className="dot live" /> Finding a quick answer…</div>}
            {!askBusy && askRes && askCard(askRes)}
          </div>
        )}
        <form className="ask-bar" onSubmit={(e) => { e.preventDefault(); askNow("question"); }}>
          <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Ask, or type your argument…" enterKeyHint="search" maxLength={600} />
          <button className="btn small primary" disabled={!!askBusy || !ask.trim()}>{askBusy === "question" ? "…" : "❓ Ask"}</button>
          <button type="button" className="btn small teal" disabled={!!askBusy || !ask.trim()} onClick={() => askNow("argument")} title="Make my argument stronger">
            {askBusy === "argument" ? "…" : "💪 Stronger"}
          </button>
        </form>
        <div className="inner">
          <button className="btn subject-btn" onClick={newSubjectNow} disabled={newSubjectWait === "find"}>
            {newSubjectWait === "find" ? "🔄 Finding it…" : newSubjectWait === "wait" ? "👂 Listening for it…" : "🔄 New subject"}
          </button>
          <button className="btn" disabled={liveBusy || (lines.length === 0 && !typed.trim())}
            onClick={() => { if (typed.trim()) { sendTyped(); setTyped(""); } else comebacksNow(); }}>
            ⚡ Comebacks now
          </button>
          <button className="btn teal" disabled={factBusy || lines.length === 0} onClick={factFromLive}>
            ✓ Fact check that
          </button>
        </div>
      </div>
    </div>
    </PinProvider>
    </FeedbackProvider>
  );
}
