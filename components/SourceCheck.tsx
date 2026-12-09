"use client";

import { useRef, useState } from "react";
import { FILE_TYPES, MAX_FILE_MB } from "@/lib/sourcecheck";

export type SourceInput = { url?: string; file?: File };

export const looksLikeUrl = (t: string) => /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(t.trim());

/**
 * The 📎 button next to the live chat box. Opens a small sheet: paste a link, or pick a PDF / Word file.
 * Picking a file starts the check right away (one less tap).
 */
export function SourceCheckButton({ busy, onCheck }: { busy: boolean; onCheck: (s: SourceInput) => void }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const close = () => {
    setOpen(false);
    setErr("");
  };
  const go = (s: SourceInput) => {
    onCheck(s);
    setUrl("");
    close();
  };
  const pick = (f?: File) => {
    if (!f) return;
    if (f.size > MAX_FILE_MB * 1024 * 1024) return setErr(`That file is ${(f.size / 1024 / 1024).toFixed(1)} MB. The limit is ${MAX_FILE_MB} MB.`);
    if (/\.doc$/i.test(f.name)) return setErr("Old .doc files can't be read. Save it as .docx or PDF first.");
    go({ file: f });
  };
  const paste = async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim();
      if (looksLikeUrl(t)) go({ url: t });
      else if (t) setUrl(t);
    } catch {
      setErr("Long-press the box and choose Paste.");
    }
  };

  return (
    <>
      <button type="button" className="cl-clip" onClick={() => setOpen(true)} disabled={busy} aria-label="Check a link or file">
        {busy ? "…" : "📎"}
      </button>
      {open && (
        <div className="src-sheet-bg" onClick={close}>
          <div className="src-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Check a link or file">
            <div className="src-sheet-top">
              <b>Check a link or file</b>
              <button type="button" className="x" onClick={close} aria-label="Close">×</button>
            </div>
            <p className="hint">Something they cited? Get its key claims checked, how trustworthy it is, and a line to say back.</p>
            <form
              className="src-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (!looksLikeUrl(url)) return setErr("That doesn't look like a website link.");
                go({ url: url.trim() });
              }}
            >
              <input value={url} onChange={(e) => { setUrl(e.target.value); setErr(""); }} placeholder="Paste a website link" inputMode="url" enterKeyHint="go" autoFocus />
              {url.trim() ? <button className="btn primary">Check</button> : <button type="button" className="btn" onClick={paste}>📋 Paste</button>}
            </form>
            <div className="src-or">or</div>
            <button type="button" className="btn src-file" onClick={() => fileRef.current?.click()}>📄 Pick a PDF or Word file</button>
            <input ref={fileRef} type="file" accept={FILE_TYPES} hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
            {err && <p className="error" style={{ marginTop: 8 }}>{err}</p>}
            <p className="hint src-note">Up to {MAX_FILE_MB} MB. Uses 1 fact check (very long documents use 2).</p>
          </div>
        </div>
      )}
    </>
  );
}
