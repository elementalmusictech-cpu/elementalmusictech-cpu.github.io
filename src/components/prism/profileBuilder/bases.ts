// Bases for custom visuals. Each base builds points (zone + motion) and a default look.
// To add a base: write one BaseDef and add it to BASES.

import { CANVAS_W, bindParams, clamp, type CustomVisual, type Handle, type Motion, type Shape, type Zone } from "./model";

export interface BaseDef {
  id: string;
  name: string;
  category: "Envelopes" | "Filters" | "Controls" | "Shapes";
  amount: { label: string; min: number; max: number; default: number; names?: string[] };
  build: (amount: number) => { handles: Handle[]; shape: Shape };
}

const ANY: Motion[] = ["x", "y", "xy", "arc"];
const TOP = 5;
const BOTTOM = 46;

function pt(id: string, label: string, zone: Zone, motion: Motion, extra: Partial<Handle> = {}): Handle {
  return { id, label, zone, motion, motions: [motion], anchorX: null, anchorY: null, param: null, paramY: null, progress: false, ...extra };
}

function fixed(id: string, x: number, y: number, extra: Partial<Handle> = {}): Handle {
  return pt(id, id, { x, y, w: 0, h: 0 }, "fixed", extra);
}

function look(points: string[], s: Partial<Shape> = {}): Shape {
  return { points, curve: "linear", fillMode: "none", fill: "none", stroke: true, ...s };
}

// ─── Envelopes ──────────────────────────────────────────────────

const envelope: BaseDef = {
  id: "envelope",
  name: "Envelope",
  category: "Envelopes",
  amount: { label: "Stages", min: 0, max: 3, default: 2, names: ["AR", "AD", "ADSR", "AHDSR"] },
  build: (v) => {
    const start = fixed("start", 3, BOTTOM);
    if (v <= 1) {
      const a = pt("a", "Attack", { x: 3, y: TOP, w: 30, h: 0 }, "x");
      const id = v === 0 ? "r" : "d";
      const second = pt(id, v === 0 ? "Release" : "Decay", { x: 4, y: BOTTOM, w: 45, h: 0 }, "x", { anchorX: "a" });
      return { handles: [start, a, second], shape: look(["start", "a", id], { fillMode: "under", fill: "solid" }) };
    }
    const hold = v === 3;
    const handles: Handle[] = [start, pt("a", "Attack", { x: 3, y: TOP, w: hold ? 20 : 25, h: 0 }, "x")];
    if (hold) handles.push(pt("h", "Hold", { x: 0, y: TOP, w: 14, h: 0 }, "x", { anchorX: "a" }));
    handles.push(
      pt("d", "Decay", { x: 0, y: 0, w: hold ? 18 : 24, h: 0 }, "x", { anchorX: hold ? "h" : "a", anchorY: "s" }),
      pt("s", "Sustain", { x: 62, y: TOP, w: 0, h: BOTTOM - TOP }, "y"),
      fixed("sEnd", 0, 0, { anchorX: "s", anchorY: "s" }),
      pt("r", "Release", { x: 4, y: BOTTOM, w: 30, h: 0 }, "x", { anchorX: "s" }),
    );
    const points = ["start", "a", ...(hold ? ["h"] : []), "d", "sEnd", "r"];
    return { handles, shape: look(points, { fillMode: "under", fill: "solid" }) };
  },
};

const multiStage: BaseDef = {
  id: "multiStage",
  name: "Multi-stage",
  category: "Envelopes",
  amount: { label: "Stages", min: 2, max: 8, default: 4 },
  build: (n) => {
    const span = 94 / n;
    const handles: Handle[] = [fixed("start", 3, BOTTOM)];
    for (let i = 0; i < n; i++) {
      handles.push(
        pt(`p${i}`, `Stage ${i + 1}`, { x: 1, y: TOP, w: span - 1, h: BOTTOM - TOP }, "xy", {
          motions: ["xy", "x"],
          anchorX: i === 0 ? "start" : `p${i - 1}`,
          home: { tx: 0.6, ty: i === n - 1 ? 0 : 1 - i / n },
        }),
      );
    }
    return { handles, shape: look(handles.map((h) => h.id), { fillMode: "under", fill: "solid" }) };
  },
};

// ─── Filters ────────────────────────────────────────────────────

const filter: BaseDef = {
  id: "filter",
  name: "Filter",
  category: "Filters",
  amount: { label: "Type", min: 0, max: 2, default: 0, names: ["Low-pass", "High-pass", "Band-pass"] },
  build: (t) => {
    const FLAT = 24, LOW = 48;
    const cut = pt("cut", "Cutoff", { x: 14, y: LOW, w: 70, h: 0 }, "x", { home: { tx: 0.5, ty: 0 } });
    const res = pt("res", "Resonance", { x: 0, y: 4, w: 0, h: FLAT - 4 }, "y", { anchorX: "cut", home: { tx: 0, ty: 0.4 } });
    const near = (id: string, dx: number, y: number) => fixed(id, dx, y, { anchorX: "cut" });
    const ends =
      t === 0 ? [fixed("p0", 2, FLAT), near("pre", -9, FLAT), near("post", 12, LOW + 1), fixed("end", 98, LOW + 1)]
      : t === 1 ? [fixed("p0", 2, LOW + 1), near("pre", -12, LOW + 1), near("post", 9, FLAT), fixed("end", 98, FLAT)]
      : [fixed("p0", 2, LOW + 1), near("pre", -14, LOW), near("post", 14, LOW), fixed("end", 98, LOW + 1)];
    return {
      handles: [cut, res, ...ends],
      shape: look(["p0", "pre", "res", "post", "end"], { curve: "smooth", fillMode: "under", fill: "dots" }),
    };
  },
};

// ─── Controls ───────────────────────────────────────────────────

const knobs: BaseDef = {
  id: "knobs",
  name: "Knobs",
  category: "Controls",
  amount: { label: "Knobs", min: 1, max: 8, default: 4 },
  build: (n) => {
    const step = CANVAS_W / n, s = Math.min(step * 0.7, 30);
    const handles = Array.from({ length: n }, (_, i) =>
      pt(`k${i}`, `Knob ${i + 1}`, { x: step * (i + 0.5) - s / 2, y: 25 - s / 2, w: s, h: s }, "arc", {
        motions: ANY,
        progress: true,
        home: { tx: 0.25 + ((i * 0.37) % 0.6), ty: 0.5 },
      }),
    );
    return { handles, shape: look([], { stroke: false }) };
  },
};

const sliders: BaseDef = {
  id: "sliders",
  name: "Sliders",
  category: "Controls",
  amount: { label: "Sliders", min: 1, max: 16, default: 6 },
  build: (n) => {
    const step = CANVAS_W / n;
    const handles = Array.from({ length: n }, (_, i) =>
      pt(`s${i}`, `Slider ${i + 1}`, { x: step * (i + 0.5), y: 5, w: 0, h: 40 }, "y", {
        motions: ANY,
        progress: true,
        home: { tx: 0.5, ty: 0.3 + ((i * 0.29) % 0.6) },
      }),
    );
    return { handles, shape: look([], { stroke: false }) };
  },
};

const xyPad: BaseDef = {
  id: "xyPad",
  name: "XY Pad",
  category: "Controls",
  amount: { label: "Points", min: 1, max: 4, default: 1 },
  build: (n) => {
    const homes = [{ tx: 0.35, ty: 0.65 }, { tx: 0.7, ty: 0.4 }, { tx: 0.5, ty: 0.2 }, { tx: 0.2, ty: 0.3 }];
    const handles = Array.from({ length: n }, (_, i) =>
      pt(`p${i}`, `Point ${i + 1}`, { x: 4, y: 4, w: 92, h: 42 }, "xy", { motions: ["xy", "x", "y"], progress: true, home: homes[i] }),
    );
    const ids = handles.map((h) => h.id);
    const shape = n >= 3 ? look(ids, { fillMode: "closed", fill: "solid" }) : look(n === 2 ? ids : []);
    return { handles, shape };
  },
};

// ─── Shapes ─────────────────────────────────────────────────────

const wave: BaseDef = {
  id: "wave",
  name: "Wave",
  category: "Shapes",
  amount: { label: "Points", min: 2, max: 8, default: 5 },
  build: (n) => {
    const step = 92 / (n - 1);
    const handles = Array.from({ length: n }, (_, i) =>
      pt(`w${i}`, `Point ${i + 1}`, { x: 4 + step * i, y: 4, w: 0, h: 42 }, "y", {
        motions: ["y", "xy", "x"],
        home: { tx: 0.5, ty: 0.5 + 0.3 * Math.sin(i * 1.3) },
      }),
    );
    return { handles, shape: look(handles.map((h) => h.id), { curve: "smooth", fillMode: "under", fill: "dots" }) };
  },
};

// ─── Registry ───────────────────────────────────────────────────

export const BASES: BaseDef[] = [envelope, multiStage, filter, knobs, sliders, xyPad, wave];
export const getBase = (id?: string) => BASES.find((b) => b.id === id);

/** Build a custom visual from a base. Pass prev (same base) to keep links, names and look. */
export function buildVisual(def: BaseDef, amount: number, paramCount: number, prev?: CustomVisual): CustomVisual {
  const a = clamp(Math.round(amount), def.amount.min, def.amount.max);
  const { handles, shape } = def.build(a);
  return {
    kind: "custom",
    base: { id: def.id, amount: a },
    handles: bindParams(handles, paramCount, prev?.handles),
    shape: prev
      ? { ...shape, curve: prev.shape.curve, fillMode: prev.shape.fillMode, fill: prev.shape.fill, stroke: prev.shape.stroke }
      : shape,
  };
}
