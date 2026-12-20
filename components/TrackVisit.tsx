"use client";

import { useAuth } from "@clerk/nextjs";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

const TAGS = ["src", "ref", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid", "ttclid", "gclid"];
const SKIP = (path: string) => path.startsWith("/admin") || path.startsWith("/answer") || path.startsWith("/unsubscribe");

function sessionId(): string {
  try {
    let id = sessionStorage.getItem("dc.sid");
    if (!id) {
      const b = new Uint8Array(12);
      crypto.getRandomValues(b);
      id = btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      sessionStorage.setItem("dc.sid", id);
    }
    return id;
  } catch {
    return "";
  }
}

const post = (body: object, method = "POST") =>
  fetch("/api/track", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => {});

/**
 * Tells the server about this visit once per browser session (or again when they arrive through
 * another tracked link): where they came from and the first page. Then each page they move to,
 * and, once they sign in, that these visits are theirs. Takes tracking tags out of the address bar.
 */
export default function TrackVisit() {
  const path = usePathname();
  const started = useRef(false);
  const lastPath = useRef("");
  const { isSignedIn, userId } = useAuth();

  useEffect(() => {
    if (SKIP(path)) return;
    const sid = sessionId();
    if (!started.current) {
      started.current = true;
      lastPath.current = path;
      const q = new URLSearchParams(location.search);
      const src = q.get("src") || q.get("ref") || "";
      const utm = q.get("utm_source") || "";
      let seen = false;
      try {
        seen = sessionStorage.getItem("dc.tracked") === "1";
        sessionStorage.setItem("dc.tracked", "1");
      } catch {
        /* private mode */
      }
      if (!seen || src || utm) post({ sid, src, utm, campaign: q.get("utm_campaign") || "", referrer: document.referrer, page: path });
      else post({ kind: "page", sid, page: path });
      if (TAGS.some((k) => q.has(k))) {
        TAGS.forEach((k) => q.delete(k));
        const rest = q.toString();
        history.replaceState(history.state, "", path + (rest ? `?${rest}` : "") + location.hash);
      }
      return;
    }
    if (path !== lastPath.current) {
      lastPath.current = path;
      post({ kind: "page", sid, page: path });
    }
  }, [path]);

  // Once per account per browser session: link this browser's visits to the account.
  useEffect(() => {
    if (!isSignedIn || !userId) return;
    try {
      if (sessionStorage.getItem("dc.linked") === userId) return;
      sessionStorage.setItem("dc.linked", userId);
    } catch {
      /* ignore */
    }
    post({}, "PUT");
  }, [isSignedIn, userId]);
  return null;
}
