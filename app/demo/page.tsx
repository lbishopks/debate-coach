"use client";

import { useEffect } from "react";
import { useAuth } from "@clerk/nextjs";
import { HowItWorks } from "@/components/HowItWorks";

// Shown once right after sign-up. Same walkthrough opens from the ☰ menu on the live screen.
// Signed-out visitors go to the front page instead.
export default function DemoPage() {
  const { isLoaded, isSignedIn } = useAuth();
  useEffect(() => {
    if (isLoaded && !isSignedIn) window.location.replace("/");
  }, [isLoaded, isSignedIn]);
  if (!isLoaded || !isSignedIn) return null;
  return <HowItWorks onDone={() => { window.location.href = "/"; }} />;
}
