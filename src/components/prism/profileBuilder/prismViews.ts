// Prism Views — hand-built views from the Prism app, exposed by role.
// Web previews are approximations of the Swift drawings, not exact copies.

import { CANVAS_H, CANVAS_W, type Pt } from "./model";

export interface PrismViewRole {
  id: string;
  label: string;
  optional?: boolean;
}

export interface PrismViewDrawing {
  fill: string; // closed SVG path for the filled area
  stroke: string; // SVG path for the outline
  points: Pt[]; // handle dots
}

export interface PrismViewDef {
  id: string;
  name: string;
  desc: string;
  roles: PrismViewRole[];
  draw: (v: Record<string, number>) => PrismViewDrawing; // values are 0..1, missing = 0.5
}

const v0 = (v: Record<string, number>, k: string, fallback = 0.5) => v[k] ?? fallback;

const adsr: PrismViewDef = {
  id: "prism.envelope.adsr",
  name: "ADSR Envelope",
  desc: "Prism's envelope editor with draggable stage handles and slope curves.",
  roles: [
    { id: "attack", label: "Attack" },
    { id: "decay", label: "Decay" },
    { id: "sustain", label: "Sustain" },
    { id: "release", label: "Release" },
    { id: "attackSlope", label: "Attack slope", optional: true },
    { id: "decaySlope", label: "Decay slope", optional: true },
    { id: "releaseSlope", label: "Release slope", optional: true },
  ],
  draw: (v) => {
    const w = CANVAS_W - 4, left = 2, top = 4, bottom = CANVAS_H - 3;
    const a = v0(v, "attack"), d = v0(v, "decay"), s = v0(v, "sustain"), r = v0(v, "release");
    const exp = (k: string, fb: number) => 0.25 + v0(v, k, (fb - 0.25) / 2.75) * 2.75;
    const aExp = exp("attackSlope", 0.5), dExp = exp("decaySlope", 1.5), rExp = exp("releaseSlope", 1.4);
    const peakX = left + a * w * 0.25;
    const decayEndX = peakX + d * w * 0.25;
    const sustainY = bottom - s * (bottom - top);
    const sustainEndX = left + w * 0.72;
    const releaseEndX = sustainEndX + r * w * 0.28;

    const seg = (x0: number, y0: number, x1: number, y1: number, e: number, rising: boolean) => {
      let d = "";
      for (let i = 1; i <= 16; i++) {
        const t = i / 16;
        const k = rising ? Math.pow(t, e) : 1 - Math.pow(1 - t, e);
        d += ` L${x0 + (x1 - x0) * t},${y0 + (y1 - y0) * k}`;
      }
      return d;
    };
    const line =
      `M${left},${bottom}` +
      seg(left, bottom, peakX, top, aExp, true) +
      seg(peakX, top, decayEndX, sustainY, dExp, false) +
      ` L${sustainEndX},${sustainY}` +
      seg(sustainEndX, sustainY, releaseEndX, bottom, rExp, false);
    return {
      stroke: line,
      fill: `${line} Z`,
      points: [
        { x: peakX, y: top },
        { x: decayEndX, y: sustainY },
        { x: (decayEndX + sustainEndX) / 2, y: sustainY },
        { x: releaseEndX, y: bottom },
      ],
    };
  },
};

const eq3: PrismViewDef = {
  id: "prism.filter.eq3",
  name: "3-Band EQ / Filter",
  desc: "Prism's filter/EQ curve with low shelf, mid bell and high shelf bands.",
  roles: [
    { id: "lowFreq", label: "Low freq" },
    { id: "lowGain", label: "Low gain" },
    { id: "lowRes", label: "Low res", optional: true },
    { id: "midFreq", label: "Mid freq" },
    { id: "midGain", label: "Mid gain" },
    { id: "midRes", label: "Mid res", optional: true },
    { id: "highFreq", label: "High freq" },
    { id: "highGain", label: "High gain" },
    { id: "highRes", label: "High res", optional: true },
  ],
  draw: (v) => {
    const mid = CANVAS_H / 2, scale = (CANVAS_H / 2 - 4) / 18;
    const band = (prefix: string, fDefault: number) => ({
      f: v0(v, `${prefix}Freq`, fDefault), // 0..1 across log 20Hz..20kHz
      g: (v0(v, `${prefix}Gain`) - 0.5) * 36, // ±18 dB
      q: 0.6 + v0(v, `${prefix}Res`) * 5,
    });
    const lo = band("low", 0.2), md = band("mid", 0.5), hi = band("high", 0.8);
    const db = (x: number) => {
      const shelf = (b: typeof lo, dir: number) => b.g / (1 + Math.exp(dir * (x - b.f) * 10 * b.q));
      const bell = md.g * Math.exp(-Math.pow((x - md.f) * md.q * 4, 2));
      return shelf(lo, 1) + bell + shelf(hi, -1);
    };
    let line = "";
    const N = 80;
    for (let i = 0; i <= N; i++) {
      const x = i / N;
      line += `${i === 0 ? "M" : " L"}${2 + x * (CANVAS_W - 4)},${mid - db(x) * scale}`;
    }
    const at = (b: typeof lo) => ({ x: 2 + b.f * (CANVAS_W - 4), y: mid - db(b.f) * scale });
    return {
      stroke: line,
      fill: `${line} L${CANVAS_W - 2},${mid} L2,${mid} Z`,
      points: [at(lo), at(md), at(hi)],
    };
  },
};

export const PRISM_VIEWS: PrismViewDef[] = [adsr, eq3];
export const getPrismView = (id: string) => PRISM_VIEWS.find((p) => p.id === id);
