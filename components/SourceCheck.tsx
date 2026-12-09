"use client";

import { useRef, useState } from "react";
import { FILE_TYPES, IMAGE_TYPES, MAX_FILE_MB } from "@/lib/sourcecheck";

export type SourceInput = { url?: string; file?: File };

/**
 * Phone photos are often big (or HEIC on iPhone). Shrink to at most 2000 px wide/tall as JPEG,
 * which keeps text readable, stays well under the upload limit and costs less to check.
 */
async function prepImage(f: File): Promise<File> {
  const ok = (IMAGE_TYPES as readonly string[]).includes(f.type);
  if (ok && f.size < 1_500_000) return f;
  try {
    const bmp = await createImageBitmap(f);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
    if (!blob) return f;
    return new File([blob], f.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return f; // the server explains if it can't read it
  }
}

export const looksLikeUrl = (t: string) => /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?([/?#]\S*)?$/i.test(t.trim());

/**
 * The 📎 button next to the live chat box. Opens a small sheet: paste a link, or pick a PDF / Word file.
 * Picking a file starts the check right away (one less tap).
 */
export function SourceCheckButton({ busy, onCheck, big }: { busy: boolean; onCheck: (s: SourceInput) => void; big?: boolean }) {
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
  const pick = async (f?: File) => {
    if (!f) return;
    if (f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name)) f = await prepImage(f);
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
      {big ? (
        <button type="button" className="btn big src-big" onClick={() => setOpen(true)} disabled={busy}>
          {busy ? "Reading it…" : "📎 Upload a photo, file or link"}
          {!busy && <small>Screenshots, memes, charts, PDF, Word, websites</small>}
        </button>
      ) : (
        <button type="button" className="cl-clip" onClick={() => setOpen(true)} disabled={busy} aria-label="Check a photo, file or link">
          {busy ? "…" : "📎"}
        </button>
      )}
      {open && (
        <div className="src-sheet-bg" onClick={close}>
          <div className="src-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Check a photo, file or link">
            <div className="src-sheet-top">
              <b>Check a photo, file or link</b>
              <button type="button" className="x" onClick={close} aria-label="Close">×</button>
            </div>
            <p className="hint">A screenshot, meme, chart, article or report? Get its claims checked, how trustworthy it is, and a line to say back.</p>
            <form
              className="src-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (!looksLikeUrl(url)) return setErr("That doesn't look like a website link.");
                go({ url: url.trim() });
              }}
            >
              <input value={url} onChange={(e) => { setUrl(e.target.value); setErr(""); }} placeholder="Paste a website link" inputMode="url" enterKeyHint="go" />
              {url.trim() ? <button className="btn primary">Check</button> : <button type="button" className="btn" onClick={paste}>📋 Paste</button>}
            </form>
            <div className="src-or">or</div>
            <button type="button" className="btn src-file" onClick={() => fileRef.current?.click()}>🖼 Pick a photo or screenshot · 📄 PDF or Word</button>
            <input ref={fileRef} type="file" accept={FILE_TYPES} hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
            {err && <p className="error" style={{ marginTop: 8 }}>{err}</p>}
            <p className="hint src-note">Big photos are shrunk for you. Files up to {MAX_FILE_MB} MB. Uses 1 fact check (very long documents use 2).</p>
          </div>
        </div>
      )}
    </>
  );
}
