"use client";

import { useAuth, useClerk } from "@clerk/nextjs";
import { HowItWorks } from "@/components/HowItWorks";
import { TRIAL, dollars } from "@/lib/plans";

// "How it works" demo. Signed-out visitors open it from the front page before paying for the trial;
// at the end they can sign up and go straight to the trial checkout.
// Signed-in users see it once right after sign-up (same walkthrough opens from the ☰ menu on the live screen).
export default function DemoPage() {
  const { isLoaded, isSignedIn } = useAuth();
  const clerk = useClerk();
  if (!isLoaded) return null;
  if (!isSignedIn) {
    const label = `Start my ${TRIAL.days}-day trial${TRIAL.feeCents ? ` · ${dollars(TRIAL.feeCents)}` : ""}`;
    return (
      <HowItWorks
        doneLabel={label}
        onSkip={() => { window.location.href = "/"; }}
        endHint="Then pick Mid or Premium. Cancel before the trial ends and you won't be charged for the month."
        onDone={() => clerk.openSignUp({ forceRedirectUrl: "/?welcome=1&plan=mid", signInForceRedirectUrl: "/?welcome=1&plan=mid" })}
      />
    );
  }
  return <HowItWorks onDone={() => { window.location.href = "/"; }} />;
}
