import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Download Prism — MIDI Step Sequencer for iPhone & iPad",
  description:
    "Get Prism on the App Store. 16-track AUv3 MIDI step sequencer for $24.99 with every feature included — Euclidean, LFO, Step FX, Multi-Sequencer, and Launchkey control.",
};

export default function DownloadPage() {
  return (
    <main className="pt-16">
      <section className="py-24 px-6">
        <div className="max-w-3xl mx-auto text-center">
          <h1 className="text-4xl md:text-6xl font-bold tracking-tight mb-6">Get Prism.</h1>
          <a href="https://apps.apple.com/app/prism-sequencer/id6502302630" target="_blank" rel="noopener noreferrer" className="inline-block mb-6">
            <img
              src="https://tools.applemediaservices.com/api/badges/download-on-the-app-store/black/en-us?size=250x83&releaseDate=1276560000"
              alt="Download on the App Store"
              style={{ height: 64 }}
            />
          </a>
          <div className="text-6xl font-bold mb-2">$24.99</div>
          <p className="text-lg text-[var(--text-secondary)] mb-10">Every feature included. No in-app purchases.</p>
          <p className="text-sm text-[var(--text-tertiary)] max-w-lg mx-auto">Requires iPhone or iPad running iOS 16 or later. Prism is a MIDI-only instrument, pair it with any external sound source.</p>
        </div>
      </section>
    </main>
  );
}
