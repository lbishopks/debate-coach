"use client";

import { HowItWorks } from "@/components/HowItWorks";

// First visit lands here. Same walkthrough opens from the ☰ menu on the live screen.
export default function DemoPage() {
  return <HowItWorks onDone={() => { window.location.href = "/"; }} />;
}
