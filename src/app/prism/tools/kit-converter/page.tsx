import type { Metadata } from "next";
import KitConverterFrame from "@/components/prism/KitConverterFrame";

export const metadata: Metadata = {
  title: "Kit Converter — Maschine Kits to Ableton and Flint",
  description:
    "Convert your Native Instruments Maschine kits into Ableton Drum Racks or Flint kits for Prism, right in your browser. Your audio never leaves your Mac.",
};

export default function KitConverterPage() {
  return (
    <main className="pt-16">
      <section className="py-24 px-6">
        <div className="max-w-4xl mx-auto">
          <h1 className="text-4xl md:text-6xl font-bold tracking-tight mb-4">Kit Converter</h1>
          <p className="text-lg text-[var(--text-secondary)]">
            Turn your Native Instruments Maschine kits into Ableton Drum Racks or Flint kits for Prism. Works in Chrome, Edge and
            other Chromium browsers on Mac or Windows, and your audio never leaves your computer.
          </p>
        </div>
      </section>
      <KitConverterFrame />
    </main>
  );
}
