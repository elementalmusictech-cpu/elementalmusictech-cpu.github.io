import type { Metadata } from "next";
import ProfileBuilder from "@/components/prism/profileBuilder/ProfileBuilder";

export const metadata: Metadata = {
  title: "Prism Profile Builder — Build MIDI CC Profiles with Custom Visuals",
  description:
    "Build Prism MIDI CC profiles in your browser: groups, params and per-group visuals like envelopes, filter curves and knobs. Export and load them into Prism.",
};

export default function ProfileBuilderPage() {
  return (
    <main className="pt-16">
      <section className="pt-16 pb-8 px-6">
        <div className="max-w-[1400px] mx-auto">
          <p className="font-mono text-[10px] tracking-widest uppercase text-[var(--accent)] mb-3">Beta</p>
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight mb-3">Profile Builder</h1>
          <p className="text-lg text-[var(--text-secondary)] max-w-2xl">
            Build a MIDI profile for your synth, then give each group a visual: one of Prism&apos;s built-in views, or your own
            made from handles linked to params.
          </p>
        </div>
      </section>
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 pb-24">
        <ProfileBuilder />
      </div>
    </main>
  );
}
