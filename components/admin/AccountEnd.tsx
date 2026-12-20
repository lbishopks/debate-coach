"use client";
// Control panel pieces for ending a customer: the "someone cancelled" questions,
// the delete-account choice (keep or erase their history), and the list of deleted accounts.
import { useCallback, useEffect, useState } from "react";

type Call = <T>(path: string, body?: object) => Promise<T>;
const PLAN_NAME: Record<string, string> = { mid: "Mid", premium: "Premium" };
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

type Cancelled = {
  uid: string;
  email: string;
  name: string;
  plan: string;
  trial: boolean;
  state: "cancelling" | "ended";
  endsAt: number;
  cancelledAt: number | null;
};

/** Delete an account, after choosing to keep or erase their history. */
export function DeleteChoice({ uid, email, stillPaying, call, onDone, onBack }: {
  uid: string; email: string; stillPaying?: boolean; call: Call; onDone: (msg: string) => void; onBack: () => void;
}) {
  const [keep, setKeep] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    if (keep === null) return;
    setBusy(true);
    setErr("");
    try {
      await call(`/api/admin/users/${uid}`, { action: "delete", keepHistory: keep, confirm: true });
      onDone(keep ? `Deleted ${email}. Their history is kept under “Deleted accounts”.` : `Deleted ${email} and erased all their data.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="adm-del">
      <b>Delete {email}&apos;s account?</b>
      <p className="hint">
        They&apos;re signed out and can&apos;t sign in again (they could make a new account).
        {stillPaying ? " Their paid plan stops right away, with no refund (refunds are done in Stripe)." : ""}
        {" "}Stripe keeps its own payment records either way.
      </p>
      <div className="adm-modes">
        <button type="button" className={`adm-mode${keep === true ? " on" : ""}`} onClick={() => setKeep(true)}>
          <b>Keep their history</b>
          <span>Their debates, debate logs, contact details and Terms record stay saved (and stop expiring), in case you need to keep them. You can download or erase them later under “Deleted accounts”.</span>
        </button>
        <button type="button" className={`adm-mode${keep === false ? " on" : ""}`} onClick={() => setKeep(false)}>
          <b>Erase everything</b>
          <span>Their debates, debate logs, contact details, settings and usage are deleted for good. This can&apos;t be undone.</span>
        </button>
      </div>
      <div className="adm-actions">
        <button className="btn small primary" disabled={busy || keep === null} onClick={go}>
          {busy ? "Deleting…" : keep === false ? "Yes, delete and erase" : "Yes, delete account"}
        </button>
        <button className="btn small" disabled={busy} onClick={onBack}>Don&apos;t delete</button>
      </div>
      {err && <p className="error">{err}</p>}
    </div>
  );
}

/** "These people cancelled. Delete their account?" Shown at the top of Overview and Users. */
export function CancelPrompts({ call, onChanged }: { call: Call; onChanged?: () => void }) {
  const [list, setList] = useState<Cancelled[] | null>(null);
  const [err, setErr] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    try {
      setList((await call<{ cancels: Cancelled[] }>("/api/admin/cancels")).cancels);
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [call]);
  useEffect(() => { load(); }, [load]);

  const answer = async (c: Cancelled, action: "keepAfterCancel" | "askLater") => {
    setBusy(c.uid + action);
    setErr("");
    try {
      await call(`/api/admin/users/${c.uid}`, { action });
      setDone(action === "keepAfterCancel" ? `Kept ${c.email}'s account.` : `OK, you'll be asked about ${c.email} again on ${day(c.endsAt)}.`);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  if (err) return <p className="error">Cancellations: {err}</p>;
  if (!list || (!list.length && !done)) return null;
  return (
    <div className="card adm-cancels">
      <h2>{list.length ? `${list.length} ${list.length === 1 ? "person" : "people"} cancelled` : "Cancellations"}</h2>
      {list.length > 0 && <p className="hint">Do you want to delete their account? If you do, you choose whether to keep or erase their history.</p>}
      {list.map((c) => (
        <div key={c.uid} className="adm-cancel">
          <div className="adm-email">{c.name || c.email}</div>
          {c.name && <div className="hint">{c.email}</div>}
          <div className="hint">
            Cancelled {PLAN_NAME[c.plan] ?? c.plan}{c.trial ? " (trial)" : ""}
            {c.cancelledAt ? ` on ${day(c.cancelledAt)}` : ""} ·{" "}
            {c.state === "cancelling" ? `keeps it until ${day(c.endsAt)}` : `ended ${day(c.endsAt)}`}
          </div>
          {deleting === c.uid ? (
            <DeleteChoice uid={c.uid} email={c.email} stillPaying={c.state === "cancelling"} call={call}
              onBack={() => setDeleting(null)}
              onDone={(m) => { setDeleting(null); setDone(m); load(); onChanged?.(); }} />
          ) : (
            <div className="adm-actions">
              <button className="btn small adm-danger" disabled={Boolean(busy)} onClick={() => setDeleting(c.uid)}>🗑 Delete account…</button>
              <button className="btn small teal" disabled={Boolean(busy)} onClick={() => answer(c, "keepAfterCancel")}>{busy === c.uid + "keepAfterCancel" ? "…" : "Keep account"}</button>
              {c.state === "cancelling" && (
                <button className="btn small" disabled={Boolean(busy)} onClick={() => answer(c, "askLater")}>{busy === c.uid + "askLater" ? "…" : `Ask me on ${day(c.endsAt)}`}</button>
              )}
            </div>
          )}
        </div>
      ))}
      {done && <p className="adm-ok">✓ {done}</p>}
    </div>
  );
}

type Archived = {
  uid: string; email: string; name: string; plan: string; createdAt: number | null; deletedAt: number; debates: number; logs: number;
  contact: { firstName: string; lastName: string; city: string; state: string } | null;
};

/** Deleted accounts whose history was kept: download or erase. */
export function ArchivedList({ call, version }: { call: Call; version: number }) {
  const [list, setList] = useState<Archived[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState("");

  const load = useCallback(async () => {
    try {
      setList((await call<{ accounts: Archived[] }>("/api/admin/archived")).accounts);
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [call]);
  useEffect(() => { load(); }, [load, version]);

  const download = async (a: Archived) => {
    setBusy(a.uid);
    setErr("");
    try {
      const data = await call<object>(`/api/admin/archived?download=${a.uid}`);
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `deleted-account-${(a.email || a.uid).replace(/[^a-z0-9@._-]/gi, "_")}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const erase = async (a: Archived) => {
    setBusy(a.uid);
    setErr("");
    try {
      await call("/api/admin/archived", { erase: a.uid, confirm: true });
      setConfirm("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  if (!list?.length && !err) return null;
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <h2>Deleted accounts (history kept)</h2>
      <p className="hint">These people can&apos;t sign in any more. Their history is kept until you erase it.</p>
      {err && <p className="error">{err}</p>}
      {list?.map((a) => (
        <div key={a.uid} className="adm-cancel">
          <div className="adm-email">{a.contact ? `${a.contact.firstName} ${a.contact.lastName}` : a.name || a.email || a.uid}</div>
          <div className="hint">{a.email}{a.contact ? ` · ${a.contact.city}, ${a.contact.state}` : ""}</div>
          <div className="hint">
            Deleted {day(a.deletedAt)}{a.createdAt ? ` · joined ${day(a.createdAt)}` : ""} · {a.debates} saved {a.debates === 1 ? "debate" : "debates"} · {a.logs} log {a.logs === 1 ? "entry" : "entries"}
          </div>
          <div className="adm-actions">
            <button className="btn small" disabled={busy === a.uid} onClick={() => download(a)}>⬇ Download their data</button>
            {confirm === a.uid ? (
              <>
                <span className="hint">Erase all of it for good?</span>
                <button className="btn small primary" disabled={busy === a.uid} onClick={() => erase(a)}>{busy === a.uid ? "…" : "Yes, erase"}</button>
                <button className="btn small" onClick={() => setConfirm("")}>Keep it</button>
              </>
            ) : (
              <button className="btn small adm-danger" disabled={busy === a.uid} onClick={() => setConfirm(a.uid)}>Erase history</button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
