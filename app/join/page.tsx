"use client";

import { useEffect, useState } from "react";
import { SignUp, useAuth } from "@clerk/nextjs";
import { watchSignUpSocial } from "@/lib/signupGuard";

/** Where invite emails land. Clerk's sign-up box reads the invite from the link by itself. */
export default function JoinPage() {
  const { isLoaded, isSignedIn } = useAuth();
  const [next, setNext] = useState("/?welcome=1");

  useEffect(() => watchSignUpSocial(), []);

  useEffect(() => {
    const plan = new URLSearchParams(location.search).get("plan");
    setNext(plan === "mid" || plan === "premium" ? `/?welcome=1&plan=${plan}` : "/?welcome=1");
  }, []);

  useEffect(() => {
    if (isLoaded && isSignedIn) location.replace(next);
  }, [isLoaded, isSignedIn, next]);

  return (
    <div className="wrap" style={{ maxWidth: 460 }}>
      <h1 className="screen-title">Welcome to <span style={{ color: "var(--accent)" }}>Debate Coach</span></h1>
      <p className="sub">You&apos;ve been invited. Make your account to get started.</p>
      {isLoaded && !isSignedIn && (
        <SignUp routing="hash" forceRedirectUrl={next} signInForceRedirectUrl={next} />
      )}
      <p className="hint legal-links">
        By creating an account you agree to our <a href="/terms">Terms of Service</a> and <a href="/privacy">Privacy Policy</a>.
      </p>
    </div>
  );
}
