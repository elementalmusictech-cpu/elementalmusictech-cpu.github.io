import type { Metadata } from "next";
import MidiCollectorFrame from "@/components/prism/MidiCollectorFrame";

export const metadata: Metadata = {
  title: "MIDI Collector — Ableton Clips to MIDI for Prism",
  description:
    "Collect the MIDI clips from your Ableton library and other folders, sorted by role, ready to load into Prism on your iPad. Runs in your browser, and your files never leave your Mac.",
};

export default function MidiCollectorPage() {
  return (
    <main className="pt-16">
      <section className="py-24 px-6">
        <div className="max-w-4xl mx-auto">
          <h1 className="text-4xl md:text-6xl font-bold tracking-tight mb-4">MIDI Collector</h1>
          <p className="text-lg text-[var(--text-secondary)]">
            Gather the MIDI clips from your Ableton library and other folders, sorted by role, and take them onto your iPad
            for Prism. Works in Chrome or Edge on a Mac, and your files never leave your computer.
          </p>
        </div>
      </section>
      <MidiCollectorFrame />
    </main>
  );
}
