// Settings that follow the user to any device. Used in the browser and on the server.
// Each one is also kept in the browser (localStorage) so the app opens instantly and works offline.

/** Keys saved to the account, with the most characters each may hold. */
export const SYNCED: Record<string, number> = {
  "dc.prefs": 2000, // debate style + what I believe
  "dc.mode": 10, // ask / auto
  "dc.every": 4, // auto refresh seconds
  "dc.autoTopic": 2, // follow topic changes
  "dc.bigAuto2": 2, // open big answer view
  "dc.pins": 8000, // pinned answers
  "dc.myArgs": 20000, // typed arguments per topic|side
  "dc.recent": 3000, // recent topics
  "dc.topic": 200, // last topic
  "dc.side": 200, // last side
  "dc.howto": 4, // seen How it works
  "dc.tips": 2000, // one-time tips already shown
  "dc.seenDemo": 4, // seen the demo
  "dc.myAdjust": 1000, // own "adjust it my way" instructions
};

/** Keeps only known keys with string values under their size limit. Never trust the browser. */
export function cleanSettings(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const max = SYNCED[k];
    if (max && typeof v === "string" && v.length <= max) out[k] = v;
  }
  return out;
}
