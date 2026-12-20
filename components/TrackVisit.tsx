"use client";

import { useEffect } from "react";

const TAGS = ["src", "ref", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid", "ttclid", "gclid"];

/**
 * Tells the server where this visitor came from, once per browser session (or again when they
 * arrive through another tracked link), then takes the tracking tags out of the address bar.
 */
export default function TrackVisit() {
  useEffect(() => {
    const path = location.pathname;
    if (path.startsWith("/admin") || path.startsWith("/answer") || path.startsWith("/unsubscribe")) return;
    const q = new URLSearchParams(location.search);
    const src = q.get("src") || q.get("ref") || "";
    const utm = q.get("utm_source") || "";
    const tagged = Boolean(src || utm);
    let seen = false;
    try {
      seen = sessionStorage.getItem("dc.tracked") === "1";
    } catch {
      /* private mode */
    }
    if (!seen || tagged) {
      try {
        sessionStorage.setItem("dc.tracked", "1");
      } catch {
        /* ignore */
      }
      fetch("/api/track", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ src, utm, campaign: q.get("utm_campaign") || "", referrer: document.referrer, page: path }),
        keepalive: true,
      }).catch(() => {});
    }
    if (TAGS.some((k) => q.has(k))) {
      TAGS.forEach((k) => q.delete(k));
      const rest = q.toString();
      history.replaceState(history.state, "", path + (rest ? `?${rest}` : "") + location.hash);
    }
  }, []);
  return null;
}
