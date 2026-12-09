"use client";
// Keeps the settings listed in lib/settings.ts on the user's account.
// The browser copy (localStorage) is used right away; the account copy wins once it arrives,
// so a new phone or computer gets the same settings after signing in.
import { SYNCED } from "@/lib/settings";

const EVENT = "dc-sync";
let known: Record<string, string> = {}; // what the account has, as far as we know
let ready = false; // true after the first pull, so we never push over newer account settings
let timer: ReturnType<typeof setTimeout> | null = null;

function localValues() {
  const out: Record<string, string> = {};
  for (const k of Object.keys(SYNCED)) {
    const v = localStorage.getItem(k);
    if (v !== null && v.length <= SYNCED[k]) out[k] = v;
  }
  return out;
}

/** Sends settings that changed on this device. `leaving` uses keepalive so it survives closing the tab. */
export function pushSettings(leaving = false) {
  if (!ready) return;
  const changed: Record<string, string> = {};
  for (const [k, v] of Object.entries(localValues())) if (known[k] !== v) changed[k] = v;
  if (!Object.keys(changed).length) return;
  Object.assign(known, changed);
  fetch("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: changed }),
    keepalive: leaving,
  }).catch(() => {
    for (const k of Object.keys(changed)) delete known[k]; // try again next time
  });
}

/** Call after saving a setting on this device. Sends it a moment later (several changes go together). */
export function settingChanged() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => pushSettings(), 1500);
}

/** Gets the account's settings, puts them on this device and tells the screens. Then sends anything only this device had. */
export async function pullSettings() {
  try {
    const res = await fetch("/api/settings");
    if (!res.ok) return;
    const { items } = (await res.json()) as { items: Record<string, string> };
    known = { ...items };
    for (const [k, v] of Object.entries(items)) {
      if (localStorage.getItem(k) === v) continue;
      localStorage.setItem(k, v);
      window.dispatchEvent(new CustomEvent(EVENT, { detail: { key: k, value: v } }));
    }
    ready = true;
    pushSettings(); // first time on an account: move this device's settings up
  } catch {
    // offline or not set up: keep using this device's settings
  }
}

/** Signed out: forget the account copy so another account on this device starts clean. */
export function resetSync() {
  known = {};
  ready = false;
}

/** Runs `fn` when the account sends a newer value for `key`. Returns a stop function. */
export function onSettingSynced(key: string, fn: (value: string) => void) {
  const h = (e: Event) => {
    const d = (e as CustomEvent<{ key: string; value: string }>).detail;
    if (d?.key === key) fn(d.value);
  };
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}
