import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Prism Tools — Kit Converter and More",
  description:
    "Free browser tools for Prism. Convert your Native Instruments Maschine kits into Ableton Drum Racks or Flint kits, and more.",
};

const TOOLS = [
  {
    title: "Kit Converter",
    desc: "Turn your Native Instruments Maschine kits into Ableton Drum Racks or Flint kits for Prism. Runs in your browser on Mac or Windows, and your audio never leaves your computer.",
    href: "/prism/tools/kit-converter",
  },
  {
    title: "MIDI Collector",
    desc: "Gather the MIDI clips from your Ableton library and other folders, sorted by role, ready for Prism's MIDI browser. Runs in Chrome on your Mac, and your files never leave it.",
    href: "/prism/tools/midi-collector",
  },
];

export default function ToolsPage() {
  return (
    <main className="pt-16">
      <section className="py-24 px-6">
        <div className="max-w-4xl mx-auto">
          <h1 className="text-4xl md:text-6xl font-bold tracking-tight mb-4">Tools</h1>
          <p className="text-lg text-[var(--text-secondary)]">Free browser tools for getting your sounds and setups into Prism.</p>
        </div>
      </section>

      <div className="max-w-4xl mx-auto px-6 pb-24">
        <div className="space-y-4">
          {TOOLS.map((tool) => (
            <Link
              key={tool.href}
              href={tool.href}
              className="group border border-[var(--border)] rounded-xl p-6 flex flex-col sm:flex-row sm:items-center gap-6 hover:border-[var(--border-hover)] hover:bg-[var(--bg-secondary)] transition-colors"
            >
              <div className="flex-1">
                <h2 className="font-bold text-lg mb-1">{tool.title}</h2>
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{tool.desc}</p>
              </div>
              <span className="text-sm text-[var(--text-tertiary)] group-hover:text-[var(--text-primary)] transition-colors shrink-0">Open →</span>
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
