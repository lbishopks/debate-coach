"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SignInButton, SignUpButton } from "@clerk/nextjs";
import { PAID, PLANS, TRIAL, dollars, type PlanId } from "@/lib/plans";
import { Rich } from "@/components/Cards";
import { EXISTS_PARAM, EXISTS_VALUE, watchSignUpSocial } from "@/lib/signupGuard";
import "./landing.css";

// The public front page. People who aren't signed in see only this.
// After they sign up, the app opens and shows "How it works" once.

const COMPANY = "Corporate Property Management LLC";

// What each plan includes, in plain words. Numbers come from lib/plans.ts.
function perks(id: PlanId): string[] {
  const p = PLANS[id];
  const hrs = p.limits.live / 60;
  const out: string[] = [];
  out.push(`${hrs} hours of live help a month`);
  out.push(`${p.limits.fact} fact checks with sources`);
  out.push(`${p.limits.prep} prep sheets`);
  out.push(`Keeps your last ${p.keepHistory} debates`);
  out.push("Comebacks, kill shots, fallacy spotter, scorecard");
  return out;
}

const price = (id: PlanId) => dollars(PLANS[id].priceCents);
/** "3-day trial for $1" */
const TRIAL_TEXT = `${TRIAL.days}-day trial${TRIAL.feeCents ? ` for ${dollars(TRIAL.feeCents)}` : ""}`;

// After signing up, the app sends them straight to checkout for the plan they picked (Mid if none).
const afterSignUp = (id: PlanId) => `/?welcome=1&plan=${id === "free" ? "mid" : id}`;

// Came from an offer email (/?welcome=1&plan=mid) while logged out: keep the offer through logging in,
// so the app opens payment for that plan afterwards.
function useOfferUrl() {
  const [url, setUrl] = useState("/");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const plan = q.get("plan");
    if (q.get("welcome") && (plan === "mid" || plan === "premium")) setUrl(`/?welcome=1&plan=${plan}`);
  }, []);
  return url;
}

function SignUpCta({ label = `Start your ${TRIAL_TEXT}`, plan = "free" as PlanId, className = "btn big primary" }) {
  const offer = useOfferUrl();
  return (
    <SignUpButton mode="modal" forceRedirectUrl={plan === "free" && offer !== "/" ? offer : afterSignUp(plan)} signInForceRedirectUrl={offer}>
      <button className={className}>{label}</button>
    </SignUpButton>
  );
}

function LogIn({ className = "btn" }: { className?: string }) {
  const offer = useOfferUrl();
  return (
    <SignInButton mode="modal" forceRedirectUrl={offer} signUpForceRedirectUrl={offer}>
      <button className={className}>Log in</button>
    </SignInButton>
  );
}

const ARGS = ["Capitalism only helps the rich", "Workers get nothing", "Look at the Nordic countries", "Healthcare should be free"];

const FEATURES: { icon: string; title: string; text: string }[] = [
  { icon: "🎯", title: "The line to say, in seconds", text: "Tap what your opponent just said. You get one strong answer to read out, plus a question that corners them." },
  { icon: "🔎", title: "Fact checks with sources", text: "Check a claim mid-debate and get a clear verdict, the key number and the links to back it up." },
  { icon: "📝", title: "Prep sheets before you go live", text: "Their best arguments, your best answers, and the facts to have ready, on one page." },
  { icon: "🧠", title: "Spots their weak points", text: "Calls out fallacies and contradictions as they happen, so you can pounce." },
  { icon: "🎙", title: "Listens if you want it to", text: "Hold the mic button while they talk, or just tap. You stay in control." },
  { icon: "📊", title: "Scorecard after every debate", text: "See who won each point and what to sharpen next time. Your debates are saved to your account." },
];

// Signed up with Google using an email that already had an account: we logged them back out. Say why.
function useAccountExists() {
  const [exists, setExists] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get(EXISTS_PARAM) !== EXISTS_VALUE) return;
    setExists(true);
    url.searchParams.delete(EXISTS_PARAM);
    window.history.replaceState(null, "", url.pathname + url.search);
  }, []);
  return [exists, () => setExists(false)] as const;
}

export function Landing() {
  const [exists, closeExists] = useAccountExists();
  useEffect(() => watchSignUpSocial(), []);
  return (
    <div className="lp">
      {exists && (
        <div className="lp-exists" role="alert">
          <p><b>That email already has an account.</b> We didn&apos;t make a new one. Log in to use your account.</p>
          <div className="lp-exists-btns">
            <LogIn className="btn small primary" />
            <button className="link" onClick={closeExists}>Close</button>
          </div>
        </div>
      )}
      <nav className="lp-nav">
        <div className="logo">Debate<span>Coach</span></div>
        <div className="lp-nav-btns">
          <LogIn className="btn small" />
          <SignUpCta label="Sign up" className="btn small primary" />
        </div>
      </nav>

      <section className="lp-hero">
        <div className="lp-hero-text">
          <p className="lp-kicker">AI debate coach for live debates</p>
          <h1>Win your debates. <span>Fast.</span></h1>
          <p className="lp-lead">
            Debate Coach gives you the comeback, the fact check and the question that corners them, in seconds, while you&apos;re live.
          </p>
          <div className="lp-cta">
            <SignUpCta />
            <Link className="btn big" href="/demo">▶ Watch the demo</Link>
          </div>
          <p className="hint">Already have an account? <LogIn className="link" /></p>
          <p className="hint">{TRIAL_TEXT[0].toUpperCase() + TRIAL_TEXT.slice(1)}, then from {price("mid")}/month. Cancel any time. Works for TikTok, YouTube, Twitch, X Spaces, Discord, podcasts or in person.</p>
        </div>

        <div className="lp-phone" aria-label="Example of the live screen">
          <p className="tf-q" style={{ fontSize: 15 }}>What did they just say? <span>Tap it.</span></p>
          <div className="lp-grid">
            {ARGS.map((a, i) => (
              <span key={a} className={`tf-arg ${i === 0 ? "hw-picked" : ""}`}>{a}</span>
            ))}
          </div>
          <span className="tf-kill">
            <span className="tf-kill-tag">🎯 SAY THIS · tap to copy</span>
            <span className="tf-kill-text" style={{ fontSize: 19 }}>
              <Rich text="**Extreme poverty** fell from 36% to under 10% as markets opened up. That's not only the rich." />
            </span>
          </span>
          <span className="tf-corner" style={{ fontSize: 15 }}>
            <span className="tf-corner-tag">❓ CORNER THEM</span>
            Which country got rich without markets?
          </span>
        </div>
      </section>

      <section className="lp-section">
        <h2>How it works</h2>
        <ol className="lp-steps">
          <li><b>Pick your topic and side.</b> Keep Debate Coach open on a second phone, tablet or laptop.</li>
          <li><b>Tap what they just said.</b> Or type it, or hold the mic while they talk.</li>
          <li><b>Say the 🎯 line.</b> Read it out or copy it. Then tap what they said back, and keep going.</li>
        </ol>
      </section>

      <section className="lp-section">
        <h2>Everything you need to win the exchange</h2>
        <div className="lp-features">
          {FEATURES.map((f) => (
            <div key={f.title} className="lp-feature">
              <div className="lp-icon">{f.icon}</div>
              <b>{f.title}</b>
              <p>{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="lp-section" id="pricing">
        <h2>Pricing</h2>
        <p className="sub">Every plan starts with a {TRIAL_TEXT}. Cancel before it ends and you aren&apos;t charged for the month.</p>
        <div className="lp-plans">
          {PAID.map((id) => (
            <div key={id} className={`lp-plan ${id === "mid" ? "lp-plan-hot" : ""}`}>
              {id === "mid" && <span className="lp-tag">Most popular</span>}
              <b className="lp-plan-name">{PLANS[id].name}</b>
              <div className="lp-price">{price(id)}<span>/month</span></div>
              <p className="lp-trial">{TRIAL_TEXT}</p>
              <p className="hint">{PLANS[id].blurb}</p>
              <ul>
                {perks(id).map((t) => <li key={t}>{t}</li>)}
              </ul>
              <SignUpCta
                plan={id}
                label={`Try ${PLANS[id].name}`}
                className={`btn ${id === "mid" ? "primary" : ""} lp-plan-btn`}
              />
            </div>
          ))}
        </div>
      </section>

      <section className="lp-final">
        <h2>Ready for your next debate?</h2>
        <div className="lp-cta">
          <SignUpCta />
          <Link className="btn big" href="/demo">▶ Watch the demo</Link>
        </div>
      </section>

      <p className="hint lp-legal">
        By creating an account you agree to our <Link href="/terms">Terms of Service</Link> and <Link href="/privacy">Privacy Policy</Link>.
      </p>

      <footer className="lp-foot">
        <span>© {new Date().getFullYear()} {COMPANY}</span>
        <Link href="/terms">Terms of Service</Link>
        <Link href="/privacy">Privacy Policy</Link>
      </footer>
    </div>
  );
}
