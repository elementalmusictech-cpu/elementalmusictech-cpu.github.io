// Prism profile builder — data model, geometry, binding, import/export.
// Visual canvas coordinates use a 100 x 50 space (y grows downward).

export const CANVAS_W = 100;
export const CANVAS_H = 50;
export const MAX_GROUPS = 16;

// ─── Profile ────────────────────────────────────────────────────

export type ParamType = "#" | "%" | "BI%" | "#X" | "0|1" | "BLNK";
export const PARAM_TYPES: ParamType[] = ["#", "%", "BI%", "#X", "0|1", "BLNK"];

export interface Param {
  name: string;
  cc: number;
  channel: number | null; // null = inherit from group
  type: ParamType;
  init: number;
  min: number; // for #X: offset
  max: number; // for #X: offset + options - 1
}

export interface Group {
  id: string; // editor-only
  name: string;
  channel: number | null; // null = inherit from profile
  color: string;
  params: Param[];
  visual: Visual | null;
}

export interface Profile {
  name: string;
  channel: number;
  groups: Group[];
}

// ─── Visuals ────────────────────────────────────────────────────

export interface PrismViewVisual {
  kind: "prismView";
  viewId: string;
  bindings: Record<string, number | null>; // role -> param index in group
  options: { color?: string };
}

export type Motion = "x" | "y" | "xy" | "arc" | "fixed";
export const MOTION_ICONS: Record<Motion, string> = { x: "↔", y: "↕", xy: "✥", arc: "◠", fixed: "·" };
export const MOTION_NAMES: Record<Motion, string> = { x: "Left / right", y: "Up / down", xy: "Free (X + Y)", arc: "Knob", fixed: "Fixed" };

export interface Zone { x: number; y: number; w: number; h: number }
export type TV = { tx: number; ty: number }; // 0..1 on each axis

export interface Handle {
  id: string;
  label: string;
  zone: Zone; // area the point lives in, relative to its anchors
  motion: Motion;
  motions: Motion[]; // motions the user may switch between
  anchorX: string | null; // handle id whose current x is added to the zone
  anchorY: string | null; // handle id whose current y is added to the zone
  param: number | null; // X param, or the only param
  paramY: number | null; // Y param, used when motion is "xy"
  progress: boolean; // draw a filled value track (knobs, sliders)
  home?: TV; // resting spot when not linked
}

export type FillStyle = "none" | "solid" | "dots" | "rings" | "bars";
export type FillMode = "none" | "under" | "closed";

export interface Shape {
  points: string[]; // ordered handle ids the line goes through
  curve: "linear" | "smooth";
  fillMode: FillMode;
  fill: FillStyle;
  stroke: boolean;
}

export interface CustomVisual {
  kind: "custom";
  base: { id: string; amount: number };
  handles: Handle[];
  shape: Shape;
}

export type Visual = PrismViewVisual | CustomVisual;

// ─── Helpers ────────────────────────────────────────────────────

export const uid = () => Math.random().toString(36).slice(2, 10);
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export const GROUP_COLORS = ["#C8A24D", "#FF6D00", "#00E5FF", "#76FF03", "#D500F9", "#FF1744", "#2979FF", "#FFD600"];

export function newParam(index: number, usedCCs: number[]): Param {
  let cc = 1;
  while (usedCCs.includes(cc) && cc < 127) cc++;
  return { name: `Param ${index + 1}`, cc, channel: null, type: "%", init: 0, min: 0, max: 127 };
}

export function newGroup(index: number, usedCCs: number[] = []): Group {
  const params: Param[] = [];
  for (let i = 0; i < 4; i++) params.push(newParam(i, [...usedCCs, ...params.map((p) => p.cc)]));
  return { id: uid(), name: `Group ${index + 1}`, channel: null, color: GROUP_COLORS[index % GROUP_COLORS.length], params, visual: null };
}

export function newProfile(): Profile {
  return { name: "New Profile", channel: 1, groups: [newGroup(0)] };
}

export function allCCs(profile: Profile): number[] {
  return profile.groups.flatMap((g) => g.params.map((p) => p.cc));
}

/** Param value -> 0..1 */
export function norm(p: Param, value: number): number {
  return p.max === p.min ? 0 : clamp((value - p.min) / (p.max - p.min), 0, 1);
}

/** 0..1 -> param value (integer, snapped for binary) */
export function denorm(p: Param, t: number): number {
  if (p.type === "0|1") return t >= 0.5 ? p.max : p.min;
  return Math.round(p.min + clamp(t, 0, 1) * (p.max - p.min));
}

export function formatValue(p: Param, value: number): string {
  const t = norm(p, value);
  switch (p.type) {
    case "%": return `${Math.round(t * 100)}%`;
    case "BI%": { const v = Math.round(t * 200 - 100); return `${v > 0 ? "+" : ""}${v}%`; }
    case "0|1": return value >= p.max ? "On" : "Off";
    case "#X": return `Opt ${value - p.min + 1}/${p.max - p.min + 1}`;
    case "BLNK": return "—";
    default: return `${value}`;
  }
}

// ─── Geometry ───────────────────────────────────────────────────

export type Pt = { x: number; y: number };

const ARC_START = 135;
const ARC_SWEEP = 270;
const MIN_SIZE = 2;

export function arcOf(z: Zone) {
  return { cx: z.x + z.w / 2, cy: z.y + z.h / 2, r: Math.max(0.5, Math.min(z.w, z.h) / 2) };
}

/** Point position relative to its anchors. */
export function zonePoint(h: Handle, v: TV): Pt {
  const z = h.zone;
  switch (h.motion) {
    case "x": return { x: z.x + v.tx * z.w, y: z.y + z.h / 2 };
    case "y": return { x: z.x + z.w / 2, y: z.y + z.h - v.ty * z.h };
    case "xy": return { x: z.x + v.tx * z.w, y: z.y + z.h - v.ty * z.h };
    case "arc": {
      const { cx, cy, r } = arcOf(z);
      const a = ((ARC_START + ARC_SWEEP * v.tx) * Math.PI) / 180;
      return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
    }
    case "fixed": return { x: z.x + z.w / 2, y: z.y + z.h / 2 };
  }
}

/** Resolve absolute positions of all handles. */
export function resolvePositions(handles: Handle[], valueOf: (h: Handle) => TV): Record<string, Pt> {
  const byId = new Map(handles.map((h) => [h.id, h]));
  const out: Record<string, Pt> = {};
  const visiting = new Set<string>();

  const pos = (id: string): Pt => {
    if (out[id]) return out[id];
    const h = byId.get(id);
    if (!h || visiting.has(id)) return { x: 0, y: 0 }; // missing or cyclic anchor
    visiting.add(id);
    const o = { x: h.anchorX ? pos(h.anchorX).x : 0, y: h.anchorY ? pos(h.anchorY).y : 0 };
    const p = zonePoint(h, valueOf(h));
    visiting.delete(id);
    out[id] = { x: o.x + p.x, y: o.y + p.y };
    return out[id];
  };

  handles.forEach((h) => pos(h.id));
  return out;
}

export function handleOrigin(h: Handle, positions: Record<string, Pt>): Pt {
  return {
    x: h.anchorX && positions[h.anchorX] ? positions[h.anchorX].x : 0,
    y: h.anchorY && positions[h.anchorY] ? positions[h.anchorY].y : 0,
  };
}

/** Pointer position (absolute) -> 0..1 values inside the handle's zone. */
export function projectToZone(h: Handle, o: Pt, p: Pt): TV | null {
  const z = h.zone;
  const lx = p.x - o.x - z.x, ly = p.y - o.y - z.y;
  const tx = z.w > 0 ? clamp(lx / z.w, 0, 1) : 0;
  const ty = z.h > 0 ? clamp(1 - ly / z.h, 0, 1) : 0;
  switch (h.motion) {
    case "x": return { tx, ty: 0 };
    case "y": return { tx: 0, ty };
    case "xy": return { tx, ty };
    case "arc": {
      const { cx, cy } = arcOf(z);
      const ang = (Math.atan2(p.y - o.y - cy, p.x - o.x - cx) * 180) / Math.PI;
      let rel = (((ang - ARC_START) % 360) + 360) % 360;
      if (rel > ARC_SWEEP) rel = rel - ARC_SWEEP < 360 - rel ? ARC_SWEEP : 0;
      return { tx: rel / ARC_SWEEP, ty: 0 };
    }
    default: return null;
  }
}

/** SVG path for a handle's track, optionally only up to a value (for progress fills). */
export function trackD(h: Handle, o: Pt, upto = 1): string {
  const z = h.zone, X = o.x + z.x, Y = o.y + z.y;
  switch (h.motion) {
    case "x": return `M${X},${Y + z.h / 2} L${X + z.w * upto},${Y + z.h / 2}`;
    case "y": return `M${X + z.w / 2},${Y + z.h} L${X + z.w / 2},${Y + z.h - z.h * upto}`;
    case "xy": return `M${X},${Y} h${z.w} v${z.h} h${-z.w} Z`;
    case "arc": {
      if (upto <= 0.001) return "";
      const { cx, cy, r } = arcOf(z);
      const a0 = (ARC_START * Math.PI) / 180;
      const a1 = ((ARC_START + ARC_SWEEP * upto) * Math.PI) / 180;
      const large = ARC_SWEEP * upto > 180 ? 1 : 0;
      return `M${o.x + cx + r * Math.cos(a0)},${o.y + cy + r * Math.sin(a0)} A${r},${r} 0 ${large} 1 ${o.x + cx + r * Math.cos(a1)},${o.y + cy + r * Math.sin(a1)}`;
    }
    default: return "";
  }
}

/** Resize grabber position for Adjust mode. */
export function capPoint(h: Handle, o: Pt): Pt | null {
  const z = h.zone, X = o.x + z.x, Y = o.y + z.y;
  switch (h.motion) {
    case "x": return { x: X + z.w, y: Y + z.h / 2 };
    case "y": return { x: X + z.w / 2, y: Y };
    case "xy":
    case "arc": return { x: X + z.w, y: Y };
    default: return null;
  }
}

export function translateZone(z: Zone, dx: number, dy: number): Zone {
  return { ...z, x: z.x + dx, y: z.y + dy };
}

export function resizeZone(motion: Motion, z: Zone, dx: number, dy: number): Zone {
  const top = Math.min(z.y + z.h - MIN_SIZE, z.y + dy);
  switch (motion) {
    case "x": return { ...z, w: Math.max(MIN_SIZE, z.w + dx) };
    case "y": return { ...z, y: top, h: z.y + z.h - top };
    case "xy": return { ...z, w: Math.max(MIN_SIZE, z.w + dx), y: top, h: z.y + z.h - top };
    case "arc": {
      const s = Math.max(4, z.w + Math.max(dx, -dy) * 2);
      const cx = z.x + z.w / 2, cy = z.y + z.h / 2;
      return { x: cx - s / 2, y: cy - s / 2, w: s, h: s };
    }
    default: return z;
  }
}

/** Switch a handle's motion, growing its zone where the new motion needs room. */
export function withMotion(h: Handle, m: Motion): Handle {
  let z = { ...h.zone };
  if (m === "arc") {
    const s = clamp(Math.max(z.w, z.h), 12, 30);
    const cx = z.x + z.w / 2, cy = z.y + z.h / 2;
    z = { x: cx - s / 2, y: cy - s / 2, w: s, h: s };
  } else {
    if ((m === "x" || m === "xy") && z.w < MIN_SIZE) { z.x -= 10; z.w = 20; }
    if ((m === "y" || m === "xy") && z.h < MIN_SIZE) { z.y -= 10; z.h = 20; }
  }
  return { ...h, motion: m, zone: z, paramY: m === "xy" ? h.paramY : null };
}

/** Shape outline through points. */
export function shapeD(pts: Pt[], curve: "linear" | "smooth", fillMode: FillMode): string {
  if (pts.length < 2) return "";
  let d = `M${pts[0].x},${pts[0].y}`;
  if (curve === "linear" || pts.length < 3) {
    for (let i = 1; i < pts.length; i++) d += ` L${pts[i].x},${pts[i].y}`;
  } else {
    // Catmull-Rom -> cubic bezier
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
      const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
      const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
      d += ` C${c1.x},${c1.y} ${c2.x},${c2.y} ${p2.x},${p2.y}`;
    }
  }
  if (fillMode === "under") d += ` L${pts[pts.length - 1].x},${CANVAS_H} L${pts[0].x},${CANVAS_H} Z`;
  else if (fillMode === "closed") d += " Z";
  return d;
}

// ─── Param binding ──────────────────────────────────────────────

/**
 * Link params to movable handles. Handles that existed before (same id) keep their
 * name, motion and links; new handles take the lowest unused params in order.
 */
export function bindParams(handles: Handle[], paramCount: number, prev?: Handle[]): Handle[] {
  const old = new Map((prev ?? []).map((h) => [h.id, h]));
  const kept = handles.map((h) => {
    const o = old.get(h.id);
    if (!o || h.motion === "fixed" || o.motion === "fixed") return h;
    const base = o.motion !== h.motion && h.motions.includes(o.motion) ? withMotion(h, o.motion) : h;
    return { ...base, label: o.label, param: o.param, paramY: base.motion === "xy" ? o.paramY : null };
  });

  const used = new Set<number>();
  kept.forEach((h) => {
    if (h.param != null) used.add(h.param);
    if (h.paramY != null) used.add(h.paramY);
  });
  const take = () => {
    for (let i = 0; i < paramCount; i++) if (!used.has(i)) { used.add(i); return i; }
    return null;
  };

  return kept.map((h) => {
    if (h.motion === "fixed" || old.has(h.id)) return h;
    const param = take();
    const paramY = h.motion === "xy" ? take() : null;
    return { ...h, param, paramY };
  });
}

// ─── Import / export ────────────────────────────────────────────

export const FILE_FORMAT = "prism-profile";
export const FILE_VERSION = 1;

export function exportProfile(profile: Profile) {
  return {
    format: FILE_FORMAT,
    version: FILE_VERSION,
    name: profile.name,
    channel: profile.channel,
    groups: profile.groups.map((g) => ({ name: g.name, channel: g.channel, color: g.color, params: g.params, visual: g.visual })),
  };
}

/** Drop custom visuals saved in an older editor format. */
function safeVisual(v: Visual | null | undefined): Visual | null {
  if (!v) return null;
  if (v.kind === "custom" && (!v.base || !Array.isArray(v.handles) || v.handles.some((h) => !h.zone))) return null;
  return v;
}

export function importProfile(data: unknown): Profile {
  const d = data as { format?: string; version?: number; name?: string; channel?: number; groups?: Omit<Group, "id">[] };
  if (!d || d.format !== FILE_FORMAT) throw new Error("Not a Prism profile file.");
  if (typeof d.version !== "number" || d.version > FILE_VERSION) throw new Error("This profile was made with a newer builder.");
  if (!Array.isArray(d.groups)) throw new Error("Profile has no groups.");
  return {
    name: String(d.name ?? "Imported Profile"),
    channel: Number(d.channel ?? 1),
    groups: d.groups.slice(0, MAX_GROUPS).map((g) => ({ ...g, id: uid(), params: g.params ?? [], visual: safeVisual(g.visual) })),
  };
}
