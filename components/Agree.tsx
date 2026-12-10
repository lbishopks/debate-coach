"use client";

import { useState } from "react";
import { useFeedbackCtx } from "@/components/Feedback";

// "Do you agree?" under answers. A "No" asks why; the reason is saved to the account, and later
// answers use it to argue the way the user really thinks. Saving never blocks or slows the screen.

export function saveReaction(body: { agree: boolean; text: string; why?: string; topic?: string }) {
  try {
    fetch("/api/learn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => {});
  } catch {
    /* ignore */
  }
}

/** One slim line: "Do you agree? Yes / No". After No, a box asks why. */
export function Agree({ text, wide }: { text: string; wide?: boolean }) {
  const ctx = useFeedbackCtx();
  const [state, setState] = useState<"ask" | "why" | "done-yes" | "done-no">("ask");
  const [why, setWhy] = useState("");
  if (!ctx || !text.trim()) return null;
  const topic = ctx.topic;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  if (state === "done-yes" || state === "done-no") {
    return (
      <div className={`agree done ${wide ? "wide" : ""}`} onClick={stop}>
        ✓ {state === "done-yes" ? "Got it." : "Got it. Your next answers will take this into account."}{" "}
        <button type="button" className="link" onClick={() => { setState("ask"); setWhy(""); }}>Change</button>
      </div>
    );
  }
  if (state === "why") {
    const save = (e: React.FormEvent) => {
      e.preventDefault();
      e.stopPropagation();
      saveReaction({ agree: false, text, why: why.trim() || undefined, topic });
      setState("done-no");
    };
    return (
      <form className={`agree why-box ${wide ? "wide" : ""}`} onClick={stop} onSubmit={save}>
        <label>Why not? Tell it what you believe instead.</label>
        <textarea
          autoFocus
          value={why}
          maxLength={500}
          onChange={(e) => setWhy(e.target.value)}
          onKeyDown={stop}
          placeholder="e.g. I'm pro-gun, never concede that more guns means more crime"
        />
        <div>
          <button type="button" className="btn small" onClick={() => setState("ask")}>Cancel</button>
          <button className="btn small primary">{why.trim() ? "Save" : "Skip, just No"}</button>
        </div>
      </form>
    );
  }
  return (
    <div className={`agree ${wide ? "wide" : ""}`} onClick={stop}>
      <span>Do you agree?</span>
      <button type="button" onClick={() => { saveReaction({ agree: true, text, topic }); setState("done-yes"); }}>Yes</button>
      <button type="button" onClick={() => setState("why")}>No</button>
    </div>
  );
}

type Lesson = { id: string; t: number; agree: boolean; text: string; why?: string; topic?: string };

/** "What the app learned about me": the saved reactions, each removable. For the style screen. */
export function LearnedList() {
  const [list, setList] = useState<Lesson[] | null>(null);
  const [err, setErr] = useState("");
  const [loaded, setLoaded] = useState(false);
  if (!loaded) {
    setLoaded(true);
    fetch("/api/learn")
      .then((r) => r.json())
      .then((j) => { setList(j.lessons ?? []); if (j.error) setErr(j.error); })
      .catch(() => { setList([]); setErr("Couldn't load what the app learned."); });
  }
  const remove = (id: string) => {
    const before = list;
    setList((l) => (id === "all" ? [] : (l ?? []).filter((x) => x.id !== id)));
    setErr("");
    // Only looks forgotten if the server really forgot it; otherwise put it back and say so.
    const failed = () => { setList(before); setErr("Couldn't forget that. Try again."); };
    fetch(`/api/learn?id=${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => { if (!r.ok) failed(); }).catch(failed);
  };
  return (
    <div>
      <label>What the app learned from your answers</label>
      {list === null ? (
        <p className="hint" style={{ margin: 0 }}>Loading…</p>
      ) : list.length === 0 ? (
        <p className="hint" style={{ margin: 0 }}>{err || "Nothing yet. Tap “Do you agree?” under any answer, and say why when you don't. Later answers learn from it."}</p>
      ) : (
        <>
          <ul className="learned">
            {list.slice(0, 20).map((l) => (
              <li key={l.id}>
                <div>
                  <b>{l.agree ? "✓ Agreed" : "✗ Didn't agree"}{l.topic ? ` · ${l.topic}` : ""}</b>
                  {l.why ? <>“{l.why}”<br /><small className="hint">on: {l.text.slice(0, 90)}{l.text.length > 90 ? "…" : ""}</small></> : <>{l.text.slice(0, 120)}{l.text.length > 120 ? "…" : ""}</>}
                </div>
                <button type="button" className="x" aria-label="Forget this" title="Forget this" onClick={() => remove(l.id)}>✕</button>
              </li>
            ))}
          </ul>
          {err && <p className="error" style={{ margin: "6px 0 0" }}>{err}</p>}
          <button type="button" className="link" style={{ marginTop: 6 }} onClick={() => remove("all")}>Forget all</button>
        </>
      )}
    </div>
  );
}
