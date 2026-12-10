"use client";

import { useCallback, useEffect, useState } from "react";

type Call = <T>(path: string, body?: object) => Promise<T>;
type Entry = { id: string; uid: string; t: number; kind: string; input: string; output: string };
type LoggedUser = { uid: string; email: string; last: number; count: number };

const KIND: Record<string, string> = {
  comebacks: "Live comebacks",
  ask: "Ask / typed",
  factcheck: "Fact check",
  checksource: "Link/file check",
  adjust: "Adjusted answer",
  proof: "Proof / sources",
  prep: "Prep sheet",
  playbook: "Playbook",
  scorecard: "Scorecard",
};
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Turns stored JSON into plain lines so it reads like a conversation, not code. */
function lines(v: unknown, indent = ""): string[] {
  if (v === null || v === undefined || v === "" || v === false) return [];
  if (typeof v !== "object") return [`${indent}${String(v)}`];
  const kt = v as { kind?: unknown; text?: unknown };
  if (!Array.isArray(v) && Object.keys(v).length === 2 && typeof kt.kind === "string" && typeof kt.text === "string") return [`${indent}${kt.kind}: ${kt.text}`];
  if (Array.isArray(v)) return v.flatMap((x) => {
    const l = lines(x, indent + "  ");
    return l.length ? [`${indent}- ${l[0].trimStart()}`, ...l.slice(1)] : [];
  });
  return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => {
    const l = lines(x, indent + "  ");
    if (!l.length) return [];
    if (typeof x !== "object") return [`${indent}${k}: ${l.join(" ").trim()}`];
    return [`${indent}${k}:`, ...l];
  });
}
function readable(s: string) {
  try {
    const o = JSON.parse(s);
    return typeof o === "string" ? o : lines(o).join("\n");
  } catch {
    return s;
  }
}

/** Control panel tab: everything users sent to the AI and what it answered. */
export default function LogsTab({ call, uid: startUid }: { call: Call; uid?: string }) {
  const [users, setUsers] = useState<LoggedUser[] | null>(null);
  const [days, setDays] = useState(90);
  const [uid, setUid] = useState(startUid ?? "");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => setUid(startUid ?? ""), [startUid]);

  const loadUsers = useCallback(async () => {
    try {
      const d = await call<{ users: LoggedUser[]; days: number }>("/api/admin/logs?users=1");
      setUsers(d.users);
      setDays(d.days);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [call]);

  const load = useCallback(
    async (before?: number) => {
      setBusy(true);
      setErr("");
      try {
        const d = await call<{ entries: Entry[]; more: boolean; emails: Record<string, string> }>(
          `/api/admin/logs?${uid ? `uid=${encodeURIComponent(uid)}&` : ""}${before ? `before=${before}` : ""}`
        );
        setEntries((old) => (before ? [...old, ...d.entries] : d.entries));
        setEmails((old) => ({ ...old, ...d.emails }));
        setMore(d.more);
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [call, uid]
  );

  useEffect(() => { loadUsers(); }, [loadUsers]);
  useEffect(() => { load(); }, [load]);

  const needle = q.trim().toLowerCase();
  const shown = needle
    ? entries.filter((e) => `${e.input}\n${e.output}\n${emails[e.uid] ?? ""}`.toLowerCase().includes(needle))
    : entries;
  const who = (id: string) => emails[id] ?? users?.find((u) => u.uid === id)?.email ?? id;

  const download = () => {
    const txt = shown
      .map((e) => `=== ${when(e.t)} · ${who(e.uid)} (${e.uid}) · ${KIND[e.kind] ?? e.kind}\n--- USER SENT\n${readable(e.input)}\n--- AI ANSWERED\n${readable(e.output)}\n`)
      .join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([txt], { type: "text/plain" }));
    a.download = `debate-logs-${uid ? who(uid).replace(/[^a-z0-9@.]+/gi, "_") : "everyone"}-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <div className="adm-bar">
        <select className="adm-search" value={uid} onChange={(e) => setUid(e.target.value)}>
          <option value="">Everyone (newest first)</option>
          {uid && !users?.some((u) => u.uid === uid) && <option value={uid}>{who(uid)}</option>}
          {users?.map((u) => (
            <option key={u.uid} value={u.uid}>{u.email} · {u.count} entries</option>
          ))}
        </select>
        <button className="btn small" onClick={() => { loadUsers(); load(); }} disabled={busy}>{busy ? "Loading…" : "↻ Refresh"}</button>
      </div>
      <div className="adm-bar">
        <input className="adm-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the loaded logs (words, email)" />
        <button className="btn small" onClick={download} disabled={!shown.length}>⬇ Download</button>
      </div>
      <p className="hint">
        Everything users sent to the AI and what it answered. Users can&apos;t see or delete this. Kept {days} days, then deleted automatically.
        {needle ? ` ${shown.length} of ${entries.length} loaded entries match.` : ""}
      </p>
      {err && <p className="error">{err}</p>}
      {!busy && entries.length === 0 && !err && <div className="empty">No debate logs yet.</div>}
      <div className="adm-logs">
        {shown.map((e) => {
          const isOpen = open === e.id;
          return (
            <div key={e.id} className="adm-log">
              <button className="adm-log-head" onClick={() => setOpen(isOpen ? null : e.id)}>
                <span className="adm-flag info">{KIND[e.kind] ?? e.kind}</span>
                <span className="adm-email" style={{ flex: 1, minWidth: 0 }}>{who(e.uid)}</span>
                <span className="hint">{when(e.t)}</span>
              </button>
              <div className={`adm-log-body${isOpen ? " open" : ""}`} onClick={() => !isOpen && setOpen(e.id)}>
                <div className="adm-log-label">User sent</div>
                <pre>{readable(e.input)}</pre>
                <div className="adm-log-label">AI answered</div>
                <pre>{readable(e.output)}</pre>
              </div>
              {!uid && isOpen && (
                <button className="link" onClick={() => setUid(e.uid)}>Only show this user</button>
              )}
            </div>
          );
        })}
      </div>
      {more && (
        <div className="adm-bar" style={{ justifyContent: "center" }}>
          <button className="btn small" disabled={busy} onClick={() => load(entries[entries.length - 1]?.t)}>{busy ? "Loading…" : "Load older"}</button>
        </div>
      )}
    </>
  );
}
