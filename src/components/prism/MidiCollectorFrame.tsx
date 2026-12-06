"use client";

import { useEffect, useState } from "react";

// Shows the collector (public/tools/midi-collector) in a frame that grows with its content.
export default function MidiCollectorFrame() {
  const [height, setHeight] = useState(1400);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const h = e.data?.midiCollectorHeight;
      if (typeof h === "number" && h > 0) setHeight(h);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <iframe
      src="/tools/midi-collector/index.html"
      title="MIDI Collector"
      style={{ height }}
      className="block w-full border-0"
    />
  );
}
