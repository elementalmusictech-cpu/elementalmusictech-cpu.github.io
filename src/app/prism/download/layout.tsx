import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Download Prism — MIDI Step Sequencer for iPhone & iPad",
  description: "Get Prism on the App Store. 16-track AUv3 MIDI step sequencer for $24.99 with every feature included — Euclidean, LFO, Step FX, Multi-Sequencer, and Launchkey control.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}