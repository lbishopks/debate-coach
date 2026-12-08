"use client";

// Pop-out window: shows the latest answer from the live screen in very large text.
// Put it next to the stream. It updates by itself with every new question.
import { useEffect, useState } from "react";
import { BigAnswer, CHANNEL, type BigState } from "@/components/BigAnswer";

export default function AnswerWindow() {
  const [s, setS] = useState<BigState | null>(null);
  useEffect(() => {
    document.title = "Answer · Debate Coach";
    // Paired with the live screen that opened this window (it passes its own id).
    const pair = new URLSearchParams(window.location.search).get("k") || "";
    const ch = new BroadcastChannel(`${CHANNEL}:${pair}`);
    ch.onmessage = (e) => {
      if (e.data?.type === "state") setS(e.data.state ?? null);
    };
    ch.postMessage({ type: "hello" });
    const ping = setInterval(() => ch.postMessage({ type: "ping" }), 2000);
    return () => {
      clearInterval(ping);
      ch.close();
    };
  }, []);
  return (
    <div className="big-page">
      <BigAnswer s={s} />
    </div>
  );
}
