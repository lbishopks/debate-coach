"use client";

import { useCallback, useEffect, useState } from "react";
import { VisitorLog } from "@/components/admin/Visitors";

type Call = <T>(path: string, body?: object) => Promise<T>;
type PlanId = "free" | "mid" | "premium";
type Link = { slug: string; label: string; note?: string; createdAt: number };
type Lead = { id: string; name: string; email: string; phone: string; joined: number; plan: PlanId; status: string | null; campaign?: string; ref?: string; later?: string };
type Row = { source: string; name: string; link: Link | null; visits: number; newVisitors: number; signups: number; trials: number; paying: number; fromNew: number; leads: Lead[] };
type Totals = { visits: number; newVisitors: number; signups: number; trials: number; paying: number; fromNew: number };
type Report = { days: number; rows: Row[]; totals: Totals; perDay: { day: string; visits: number }[]; origin: string };

const RANGES: [number, string][] = [[1, "Today"], [7, "7 days"], [30, "30 days"], [90, "90 days"], [365, "1 year"]];
const PLAN: Record<PlanId, string> = { free: "No plan", mid: "Mid", premium: "Premium" };
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const pct = (a: number, b: number) => (b ? `${Math.min(100, Math.round((a / b) * 100))}%` : "–");
const slugify = (raw: string) => raw.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

function status(l: Lead) {
  if (l.status === "trialing") return { text: `Trial (${PLAN[l.plan]})`, tone: "warn" };
  if (l.status === "past_due") return { text: "Payment problem", tone: "bad" };
  if (l.status) return { text: `Paying ${PLAN[l.plan]}`, tone: "good" };
  return { text: l.plan !== "free" ? `${PLAN[l.plan]} (gift)` : "No plan", tone: "" };
}

function CopyLink({ url }: { url: string }) {
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div className="tr-link">
      <code>{url.replace(/^https?:\/\//, "")}</code>
      <button
        className="btn small primary"
        onClick={async (e) => {
          e.stopPropagation();
          try {
            await navigator.clipboard.writeText(url);
            setDone(true);
          } catch {
            setFailed(true); // e.g. clipboard blocked: they can press and hold the link instead
          }
          setTimeout(() => setDone(false), 1500);
        }}
      >
        {done ? "✓ Copied" : "Copy"}
      </button>
      {failed && <div className="hint tr-copyfail">Couldn&apos;t copy. Press and hold the link to copy it: {url}</div>}
    </div>
  );
}

/** Owner-only: make tracked links and see visits, sign-ups and paying users for each source. */
export default function TrafficTab({ call }: { call: Call }) {
  const [view, setView] = useState<"sources" | "visitors">("sources");
  return (
    <>
      <div className="tr-ranges" style={{ marginBottom: 12 }}>
        <button className={`chip${view === "sources" ? " on" : ""}`} onClick={() => setView("sources")}>Sources and links</button>
        <button className={`chip${view === "visitors" ? " on" : ""}`} onClick={() => setView("visitors")}>Every visitor</button>
      </div>
      {view === "sources" ? <SourcesView call={call} /> : <VisitorLog call={call} />}
    </>
  );
}

function SourcesView({ call }: { call: Call }) {
  const [days, setDays] = useState(30);
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [made, setMade] = useState<Link | null>(null);
  const [saveErr, setSaveErr] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      setR(await call<Report>(`/api/admin/traffic?days=${days}`));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [call, days]);
  useEffect(() => { load(); }, [load]);

  const origin = r?.origin ?? (typeof location !== "undefined" ? location.origin : "");
  const urlFor = (s: string) => `${origin}/go/${s}`;
  const finalSlug = slugTouched ? slugify(slug) : slugify(label);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveErr("");
    try {
      const d = await call<{ link: Link }>("/api/admin/traffic", { action: "save", label, slug: finalSlug });
      setMade(d.link);
      setLabel("");
      setSlug("");
      setSlugTouched(false);
      load();
    } catch (e) {
      setSaveErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const [removing, setRemoving] = useState<string | null>(null);
  const remove = async (s: string) => {
    if (removing !== s) return setRemoving(s); // second tap confirms
    setRemoving(null);
    try {
      await call("/api/admin/traffic", { action: "remove", slug: s });
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const max = Math.max(1, ...(r?.perDay.map((d) => d.visits) ?? [1]));

  return (
    <>
      <div className="card">
        <h2>Make a tracked link</h2>
        <p className="hint">Use a different link for each ad or post. Everyone who opens it, signs up and pays is counted under its name.</p>
        <form className="stack" onSubmit={save}>
          <label className="tr-field">
            <span>Where will you post it?</span>
            <input value={label} onChange={(e) => { setLabel(e.target.value); setMade(null); }} placeholder="e.g. Truth Social ad, TikTok bio, Mike's stream" maxLength={60} />
          </label>
          <label className="tr-field">
            <span>Link ending</span>
            <div className="tr-slug">
              <em>{origin.replace(/^https?:\/\//, "")}/go/</em>
              <input value={slugTouched ? slug : finalSlug} onChange={(e) => { setSlug(e.target.value); setSlugTouched(true); }} placeholder="truthsocial" maxLength={40} />
            </div>
          </label>
          <button className="btn primary" disabled={saving || !label.trim() || !finalSlug}>{saving ? "Saving…" : "Make link"}</button>
          {saveErr && <p className="error">{saveErr}</p>}
        </form>
        {made && (
          <div className="tr-made">
            <div className="hint">✓ <b>{made.label}</b> is ready. Copy it into your ad:</div>
            <CopyLink url={urlFor(made.slug)} />
          </div>
        )}
        <p className="hint" style={{ marginTop: 8 }}>
          Any ending works, even ones you haven&apos;t saved here, and so do <code>?src=name</code> and <code>?utm_source=name</code> on any page.
        </p>
      </div>

      <div className="adm-bar">
        <div className="tr-ranges">
          {RANGES.map(([d, l]) => (
            <button key={d} className={`chip${days === d ? " on" : ""}`} onClick={() => setDays(d)}>{l}</button>
          ))}
        </div>
        <button className="btn small" onClick={load} disabled={busy}>{busy ? "Loading…" : "↻ Refresh"}</button>
      </div>
      {err && <p className="error">{err}</p>}

      {r && (
        <>
          <div className="card">
            <div className="adm-grid">
              <div className="adm-stat"><div className="adm-label">Visits</div><div className="adm-value">{r.totals.visits}</div><div className="adm-note">{r.totals.newVisitors} new people</div></div>
              <div className="adm-stat"><div className="adm-label">Sign-ups</div><div className="adm-value">{r.totals.signups}</div><div className="adm-note">{pct(r.totals.fromNew, r.totals.newVisitors)} of new people signed up</div></div>
              <div className="adm-stat"><div className="adm-label">On trial</div><div className="adm-value">{r.totals.trials}</div></div>
              <div className="adm-stat good"><div className="adm-label">Paying</div><div className="adm-value">{r.totals.paying}</div><div className="adm-note">{pct(r.totals.paying, r.totals.signups)} of sign-ups</div></div>
            </div>
            {r.perDay.length > 1 && (
              <div className="tr-chart" aria-label="Visits per day">
                {r.perDay.map((d) => (
                  <div key={d.day} className="tr-col" title={`${d.day}: ${d.visits} visits`}>
                    <i style={{ height: `${(d.visits / max) * 100}%` }} />
                  </div>
                ))}
              </div>
            )}
            <p className="hint" style={{ marginTop: 6 }}>Days run midnight to midnight UTC (6 PM to 6 PM Central). Sign-ups = people who finished signing up with their contact details.</p>
          </div>

          <h3 className="adm-h3">Where they came from</h3>
          {r.rows.length === 0 && <p className="hint">No visits yet in this time.</p>}
          <div className="tr-rows">
            {r.rows.map((x) => {
              const isOpen = open === x.source;
              return (
                <div key={x.source} className={`card tr-row${isOpen ? " open" : ""}`}>
                  <button className="tr-head" onClick={() => setOpen(isOpen ? null : x.source)}>
                    <div className="tr-name">
                      <b>{x.link ? "🔗 " : ""}{x.name}</b>
                      {x.link && <span className="hint"> /go/{x.source}</span>}
                    </div>
                    <div className="tr-nums">
                      <span><b>{x.visits}</b> visits</span>
                      <span><b>{x.signups}</b> sign-ups</span>
                      {x.trials > 0 && <span><b>{x.trials}</b> trial</span>}
                      <span className={x.paying ? "good" : ""}><b>{x.paying}</b> paying</span>
                    </div>
                  </button>
                  {isOpen && (
                    <div className="tr-body">
                      {x.link && <CopyLink url={urlFor(x.source)} />}
                      <p className="hint">
                        {x.newVisitors} new {x.newVisitors === 1 ? "person" : "people"} · {pct(x.fromNew, x.newVisitors)} of them signed up · {pct(x.paying + x.trials, x.signups)} started a plan or trial
                      </p>
                      {x.leads.length === 0 ? (
                        <p className="hint">No sign-ups from here in this time.</p>
                      ) : (
                        <div className="tr-leads">
                          {x.leads.map((l) => {
                            const st = status(l);
                            return (
                              <div key={l.id} className="tr-lead">
                                <div>
                                  <b>{l.name || l.email}</b> <span className={`adm-flag ${st.tone}`}>{st.text}</span>
                                </div>
                                <div className="hint">
                                  <a href={`mailto:${l.email}`}>{l.email}</a> · <a href={`tel:${l.phone}`}>{l.phone}</a> · joined {day(l.joined)}
                                  {l.campaign ? ` · campaign ${l.campaign}` : ""}
                                  {l.later ? ` · came back via ${l.later}` : ""}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {x.link && (
                        <button className="link tr-remove" onClick={() => remove(x.source)}>
                          {removing === x.source ? "Tap again to take it off your list (the link keeps working and its numbers stay)" : "Take off list"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
