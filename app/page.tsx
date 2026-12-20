"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { onSettingSynced, settingChanged } from "@/lib/syncClient";
import { UserButton, useAuth, useClerk, useUser } from "@clerk/nextjs";
import { EXISTS_PARAM, EXISTS_VALUE, signedUpIntoOldAccount } from "@/lib/signupGuard";
import AcceptTerms from "@/components/AcceptTerms";
import Link from "next/link";
import { SourceCheckButton, looksLikeUrl, type SourceInput } from "@/components/SourceCheck";
import { CopyCard, FactResult, Rich, ScorecardView, type ScorecardData, Sheet, SheetExport, copyText, plain, type Fact } from "@/components/Cards";
import { FeedbackProvider, Vote } from "@/components/Feedback";
import { Agree, LearnedList } from "@/components/Agree";
import { AdjustButton, AdjustChips, AdjustProvider } from "@/components/Adjust";
import { Proof, ProofProvider } from "@/components/Proof";
import { AskAboutButton, AskAboutProvider, type AskAboutItem } from "@/components/AskAbout";
import { BigAnswer, CHANNEL, type BigState, liveParse } from "@/components/BigAnswer";
import { type Pin, PinButton, PinProvider, PinnedStrip } from "@/components/Pins";
import { Landing } from "@/components/Landing";
import { HowItWorks } from "@/components/HowItWorks";
import { AskChat } from "@/components/AskChat";
import { DeepgramListener, type Segment } from "@/lib/deepgram";
import { BELIEFS_MAX, DEFAULT_PREFS, LANGUAGES, LENGTHS, POLITICS, STYLES, STYLE_HELP, TONES, TONE_HELP, type Prefs, cleanPrefs, voiceKey } from "@/lib/prefs";
import { type Debate, type DebateSummary, getDebate, listDebates, newDebateId, saveDebate } from "@/lib/history";

type Comeback = { kind: string; text: string };
type Fallacy = { name: string; counter: string };
type Contradiction = { then: string; now: string; callout: string };
type Coach = { kill_shot?: string; fallacy?: Fallacy | null; contradiction?: Contradiction | null; gotchas?: string[]; winning?: number; push?: string };
type Panel = "" | "topic" | "points" | "pins" | "playbook" | "prep" | "settings";
type PlayItem = { they_say: string; answer: string; keys: string[]; corner?: string };
/** One answer on the tap-first live screen: what they said and what to say back. */
type Card = { id: number; they: string; kill: string; prev?: { kill: string; how: string }[]; how?: string; corner?: string; extra?: string[]; from: "playbook" | "typed" | "heard"; streaming?: boolean; searching?: boolean; err?: string };
type Batch = { id: number; items: Comeback[]; claim?: string } & Coach;
type Line = { t: number; text: string; speaker?: number };

type Screen = "setup" | "live" | "prep" | "fact" | "style" | "plans" | "ask";
type Limits = { live: number; fact: number; prep: number };
type PlanInfo = { id: string; name: string; priceCents: number; limits: Limits; blurb: string };
type Me = {
  plan: string; used: Limits; limits: Limits; paused: boolean; billing: boolean; endsAt?: number | null; plans: PlanInfo[];
  /** On the 3-day trial: when it ends. canTrial: no plan yet and the trial is still open to them. */
  trialEnds?: number | null; canTrial?: boolean; trial?: { days: number; feeCents: number; limits: Limits };
};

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
    return onSettingSynced(key, setV); // newer value from the user's account
  }, [key]);
  const set = (x: string) => {
    setV(x);
    localStorage.setItem(key, x);
    settingChanged();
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


// Checks, before the app opens, that "Sign up" didn't just log them into an account they already had.
export default function Home() {
  const { isLoaded, isSignedIn } = useAuth();
  const { user } = useUser();
  const clerk = useClerk();
  const decided = useRef<Record<string, boolean>>({});
  let old = false;
  if (isSignedIn && user) {
    if (!(user.id in decided.current)) decided.current[user.id] = signedUpIntoOldAccount(user.createdAt);
    old = decided.current[user.id];
  }
  useEffect(() => {
    if (old) clerk.signOut({ redirectUrl: `/?${EXISTS_PARAM}=${EXISTS_VALUE}` });
  }, [old, clerk]);
  if (isLoaded && isSignedIn && (!user || old)) {
    return <div className="wrap" style={{ maxWidth: 560 }}><p className="hint">{old ? "That email already has an account…" : "Loading…"}</p></div>;
  }
  return <HomeApp />;
}

/** One-tap side picks for the current topic. */
function SideChips({ opts, side, onPick }: { opts: string[]; side: string; onPick: (s: string) => void }) {
  if (!opts.length) return null;
  return (
    <div className="chips side-chips">
      {opts.map((o) => (
        <button key={o} type="button" className={`chip ${side.trim().toLowerCase() === o.toLowerCase() ? "on" : ""}`} onClick={() => onPick(o)}>{o}</button>
      ))}
    </div>
  );
}

function HomeApp() {
  const { isLoaded, isSignedIn } = useAuth();
  const clerk = useClerk();
  const [screen, setScreen] = useState<Screen>("setup");
  const [me, setMeInfo] = useState<Me | null>(null);
  const [meErr, setMeErr] = useState("");
  const [planNote, setPlanNote] = useState("");
  const [billingBusy, setBillingBusy] = useState("");
  const [pickedPlan, setPickedPlan] = useState("");
  // Finish signing up: contact details + Terms of Service and Privacy Policy (again whenever they change), before anything else.
  const [terms, setTerms] = useState<{ accepted: boolean; version: string } | null>(null);
  const termsOk = terms?.accepted === true;
  useEffect(() => {
    if (!isSignedIn) {
      setTerms(null);
      return;
    }
    // If the check fails, show the accept screen anyway (fail closed); agreeing there retries.
    fetch("/api/profile", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { accepted: false, version: "" }))
      .catch(() => ({ accepted: false, version: "" }))
      .then((d) => setTerms({ accepted: d.accepted === true, version: d.version || "" }));
  }, [isSignedIn]);

  // Coming back from Stripe with the browser's Back button restores the old page,
  // so clear "Opening…" or every plan button would stay locked.
  useEffect(() => {
    const reset = () => setBillingBusy("");
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  const [topic, setTopic] = useSaved("dc.topic", "");
  const [side, setSide] = useSaved("dc.side", "");
  // The AI argues for `side`, so the app always needs one. sideGuess: the AI filled it in from what was said
  // (shown so the user can confirm or fix it). sideOpts: two one-tap positions for the current topic.
  const [sideGuess, setSideGuess] = useState(false);
  const heardSideRef = useRef(""); // the AI's guess of the side for a topic change waiting for the user's OK
  const [sideErr, setSideErr] = useState(false);
  const [sideOpts, setSideOpts] = useState<{ topic: string; sides: string[] }>({ topic: "", sides: [] });
  const pickSide = (s: string) => { setSide(s); setSideGuess(false); setSideErr(false); };
  useEffect(() => {
    const t = topic.trim();
    if (!t || t.toLowerCase() === sideOpts.topic.toLowerCase()) return;
    const id = setTimeout(() => {
      api<{ sides: string[] }>("/api/sides", { topic: t })
        .then((d) => setSideOpts({ topic: t, sides: d.sides ?? [] }))
        .catch(() => setSideOpts({ topic: t, sides: [] }));
    }, 700);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic]);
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
  const switchTopic = (t: string, newSide?: string, keepMs = 0, guessSide = "") => {
    t = t.trim();
    if (!t || norm(t) === norm(topic)) return;
    cutRef.current = Date.now() - keepMs;
    subjectGenRef.current++;
    setView("grid"); // the new topic's arguments
    setTrail([]);
    const remembered = recent.find((r) => norm(r.topic) === norm(t))?.side;
    const list = [{ topic, side }, ...recent].filter((r, i, a) => r.topic && norm(r.topic) !== norm(t) && a.findIndex((x) => norm(x.topic) === norm(r.topic)) === i);
    setRecentRaw(JSON.stringify(list.slice(0, 6)));
    setSwitched({ from: topic, side });
    setTopic(t);
    const nextSide = newSide ?? remembered ?? guessSide ?? "";
    setSide(nextSide);
    setSideGuess(!newSide && !remembered && Boolean(guessSide));
    setHeardTopic("");
    setQuickTopic(null);
    newSubjectRef.current = false; // a subject was picked: stop waiting for words
    setNewSubjectWait((w) => (w === "wait" ? "" : w));
    setPanel((p) => (p === "topic" ? "" : p));
  };

  useEffect(() => {
    if (!switched) return;
    const id = setTimeout(() => setSwitched(null), 8000);
    return () => clearTimeout(id);
  }, [switched]);

  const onTopicHeard = (t?: string, guessSide = "") => {
    if (!t || norm(t) === norm(topic) || dismissedRef.current.has(norm(t))) return;
    // Ignore rewordings of the current topic ("Gun control" vs "Gun control laws"):
    // most of the new topic's main words are already in the old one.
    const stem = (w: string) => w.slice(0, 5);
    const old = new Set(norm(topic).split(" ").filter((w) => w.length > 3).map(stem));
    const fresh = norm(t).split(" ").filter((w) => w.length > 3).map(stem);
    if (topic && fresh.length && fresh.filter((w) => old.has(w)).length / fresh.length > 0.5) return;
    if (autoTopic) switchTopic(t, undefined, 20_000, guessSide);
    else {
      heardSideRef.current = guessSide;
      setHeardTopic(t);
    }
  };

  // ----- Listening + comebacks -----
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(true);
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState("");
  const [batches, setBatches] = useState<Batch[]>([]);
  const claimsRef = useRef<string[]>([]); // the opponent's claims so far this debate (for the contradiction catcher)
  // Opponent playbook: their usual arguments with ready answers, loaded once per topic (shared cache).
  const [playbook, setPlaybook] = useState<{ key: string; items: PlayItem[]; failed?: boolean } | null>(null);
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
    if (!termsOk) return;
    const url = new URL(window.location.href);
    const back = url.searchParams.get("billing");
    if (back) window.history.replaceState(null, "", url.pathname);
    // Left Stripe without paying: reopen Plans so they can pick again.
    if (back === "cancel") {
      setPlanNote("No payment made. Pick a plan, or tap Back.");
      setScreen("plans");
    }
    // Coming back from Stripe: ask Stripe for the new plan right away.
    const welcome = url.searchParams.get("welcome");
    const invitedPlan = url.searchParams.get("plan");
    if (welcome) {
      sessionStorage.setItem("dc.welcome", "1");
      window.history.replaceState(null, "", url.pathname);
      // Just signed up from an invite: pick up a gifted plan, or go straight to paying for the invited plan.
      api<{ gifted: string | null }>("/api/invite/claim", {})
        .catch(() => ({ gifted: null }))
        .then(async (c) => {
          await refreshMe();
          if (!c.gifted && (invitedPlan === "mid" || invitedPlan === "premium")) {
            const m: { plan?: string } | null = await fetch("/api/me").then((r) => (r.ok ? r.json() : null)).catch(() => null);
            if (m?.plan === "free") openBilling(invitedPlan);
          }
        });
      return;
    }
    (back === "done" ? api("/api/billing/sync").catch(() => {}) : Promise.resolve()).then(refreshMe);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSignedIn, refreshMe, termsOk]);

  // ----- Bookmarked subjects (saved to the account; kept in this browser too for instant start) -----
  type Star = { topic: string; side: string };
  const [starsRaw, setStarsRaw] = useSaved("dc.stars", "[]");
  // "💬 Ask about this": the item being asked about, shown in a chat over the current screen.
  const [aboutItem, setAboutItem] = useState<AskAboutItem | null>(null);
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

  /** Someone who already pays switches plan (or cancels, plan "free") without leaving the app. */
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

  /** Ends the 3-day trial now: the full plan and its first monthly charge start today. */
  const startPlanNow = async () => {
    setBillingBusy("now");
    setPlanNote("");
    try {
      await api("/api/billing/change", { startNow: true });
      await refreshMe();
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

  // The live transcript strip follows new speech, unless the user scrolled up to read.
  const liveStickRef = useRef(true);
  useEffect(() => {
    linesRef.current = lines;
    const el = scrollRef.current;
    if (el && liveStickRef.current) el.scrollTo({ top: el.scrollHeight });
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
        const data = await api<{ comebacks: Comeback[]; claim?: string; points?: string[]; topic_now?: string; side_now?: string } & Coach>("/api/comebacks", { transcript, topic, side, prefs, warmup, newSubject, earlier });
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
            switchTopic(data.topic_now, undefined, 20_000, data.side_now);
          } else onTopicHeard(data.topic_now, data.side_now);
          // No side yet: take the AI's read of it from what the user said, and show it so they can fix it.
          if (!side.trim() && data.side_now?.trim() && (!data.topic_now || norm(data.topic_now) === norm(topic))) {
            setSide(data.side_now.trim());
            setSideGuess(true);
          }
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

  // Bumped on every stop, so a start still waiting on the network knows it was cancelled.
  const startGenRef = useRef(0);
  // A Deepgram token kept ready, so a tap on the mic starts listening right away. Phones only allow
  // the mic to start straight from a tap: waiting for the server first can make it silently fail.
  const tokenRef = useRef<{ token: string; at: number } | null>(null);
  // One audio context for the whole session, started on the first tap anywhere on the live screen.
  const audioCtxRef = useRef<AudioContext | null>(null);
  const warmAudio = () => {
    let ctx = audioCtxRef.current;
    if (!ctx || ctx.state === "closed") ctx = audioCtxRef.current = new AudioContext();
    if (ctx.state !== "running") ctx.resume().catch(() => {});
    return ctx;
  };
  const [micNote, setMicNote] = useState("");
  const prefetchToken = async () => {
    try {
      const r = await fetch("/api/stt-token", { method: "POST" });
      const d = await r.json();
      if (d.token) {
        tokenRef.current = { token: d.token, at: Date.now() };
        setMicNote("");
        return d.token as string;
      }
      if (r.status === 401 || r.status === 402) return null; // not signed in / no live plan: handled elsewhere
      // The key can't make tokens (or the limit was hit): use the phone's own listening instead.
      tokenRef.current = null;
      setDgAvailable(false);
      setMicNote(d.error ? `Using your browser's own listening (${d.error.replace(/\.$/, "")}).` : "");
    } catch {
      /* offline: try again on the next tap */
    }
    return null;
  };
  const startListening = async () => {
    if (wantRef.current && (recRef.current || dgRef.current)) return; // already on
    wantRef.current = false;
    const gen = startGenRef.current;
    const fetchToken = async (): Promise<string | null> => {
      try {
        const r = await fetch("/api/stt-token", { method: "POST" });
        const d = await r.json();
        return d.token ?? null;
      } catch {
        return null;
      }
    };
    // Use the audio context unlocked by an earlier tap (iPhone needs a tap to start audio).
    const audioCtx = dgAvailable ? warmAudio() : null;
    // If Deepgram is set up but not working, fall back to the browser's own listening.
    let firstToken: string | null = null;
    const ready = tokenRef.current;
    if (dgAvailable && ready && Date.now() - ready.at < 240_000) {
      firstToken = ready.token; // no waiting: the tap still counts when the mic starts
      tokenRef.current = null;
      setTimeout(prefetchToken, 500); // have the next one ready
    } else if (dgAvailable) {
      firstToken = await prefetchToken();
      tokenRef.current = null;
      if (!firstToken) {
        setDgAvailable(false);
        // The phone no longer counts this as a tap, so the browser's listening may not start now.
        setLiveErr("Mic is switching to your browser's own listening. Tap 🎙 again.");
        return;
      }
    }
    if (gen !== startGenRef.current) {
      // Stopped (e.g. the mic button was let go) while we were getting ready.
      return;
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
        if (gen !== startGenRef.current) return void dg.stop();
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
    rec.lang = LANG_CODES[prefs.language] ?? "en-US";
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
    // Phones stop the browser's listening after a pause or a time limit. It restarts on its own while
    // the user wants it; if the phone won't allow that without a tap, the button goes back to "Tap".
    let quick = 0;
    let startedAt = 0;
    let byTap = true; // this start came from the user's tap (not an automatic restart)
    let gotStart = false;
    const isCurrent = () => recRef.current === rec && wantRef.current;
    const pause = (msg: string) => {
      if (recRef.current !== rec) return;
      recRef.current = null;
      wantRef.current = false;
      try { rec.abort(); } catch { /* already stopped */ }
      setListening(false);
      setMicLock(false);
      setInterim("");
      setLiveErr(msg);
    };
    let tries = 0;
    const begin = () => {
      const attempt = ++tries;
      gotStart = false;
      startedAt = Date.now();
      try {
        rec.start();
      } catch {
        return false;
      }
      // If the phone doesn't actually start within a moment, say so instead of looking "on".
      setTimeout(() => {
        if (isCurrent() && attempt === tries && !gotStart) pause(byTap ? "Couldn't start the mic. Tap 🎙 again." : "The mic paused. Tap 🎙 to keep listening.");
      }, 2500);
      return true;
    };
    rec.onstart = () => {
      gotStart = true;
    };
    rec.onerror = (ev: Recognizer) => {
      if (recRef.current !== rec) return;
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        // After an automatic restart this usually means the phone wants a fresh tap, not that the mic is blocked.
        pause(byTap ? "Microphone blocked. Allow mic access for this site in your browser settings, then tap 🎙 again." : "The mic paused. Tap 🎙 to keep listening.");
      } else if (ev.error === "audio-capture") {
        pause("No microphone found. Check that no other app is using it, then tap 🎙 again.");
      } else if (ev.error === "network") {
        setLiveErr("Listening needs internet. Check your connection.");
      }
    };
    rec.onend = () => {
      if (!isCurrent()) return; // stopped on purpose, or an older session
      // Normal: the phone ends a session after a pause. A problem: sessions that end right away, again and again.
      quick = Date.now() - startedAt < 1000 ? quick + 1 : 0;
      if (quick >= 5) return pause("The mic keeps stopping. Tap 🎙 to start it again.");
      byTap = false;
      if (!begin()) pause("The mic paused. Tap 🎙 to keep listening.");
    };
    recRef.current = rec;
    wantRef.current = true;
    lastSentRef.current = Date.now();
    setLiveErr("");
    if (!begin()) {
      recRef.current = null;
      wantRef.current = false;
      setLiveErr("Couldn't start the mic. Tap 🎙 again.");
      return;
    }
    setListening(true);
    keepAwake();
  };

  // Keep a mic token ready while on the live screen (each lasts 5 minutes).
  useEffect(() => {
    if (screen !== "live" || !dgAvailable || !me || me.limits.live <= 0) return;
    if (!tokenRef.current) prefetchToken();
    const id = setInterval(() => {
      if (!wantRef.current) prefetchToken();
    }, 230_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, dgAvailable, me?.limits.live]);

  const stopListening = () => {
    startGenRef.current++;
    wantRef.current = false;
    const r = recRef.current;
    recRef.current = null;
    try { r?.stop(); } catch { /* already stopped */ }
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
    if (!side.trim()) {
      setSideErr(true);
      document.getElementById("side-input")?.focus();
      return;
    }
    if (me && me.limits.live <= 0) return showPlans("Start your 3-day trial to go live.");
    if (me && liveLeft <= 0) return showPlans("You've used all your live hours this month. They reset on the 1st.");
    startHistory();
    setFact(null); // an old fact check must not show up in the new debate's chat
    setScreen("live");
    // Auto mode listens all the time; in Ask mode the user holds the mic button while they talk.
    if (supported && auto) startListening();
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
    setYouLog([]);
    setFactLog([]);
    setAskLog([]);
    // The "What did they say back?" step belongs to this debate only.
    setUsedLog([]);
    setView("grid");
    setTrail([]);

    setBatches([]);
    setPanel("");
    setMicLock(false);
    setFact(null);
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
    setView("grid");
    setTrail([]);
    cutRef.current = Date.now() - 20_000;
    subjectGenRef.current++; // answers still on their way are about the old subject
    lastSentRef.current = Date.now();
    setPoints([]);
    setBatches([]);
    setHeardTopic("");
    const text = recentText(20_000);
    if (!text.trim()) {
      // Nothing said on the new subject yet (Ask mode only listens while the mic is held, so this
      // is the usual case). Open the topic box right away so they can tap or type the new subject.
      // If the mic is on, it also names the subject itself from their next words.
      setQuickTopic("");
      setPanel("topic");
      newSubjectRef.current = listening;
      setNewSubjectWait(listening ? "wait" : "");
      return;
    }
    newSubjectRef.current = false;
    setPanel("");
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

  // ----- Check a link or file (PDF / Word) -----
  const [srcBusy, setSrcBusy] = useState("");
  const runSource = async (input: SourceInput) => {
    setSrcBusy(input.file ? input.file.name : input.url || "link");
    setFactErr("");
    setFactUpgrade(false);
    setFact(null);
    const askedIn = screen === "live" ? debateRef.current?.id : undefined;
    try {
      const form = new FormData();
      if (input.file) form.append("file", input.file);
      if (input.url) form.append("url", input.url);
      form.append("topic", topic);
      form.append("side", side);
      form.append("prefs", JSON.stringify(prefs));
      const res = await fetch("/api/checksource", { method: "POST", body: form });
      const data = await res.json().catch(() => ({ error: res.status === 413 ? `That file is too big.` : "Bad response from server." }));
      if (!res.ok) throw new ApiError(data.error || "Request failed.", Boolean(data.upgrade));
      setDemo(Boolean(data.demo));
      const src = data.src as NonNullable<Fact["src"]>;
      const f: Fact = {
        claim: `${src.kind === "link" ? "🔗" : src.kind === "image" ? "🖼" : "📄"} ${src.name}${src.summary ? `: ${src.summary}` : ""}`,
        verdict: `${src.reliability} RELIABILITY`,
        key: src.bias || undefined,
        why: [src.comeback, ...src.claims.map((c) => `${c.verdict}: ${c.text}`)].filter(Boolean).join("\n"),
        sources: data.sources ?? [],
        src,
        url: data.url,
      };
      if (askedIn) ownerRef.current.set(f, askedIn);
      else saveSingle("fact", f.claim, { facts: [{ t: Date.now(), claim: f.claim, verdict: f.verdict, key: f.key, why: f.why, sources: f.sources, src: f.src, url: f.url }] });
      setFact(f);
    } catch (e) {
      setFactErr((e as Error).message);
      setFactUpgrade(e instanceof ApiError && e.upgrade);
    } finally {
      setSrcBusy("");
      refreshMe();
    }
  };

  // ----- Quick question (live screen) -----
  type AskKind = "question" | "argument";
  type AskAnswer = { id: number; kind: AskKind; question: string; answer: string; points: string[]; date: string; sources: { title: string; url: string; age?: string }[]; demo?: boolean; prev?: { answer: string; how: string }[]; how?: string };
  const [ask, setAsk] = useState("");
  const [askBusy, setAskBusy] = useState<AskKind | "">("");
  const [askLog, setAskLog] = useState<AskAnswer[]>([]); // newest first
  const [askOpen, setAskOpen] = useState(false); // the pop-up (Auto mode)
  const [askErr, setAskErr] = useState("");
  const [askCopied, setAskCopied] = useState(0);
  const [adjAsk, setAdjAsk] = useState(0); // the answer whose "Adjust it" chips are open
  // Chat layout state (live screen)
  const [youLog, setYouLog] = useState<{ t: number; text: string; kind: AskKind }[]>([]);
  const [factLog, setFactLog] = useState<{ t: number; fact: Fact }[]>([]);
  const [panel, setPanel] = useState<Panel>("");
  const [drawer, setDrawer] = useState(false);
  const [drawerQ, setDrawerQ] = useState("");
  const [drawerList, setDrawerList] = useState<DebateSummary[] | null>(null);
  const [killCopied, setKillCopied] = useState(0);
  const [micLock, setMicLock] = useState(false);
  type Used = { t: number; text: string; label: string };
  const [usedLog, setUsedLog] = useState<Used[]>([]);
  const micDownAt = useRef(0);
  // Tap-first live screen
  const [view, setView] = useState<"grid" | "card" | "next" | "log">("grid");
  const [trail, setTrail] = useState<Card[]>([]); // this exchange, oldest first; the last one is on screen
  const [nextSets, setNextSets] = useState<Record<string, PlayItem[] | "loading" | "error">>({});
  const [rebutBusy, setRebutBusy] = useState(false);
  const [killCopiedAt, setKillCopiedAt] = useState(0);
  const seenBatchRef = useRef(0);
  // Arguments the user added ("+ Add"), kept on this device per topic and side, with their answer once known.
  const [myArgsRaw, setMyArgsRaw] = useSaved("dc.myArgs", "{}");
  // Answers from the mic (or Auto mode) show as the card too.
  useEffect(() => {
    const b = batches[0];
    if (!b || b.id <= seenBatchRef.current) return;
    seenBatchRef.current = b.id;
    const kill = b.kill_shot || b.items[0]?.text;
    if (!kill || screen !== "live") return;
    const extra = [b.fallacy && `Fallacy (${b.fallacy.name}): ${b.fallacy.counter}`, b.contradiction && `They contradicted themselves: ${b.contradiction.callout}`].filter(Boolean) as string[];
    const c: Card = { id: b.id, they: b.claim || "What they just said", kill, corner: b.gotchas?.[0], extra, from: "heard" };
    setTrail((t) => (view !== "grid" && t.length ? [...t, c] : [c]).slice(-12));
    setView("card");
    loadNext(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batches]);
  const lockSince = useRef(0); // when a tap turned the mic on
  const micTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const chatRef = useRef<HTMLElement>(null);
  const chatStickRef = useRef(true);
  const nearBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  useEffect(() => {
    if (fact && screen === "live") setFactLog((l) => (l.some((x) => x.fact === fact) ? l : [...l, { t: Date.now(), fact }]));
  }, [fact, screen]);
  useEffect(() => {
    if (!drawer) return;
    setDrawerList(null);
    const id = setTimeout(() => {
      listDebates(drawerQ).then((r) => setDrawerList(r.items)).catch(() => setDrawerList([]));
    }, 250);
    return () => clearTimeout(id);
  }, [drawer, drawerQ]);
  // ----- Big answer window: large, instant (streamed) answer, full screen or in its own window -----
  const [big, setBig] = useState<BigState | null>(null);
  const [bigOpen, setBigOpen] = useState(false);
  const [bigAuto, setBigAuto] = useSaved("dc.bigAuto2", ""); // answers already stream big in the chat // open the big view on every ask
  const chanRef = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    // Only follow new answers when the user is already at the bottom, so reading older ones isn't interrupted.
    const el = chatRef.current;
    if (el && chatStickRef.current) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [askLog.length, batches.length, factLog.length, youLog.length, usedLog.length, big?.text, liveBusy, factBusy, srcBusy]);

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
    setYouLog((l) => [...l, { t: id, text: q, kind }].slice(-40));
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
  // One-time tips for first-time users: each shows once and is gone after a tap.
  const [tipsSeen, setTipsSeen] = useState<string[] | null>(null);
  useEffect(() => {
    setTipsSeen((localStorage.getItem("dc.tips") || "").split(",").filter(Boolean));
  }, []);
  const seeTip = useCallback((id: string) => {
    setTipsSeen((cur) => {
      if (!cur || cur.includes(id)) return cur;
      const next = [...cur, id];
      localStorage.setItem("dc.tips", next.join(","));
      return next;
    });
  }, []);
  // Using the thing a tip explains counts as having seen it.
  useEffect(() => {
    if (view === "card") seeTip("grid");
    if (view === "next") seeTip("card");
  }, [view, seeTip]);
  const [howOpen, setHowOpen] = useState(false);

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
    // Also on the setup screen, so their arguments are ready the moment the debate starts.
    if ((screen !== "live" && screen !== "setup") || !topic.trim() || !me || me.limits.live <= 0) return;
    const key = `${norm(topic)}|${norm(side)}|${voiceKey(prefs)}`;
    if (playbook?.key === key) return;
    const have = playCacheRef.current.get(key);
    if (have) return void setPlaybook({ key, items: have });
    const id = setTimeout(() => {
      api<{ items: PlayItem[] }>("/api/playbook", { topic, side, prefs })
        .then((r) => {
          playCacheRef.current.set(key, r.items);
          setPlaybook({ key, items: r.items });
        })
        .catch(() => setPlaybook({ key, items: [], failed: true })); // optional: the rest of the screen works without it
    }, 800);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, topic, side, me?.limits.live, prefsRaw]);
  const playKeyNow = `${norm(topic)}|${norm(side)}|${voiceKey(prefs)}`;
  const playbookNow = playbook && playbook.key === playKeyNow ? playbook.items : [];
  // Still waiting for their likely points (false once loaded, empty or failed).
  const playbookPending = Boolean(me && me.limits.live > 0 && topic.trim()) && playbook?.key !== playKeyNow;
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
    debateRef.current = { id: newDebateId(), kind: "live", startedAt: now, endedAt: now, topic, side, me: mine, lines: [], comebacks: [], facts: [], pins: pins.map((p) => p.text), subjects: topic.trim() ? [{ t: now, topic, side }] : [] };
  };
  // "Continue this debate" from history: reopen it on the live screen where it left off.
  const [resuming, setResuming] = useState("");
  const resumedRef = useRef(false);
  useEffect(() => {
    if (resumedRef.current || !me) return;
    const id = new URLSearchParams(location.search).get("continue");
    if (!id) return;
    resumedRef.current = true;
    history.replaceState(null, "", "/");
    if (me.limits.live <= 0) return showPlans("Start your 3-day trial to keep debating.");
    if (liveLeft <= 0) return showPlans("You've used all your live hours this month. They reset on the 1st.");
    setResuming("Opening your debate…");
    getDebate(id)
      .then((d) => {
        d.kind = "live";
        setTopic(d.topic);
        setSide(d.side);
        setMe(d.me);
        // What was said before: context for the next answers (already saved, so not saved twice).
        const old: Line[] = d.lines.filter((l) => !l.text.startsWith("[I used ")).slice(-200).map((l) => ({ t: l.t, text: l.text, speaker: l.speaker }));
        old.forEach((l) => loggedRef.current.add(l));
        setLines(old);
        claimsRef.current = d.comebacks.map((b) => b.claim?.trim() ?? "").filter(Boolean).slice(-30);
        // The last exchanges come back as cards, so "They replied" carries on from the last one.
        const cards: Card[] = [
          ...(d.asks ?? []).filter((a) => a.question.startsWith("They said: ")).map((a) => {
            const corner = a.points.find((p) => /^corner them:/i.test(plain(p)));
            return { id: a.t, they: a.question.slice(11), kill: a.answer, corner: corner?.replace(/^\**corner them:\**\s*/i, ""), extra: a.points.filter((p) => p !== corner), from: "typed" as const };
          }),
          ...d.comebacks.filter((b) => b.items[0]).map((b) => ({ id: b.t, they: b.claim || "What they said", kill: b.items[0].text, corner: b.items.find((i) => i.kind === "Gotcha")?.text, from: "heard" as const })),
        ].sort((a, b) => a.id - b.id).slice(-6);
        debateRef.current = d;
        setTrail(cards);
        setView(cards.length ? "card" : "grid");
        // Their likely replies load when "They replied" is tapped.
        setFact(null);
        setScreen("live");
        setResuming("");
      })
      .catch((e) => { console.error("resume failed", e); setResuming("Couldn't open that debate. Start a new one below."); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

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
    d.facts.push({ t: Date.now(), claim: fact.claim || claim, verdict: fact.verdict, key: fact.key, date: fact.date, why: fact.why, sources: fact.sources, src: fact.src, url: fact.url });
    saveHistory();
  }, [fact, screen, claim, saveHistory]);

  useEffect(() => {
    const d = debateRef.current;
    if (d) {
      // Keep a timeline of subjects, so History can show what was said about each one.
      const subs = (d.subjects ??= d.topic.trim() ? [{ t: d.startedAt, topic: d.topic, side: d.side }] : []);
      const last = subs[subs.length - 1];
      if (topic.trim() && (!last || norm(last.topic) !== norm(topic))) {
        // Typing a new subject changes it letter by letter: a change within 20 s of the last one
        // replaces it instead of adding a new subject.
        if (last && subs.length > 1 && Date.now() - last.t < 20_000) Object.assign(last, { topic, side });
        else subs.push({ t: Date.now(), topic, side });
        saveHistory();
      } else if (last && side) last.side = side;
      d.me = mine;
      d.topic = topic;
      d.side = side;
    }
  }, [mine, topic, side, saveHistory]);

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

  // First visit after signing up: show "How it works" before anything else.
  const [showDemoTip, setShowDemoTip] = useState(false);
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return; // signed-out visitors see the front page instead
    if (localStorage.getItem("dc.seenDemo")) return;
    // Invited people arriving from sign-up go straight to their plan; offer the demo instead.
    if (new URLSearchParams(window.location.search).get("welcome") || sessionStorage.getItem("dc.welcome")) {
      setShowDemoTip(true);
      return;
    }
    if (localStorage.getItem("dc.history") || localStorage.getItem("dc.topic")) {
      setShowDemoTip(true); // existing user: just offer it
      return;
    }
    window.location.replace("/demo");
  }, [isLoaded, isSignedIn]);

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
  // Context for "Adjust it" (rewrite an answer shorter, harsher, funnier, or the user's own way).
  const adjCtx = { topic, side, prefs, onUpgrade: () => showPlans("Start your 3-day trial to change answers.") };
  const aboutCtx = { open: setAboutItem };
  const aboutOverlay = () => aboutItem && (
    <div className="ask-overlay" role="dialog" aria-label="Ask about this">
      <AskChat key={aboutItem.text} about={aboutItem} onSaved={screen === "live" && debateRef.current ? (c) => {
        // An "Ask about this" chat during a live debate is kept inside that debate.
        const d = debateRef.current;
        if (!d) return;
        const list = (d.chats ??= []);
        const rec = { t: c.t, id: c.id, about: aboutItem, subject: topic, turns: c.turns };
        const i = list.findIndex((x) => x.id === c.id);
        if (i >= 0) list[i] = { ...rec, subject: list[i].subject };
        else list.push(rec);
        saveHistory();
      } : undefined} topic={topic} side={side} setTopic={setTopic} prefs={prefs} onBack={() => setAboutItem(null)} onUsed={refreshMe} onUpgrade={() => { setAboutItem(null); showPlans(); }} usage={usageLine} />
    </div>
  );
  const proofCtx = {
    topic,
    onUsed: refreshMe,
    // References found during a live debate are kept in it (History shows them under their subject).
    onResult: (mode: "back" | "refute", text: string, data: { claims: { claim: string; verdict: string; says: string; sources: { url: string; title: string; publisher: string; age?: string; quote?: string }[] }[] }) => {
      const d = debateRef.current;
      if (!d || screen !== "live" || !data.claims.length) return;
      const list = (d.proofs ??= []);
      const rec = { t: Date.now(), mode, text, subject: topic, claims: data.claims.map(({ claim, verdict, says, sources }) => ({ claim, verdict, says, sources })) };
      const i = list.findIndex((p) => p.mode === mode && p.text === text);
      if (i >= 0) list[i] = { ...rec, t: list[i].t };
      else list.push(rec);
      saveHistory();
    }, onUpgrade: () => showPlans("Proof with real sources uses your fact checks. Get more on Mid and Premium.") };

  // ================= SCREENS =================

  const planName = me ? (me.plan === "free" ? "No plan" : `${me.plans.find((p) => p.id === me.plan)?.name ?? me.plan}${me.trialEnds ? " trial" : ""}`) : "";
  const when = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const trialLabel = me?.trial ? `Start ${me.trial.days}-day trial${me.trial.feeCents ? ` · ${money(me.trial.feeCents)}` : ""}` : "Start trial";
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
  const usageLine = me && left && (me.plan === "free" ? (
    <div className="card trial-cta">
      <b>{me.canTrial ? `Try Debate Coach for ${me.trial?.days ?? 3} days${me.trial?.feeCents ? ` for ${money(me.trial.feeCents)}` : ""}` : "Pick a plan to use Debate Coach"}</b>
      <p className="hint">
        {me.canTrial
          ? "Live help, fact checks and prep sheets. Cancel before the trial ends and you won't be charged for the month."
          : "Live help, fact checks and prep sheets. Cancel any time."}
      </p>
      <button className="btn primary" onClick={() => showPlans()}>{me.canTrial ? trialLabel : "See plans"}</button>
    </div>
  ) : (
    <p className="hint usage">
      {me.trialEnds ? <>Trial ends <b>{when(me.trialEnds)}</b>. Left in trial:{" "}</> : <>Left this month:{" "}</>}
      {me.limits.live > 0 && <><b>{hours(left.live)}</b> live · </>}
      <b>{left.fact}</b> fact checks · <b>{left.prep}</b> prep sheets
      {me.paused && <> · <span className="error-inline">{me.trialEnds ? "trial limit reached" : "paused until the 1st (fair-use limit)"}</span></>}
      {" · "}
      <button className="link" onClick={() => showPlans()}>{me.trialEnds ? "Start my plan now" : "Plan & billing"}</button>
    </p>
  ));
  const upgradeBtn = (
    <button className="btn primary" style={{ marginTop: 8 }} onClick={() => showPlans()}>See plans</button>
  );

  if (!isLoaded) {
    return <div className="wrap" style={{ maxWidth: 560 }}><p className="hint">Loading…</p></div>;
  }

  // Not signed in: show the public front page with sign up / log in.
  if (!isSignedIn) return <Landing />;

  if (!terms) {
    return <div className="wrap" style={{ maxWidth: 560 }}><p className="hint">Loading…</p></div>;
  }
  if (!termsOk) {
    return (
      <AcceptTerms
        version={terms.version}
        onDone={() => setTerms({ ...terms, accepted: true })}
        onSignOut={() => clerk.signOut({ redirectUrl: "/" })}
      />
    );
  }

  if (screen === "plans") {
    const paying = Boolean(me && me.plan !== "free");
    const ending = Boolean(me?.endsAt);
    const trialing = Boolean(me?.trialEnds);
    const offerTrial = Boolean(me && !paying && me.canTrial && me.trial);
    const trialEndDate = me?.trial ? new Date(Date.now() + me.trial.days * 86400000).toLocaleDateString() : "";
    const cancelPlan = () => changePlan("free");
    return (
      <div className="wrap" style={{ maxWidth: 900 }}>
        <header>
          <button className="link" onClick={() => setScreen("setup")}>← Back</button>
          {account}
        </header>
        <h1 className="screen-title">Plans</h1>
        <p className="sub">
          {offerTrial && me?.trial
            ? `Start with a ${me.trial.days}-day trial${me.trial.feeCents ? ` for ${money(me.trial.feeCents)}` : ""}. Cancel any time.`
            : "Monthly limits reset on the 1st. Cancel any time."}
        </p>
        {planNote && <p className="error">{planNote}</p>}
        {meErr && <p className="error">{meErr}</p>}
        {me && !me.billing && <p className="error">Payments aren&apos;t switched on yet.</p>}
        {trialing && me?.trialEnds && (
          <div className="card trial-cta">
            <b>Your {planName} ends {when(me.trialEnds)}.</b>
            <p className="hint">
              {ending
                ? "You cancelled, so you won't be charged. Pick your plan again below to keep it."
                : `Then your card is charged ${money(me.plans.find((p) => p.id === me.plan)?.priceCents ?? 0)} a month and you get the full plan. Start now to get the full plan today.`}
            </p>
            {!ending && (
              <div className="row">
                <button className="btn primary" disabled={Boolean(billingBusy)} onClick={startPlanNow}>
                  {billingBusy === "now" ? "Starting…" : "Start my plan now"}
                </button>
                <button className="btn" disabled={Boolean(billingBusy)} onClick={cancelPlan}>
                  {billingBusy === "free" ? "Cancelling…" : "Cancel trial"}
                </button>
              </div>
            )}
          </div>
        )}
        <div className="plans">
          {(me?.plans ?? []).map((p) => {
            const current = me?.plan === p.id;
            // No plan yet: pick one. Paying: pick another plan, or their own again to undo a pending cancel.
            const canPick = Boolean(me?.billing) && !billingBusy && (paying ? !current || ending : !current);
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
                <div className="price">{money(p.priceCents)}<span> / month</span></div>
                {offerTrial && me?.trial && (
                  <p className="trial-tag">{me.trial.days}-day trial{me.trial.feeCents ? ` · ${money(me.trial.feeCents)}` : ""}</p>
                )}
                <p className="hint">{p.blurb}</p>
                <ul>
                  <li>{hours(p.limits.live)} of live comebacks</li>
                  <li>{p.limits.fact} fact checks</li>
                  <li>{p.limits.prep} prep sheets</li>
                </ul>
                {current && !canPick ? <span className="badge">{ending && me?.endsAt ? `Your plan until ${new Date(me.endsAt).toLocaleDateString()}` : "Your plan"}</span> : canPick ? <span className="pick">{picked ? "✓ Selected" : "Tap to select"}</span> : null}
              </button>
            );
          })}
        </div>
        {offerTrial && me?.trial && (
          <p className="hint">
            <Link href="/demo">▶ Watch the 30-second demo</Link> first if you like. The trial includes {hours(me.trial.limits.live)} of live help, {me.trial.limits.fact} fact checks and {me.trial.limits.prep} prep sheets. One trial per account.
          </p>
        )}
        {(() => {
          const chosen = me?.plans.find((p) => p.id === pickedPlan);
          if (!chosen) return me ? <p className="hint">Tap a plan to select it. Tap again to unselect.</p> : null;
          const label = !paying
            ? offerTrial && me?.trial
              ? `Start ${me.trial.days}-day ${chosen.name} trial${me.trial.feeCents ? ` · ${money(me.trial.feeCents)}` : ""}`
              : `Continue with ${chosen.name} · ${money(chosen.priceCents)}/month`
            : chosen.id === me?.plan
              ? `Keep ${chosen.name}`
              : `Switch to ${chosen.name} · ${money(chosen.priceCents)}/month`;
          return (
            <div className="plan-go">
              <button className="btn big primary" disabled={Boolean(billingBusy)} onClick={() => (paying ? changePlan(chosen.id) : openBilling(chosen.id))}>
                {billingBusy ? (paying ? "Saving…" : "Opening…") : label}
              </button>
              {offerTrial && me?.trial && (
                <p className="hint">
                  {me.trial.feeCents ? `You pay ${money(me.trial.feeCents)} today. ` : "Nothing to pay today. "}
                  Unless you cancel before {trialEndDate}, your card is charged {money(chosen.priceCents)} then and every month after until you cancel.
                </p>
              )}
              {paying && chosen.id !== me?.plan && (
                <p className="hint">{trialing ? "Your trial carries on with the new plan." : "Takes effect now. Stripe charges or credits the difference for the rest of the month."}</p>
              )}
              <button className="link" disabled={Boolean(billingBusy)} onClick={() => setPickedPlan("")}>Change plan</button>
            </div>
          );
        })()}
        {paying && (
          <div className="row">
            <button className="btn" disabled={Boolean(billingBusy)} onClick={() => openBilling()}>
              {billingBusy === "portal" ? "Opening…" : "Manage billing (card, invoices)"}
            </button>
            {!trialing && !ending && (
              <button className="link" disabled={Boolean(billingBusy)} onClick={cancelPlan}>
                {billingBusy === "free" ? "Cancelling…" : "Cancel plan at the end of this month"}
              </button>
            )}
          </div>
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
        <ol className="setup-steps">
          <li><b>Pick a topic</b> and <b>tell it your side</b>. The AI argues for it.</li>
          <li>Tap <b>Go live</b>. Keep this device next to the one you debate on.</li>
          <li>When they make a point, <b>tap it</b> and say the 🎯 line.</li>
        </ol>
        {resuming && <p className="thinking"><span className="dot live" /> {resuming}</p>}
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
            ▶ New here? See how it works (30 seconds)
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
          <div className={sideErr ? "side-need" : ""}>
            <label>Your side: what do you want to prove?</label>
            <SideChips opts={sideOpts.topic.toLowerCase() === topic.trim().toLowerCase() ? sideOpts.sides : []} side={side} onPick={pickSide} />
            <input id="side-input" value={side} onChange={(e) => pickSide(e.target.value)} placeholder="Write it as a statement, e.g. God exists" />
            <p className={sideErr ? "error" : "hint"} style={{ margin: "6px 0 0" }}>
              {sideErr ? "Tell the AI your side first. It argues for exactly this, every time." : "The AI argues only for this side and brings the evidence for it."}
            </p>
          </div>

          <button className="btn big primary" onClick={goLive} style={{ marginTop: 16 }}>
            ● Go live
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
                <label>Auto mode: new comebacks every</label>
                <select value={every} onChange={(e) => setEvery(e.target.value)}>
                  <option value="5">5 seconds (Fast)</option>
                  <option value="10">10 seconds</option>
                  <option value="15">15 seconds</option>
                  <option value="20">20 seconds</option>
                  <option value="30">30 seconds</option>
                </select>
                <p className="hint" style={{ margin: "4px 0 0" }}>Only used when Auto comebacks is on (live screen ☰ → Mic and settings).</p>
              </div>
            </div>
          </details>
        </div>

        <button className="btn big teal ask-anything" onClick={() => setScreen("ask")}>
          💬 Ask anything <span>Facts, numbers, sources, background</span>
        </button>
        <div className="row">
          <button className="btn" onClick={() => setScreen("prep")}>📝 Prep this topic first</button>
          <button className="btn" onClick={() => { setFact(null); setFactErr(""); setScreen("fact"); }}>✓ Fact check something</button>
        </div>
        <button className="btn style-link" onClick={() => setScreen("style")}>
          🎯 My style &amp; position{" "}
          <span>
            {prefs.politics !== "Not set" ? `${prefs.politics} · ` : "⚠ Set your position · "}
            {prefs.tone} · {prefs.length} · {prefs.style}{prefs.language !== "English" ? ` · ${prefs.language}` : ""}{prefs.beliefs ? " · ✓ Beliefs" : ""}
          </span>
        </button>
        <Link className="btn hist-link" href="/history">🕘 Past debates</Link>
        <div className="row account-row">
          <button className="btn" onClick={() => clerk.openUserProfile()}>👤 My account</button>
          <button className="btn" onClick={() => showPlans()}>💳 Plan &amp; billing</button>
        </div>
        <p className="hint" style={{ textAlign: "center" }}>
          Name, email, password and photo are in My account.{" "}
          <button className="link" onClick={() => clerk.signOut({ redirectUrl: "/" })}>Log out</button>
          <p className="hint legal-links"><a href="/terms">Terms of Service</a> · <a href="/privacy">Privacy Policy</a></p>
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
                <SheetExport md={sheet} title={`${topic || "Debate"}${side ? ` (${side})` : ""}`} />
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
        <h1 className="screen-title">My style &amp; position</h1>
        <p className="sub">Tap to choose. Saved to your account and used for every answer in every debate, on any device.</p>
        <div className="card stack">
          <div>
            <label>My political position</label>
            <div className="chips">
              {POLITICS.map((o) => (
                <button key={o} className={`chip${prefs.politics === o ? " on" : ""}`} onClick={() => setPref({ politics: o })}>
                  {o}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label>In my own words (optional)</label>
            <textarea
              className="beliefs"
              value={prefs.beliefs}
              onChange={(e) => setPref({ beliefs: e.target.value })}
              maxLength={BELIEFS_MAX}
              placeholder="e.g. Pro-life Christian, small government, strong on the border. Or your faith and the values you care about most."
            />
            <p className="hint" style={{ margin: "4px 0 0" }}>
              Every answer argues firmly for your side: comebacks, ready answers, talking points, chat and prep sheets. Fact check verdicts stay honest. {prefs.beliefs.length}/{BELIEFS_MAX}
            </p>
          </div>
          {me && <LearnedList />}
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
            <label>Anything to avoid? (optional)</label>
            <input value={prefs.avoid} onChange={(e) => setPref({ avoid: e.target.value })} maxLength={200} placeholder="e.g. no swearing, don't mention my religion" />
          </div>
          <button className="btn big primary" onClick={() => setScreen("setup")} style={{ marginTop: 16 }}>Done</button>
        </div>
      </div>
    );
  }

  if (screen === "ask") {
    return (
      <FeedbackProvider value={fbCtx}><AdjustProvider value={adjCtx}><ProofProvider value={proofCtx}>
        <AskChat topic={topic} side={side} setTopic={setTopic} prefs={prefs} onBack={() => setScreen("setup")} onUsed={refreshMe} onUpgrade={() => showPlans()} usage={usageLine} />
      </ProofProvider></AdjustProvider></FeedbackProvider>
    );
  }

  if (screen === "fact") {
    return (
      <FeedbackProvider value={fbCtx}><AdjustProvider value={adjCtx}><ProofProvider value={proofCtx}><AskAboutProvider value={aboutCtx}>
      <div className="wrap" style={{ maxWidth: 640 }}>
        <header>
          <button className="link" onClick={() => setScreen("setup")}>← Back</button>
          {demoBadge}
        </header>
        <h1 className="screen-title">Fact check</h1>
        <p className="sub">Type or say a claim, paste a website link, or upload a photo or file. You get a verdict, a line to say, and sources.</p>
        <div className="card stack">
          <textarea placeholder="e.g. Most wars in history were caused by religion, or paste a link" value={claim} onChange={(e) => setClaim(e.target.value)} />
          {dictating && <p className="hint" style={{ margin: 0 }}>🎙️ Listening… {dictInterim && <i>{dictInterim}</i>}</p>}
          {canDictate ? (
            <button className={`btn big ${dictating ? "primary" : ""}`} onClick={toggleDictation}>
              {dictating ? "■ Stop mic" : "🎙️ Say it instead"}
            </button>
          ) : (
            <p className="hint" style={{ margin: 0 }}>To speak the claim, use Chrome or Safari.</p>
          )}
          <button className="btn teal big" disabled={factBusy || !!srcBusy || !claim.trim()} onClick={() => { stopDictation(); if (looksLikeUrl(claim)) runSource({ url: claim.trim() }); else runFact(claim); }}>
            {factBusy ? "Checking…" : looksLikeUrl(claim) ? "🔗 Check this website" : "Check it"}
          </button>
          <div className="src-or">or</div>
          <SourceCheckButton big busy={!!srcBusy} onCheck={runSource} />
          {factErr && <div className="error">{factErr}</div>}
          {factUpgrade && upgradeBtn}
          {fact && <div style={{ marginTop: 6 }}><FactResult fact={fact} /></div>}
          {usageLine}
          <button className="link" onClick={() => setScreen("ask")}>💬 Have a question instead? Ask anything</button>
        </div>
      </div>
      {aboutOverlay()}
      </AskAboutProvider></ProofProvider></AdjustProvider></FeedbackProvider>
    );
  }

  // Hold-to-listen mic. Ask mode: hold while they talk, let go for a kill shot; a quick tap keeps it on
  // (tap again to stop and get the kill shot). Auto mode: the button just turns listening on and off.
  // Phones only let the mic start from a finished tap (not the moment a finger touches), so with the
  // browser's own listening on a touch screen the mic is tap-to-start, tap-to-stop.
  const tapOnly = (e: React.PointerEvent) => !dgAvailable && e.pointerType !== "mouse";
  const answerSince = (since: number) => {
    micTimer.current = setTimeout(() => {
      stopListening();
      setTimeout(() => {
        const mineNow = meRef.current;
        if (linesRef.current.some((l) => l.t >= since - 1000 && (mineNow === null || l.speaker !== mineNow))) comebacksNow();
      }, 400);
    }, 900); // give the last words a moment to arrive
  };
  const micDown = (e: React.PointerEvent) => {
    clearTimeout(micTimer.current);
    if (auto || micLock) return;
    micDownAt.current = Date.now();
    if (!listening && !tapOnly(e)) startListening();
  };
  const micUp = (e: React.PointerEvent) => {
    if (auto) return void (listening ? stopListening() : startListening());
    if (micLock) {
      setMicLock(false);
      answerSince(lockSince.current);
      return;
    }
    if (!micDownAt.current) return;
    const held = Date.now() - micDownAt.current;
    const since = micDownAt.current;
    micDownAt.current = 0;
    if (held < 350 || tapOnly(e)) {
      // A tap: keep listening until tapped again.
      if (!listening) startListening();
      lockSince.current = since;
      return void setMicLock(true);
    }
    answerSince(since);
  };

  // ----- Used an answer: ask what they said back, then answer that (keeps the debate going) -----
  const markUsed = (text: string, label: string) => {
    const u = { t: Date.now(), text: plain(text), label };
    setUsedLog((l) => [...l, u].slice(-40));
    const d = debateRef.current;
    if (d) {
      d.lines.push({ t: u.t, text: `[I used ${label}] ${u.text}`, speaker: mine ?? undefined });
      saveHistory();
    }
  };
  // ----- Their arguments the user added themselves -----
  const argsKey = `${norm(topic)}|${norm(side)}`;
  const allMyArgs: Record<string, PlayItem[]> = (() => {
    try {
      return JSON.parse(myArgsRaw) || {};
    } catch {
      return {};
    }
  })();
  const myArgs = allMyArgs[argsKey] ?? [];
  const saveMyArgs = (list: PlayItem[]) => setMyArgsRaw(JSON.stringify({ ...allMyArgs, [argsKey]: list.slice(0, 16) }));
  /** Adds (or updates) one of their arguments as a square for next time. */
  const rememberArg = (they: string, answer = "", corner = "") => {
    const t = they.trim();
    if (!t || playbookNow.some((it) => norm(it.they_say) === norm(t))) return;
    const others = myArgs.filter((it) => norm(it.they_say) !== norm(t));
    const had = myArgs.find((it) => norm(it.they_say) === norm(t));
    saveMyArgs([{ they_say: t, answer: answer || had?.answer || "", corner: corner || had?.corner || "", keys: [], mine: true } as PlayItem, ...others]);
  };
  const forgetArg = (it: PlayItem) => saveMyArgs(myArgs.filter((x) => norm(x.they_say) !== norm(it.they_say)));
  const tapArg = (it: PlayItem, chain: boolean) => (it.answer ? pickArg(it, chain) : rebut(it.they_say));

  // ----- Tap-first live screen -----
  // Their likely arguments are buttons; a tap shows the ready answer at once. "They replied" shows their
  // likely replies to that answer (fetched in the background while the answer is on screen).
  const card = trail.at(-1) ?? null;
  const nextKey = (c: Card) => `${norm(topic)}|${norm(side)}|${norm(c.they)}|${norm(plain(c.kill))}|${voiceKey(prefs)}`;
  const loadNext = (c: Card) => {
    if (!c.kill || c.streaming || c.err) return;
    const k = nextKey(c);
    if (nextSets[k] && nextSets[k] !== "error") return;
    setNextSets((m) => ({ ...m, [k]: "loading" }));
    api<{ items: PlayItem[] }>("/api/playbook", { topic, side, prefs, after: { they_say: c.they, answer: plain(c.kill) } })
      .then((r) => setNextSets((m) => ({ ...m, [k]: r.items })))
      .catch(() => setNextSets((m) => ({ ...m, [k]: "error" })));
  };
  const showCard = (c: Card, chain: boolean) => {
    setTrail((t) => (chain ? [...t, c] : [c]).slice(-12));
    setView("card");
    loadNext(c);
    document.querySelector(".tf-main")?.scrollTo({ top: 0 });
  };
  const pickArg = (it: PlayItem, chain: boolean) => {
    const c: Card = { id: Date.now(), they: it.they_say, kill: it.answer, corner: it.corner || undefined, from: "playbook" };
    showCard(c, chain);
    // Saved like a typed one, so the debate can be picked up again from history.
    const d = debateRef.current;
    if (d) {
      (d.asks ??= []).push({ t: c.id, kind: "question", question: `They said: ${c.they}`, answer: c.kill, points: c.corner ? [`Corner them: ${c.corner}`] : [], sources: [] });
      saveHistory();
    }
  };
  const updateCard = (id: number, patch: Partial<Card>) => setTrail((t) => t.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  /** The exchange so far, so the next answer fits it. */
  const trailText = (t: Card[]) => t.filter((c) => c.kill && !c.err).map((c) => `OPPONENT: ${c.they}\nME: ${plain(c.kill)}`).join("\n");

  /** They said something new: stream the kill shot for it. */
  const rebut = async (raw?: string) => {
    const text = (raw ?? ask).trim();
    if (!text || rebutBusy) return;
    const chain = view !== "grid" && trail.length > 0;
    rememberArg(text); // whatever screen it's typed on, it becomes a square under "What did they just say?"
    const before = chain ? trailText(trail) : "";
    const heardNow = recentText(60_000);
    const c: Card = { id: Date.now(), they: text, kill: "", from: "typed", streaming: true };
    setTrail((t) => (chain ? [...t, c] : [c]).slice(-12));
    setView("card");
    setAsk("");
    setRebutBusy(true);
    try {
      const data = await askStream(
        { question: text, kind: "rebut", topic, side, prefs, heard: [before && `The exchange so far:\n${before}`, heardNow && `Heard just now:\n${heardNow}`].filter(Boolean).join("\n\n") },
        (t, searching) => updateCard(c.id, { kill: liveParse(t).answer, searching })
      );
      const corner = data.points.find((p) => /^corner them:/i.test(plain(p)));
      const done: Card = { ...c, streaming: false, searching: false, kill: data.answer, corner: corner?.replace(/^\**corner them:\**\s*/i, ""), extra: data.points.filter((p) => p !== corner) };
      updateCard(c.id, done);
      rememberArg(text, data.answer, done.corner ?? "");
      setDemo(Boolean(data.demo));
      loadNext(done);
      const d = debateRef.current;
      if (d) {
        (d.asks ??= []).push({ t: Date.now(), kind: "question", question: `They said: ${text}`, answer: data.answer, points: data.points, date: data.date || undefined, sources: data.sources.map(({ title, url }) => ({ title, url })) });
        saveHistory();
      }
    } catch (e) {
      updateCard(c.id, { streaming: false, err: (e as Error).message });
    } finally {
      setRebutBusy(false);
    }
  };
  const takeKill = (c: Card) => {
    if (!c.kill) return;
    copyText(plain(c.kill));
    markUsed(c.kill, "Kill shot");
    setKillCopiedAt(c.id);
    setTimeout(() => setKillCopiedAt(0), 1500);
  };

  // Typing in the bottom box is how a new argument is added; this square just points there.
  const tip = (id: string, text: React.ReactNode) =>
    tipsSeen && !tipsSeen.includes(id) ? (
      <button className="tip" onClick={() => seeTip(id)}>
        <span>{text}</span>
        <em>Got it ✓</em>
      </button>
    ) : null;

  const addBox = (
    <button className="tf-arg tf-add" onClick={() => document.querySelector<HTMLInputElement>(".cl-input input")?.focus()}>
      <span>＋</span> Not here? Type what they said below
    </button>
  );

  // ----- LIVE (chat layout) -----
  type ChatItem =
    | { t: number; type: "heard"; sp?: number; text: string }
    | { t: number; type: "you"; text: string; kind: AskKind }
    | { t: number; type: "answer"; a: AskAnswer }
    | { t: number; type: "coach"; b: Batch }
    | { t: number; type: "fact"; f: Fact }
    | { t: number; type: "used"; u: Used };
  const chat: ChatItem[] = [];
  const heardLive: { t: number; sp?: number; text: string }[] = []; // the separate live transcript strip
  for (const l of lines.slice(-120)) {
    const prev = heardLive.at(-1);
    if (prev && prev.sp === l.speaker && l.t - prev.t < 20_000) prev.text += " " + l.text;
    else heardLive.push({ t: l.t, sp: l.speaker, text: l.text });
  }
  for (const y of youLog) chat.push({ t: y.t, type: "you", text: y.text, kind: y.kind });
  for (const a of askLog) chat.push({ t: a.id, type: "answer", a });
  for (const b of batches) chat.push({ t: b.id, type: "coach", b });
  for (const f of factLog) chat.push({ t: f.t, type: "fact", f: f.fact });
  for (const u of usedLog) chat.push({ t: u.t, type: "used", u });
  chat.sort((x, y) => x.t - y.t);
  const streaming = askBusy && big && big.status !== "done" && big.status !== "error" ? big : null;
  const streamView = streaming ? liveParse(streaming.text) : null;
  const meterNow = batches.find((b) => typeof b.winning === "number");
  const killNow = latest?.kill_shot;
  const togglePanel = (p: Panel) => setPanel((x) => (x === p ? "" : p));
  const heardName = (sp?: number) => (sp === undefined ? "Heard" : mine === null ? `Speaker ${sp + 1}` : sp === mine ? "You" : `Opponent ${sp + 1}`);
  const coachCard = (b: Batch, newest: boolean) => (
    <div className="cl-coach">
      {b.claim && <div className="cl-claim proof-host"><span>They said</span> {b.claim} <Proof text={b.claim} mode="refute" /></div>}
      {b.kill_shot && <CopyCard kind="Say this now" text={b.kill_shot} best={newest} small={!newest} badge="🎯 KILL SHOT" label="Kill shot" onUse={(t) => markUsed(t, "Kill shot")} />}
      {b.contradiction && (
        <div className="alert contra">
          <div className="alert-head">🔁 They contradicted themselves</div>
          <p className="quote">Before: “{b.contradiction.then}”<br />Now: “{b.contradiction.now}”</p>
          <CopyCard kind="Call it out" text={b.contradiction.callout} small label="Contradiction" onUse={(t) => markUsed(t, "Contradiction")} />
        </div>
      )}
      {b.fallacy && (
        <div className="alert fallacy">
          <div className="alert-head">⚠️ Fallacy: {b.fallacy.name}</div>
          <CopyCard kind="Call it out" text={b.fallacy.counter} small label={`Fallacy: ${b.fallacy.name}`} onUse={(t) => markUsed(t, "Fallacy call-out")} />
        </div>
      )}
      {!b.kill_shot && b.items[0] && <CopyCard kind={b.items[0].kind} text={b.items[0].text} best={newest} small={!newest} onUse={(t) => markUsed(t, "Comeback")} />}
      {!!b.gotchas?.length && (
        <div className="gotchas">
          <div className="gotcha-head">🪤 Corner them</div>
          {b.gotchas.map((g, i) => <CopyCard key={i} text={g} small label="Gotcha" onUse={(t) => markUsed(t, "Gotcha")} />)}
        </div>
      )}
      {b.items.length > (b.kill_shot ? 0 : 1) && (
        <details className="more">
          <summary>More comebacks ({b.items.length - (b.kill_shot ? 0 : 1)})</summary>
          {b.items.slice(b.kill_shot ? 0 : 1).map((c, i) => <CopyCard key={i} kind={c.kind} text={c.text} small onUse={(t) => markUsed(t, "Comeback")} />)}
        </details>
      )}
    </div>
  );

  return (
    <FeedbackProvider value={fbCtx}><AdjustProvider value={adjCtx}><ProofProvider value={proofCtx}><AskAboutProvider value={aboutCtx}>
    <PinProvider value={pinCtx}>
    {howOpen && <HowItWorks overlay doneLabel="Back to my debate" onDone={() => setHowOpen(false)} />}
    <div className="cl-wrap" onClickCapture={() => { if (dgAvailable) warmAudio(); }} onTouchEndCapture={() => { if (dgAvailable) warmAudio(); }}>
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
      {drawer && (
        <div className="cl-drawer-back" onClick={() => setDrawer(false)}>
          <aside className="cl-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="cl-drawer-head">
              <b>Menu</b>
              <button className="x" onClick={() => setDrawer(false)}>×</button>
            </div>
            <div className="tf-menu" onClick={(e) => { if ((e.target as HTMLElement).closest("button")) setDrawer(false); }}>
              <button onClick={() => setView("log")}>📜 This debate so far</button>
              <button onClick={comebacksNow} disabled={liveBusy || lines.length === 0}>⚡ Kill shot from what it heard</button>
              {points.length > 0 && <button onClick={() => setPanel("points")}>💡 Talking points</button>}
              <button onClick={() => setPanel("pins")}>📌 Pins{pins.length ? ` (${pins.length})` : ""}</button>
              {sheet && <button onClick={() => setPanel("prep")}>📝 Prep sheet</button>}
              <button onClick={() => setBigOpen(true)}>⛶ Show answers big</button>
              <button onClick={popOut}>⧉ Answers in their own window</button>
              <button onClick={() => setPanel("settings")}>⚙ Mic and settings</button>
              <button onClick={() => setHowOpen(true)}>❓ How it works</button>
              <span className="tf-menu-star">{starBtn(topic, side)} Save this topic</span>
            </div>
            <b className="tf-menu-h">Past debates</b>
            <input className="hist-search" type="search" placeholder="🔍 Search what was said" value={drawerQ} onChange={(e) => setDrawerQ(e.target.value)} />
            {drawerList === null ? (
              <p className="hint">Loading…</p>
            ) : drawerList.length === 0 ? (
              <p className="hint">{drawerQ ? "Nothing matches." : "Nothing saved yet. Each debate is saved here when you tap End."}</p>
            ) : (
              drawerList.map((d) => (
                <a key={d.id} className="cl-past" href={`/history#${d.id}`}>
                  <b>{d.kind === "fact" ? "🔎" : d.kind === "prep" ? "📝" : "🎙"} {d.topic || "Debate"}</b>
                  <span>{new Date(d.startedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}{d.snippet ? ` · ${d.snippet.slice(0, 80)}` : ""}</span>
                </a>
              ))
            )}
            <Link className="btn small" href="/history" style={{ marginTop: 10, textDecoration: "none", textAlign: "center" }}>Open full history</Link>
          </aside>
        </div>
      )}

      <header className="tf-top">
        <div className="cl-row">
          <button className="cl-icon" onClick={() => setDrawer(true)} title="Menu" aria-label="Menu">☰</button>
          <button className="cl-topic" onClick={() => togglePanel("topic")}>
            <b>{topic || "Live debate"}</b>
            <span className={side.trim() ? "" : "side-missing"}>{side.trim() ? `You argue: ${side}` : "⚠ Set your side"}{me && me.limits.live > 0 ? ` · ${hours(Math.max(0, liveLeft))} left` : ""} · change</span>
          </button>
          {meterNow && (
            <span className={`cl-meter ${meterNow.winning! >= 55 ? "up" : meterNow.winning! <= 45 ? "down" : ""}`} title="How much you're winning right now">
              <i style={{ width: `${meterNow.winning}%` }} />
              <em>You {meterNow.winning}%</em>
            </span>
          )}
          <button className="tf-subject" title="They moved on? Tap and it follows the new subject" onClick={newSubjectNow} disabled={newSubjectWait === "find"}>
            {newSubjectWait === "find" ? "🔄 …" : newSubjectWait === "wait" ? "👂 Listening…" : "🔄 New subject"}
          </button>
          <button className="end-btn" onClick={endDebate} title="End debate">End</button>
        </div>
        {panel && (
          <div className="cl-panel">
            {panel === "topic" && (
              <div className="stack">
                <div className="row">
                  <div>
                    <label>Topic</label>
                    <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Type the new topic" />
                  </div>
                  <div>
                    <label>Your side</label>
                    <input value={side} onChange={(e) => pickSide(e.target.value)} placeholder="e.g. Guns should be banned" />
                    <SideChips opts={sideOpts.topic.toLowerCase() === topic.trim().toLowerCase() ? sideOpts.sides : []} side={side} onPick={pickSide} />
                  </div>
                </div>
                <button className="btn primary" onClick={() => setPanel("")}>Done</button>
        <div className="topic-strip cl-topics" onClick={(e) => { if ((e.target as HTMLElement).closest(".chip:not(.type-chip)")) setPanel(""); }}>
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
              </div>
            )}
            {panel === "points" && (
              <div className="points">
                <div className="points-head">
                  <span className="dot live" /> Your talking points
                  <button className="refresh" disabled={liveBusy} onClick={() => { lastSentRef.current = Date.now(); getComebacks(recentText(), true); }}>
                    {liveBusy ? "…" : "↻ New"}
                  </button>
                </div>
                <ol>
                  {points.map((pt) => (
                    <li key={pt}>
                      <span className="pt-text"><Rich text={pt} /></span>
                      <PinButton text={pt} kind="Talking point" compact />
                      <Vote kind="point" text={pt.replace(/\*\*/g, "")} compact />
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {panel === "pins" && <PinnedStrip pins={pins} onRemove={(p) => setPins(pins.filter((x) => !samePin(x, p)))} onAdd={(text) => togglePin({ text, kind: "Mine" })} />}
            {panel === "playbook" && (
              <div>
                <p className="hint" style={{ margin: "0 0 6px" }}>📖 Their usual arguments, with ready answers</p>
                {playbookNow.map((it, i) => (
                  <div key={i}>
                    <p className="hint" style={{ margin: "8px 0 4px" }}>They say: {it.they_say}</p>
                    <CopyCard text={it.answer} small label="Playbook" onUse={(t) => markUsed(t, "Playbook")} />
                  </div>
                ))}
              </div>
            )}
            {panel === "prep" && sheet && (
              <>
                <SheetExport md={sheet} title={`${topic || "Debate"}${side ? ` (${side})` : ""}`} />
                <Sheet md={sheet} />
              </>
            )}
            {panel === "settings" && (
              <div className="stack">
                <div className="mode-switch" role="group" aria-label="How it helps">
                  <button className={!auto ? "on" : ""} onClick={() => setMode("ask")}>🙋 I ask (hold to listen)</button>
                  <button className={auto ? "on" : ""} onClick={() => { setMode("auto"); setMicLock(false); if (supported && !listening) startListening(); }}>⚡ Auto comebacks</button>
                </div>
                <p className="hint" style={{ margin: 0 }}>
                  {auto ? "Always listening. Sends comebacks on its own as they talk." : "Hold 🎙 while they talk. Let go and you get a kill shot. Tap 🎙 once to keep it on."}
                </p>
                {mine !== null && <button className="link" onClick={() => setMe(null)}>You = Speaker {mine + 1} · change</button>}
                <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type what they said + Enter"
                  onKeyDown={(e) => { if (e.key === "Enter" && typed.trim()) { sendTyped(); setTyped(""); } }} />
                <label className="hint big-auto" style={{ margin: 0 }}>
                  <input type="checkbox" checked={!!bigAuto} onChange={(e) => setBigAuto(e.target.checked ? "1" : "")} /> Open answers full screen
                </label>
              </div>
            )}
          </div>
        )}
        {(!side.trim() || sideGuess) && (
          <div className="side-banner">
            {!side.trim() ? (
              <>
                <span><b>Which side are you on?</b> The AI argues for it.</span>
                <SideChips opts={sideOpts.topic.toLowerCase() === topic.trim().toLowerCase() ? sideOpts.sides : []} side={side} onPick={pickSide} />
                <button className="link" onClick={() => setPanel("topic")}>✎ Type it</button>
              </>
            ) : (
              <>
                <span>I think you&apos;re arguing: <b>{side}</b></span>
                <button className="btn small teal" onClick={() => setSideGuess(false)}>✓ Right</button>
                <button className="link" onClick={() => setPanel("topic")}>Change</button>
              </>
            )}
          </div>
        )}
        {heardTopic && (
          <div className="topic-heard">
            <span>Sounds like the topic changed:</span>
            <button className="btn small teal" onClick={() => switchTopic(heardTopic, undefined, 0, heardSideRef.current)}>Switch to “{heardTopic}”</button>
            <button className="x" onClick={() => { dismissedRef.current.add(norm(heardTopic)); setHeardTopic(""); }} title="No, keep the topic">×</button>
          </div>
        )}
        {switched && !heardTopic && (
          <div className="topic-switched">
            <span>Topic now: <b>{topic}</b></span>
            <button className="link" onClick={() => { const s = switched; setSwitched(null); setTopic(s.from); setSide(s.side); if (autoTopic) dismissedRef.current.add(norm(topic)); }}>Undo</button>
            {autoTopic && <button className="link" onClick={() => { setAutoTopic(""); setSwitched(null); }}>Turn off auto</button>}
          </div>
        )}
      </header>

      {(heardLive.length > 0 || listening) && (
        <section className="cl-live" ref={scrollRef as React.RefObject<HTMLDivElement>} onScroll={(e) => { liveStickRef.current = nearBottom(e.currentTarget); }} aria-label="What it hears">
          <div className="cl-live-head"><span className={`dot ${listening ? "live" : ""}`} /> {listening ? "Listening" : "Heard"}</div>
          {heardLive.length === 0 && !interim && <p className="cl-live-line muted">Waiting for someone to talk…</p>}
          {heardLive.map((h) => (
            <p key={h.t} className={`cl-live-line ${h.sp !== undefined && h.sp === mine ? "mine" : ""}`}>
              {h.sp !== undefined && <b>{heardName(h.sp)}:</b>} {h.text}
            </p>
          ))}
          {interim && <p className="cl-live-line interim">{interim}</p>}
        </section>
      )}

      <main className="tf-main" ref={view === "log" ? chatRef : undefined}>
        {demo && <p style={{ margin: "0 0 10px" }}>{demoBadge}</p>}
        {view === "log" ? (
          <div className="cl-chat tf-log">
            <button className="link tf-back" onClick={() => setView(card ? "card" : "grid")}>← Back</button>
        {chat.length === 0 && !streaming && (
          <div className="cl-hello">
            <b>Ready.</b>
            {auto ? (
              <p>It&apos;s listening and will suggest comebacks on its own.</p>
            ) : (
              <p>
                <b>Hold 🎙</b> while they talk, then let go for a 🎯 kill shot.
                <br />Or type a question or your argument below.
              </p>
            )}
          </div>
        )}
        {chat.map((c, i) => {
          if (c.type === "heard")
            return (
              <div key={`h${c.t}`} className={`cl-msg heard proof-host ${c.sp !== undefined && c.sp === mine ? "mine" : ""}`}>
                <span className="who">🗣 They said back</span>
                {c.text}
                <Proof text={c.text} mode={c.sp !== undefined && c.sp === mine ? "back" : "refute"} />
              </div>
            );
          if (c.type === "you")
            return (
              <div key={`y${c.t}`} className="cl-msg you proof-host">
                {c.kind === "argument" ? "💪 " : ""}{c.text}
                {c.kind === "argument" && <Proof text={c.text} mode="back" />}
              </div>
            );
          if (c.type === "used")
            return (
              <div key={`u${c.t}`} className="cl-msg you used">
                <span className="who">✅ You used · {c.u.label}</span>
                {c.u.text}
              </div>
            );
          if (c.type === "answer") {
            const a = c.a;
            const setA = (patch: Partial<AskAnswer>) => setAskLog((l) => l.map((x) => (x.id === a.id ? { ...x, ...patch } : x)));
            return (
              <div key={`a${a.id}`} className="cl-msg ai ask-adj">
                {askCard(a)}
                {a.how && <div className="adj-tag">✎ {a.how}</div>}
                <div className="proof-host"><Proof text={a.answer} mode="back" /><AskAboutButton text={a.answer} label="Answer" pill /></div>
                <AdjustButton open={adjAsk === a.id} onClick={() => setAdjAsk(adjAsk === a.id ? 0 : a.id)} />
                {adjAsk === a.id && (
                  <AdjustChips
                    text={a.answer}
                    onDone={(t, how) => setA({ answer: t, how, prev: [...(a.prev ?? []), { answer: a.answer, how: a.how ?? "" }] })}
                    onUndo={a.prev?.length ? () => { const p = a.prev!; const last = p[p.length - 1]; setA({ answer: last.answer, how: last.how || undefined, prev: p.slice(0, -1) }); } : undefined}
                  />
                )}
              </div>
            );
          }
          if (c.type === "coach") return <div key={`c${c.b.id}`} className="cl-msg ai">{coachCard(c.b, c.b === latest)}</div>;
          return (
            <div key={`f${c.t}-${i}`} className="cl-msg ai">
              <div className="cl-label">{c.f.src ? "📎 Source check" : "✓ Fact check"}</div>
              <FactResult fact={c.f} />
            </div>
          );
        })}
        {streaming && (
          <div className="cl-msg ai">
            <div className="ask-body">
              <div className="ask-q">{streaming.kind === "argument" ? "💪 Your argument, stronger" : "❓ " + streaming.question}</div>
              {streamView?.answer ? (
                <div className="ask-answer"><Rich text={streamView.answer} /><span className="caret" /></div>
              ) : (
                <p className="thinking"><span className="dot live" /> {streaming.status === "searching" ? "Checking the latest facts…" : "Thinking…"}</p>
              )}
              {streamView && streamView.points.length > 0 && <ul>{streamView.points.map((p, j) => <li key={j}><Rich text={p} /></li>)}</ul>}
            </div>
          </div>
        )}
        {liveBusy && <p className="thinking cl-msg"><span className="dot live" /> Getting your kill shot…</p>}
        {factBusy && <p className="thinking cl-msg"><span className="dot live" /> Checking what they said…</p>}
        {srcBusy && <p className="thinking cl-msg"><span className="dot live" /> Reading {srcBusy.length > 40 ? srcBusy.slice(0, 40) + "…" : srcBusy} and checking it…</p>}
          </div>
        ) : view === "card" && card ? (
          <div className="tf-card">
            {tip("card", <>🎯 Read this out, or tap it to copy. When they answer back, tap <b>↩ They replied</b>.</>)}
            {trail.length > 1 && (
              <div className="tf-trail">
                {trail.slice(0, -1).slice(-3).map((c) => (
                  <p key={c.id}><b>They:</b> {c.they}<br /><b>You:</b> {plain(c.kill)}</p>
                ))}
              </div>
            )}
            <div className="tf-they proof-host"><span>They said</span> {card.they} <Proof text={card.they} mode="refute" /> <AskAboutButton text={card.they} label="What they said" pill small /></div>
            {card.err ? (
              <div className="error">{card.err} <button className="link" onClick={() => rebut(card.they)}>Try again</button></div>
            ) : (
              <button className={`tf-kill ${killCopiedAt === card.id ? "copied" : ""}`} onClick={() => takeKill(card)} disabled={!card.kill}>
                <span className="tf-kill-tag">🎯 SAY THIS {killCopiedAt === card.id ? "· Copied ✓" : card.kill && !card.streaming ? "· tap to copy" : ""}{card.how && <em className="adj-how"> ✎ {card.how}</em>}</span>
                {card.kill ? (
                  <span className="tf-kill-text"><Rich text={card.kill} />{card.streaming && <span className="caret" />}</span>
                ) : (
                  <span className="thinking"><span className="dot live" /> {card.searching ? "Checking the facts…" : "Getting your kill shot…"}</span>
                )}
              </button>
            )}
            {card.kill && !card.streaming && !card.err && <div className="proof-host tf-proof"><Proof key={card.id} text={card.kill} mode="back" /><AskAboutButton text={card.kill} label="Say this" pill /></div>}
            {card.kill && !card.streaming && !card.err && <Agree key={`${card.id}:${card.kill}`} text={plain(card.kill)} />}
            {card.kill && !card.streaming && !card.err && (
              <AdjustChips
                key={card.id}
                text={card.kill}
                they={card.they}
                onDone={(t, how) => {
                  updateCard(card.id, { kill: t, how, prev: [...(card.prev ?? []), { kill: card.kill, how: card.how ?? "" }] });
                  if (card.from !== "playbook") rememberArg(card.they, t, card.corner ?? "");
                  // Keep the saved debate in step, so history shows the wording they chose.
                  const saved = debateRef.current?.asks?.findLast((x) => x.answer === card.kill);
                  if (saved) { saved.answer = t; saveHistory(); }
                }}
                onUndo={card.prev?.length ? () => { const p = card.prev!; const last = p[p.length - 1]; updateCard(card.id, { kill: last.kill, how: last.how || undefined, prev: p.slice(0, -1) }); } : undefined}
              />
            )}
            {card.corner && (
              <button className="tf-corner" onClick={() => { copyText(plain(card.corner!)); markUsed(card.corner!, "Corner question"); }}>
                <span className="tf-corner-tag">🪤 Corner them</span> <Rich text={card.corner} />
              </button>
            )}
            {card.corner && (
              <div className="proof-host tf-corner-ask"><AskAboutButton text={card.corner} label="Corner them question" pill small /></div>
            )}
            {!!card.extra?.length && (
              <ul className="tf-extra">{card.extra.map((x, i) => <li key={i}><Rich text={x} /></li>)}</ul>
            )}
            <div className="tf-actions">
              <button className="btn primary big" disabled={!card.kill || card.streaming} onClick={() => { setView("next"); loadNext(card); }}>↩ They replied</button>
              <button className="btn" onClick={() => { setView("grid"); setTrail([]); }}>⌂ All arguments</button>
            </div>
          </div>
        ) : view === "next" && card ? (
          <div>
            <p className="tf-q">What did they say back?</p>
            <p className="hint tf-you">You said: {plain(card.kill)}</p>
            {(() => {
              const set = nextSets[nextKey(card)];
              if (set === "loading" || set === undefined) return <p className="thinking"><span className="dot live" /> Getting their likely replies… or type it below.</p>;
              if (set === "error") return <p className="hint">Couldn&apos;t load their likely replies. Type what they said below. <button className="link" onClick={() => loadNext(card)}>Try again</button></p>;
              return (
                <div className="tf-grid">
                  {set.map((it, i) => (
                    <button key={i} className="tf-arg" onClick={() => pickArg(it, true)}>{it.they_say}</button>
                  ))}
                </div>
              );
            })()}
            <div className="tf-actions">
              <button className="btn" onClick={() => setView("card")}>← Back to my answer</button>
              <button className="btn" onClick={() => { setView("grid"); setTrail([]); }}>⌂ All arguments</button>
            </div>
          </div>
        ) : (
          <div>
            <p className="tf-q">What did they just say? <span>Tap it.</span></p>
            {tip("grid", <>👆 These are points they&apos;ll probably make. When they say one, tap it. Something else? Type it in the box below{supported ? <>, or hold 🎙 while they talk</> : null}.</>)}
            {playbookPending && (
              <p className="thinking tf-loading"><span className="dot live" /> Guessing what they&apos;ll argue…</p>
            )}
            {!playbookPending && playbookNow.length === 0 && topic.trim() && me && me.limits.live > 0 && (
              <p className="hint tf-loading">Couldn&apos;t guess their points for this topic. Type what they said in the box below.</p>
            )}
            {playbookNow.length === 0 && !topic.trim() && (
              <p className="hint tf-loading">Tap the topic at the top to set what you&apos;re debating. Their likely points show up here.</p>
            )}
            {playbookNow.length === 0 ? (
              <div className="tf-grid">
                {myArgs.map((it, i) => (
                  <div key={i} className="tf-cell">
                    <button className="tf-arg mine" onClick={() => tapArg(it, false)}><small>✎ Added by you</small>{it.they_say}</button>
                    <button className="tf-del" onClick={() => forgetArg(it)} aria-label="Remove">×</button>
                  </div>
                ))}
                {playbookPending && [0, 1, 2, 3].map((i) => <div key={i} className="tf-arg skeleton" />)}
                {addBox}
              </div>
            ) : (
              <div className="tf-grid">
                {[...(ready ? [ready] : []), ...myArgs, ...playbookNow.filter((it) => it !== ready)].map((it, i) => (
                  <div key={i} className="tf-cell">
                    <button className={`tf-arg ${it === ready ? "heard" : ""} ${myArgs.includes(it) ? "mine" : ""}`} onClick={() => tapArg(it, false)}>
                      {it === ready && <small>🎙 Just heard this</small>}
                      {myArgs.includes(it) && <small>✎ Added by you</small>}
                      {it.they_say}
                    </button>
                    {myArgs.includes(it) && <button className="tf-del" onClick={() => forgetArg(it)} aria-label="Remove">×</button>}
                  </div>
                ))}
                {addBox}
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="cl-dock tf-dock">
        {whoCard}
        {!supported && <p className="hint cl-micnote">🎙 This browser can&apos;t listen. On iPhone use Safari (with Siri turned on), or just type.</p>}
        {micNote && supported && <p className="hint cl-micnote">{micNote}</p>}
        {(liveErr || askErr || factErr) && (
          <div className="error cl-err">
            {askErr || factErr || liveErr}
            <button className="x" onClick={() => { setLiveErr(""); setAskErr(""); setFactErr(""); }}>×</button>
          </div>
        )}
        {((liveErr && /live hours|fair-use|trial/.test(liveErr)) || factUpgrade) && me?.plan !== "premium" && upgradeBtn}
        <form className="cl-input" onSubmit={(e) => { e.preventDefault(); rebut(); }}>
          {supported && (
            <button
              type="button"
              className={`cl-mic ${listening ? "on" : ""} ${micLock ? "lock" : ""}`}
              onPointerDown={micDown}
              onPointerUp={micUp}
              onPointerLeave={(e) => { if (e.buttons && !micLock) micUp(e); }}
              onPointerCancel={(e) => { if (!micLock && listening) micUp(e); }}
              onContextMenu={(e) => e.preventDefault()}
              aria-label={auto ? (listening ? "Stop listening" : "Start listening") : "Hold to listen"}
            >
              🎙
              <small>{auto ? (listening ? "On" : "Off") : micLock ? "On · tap" : listening ? "Listening" : dgAvailable ? "Hold" : "Tap"}</small>
            </button>
          )}
          <SourceCheckButton busy={!!srcBusy} onCheck={(x) => { setView("log"); runSource(x); }} />
          <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder={view === "card" || view === "next" ? "What did they say back?" : "Something new? Type what they said…"} enterKeyHint="send" maxLength={600} />
          <button className="cl-send" disabled={rebutBusy || !ask.trim()} aria-label="Get my answer">{rebutBusy ? "…" : "➤"}</button>
        </form>
        {ask.trim() && (
          <div className="tf-also">
            <span>Or:</span>
            {looksLikeUrl(ask) && <button disabled={!!srcBusy} onClick={() => { setView("log"); runSource({ url: ask.trim() }); setAsk(""); }}>🔗 Check this link</button>}
            <button disabled={!!askBusy} onClick={() => { setView("log"); askNow("question"); }}>❓ Ask this</button>
            <button disabled={!!askBusy} onClick={() => { setView("log"); askNow("argument"); }}>💪 Make my point stronger</button>
            <button disabled={factBusy} onClick={() => { setView("log"); setClaim(ask.trim()); runFact(ask.trim()); setAsk(""); }}>✓ Fact check</button>
          </div>
        )}
      </footer>
    </div>
    </PinProvider>
    {aboutOverlay()}
    </AskAboutProvider></ProofProvider></AdjustProvider></FeedbackProvider>
  );
}
