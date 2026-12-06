"use client";

import { useEffect, useState } from "react";

// Shows the converter (public/tools/kit-converter) in a frame that grows with its content.
export default function KitConverterFrame() {
  const [height, setHeight] = useState(1400);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const h = e.data?.kitConverterHeight;
      if (typeof h === "number" && h > 0) setHeight(h);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <iframe
      src="/tools/kit-converter/index.html"
      title="Kit Converter"
      style={{ height }}
      className="block w-full border-0"
    />
  );
}
