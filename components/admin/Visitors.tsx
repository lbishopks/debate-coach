"use client";

import { useCallback, useEffect, useState } from "react";

type Call = <T>(path: string, body?: object) => Promise<T>;
export type VisitRow = {
  id: string; vid: string; t: number; ip: string; city?: string; region?: string; country?: string;
  device: string; browser: string; source: string; sourceName: string; campaign?: string; ref?: string;
  page: string; pages: string[]; uid?: string; account?: string; isNew: boolean;
};

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const place = (v: VisitRow) => [v.city, v.region, v.country && v.country !== "US" ? v.country : ""].filter(Boolean).join(", ") || "Unknown place";
const PAGE: Record<string, string> = { "/": "Home", "/demo": "Demo", "/history": "History", "/terms": "Terms", "/privacy": "Privacy", "/join": "Invite page" };
const pageName = (p: string) => PAGE[p] ?? p;

function VisitCard({ v, onVisitor }: { v: VisitRow; onVisitor?: (vid: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`vs-row${open ? " open" : ""}`}>
      <button className="vs-head" onClick={() => setOpen(!open)}>
        <div className="vs-top">
          <b>{place(v)}</b>
          <span className="hint">{when(v.t)}</span>
        </div>
        <div className="vs-sub">
          {v.device} · {v.browser} · <span className="vs-src">{v.sourceName}</span>
          {v.isNew && <span className="adm-flag info">New</span>}
          {v.account && <span className="adm-flag good">{v.account}</span>}
        </div>
      </button>
      {open && (
        <div className="vs-body">
          <div><span className="hint">IP address</span> <code>{v.ip}</code></div>
          {v.ref && <div><span className="hint">Sent by</span> {v.ref}</div>}
          {v.campaign && <div><span className="hint">Campaign</span> {v.campaign}</div>}
          <div><span className="hint">Pages ({v.pages.length})</span> {v.pages.map(pageName).join(" → ")}</div>
          {v.account ? (
            <div><span className="hint">Account</span> {v.account}</div>
          ) : (
            <div className="hint">Hasn&apos;t signed up (or signed in) from this browser.</div>
          )}
          {onVisitor && <button className="link vs-more" onClick={() => onVisitor(v.vid)}>All visits from this browser →</button>}
        </div>
      )}
    </div>
  );
}

/** Newest visits first, with a search over what's loaded. */
export function VisitorLog({ call }: { call: Call }) {
  const [rows, setRows] = useState<VisitRow[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [onlyVid, setOnlyVid] = useState<string | null>(null);

  const load = useCallback(async (before?: number) => {
    setBusy(true);
    setErr("");
    try {
      const d = await call<{ visits: VisitRow[]; more: boolean }>(`/api/admin/visitors${before ? `?before=${before}` : ""}`);
      setRows((r) => (before ? [...r, ...d.visits] : d.visits));
      setMore(d.more);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [call]);
  useEffect(() => { load(); }, [load]);

  const s = q.trim().toLowerCase();
  const shown = rows.filter((v) =>
    (!onlyVid || v.vid === onlyVid) &&
    (!s || [v.ip, v.city, v.region, v.country, v.device, v.browser, v.sourceName, v.account, v.ref, v.campaign].some((x) => x?.toLowerCase().includes(s)))
  );

  return (
    <>
      <div className="adm-bar">
        <input className="vs-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search IP, city, device, source, name" />
        <button className="btn small" onClick={() => load()} disabled={busy}>{busy ? "Loading…" : "↻ Refresh"}</button>
      </div>
      {onlyVid && (
        <div className="adm-alert soft">
          Showing one browser&apos;s visits. <button className="link" onClick={() => setOnlyVid(null)}>Show everyone</button>
        </div>
      )}
      {err && <p className="error">{err}</p>}
      {!busy && rows.length === 0 && !err && <p className="hint">No visits recorded yet.</p>}
      <div className="vs-list">
        {shown.map((v) => <VisitCard key={v.id + v.t} v={v} onVisitor={setOnlyVid} />)}
      </div>
      {s && shown.length === 0 && rows.length > 0 && <p className="hint">Nothing matches in the {rows.length} visits loaded.{more ? " Load more to search further back." : ""}</p>}
      {more && (
        <button className="btn small" style={{ marginTop: 10 }} disabled={busy} onClick={() => load(rows[rows.length - 1]?.t)}>
          {busy ? "Loading…" : "Load older visits"}
        </button>
      )}
      <p className="hint" style={{ marginTop: 10 }}>
        One line per visit (a browser session). Places come from the IP address, so they&apos;re approximate (often the nearest big
        city, and wrong for VPNs). Visits are kept 90 days.
      </p>
    </>
  );
}

/** One user's visits, for their card in Users. */
export function UserVisits({ uid, call }: { uid: string; call: Call }) {
  const [rows, setRows] = useState<VisitRow[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    call<{ visits: VisitRow[] }>(`/api/admin/visitors?uid=${encodeURIComponent(uid)}`).then((d) => setRows(d.visits)).catch((e) => setErr((e as Error).message));
  }, [uid, call]);
  if (err) return <p className="error">{err}</p>;
  if (!rows) return <p className="hint">Loading…</p>;
  if (!rows.length) return <p className="hint">No visits recorded yet (visit records started Dec 20, 2026 and are kept 90 days).</p>;
  const last = rows[0];
  return (
    <>
      <p className="hint">
        {rows.length} {rows.length === 1 ? "visit" : "visits"} · last from {place(last)} ({last.ip}) on {last.device}, {last.browser}
      </p>
      <div className="vs-list">{rows.slice(0, 20).map((v) => <VisitCard key={v.id + v.t} v={v} />)}</div>
    </>
  );
}
