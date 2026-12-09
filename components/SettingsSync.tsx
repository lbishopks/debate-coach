"use client";
import { useAuth } from "@clerk/nextjs";
import { useEffect } from "react";
import { pullSettings, pushSettings, resetSync } from "@/lib/syncClient";

/** Loads the signed-in user's settings from their account and saves changes back. Shows nothing. */
export default function SettingsSync() {
  const { isSignedIn, userId } = useAuth();
  useEffect(() => {
    if (!isSignedIn) {
      resetSync();
      return;
    }
    pullSettings();
    const leave = () => pushSettings(true);
    const hidden = () => document.visibilityState === "hidden" && pushSettings(true);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [isSignedIn, userId]);
  return null;
}
