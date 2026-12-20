import type { Metadata, Viewport } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import SettingsSync from "@/components/SettingsSync";
import TrackVisit from "@/components/TrackVisit";
import "./globals.css";

export const metadata: Metadata = {
  title: "Debate Coach",
  description: "Live AI comebacks and fact checks for live debaters on any platform",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0f1115",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ClerkProvider>
          <SettingsSync />
          <TrackVisit />
          {children}
        </ClerkProvider>
      </body>
    </html>
  );
}
