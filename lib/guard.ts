// Checks who is calling and whether their plan allows it, before any paid AI work runs.
import { auth } from "@clerk/nextjs/server";
import * as Sentry from "@sentry/nextjs";
import { NextResponse } from "next/server";
import { getPlan, trialEndsAt } from "@/lib/billing";
import { isDisabled, switches } from "@/lib/flags";
import { signupComplete } from "@/lib/profile";
import { COMEBACKS_PER_MINUTE, PLANS, effectivePlan, type Meter, type Plan } from "@/lib/plans";
import { headers } from "next/headers";
import { addCost, chargeLive, consume, freeUseByIp, getUsage, rateLimit, redis, spentToday } from "@/lib/store";

// App-wide safety net: once all users together cost the daily limit (UTC), paid AI features
// pause until midnight UTC. Default from DAILY_SPEND_LIMIT in Vercel ($25); the control panel can change it.
/** Free-plan uses allowed per network address per month, across all accounts. */
const FREE_PER_IP = 2;

const DEEPGRAM_PER_MIN = 0.0068; // dollars: Deepgram nova-3 streaming $0.0048 + speaker detection (diarization) $0.0020

/** plan has the trial limits during a trial; trialEnds is when the trial ends (ms), or null. */
export type Who = { uid: string; plan: Plan; trialEnds: number | null };

/** Remembers for a few minutes whether this user is listening through Deepgram. */
const DEEPGRAM_FLAG_SECONDS = 150; // a little over two keepalives
const dgKey = (uid: string) => `dg:on:${uid}`;
// Only ever switched on (it runs out by itself), so a second tab using the browser's own listening
// can't switch it off while another tab is still streaming to Deepgram.
async function markDeepgramInUse(uid: string) {
  await redis().set(dgKey(uid), 1, { ex: DEEPGRAM_FLAG_SECONDS });
}
async function deepgramInUse(uid: string) {
  return Boolean(await redis().get(dgKey(uid)));
}

const deny = (error: string, status: number, extra: object = {}) =>
  NextResponse.json({ error, ...extra }, { status });

/**
 * Signed-in user and plan, or an error response. Users must have accepted the current Terms and
 * Privacy Policy and given their contact details, except where `terms: false` (billing pages, so anyone can still cancel).
 */
export async function whoIs(opts: { terms?: boolean } = {}): Promise<Who | NextResponse> {
  const { userId } = await auth();
  if (!userId) return deny("Please log in first.", 401, { needLogin: true });
  try {
    if (await isDisabled(userId)) return deny("This account has been turned off. Contact support if you think this is a mistake.", 403);
    if (opts.terms !== false) {
      const done = await signupComplete(userId);
      if (!done.terms || !done.profile) {
        return deny("Please finish signing up first (your contact details and the Terms). Open the app's home page to do it.", 403, { needTerms: true });
      }
    }
    const plan = PLANS[await getPlan(userId)];
    const trialEnds = plan.priceCents > 0 ? await trialEndsAt(userId) : null;
    return { uid: userId, plan: effectivePlan(plan, Boolean(trialEnds)), trialEnds };
  } catch (err) {
    return setupError(err);
  }
}

export function setupError(err: unknown) {
  const msg = (err as Error)?.message;
  if (msg === "STORE_NOT_SET_UP") return deny("Usage tracking isn't set up yet (Upstash Redis).", 503);
  if (msg === "BILLING_NOT_SET_UP") return deny("Payments aren't set up yet (Stripe).", 503);
  console.error(err);
  Sentry.captureException(err); // emails the owner (see instrumentation.ts)
  return deny("Something went wrong checking your plan.", 500);
}

const trialUsedUp = "You've used what the trial includes. Tap See plans and \"Start my plan now\" to keep going.";

const WHAT: Record<Meter, string> = { live: "live help", fact: "fact checks", prep: "prep sheets" };

/**
 * For fact checks and prep: uses one from this month's allowance.
 * For live help: charges the live minutes used since the last live request (see chargeLive).
 */
export async function allow(m: Meter, opts: { chargeTime?: boolean; deepgram?: boolean } = {}): Promise<Who | NextResponse> {
  const who = await whoIs();
  if (who instanceof NextResponse) return who;
  const { uid, plan } = who;
  try {
    const limit = plan.limits[m];
    if (limit <= 0) {
      return deny("Start your 3-day trial to use Debate Coach. Tap See plans.", 402, { upgrade: true });
    }
    const sw = await switches();
    if (sw.paused) return deny("Debate Coach is paused for a few minutes. Please try again soon.", 503);
    if ((await spentToday()) >= sw.dailyLimit) {
      console.error(`Daily spend limit of $${sw.dailyLimit} reached; AI features paused.`);
      return deny("Debate Coach is very busy right now. Please try again later.", 503);
    }
    const usage = await getUsage(uid);
    if (usage.cost >= plan.costCeiling) {
      if (who.trialEnds) return deny(trialUsedUp, 402, { upgrade: true, trial: true });
      return deny("You've reached this month's fair-use limit. It resets on the 1st.", 402, { upgrade: plan.id !== "premium" });
    }
    if (plan.id === "free") {
      const h = await headers();
      const ip = h.get("x-forwarded-for")?.split(",")[0].trim() || h.get("x-real-ip") || "unknown";
      if (!(await freeUseByIp(ip, m, FREE_PER_IP * limit))) {
        return deny("The free plan's limit for this network is used up this month. Upgrade to keep going.", 402, { upgrade: true });
      }
    }
    if (m === "live") {
      if (!(await rateLimit(`live:${uid}`, COMEBACKS_PER_MINUTE, 60))) {
        return deny("Slow down a little. Try again in a few seconds.", 429);
      }
      // Background preloads (e.g. the playbook on the setup screen) don't use live minutes; their AI cost still counts.
      if (opts.chargeTime === false) return who;
      // Callers that see this user listening through Deepgram (the listening token and the
      // once-a-minute keepalive) say so; that is remembered for a few minutes.
      if (opts.deepgram) await markDeepgramInUse(uid);
      const minutes = await chargeLive(uid, limit);
      if (minutes === null) {
        if (who.trialEnds) return deny(trialUsedUp, 402, { upgrade: true, trial: true });
        return deny("You've used all your live hours this month.", 402, { upgrade: plan.id !== "premium" });
      }
      // Count listening cost only for minutes this user actually streams to Deepgram, not when
      // their browser falls back to its own built-in listening.
      if (minutes && process.env.DEEPGRAM_API_KEY && (await deepgramInUse(uid))) await addCost(uid, minutes * DEEPGRAM_PER_MIN);
      return who;
    }
    if ((await consume(uid, m, limit)) === null) {
      if (who.trialEnds) return deny(trialUsedUp, 402, { upgrade: true, trial: true });
      return deny(`You've used all ${limit} ${WHAT[m]} for this month.`, 402, { upgrade: plan.id !== "premium" });
    }
    return who;
  } catch (err) {
    return setupError(err);
  }
}
