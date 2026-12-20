"use client";

import { useCallback, useEffect, useState } from "react";
import FeedbackView, { type FeedbackData } from "@/components/admin/FeedbackView";
import EmailTab from "@/components/admin/EmailTab";
import LogsTab from "@/components/admin/LogsTab";
import TrafficTab from "@/components/admin/TrafficTab";
import { UserVisits } from "@/components/admin/Visitors";
import { ArchivedList, CancelPrompts, DeleteChoice } from "@/components/admin/AccountEnd";

type PlanId = "free" | "mid" | "premium";
const PLAN_NAME: Record<PlanId, string> = { free: "No plan", mid: "Mid", premium: "Premium" };

type Overview = {
  users: { total: number; today: number; week: number; month: number; activeWeek: number };
  byPlan: Record<PlanId, number>;
  paying: number;
  cancelling: number;
  giftedPlans: number;
  income: number;
  fees: number;
  aiMonth: number;
  aiToday: number;
  profit: number;
  switches: { paused: boolean; dailyLimit: number };
  billing: boolean;
  testMode: boolean;
  month: string;
};

type User = {
  id: string;
  email: string;
  name: string;
  createdAt: number;
  lastActiveAt: number | null;
  plan: PlanId;
  paidPlan: PlanId | null;
  gifted: PlanId | null;
  cancelling: boolean;
  paymentProblem: boolean;
  disabled: boolean;
  usage: { live: number; fact: number; prep: number; cost: number };
  limits: { live: number; fact: number; prep: number };
  costCeiling: number;
  stripeUrl: string | null;
  contact: Contact | null;
  cameFrom: { name: string; campaign?: string; site?: string; page?: string; at?: number; later?: string } | null;
};
type Contact = {
  firstName: string; lastName: string; address: string; address2: string; city: string; state: string; zip: string;
  phone: string; email: string; marketing: boolean; createdAt: number; marketingAt: number;
};
const fmtPhone = (p: string) => { const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(p); return m ? `(${m[1]}) ${m[2]}-${m[3]}` : p; };
type UserPage = { users: User[]; total: number; page: number; perPage: number };

type Switches = { paused: boolean; dailyLimit: number; dailyLimitIsCustom: boolean; defaultDailyLimit: number; log: { t: number; text: string }[] };

type Tab = "overview" | "users" | "traffic" | "email" | "logs" | "feedback" | "switches";
const TABS: [Tab, string][] = [["overview", "Overview"], ["users", "Users"], ["traffic", "Traffic"], ["email", "Email"], ["logs", "Logs"], ["feedback", "Feedback"], ["switches", "Switches"]];

const money = (n: number) => (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function ago(t: number | null) {
  if (!t) return "never";
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 2) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}
const hrs = (min: number) => (min >= 60 ? `${(min / 60).toFixed(min % 60 ? 1 : 0)} h` : `${min} min`);

/** Private control panel for the owner. Needs ADMIN_PASSWORD set in Vercel. */
export default function AdminPage() {
  const [pw, setPw] = useState("");
  const [authed, setAuthed] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");
  const [logUid, setLogUid] = useState<string | undefined>(undefined);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const call = useCallback(
    async <T,>(path: string, body?: object, password = pw): Promise<T> => {
      const r = await fetch(path, {
        method: body ? "POST" : "GET",
        headers: { "x-admin-password": password, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) {
        sessionStorage.removeItem("dc.adminpw");
        setAuthed(false);
      }
      if (!r.ok) throw new Error(d.error || "Something went wrong.");
      return d as T;
    },
    [pw]
  );

  const login = async (password: string) => {
    setBusy(true);
    setErr("");
    try {
      await call("/api/admin/switches", undefined, password);
      sessionStorage.setItem("dc.adminpw", password);
      setAuthed(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const t = new URLSearchParams(location.search).get("tab") as Tab | null;
    if (t && TABS.some(([k]) => k === t)) setTab(t);
    const saved = sessionStorage.getItem("dc.adminpw");
    if (saved) {
      setPw(saved);
      login(saved);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = (t: Tab) => {
    setTab(t);
    history.replaceState(null, "", t === "overview" ? "/admin" : `/admin?tab=${t}`);
  };

  if (!authed) {
    return (
      <div className="wrap" style={{ maxWidth: 420 }}>
        <h1 className="screen-title">Control panel</h1>
        <p className="sub">Private page for the owner. Type the admin password you set in Vercel.</p>
        <form className="card stack" onSubmit={(e) => { e.preventDefault(); login(pw); }}>
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Admin password" autoFocus />
          <button className="btn primary big" disabled={busy || !pw}>{busy ? "Checking…" : "Open"}</button>
          {err && <p className="error">{err}</p>}
        </form>
      </div>
    );
  }

  return (
    <div className="wrap adm" style={{ maxWidth: 1000 }}>
      <div className="adm-top">
        <h1 className="screen-title" style={{ margin: 0 }}>Control panel</h1>
        <button className="link" onClick={() => { sessionStorage.removeItem("dc.adminpw"); setPw(""); setAuthed(false); }}>Lock</button>
      </div>
      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => go(k)}>{label}</button>
        ))}
      </div>
      {tab === "overview" && <OverviewTab call={call} openUsers={() => go("users")} />}
      {tab === "users" && <UsersTab call={call} pw={pw} openLogs={(id) => { setLogUid(id); go("logs"); }} />}
      {tab === "traffic" && <TrafficTab call={call} />}
      {tab === "email" && <EmailTab call={call} />}
      {tab === "logs" && <LogsTab call={call} uid={logUid} />}
      {tab === "feedback" && <FeedbackTab call={call} />}
      {tab === "switches" && <SwitchesTab call={call} />}
    </div>
  );
}

type Call = <T>(path: string, body?: object) => Promise<T>;

function useLoad<T>(call: Call, path: string) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      setData(await call<T>(path));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [call, path]);
  useEffect(() => { load(); }, [load]);
  return { data, err, busy, load };
}

function Refresh({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return <button className="btn small" onClick={onClick} disabled={busy}>{busy ? "Loading…" : "↻ Refresh"}</button>;
}

function Stat({ label, value, note, tone }: { label: string; value: string | number; note?: string; tone?: "good" | "bad" | "warn" }) {
  return (
    <div className={`adm-stat${tone ? " " + tone : ""}`}>
      <div className="adm-label">{label}</div>
      <div className="adm-value">{value}</div>
      {note && <div className="adm-note">{note}</div>}
    </div>
  );
}

// ---------------- Overview ----------------

function OverviewTab({ call, openUsers }: { call: Call; openUsers: () => void }) {
  const { data: o, err, busy, load } = useLoad<Overview>(call, "/api/admin/overview");
  return (
    <>
      <div className="adm-bar">
        <span className="hint">{o ? `This month (${o.month}, resets on the 1st)` : ""}</span>
        <Refresh busy={busy} onClick={load} />
      </div>
      {err && <p className="error">{err}</p>}
      <CancelPrompts call={call} />
      {o && (
        <>
          {o.switches.paused && <div className="adm-alert">⏸ All AI features are paused. Turn them back on in Switches.</div>}
          {o.testMode && <div className="adm-alert soft">Stripe is in test mode, so income below is test money, not real.</div>}

          <div className="card">
            <h2>Money this month</h2>
            <div className="adm-grid">
              <Stat label="Monthly income" value={money(o.income)} note={`${o.paying} paying ${o.paying === 1 ? "user" : "users"}`} />
              <Stat label="AI cost" value={money(o.aiMonth)} note={`Today: ${money(o.aiToday)} of ${money(o.switches.dailyLimit)} limit`} tone={o.aiToday >= o.switches.dailyLimit * 0.8 ? "warn" : undefined} />
              <Stat label="Card fees (est.)" value={money(o.fees)} />
              <Stat label="Profit (est.)" value={money(o.profit)} tone={o.profit >= 0 ? "good" : "bad"} note="Income − fees − AI cost" />
            </div>
          </div>

          <div className="card">
            <h2>Users</h2>
            <div className="adm-grid">
              <Stat label="Total users" value={o.users.total} />
              <Stat label="New today" value={o.users.today} />
              <Stat label="New this week" value={o.users.week} />
              <Stat label="New in 30 days" value={o.users.month} />
              <Stat label="Active this week" value={o.users.activeWeek} />
            </div>
          </div>

          <div className="card">
            <h2>Plans</h2>
            <div className="adm-plans">
              {(["free", "mid", "premium"] as PlanId[]).map((p) => {
                const n = o.byPlan[p];
                const pct = o.users.total ? Math.round((n / o.users.total) * 100) : 0;
                return (
                  <div key={p} className="adm-planrow">
                    <span className={`adm-pill ${p}`}>{PLAN_NAME[p]}</span>
                    <div className="adm-meter"><i style={{ width: `${pct}%` }} /></div>
                    <b>{n}</b>
                  </div>
                );
              })}
            </div>
            <p className="hint" style={{ marginTop: 10 }}>
              {o.cancelling ? `${o.cancelling} paying ${o.cancelling === 1 ? "user is" : "users are"} cancelling at the end of their month. ` : ""}
              {o.giftedPlans ? `${o.giftedPlans} ${o.giftedPlans === 1 ? "person has" : "people have"} a plan you gave for free (counted as No plan above). ` : ""}
              <button className="link" style={{ color: "var(--accent2)", padding: 0 }} onClick={openUsers}>See all users →</button>
            </p>
          </div>
        </>
      )}
    </>
  );
}

// ---------------- Users ----------------

function Usage({ used, limit, label, fmt = String }: { used: number; limit: number; label: string; fmt?: (n: number) => string }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div className="adm-use">
      <div className="adm-use-top"><span>{label}</span><span>{fmt(used)}{limit > 0 ? ` / ${fmt(limit)}` : limit === 0 && used === 0 ? " (not on plan)" : ""}</span></div>
      <div className="adm-meter"><i className={pct >= 90 ? "bad" : pct >= 75 ? "warn" : ""} style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

function flags(u: User) {
  const f: { text: string; tone: "bad" | "warn" | "info" }[] = [];
  if (u.disabled) f.push({ text: "Turned off", tone: "bad" });
  if (u.paymentProblem) f.push({ text: "Card problem", tone: "bad" });
  if (u.usage.cost >= u.costCeiling) f.push({ text: "Paused (cost limit)", tone: "bad" });
  else if (u.costCeiling > 0 && u.usage.cost >= u.costCeiling * 0.75) f.push({ text: "Near cost limit", tone: "warn" });
  if (u.cancelling) f.push({ text: "Cancelling", tone: "warn" });
  if (u.gifted) f.push({ text: "Free gift", tone: "info" });
  return f;
}

function UsersTab({ call, pw, openLogs }: { call: Call; pw: string; openLogs: (uid: string) => void }) {
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvErr, setCsvErr] = useState("");
  const downloadCsv = async () => {
    setCsvBusy(true);
    setCsvErr("");
    try {
      const r = await fetch("/api/admin/contacts", { method: "POST", headers: { "x-admin-password": pw }, cache: "no-store" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Couldn't download.");
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `debate-coach-contacts-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      setCsvErr((e as Error).message);
    } finally {
      setCsvBusy(false);
    }
  };
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [invVersion, setInvVersion] = useState(0);
  const [delVersion, setDelVersion] = useState(0);
  const [promptVersion, setPromptVersion] = useState(0);
  const changed = () => { load(); setDelVersion((v) => v + 1); };
  const path = `/api/admin/users?page=${page}${query ? `&q=${encodeURIComponent(query)}` : ""}`;
  const { data, err, busy, load } = useLoad<UserPage>(call, path);

  useEffect(() => {
    const id = setTimeout(() => { setQuery(q.trim()); setPage(0); }, 350);
    return () => clearTimeout(id);
  }, [q]);

  const open = data?.users.find((u) => u.id === openId) ?? null;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.perPage)) : 1;

  return (
    <>
      <div className="adm-bar">
        <input className="adm-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by email or name" />
        <button className="btn small teal" onClick={() => setAdding(true)}>+ Invite</button>
        <button className="btn small" onClick={downloadCsv} disabled={csvBusy}>{csvBusy ? "Building…" : "⬇ Contacts (CSV)"}</button>
        <Refresh busy={busy} onClick={load} />
      </div>
      {err && <p className="error">{err}</p>}
      {csvErr && <p className="error">{csvErr}</p>}
      <CancelPrompts key={promptVersion} call={call} onChanged={changed} />
      {data && (
        <p className="hint">{data.total} {data.total === 1 ? "user" : "users"}{query ? ` matching “${query}”` : ""}. Newest first. Tap someone to manage them.</p>
      )}
      {data && data.users.length === 0 && <div className="empty">No users found.</div>}
      <div className="adm-users">
        {data?.users.map((u) => (
          <button key={u.id} className={`adm-user${openId === u.id ? " on" : ""}`} onClick={() => setOpenId(openId === u.id ? null : u.id)}>
            <div className="adm-user-main">
              <div className="adm-email">{u.contact ? `${u.contact.firstName} ${u.contact.lastName}` : u.email}</div>
              {u.contact && <div className="hint">{u.email} · {fmtPhone(u.contact.phone)} · {u.contact.city}, {u.contact.state}</div>}
              <div className="hint">Joined {day(u.createdAt)} · active {ago(u.lastActiveAt)}</div>
              <div className="adm-flags">
                {flags(u).map((f) => <span key={f.text} className={`adm-flag ${f.tone}`}>{f.text}</span>)}
                {!u.contact && <span className="adm-flag warn">No contact details yet</span>}
              </div>
            </div>
            <div className="adm-user-side">
              <span className={`adm-pill ${u.plan}`}>{PLAN_NAME[u.plan]}</span>
              <span className="hint">AI {money(u.usage.cost)}</span>
            </div>
          </button>
        ))}
      </div>
      {data && pages > 1 && (
        <div className="adm-bar" style={{ justifyContent: "center" }}>
          <button className="btn small" disabled={page === 0 || busy} onClick={() => setPage(page - 1)}>← Newer</button>
          <span className="hint">Page {page + 1} of {pages}</span>
          <button className="btn small" disabled={page + 1 >= pages || busy} onClick={() => setPage(page + 1)}>Older →</button>
        </div>
      )}
      {open && (
        <UserPanel u={open} call={call} onClose={() => setOpenId(null)} openLogs={() => openLogs(open.id)}
          onDone={() => { load(); setPromptVersion((v) => v + 1); }}
          onDeleted={() => { setOpenId(null); changed(); setPromptVersion((v) => v + 1); }} />
      )}
      <PendingInvites call={call} version={invVersion} />
      <ArchivedList call={call} version={delVersion} />
      {adding && <AddUserPanel call={call} onClose={() => setAdding(false)} onDone={() => setInvVersion((v) => v + 1)} />}
    </>
  );
}

function UserPanel({ u, call, onClose, onDone, onDeleted, openLogs }: { u: User; call: Call; onClose: () => void; onDone: () => void; onDeleted: () => void; openLogs: () => void }) {
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [confirm, setConfirm] = useState<"" | "disable" | "reset" | "cancel">("");
  // After cancelling their plan here, ask right away whether to delete the account too.
  const [askDelete, setAskDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const act = async (label: string, body: object, done: string, after?: () => void) => {
    setBusy(label);
    setErr("");
    setMsg("");
    try {
      await call(`/api/admin/users/${u.id}`, body);
      setMsg(done);
      setConfirm("");
      after?.();
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="adm-sheet-bg" onClick={onClose}>
      <div className="adm-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="adm-top">
          <div>
            <div className="adm-email" style={{ fontSize: 17 }}>{u.email}</div>
            {u.name && <div className="hint">{u.name}</div>}
          </div>
          <button className="x" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="adm-flags" style={{ margin: "6px 0 10px" }}>
          <span className={`adm-pill ${u.plan}`}>{PLAN_NAME[u.plan]}</span>
          {flags(u).map((f) => <span key={f.text} className={`adm-flag ${f.tone}`}>{f.text}</span>)}
        </div>

        <p className="hint">
          Joined {day(u.createdAt)} · last active {ago(u.lastActiveAt)}<br />
          {u.paidPlan ? `Pays for ${PLAN_NAME[u.paidPlan]}${u.cancelling ? " (cancelling)" : ""}.` : "Not paying."}
          {u.gifted ? ` You gave them ${PLAN_NAME[u.gifted]} for free.` : ""}
        </p>

        <h3 className="adm-h3">Contact details</h3>
        {u.contact ? (
          <div className="adm-contact">
            <div><b>{u.contact.firstName} {u.contact.lastName}</b></div>
            <div><a href={`mailto:${u.email}`}>{u.email}</a></div>
            <div><a href={`tel:${u.contact.phone}`}>{fmtPhone(u.contact.phone)}</a></div>
            <div>{u.contact.address}{u.contact.address2 ? `, ${u.contact.address2}` : ""}</div>
            <div>{u.contact.city}, {u.contact.state} {u.contact.zip}</div>
            <div className="hint" style={{ marginTop: 4 }}>
              Offer emails: {u.contact.marketing ? "✓ yes" : "✗ no"} (since {day(u.contact.marketingAt)}) · details given {day(u.contact.createdAt)}
            </div>
            {u.cameFrom && (
              <div className="adm-source">
                📍 Came from <b>{u.cameFrom.name}</b>
                {u.cameFrom.campaign ? <> · campaign <b>{u.cameFrom.campaign}</b></> : null}
                {u.cameFrom.site ? <> · sent by {u.cameFrom.site}</> : null}
                {u.cameFrom.at ? <> · first visit {day(u.cameFrom.at)}</> : null}
                {u.cameFrom.later ? <><br />Came back later through <b>{u.cameFrom.later}</b></> : null}
              </div>
            )}
          </div>
        ) : (
          <p className="hint">Not given yet. They&apos;ll be asked the next time they open the app, and can&apos;t use it until they do.</p>
        )}

        <h3 className="adm-h3">Visits</h3>
        <UserVisits uid={u.id} call={call} />

        <h3 className="adm-h3">This month</h3>
        <Usage label="Live help" used={u.usage.live} limit={u.limits.live} fmt={hrs} />
        <Usage label="Fact checks" used={u.usage.fact} limit={u.limits.fact} />
        <Usage label="Prep sheets" used={u.usage.prep} limit={u.limits.prep} />
        <Usage label="AI cost (pauses at limit)" used={u.usage.cost} limit={u.costCeiling} fmt={money} />

        <h3 className="adm-h3">Give a plan for free</h3>
        <p className="hint">For friends, testers or creators. They get the plan without paying, until you change it back. Doesn&apos;t touch Stripe.</p>
        <div className="adm-actions">
          {(["free", "mid", "premium"] as PlanId[]).map((p) => {
            const current = p === "free" ? !u.gifted : u.gifted === p;
            return (
              <button key={p} className={`chip${current ? " on" : ""}`} disabled={Boolean(busy) || current}
                onClick={() => act("gift", { action: "gift", plan: p === "free" ? null : p }, p === "free" ? "Free gift removed." : `${PLAN_NAME[p]} given for free.`)}>
                {p === "free" ? (u.paidPlan ? "No gift (their paid plan)" : "No gift (no plan)") : PLAN_NAME[p]}
              </button>
            );
          })}
        </div>

        <h3 className="adm-h3">Plan and account</h3>
        {deleting ? (
          <DeleteChoice uid={u.id} email={u.email} stillPaying={Boolean(u.paidPlan)} call={call}
            onBack={() => setDeleting(false)} onDone={() => onDeleted()} />
        ) : askDelete ? (
          <div className="adm-del" ref={(el) => el?.scrollIntoView({ block: "center", behavior: "smooth" })}>
            <b>Their plan is cancelled. Do you also want to delete their account?</b>
            <div className="adm-actions">
              <button className="btn small adm-danger" onClick={() => { setAskDelete(false); setDeleting(true); }}>🗑 Delete account…</button>
              <button className="btn small teal" disabled={Boolean(busy)}
                onClick={() => act("keepAfterCancel", { action: "keepAfterCancel" }, "Plan cancelled. Account kept.", () => setAskDelete(false))}>Keep account</button>
            </div>
          </div>
        ) : (
          <>
            {u.paidPlan && (
              <div className="adm-actions">
                {u.cancelling ? (
                  <>
                    <span className="hint">Their plan is set to stop at the end of the time they paid for.</span>
                    <button className="btn small" disabled={Boolean(busy)} onClick={() => act("undo", { action: "undoCancel" }, "Cancel taken back. Their plan keeps renewing.")}>{busy === "undo" ? "…" : "↩ Undo cancel"}</button>
                    <button className="btn small" disabled={Boolean(busy)}
                      onClick={() => act("cancelNow", { action: "cancel", when: "now" }, "Plan stopped now.", () => setAskDelete(true))}>{busy === "cancelNow" ? "…" : "Stop it now"}</button>
                  </>
                ) : confirm === "cancel" ? (
                  <>
                    <span className="hint">Cancel their {PLAN_NAME[u.paidPlan]} plan. When should it stop? No refund is made either way (refunds are done in Stripe).</span>
                    <button className="btn small teal" disabled={Boolean(busy)}
                      onClick={() => act("cancelEnd", { action: "cancel", when: "end" }, "Plan cancelled. They keep it until the end of the time they paid for, then it stops.", () => setAskDelete(true))}>{busy === "cancelEnd" ? "…" : "At the end of their paid time"}</button>
                    <button className="btn small primary" disabled={Boolean(busy)}
                      onClick={() => act("cancelNow", { action: "cancel", when: "now" }, "Plan stopped now.", () => setAskDelete(true))}>{busy === "cancelNow" ? "…" : "Right now"}</button>
                    <button className="btn small" onClick={() => setConfirm("")}>Don&apos;t cancel</button>
                  </>
                ) : (
                  <button className="btn small adm-danger" disabled={Boolean(busy)} onClick={() => setConfirm("cancel")}>✕ Cancel their plan</button>
                )}
              </div>
            )}
            <div className="adm-actions">
              <button className="btn small adm-danger" disabled={Boolean(busy)} onClick={() => setDeleting(true)}>🗑 Delete account…</button>
            </div>
          </>
        )}

        <h3 className="adm-h3">Controls</h3>
        <div className="adm-actions">
          {confirm === "reset" ? (
            <>
              <span className="hint">Reset their usage and AI cost for this month to zero?</span>
              <button className="btn small teal" disabled={Boolean(busy)} onClick={() => act("reset", { action: "resetUsage" }, "Usage reset to zero for this month.")}>{busy === "reset" ? "…" : "Yes, reset"}</button>
              <button className="btn small" onClick={() => setConfirm("")}>Cancel</button>
            </>
          ) : (
            <button className="btn small" disabled={Boolean(busy)} onClick={() => setConfirm("reset")}>↺ Reset this month&apos;s usage</button>
          )}
        </div>
        <div className="adm-actions">
          {u.disabled ? (
            <button className="btn small teal" disabled={Boolean(busy)} onClick={() => act("enable", { action: "enable" }, "Account turned back on.")}>{busy === "enable" ? "…" : "Turn account back on"}</button>
          ) : confirm === "disable" ? (
            <>
              <span className="hint">They&apos;ll be signed out and can&apos;t use the app. You can undo this. It doesn&apos;t cancel their payment.</span>
              <button className="btn small primary" disabled={Boolean(busy)} onClick={() => act("disable", { action: "disable" }, "Account turned off.")}>{busy === "disable" ? "…" : "Yes, turn off"}</button>
              <button className="btn small" onClick={() => setConfirm("")}>Cancel</button>
            </>
          ) : (
            <button className="btn small adm-danger" disabled={Boolean(busy)} onClick={() => setConfirm("disable")}>⛔ Turn off account</button>
          )}
          <button className="btn small" onClick={openLogs}>📜 See their debate logs</button>
          {u.stripeUrl && <a className="btn small" href={u.stripeUrl} target="_blank" rel="noreferrer">Open in Stripe ↗</a>}
        </div>
        {msg && <p className="adm-ok">✓ {msg}</p>}
        {err && <p className="error">{err}</p>}
      </div>
    </div>
  );
}

type Invite = { id: string; email: string; createdAt: number; plan: PlanId; mode: "free" | "pay" | "gift" };
const inviteHow = (i: { plan: PlanId; mode: string }) =>
  i.mode === "pay" ? `Pays for ${PLAN_NAME[i.plan]}` : i.mode === "gift" ? `${PLAN_NAME[i.plan]} free` : "No plan (starts a trial)";

function PendingInvites({ call, version }: { call: Call; version: number }) {
  const { data, load } = useLoad<{ invites: Invite[] }>(call, `/api/admin/invites?v=${version}`);
  const [busy, setBusy] = useState("");
  if (!data || data.invites.length === 0) return null;
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <h2>Invites not used yet</h2>
      {data.invites.map((i) => (
        <div key={i.id} className="adm-invite">
          <div style={{ minWidth: 0 }}>
            <div className="adm-email">{i.email}</div>
            <div className="hint">{inviteHow(i)} · sent {ago(i.createdAt)}</div>
          </div>
          <button className="btn small" disabled={busy === i.id} onClick={async () => {
            setBusy(i.id);
            try { await call("/api/admin/invites", { revoke: i.id }); await load(); } finally { setBusy(""); }
          }}>{busy === i.id ? "…" : "Cancel"}</button>
        </div>
      ))}
    </div>
  );
}

function AddUserPanel({ call, onClose, onDone }: { call: Call; onClose: () => void; onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [mode, setMode] = useState<"pay" | "gift" | "free">("pay");
  const [plan, setPlan] = useState<PlanId>("mid");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");

  const submit = async () => {
    setBusy(true);
    setErr("");
    try {
      await call("/api/admin/invites", { email, plan: mode === "free" ? "free" : plan, mode });
      setDone(email.trim().toLowerCase());
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const MODES: [typeof mode, string, string][] = [
    ["pay", "They pay", "After signing up they go straight to the payment page for the plan you pick."],
    ["gift", "Free gift", "They get the plan you pick for free, no payment. For friends, testers or creators."],
    ["free", "No plan", "They sign up with no plan, then start the paid 3-day trial or pay for a plan themselves."],
  ];

  return (
    <div className="adm-sheet-bg" onClick={onClose}>
      <div className="adm-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="adm-top">
          <div className="adm-email" style={{ fontSize: 17 }}>Invite someone</div>
          <button className="x" onClick={onClose} aria-label="Close">×</button>
        </div>
        {done ? (
          <>
            <p className="adm-ok">✓ Invite emailed to {done}.</p>
            <p className="hint">They tap the link in the email, make their account, and {mode === "pay" ? `land on the payment page for ${PLAN_NAME[plan]}.` : mode === "gift" ? `get ${PLAN_NAME[plan]} free.` : "start with no plan and can start the trial."} The invite works for 30 days. It shows under “Invites not used yet” until they sign up.</p>
            <div className="adm-actions">
              <button className="btn small teal" onClick={() => { setDone(""); setEmail(""); }}>Invite another</button>
              <button className="btn small" onClick={onClose}>Done</button>
            </div>
          </>
        ) : (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <div>
              <label>Their email</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoFocus required />
            </div>
            <div>
              <label>How they join</label>
              <div className="adm-modes">
                {MODES.map(([m, title, text]) => (
                  <button type="button" key={m} className={`adm-mode${mode === m ? " on" : ""}`} onClick={() => setMode(m)}>
                    <b>{title}</b><span>{text}</span>
                  </button>
                ))}
              </div>
            </div>
            {mode !== "free" && (
              <div>
                <label>Plan</label>
                <div className="adm-actions">
                  {(["mid", "premium"] as PlanId[]).map((p) => (
                    <button type="button" key={p} className={`chip${plan === p ? " on" : ""}`} onClick={() => setPlan(p)}>
                      {PLAN_NAME[p]} {p === "mid" ? "$14.99" : "$29"}/mo
                    </button>
                  ))}
                </div>
              </div>
            )}
            <button className="btn primary big" disabled={busy || !email.trim()}>{busy ? "Sending…" : "Send invite"}</button>
            {err && <p className="error">{err}</p>}
          </form>
        )}
      </div>
    </div>
  );
}

// ---------------- Feedback ----------------

function FeedbackTab({ call }: { call: Call }) {
  const { data, err, busy, load } = useLoad<FeedbackData>(call, "/api/feedback");
  return (
    <>
      <div className="adm-bar">
        <span className="hint">What users think of the AI answers</span>
        <Refresh busy={busy} onClick={load} />
      </div>
      {err && <p className="error">{err}</p>}
      {data && <FeedbackView data={data} />}
    </>
  );
}

// ---------------- Switches ----------------

function SwitchesTab({ call }: { call: Call }) {
  const { data, err, busy, load } = useLoad<Switches>(call, "/api/admin/switches");
  const [limit, setLimit] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState("");
  const [confirmPause, setConfirmPause] = useState(false);

  useEffect(() => { if (data) setLimit(String(data.dailyLimit)); }, [data]);

  const save = async (body: object) => {
    setSaving(true);
    setSaveErr("");
    try {
      await call("/api/admin/switches", body);
      setConfirmPause(false);
      await load();
    } catch (e) {
      setSaveErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="adm-bar">
        <span className="hint">App-wide switches. Changes work right away.</span>
        <Refresh busy={busy} onClick={load} />
      </div>
      {err && <p className="error">{err}</p>}
      {data && (
        <>
          <div className={`card${data.paused ? " adm-paused" : ""}`}>
            <h2>Emergency pause</h2>
            {data.paused ? (
              <>
                <p><b style={{ color: "var(--bad)" }}>⏸ All AI features are paused.</b> Users see “paused for a few minutes, try again soon”. Accounts, history and payments still work.</p>
                <button className="btn teal big" disabled={saving} onClick={() => save({ paused: false })}>▶ Turn AI back on</button>
              </>
            ) : confirmPause ? (
              <>
                <p>Stop every AI answer for every user right now? Use this if costs spike or something looks wrong.</p>
                <div className="adm-actions">
                  <button className="btn primary" disabled={saving} onClick={() => save({ paused: true })}>Yes, pause everything</button>
                  <button className="btn" onClick={() => setConfirmPause(false)}>Cancel</button>
                </div>
              </>
            ) : (
              <>
                <p className="hint">AI features are running normally.</p>
                <button className="btn adm-danger big" onClick={() => setConfirmPause(true)}>⏸ Pause all AI</button>
              </>
            )}
          </div>

          <div className="card">
            <h2>Daily spending limit</h2>
            <p className="hint">If everyone together costs more than this in AI in one day, AI features stop until midnight UTC. Default is {money(data.defaultDailyLimit)}.</p>
            <form className="adm-actions" onSubmit={(e) => { e.preventDefault(); const n = Number(limit); if (n > 0) save({ dailyLimit: n }); }}>
              <span>$</span>
              <input type="number" min="1" step="1" value={limit} onChange={(e) => setLimit(e.target.value)} style={{ width: 120 }} />
              <button className="btn small teal" disabled={saving || !(Number(limit) > 0) || Number(limit) === data.dailyLimit}>Save</button>
              {data.dailyLimitIsCustom && <button type="button" className="btn small" disabled={saving} onClick={() => save({ dailyLimit: null })}>Back to default</button>}
            </form>
          </div>

          {saveErr && <p className="error">{saveErr}</p>}

          <div className="card">
            <h2>Recent control panel actions</h2>
            {data.log.length === 0 && <p className="hint">Nothing yet.</p>}
            {data.log.map((l, i) => (
              <p key={i} className="fb-row"><span className="hint">{when(l.t)}</span><br />{l.text}</p>
            ))}
          </div>
        </>
      )}
    </>
  );
}
