// Per-user switches the owner sets in the control panel (/admin), read by the rest of the app.
import { PLANS, type PlanId } from "@/lib/plans";
import { redis } from "@/lib/store";

export const overrideKey = (uid: string) => `plan:override:${uid}`;
export const disabledKey = (uid: string) => `disabled:${uid}`;

/** A plan the owner gave this user by hand (free of charge), or null. */
export async function planOverride(uid: string): Promise<PlanId | null> {
  const v = await redis().get<string>(overrideKey(uid));
  return v && v in PLANS ? (v as PlanId) : null;
}

/** True when the owner turned this account off. */
export async function isDisabled(uid: string): Promise<boolean> {
  return Boolean(await redis().get(disabledKey(uid)));
}

const PAUSE_KEY = "admin:pause";
const LIMIT_KEY = "admin:dailylimit";
/** Daily spending limit for the whole app, from DAILY_SPEND_LIMIT in Vercel; default $25. */
export const DEFAULT_DAILY_LIMIT = Number(process.env.DAILY_SPEND_LIMIT) || 25;

/** App-wide switches: "pause all AI" and the daily spending limit (the panel can change it). */
export async function switches() {
  const [pause, limit] = await redis().mget<(string | number | null)[]>(PAUSE_KEY, LIMIT_KEY);
  const custom = Number(limit);
  return {
    paused: Boolean(pause),
    dailyLimit: custom > 0 ? custom : DEFAULT_DAILY_LIMIT,
    dailyLimitIsCustom: custom > 0,
  };
}
export const SWITCH_KEYS = { PAUSE_KEY, LIMIT_KEY };
