"use client";

import { useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import {
  CANVAS_H, CANVAS_W, MOTION_ICONS, MOTION_NAMES, capPoint, clamp, denorm, formatValue, handleOrigin, norm,
  projectToZone, resizeZone, resolvePositions, shapeD, trackD, translateZone, withMotion,
  type CustomVisual, type FillMode, type FillStyle, type Group, type Handle, type Pt, type TV, type Visual, type Zone,
} from "./model";
import { BASES, buildVisual, getBase, type BaseDef } from "./bases";
import { PRISM_VIEWS, getPrismView } from "./prismViews";

const inputCls =
  "w-full bg-[var(--bg-tertiary)] border border-[var(--border)] rounded-md px-2 py-1.5 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-accent)]";
const labelCls = "block font-mono text-[10px] tracking-widest uppercase text-[var(--text-tertiary)] mb-1";
const inlineLabelCls = "font-mono text-[10px] tracking-widest uppercase text-[var(--text-tertiary)]";
const btnCls =
  "px-3 py-1.5 rounded-md border border-[var(--border)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-hover)] transition-colors";
const btnOn = "border-[var(--border-accent)] text-[var(--accent)] bg-[var(--accent-dim)]";
const segOn = "bg-[var(--accent-dim)] text-[var(--accent)]";
const segOff = "text-[var(--text-tertiary)] hover:text-[var(--text-primary)]";

type Mode = "try" | "adjust";

interface Props {
  group: Group;
  values: number[];
  onValue: (paramIndex: number, value: number) => void;
  onVisual: (v: Visual | null) => void;
}

export default function VisualEditor({ group, values, onValue, onVisual }: Props) {
  const visual = group.visual;
  const kind = visual?.kind ?? "none";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button className={cn(btnCls, kind === "none" && btnOn)} onClick={() => onVisual(null)}>None</button>
        <button
          className={cn(btnCls, kind === "prismView" && btnOn)}
          onClick={() => kind !== "prismView" && onVisual({ kind: "prismView", viewId: PRISM_VIEWS[0].id, bindings: autoBind(PRISM_VIEWS[0].roles.map((r) => r.id), group), options: {} })}
        >
          Prism View
        </button>
        <button
          className={cn(btnCls, kind === "custom" && btnOn)}
          onClick={() => {
            if (kind === "custom") return;
            const v = buildVisual(BASES[0], BASES[0].amount.default, group.params.length);
            onVisual(v);
            seedValues(v, group, onValue);
          }}
        >
          Custom
        </button>
      </div>

      {kind === "none" && (
        <div className="border border-dashed border-[var(--border)] rounded-xl p-8 text-center text-sm text-[var(--text-tertiary)]">
          This group has no visual. Pick a Prism View or build a custom one.
        </div>
      )}

      {visual?.kind === "prismView" && <PrismViewEditor group={group} visual={visual} values={values} onVisual={onVisual} />}

      {visual?.kind === "custom" && (
        <CustomEditor key={group.id} group={group} visual={visual} values={values} onValue={onValue} onVisual={onVisual} />
      )}
    </div>
  );
}

/** Put linked params at each point's resting spot so a fresh base looks like its preview. */
function seedValues(v: CustomVisual, group: Group, onValue: (i: number, value: number) => void) {
  for (const h of v.handles) {
    const home = h.home ?? { tx: 0.5, ty: 0.5 };
    const set = (i: number | null, t: number) => {
      const p = i != null ? group.params[i] : undefined;
      if (p && i != null) onValue(i, denorm(p, t));
    };
    if (h.motion === "y") set(h.param, home.ty);
    else if (h.motion === "xy") { set(h.param, home.tx); set(h.paramY, home.ty); }
    else if (h.motion !== "fixed") set(h.param, home.tx);
  }
}

function autoBind(roles: string[], group: Group): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  roles.forEach((r, i) => (out[r] = i < group.params.length ? i : null));
  return out;
}

// ─── Shared canvas chrome ───────────────────────────────────────

function useSafeId() {
  return useId().replace(/[^a-zA-Z0-9_-]/g, "");
}

function FillDefs({ id, color }: { id: string; color: string }) {
  return (
    <defs>
      <linearGradient id={`${id}-solid`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={color} stopOpacity={0.45} />
        <stop offset="100%" stopColor={color} stopOpacity={0.05} />
      </linearGradient>
      <pattern id={`${id}-dots`} width="2" height="2" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r="0.35" fill={color} opacity={0.7} />
      </pattern>
      <pattern id={`${id}-rings`} width="5" height="5" patternUnits="userSpaceOnUse">
        <circle cx="2.5" cy="2.5" r="1.8" fill="none" stroke={color} strokeWidth="0.25" opacity={0.6} />
        <circle cx="2.5" cy="2.5" r="0.8" fill="none" stroke={color} strokeWidth="0.25" opacity={0.6} />
      </pattern>
      <pattern id={`${id}-bars`} width="1.6" height="50" patternUnits="userSpaceOnUse">
        <rect x="0" y="0" width="0.7" height="50" fill={color} opacity={0.45} />
      </pattern>
    </defs>
  );
}

function Grid() {
  const lines = [];
  for (let x = 10; x < CANVAS_W; x += 10) lines.push(<line key={`x${x}`} x1={x} y1={0} x2={x} y2={CANVAS_H} vectorEffect="non-scaling-stroke" />);
  for (let y = 10; y < CANVAS_H; y += 10) lines.push(<line key={`y${y}`} x1={0} y1={y} x2={CANVAS_W} y2={y} vectorEffect="non-scaling-stroke" />);
  return (
    <g stroke="rgba(255,255,255,0.05)" strokeWidth={1}>
      {lines}
    </g>
  );
}

const fillUrl = (id: string, style: FillStyle) => (style === "none" ? "none" : `url(#${id}-${style})`);

// ─── Prism View editor ──────────────────────────────────────────

function PrismViewEditor({ group, visual, values, onVisual }: { group: Group; visual: Extract<Visual, { kind: "prismView" }>; values: number[]; onVisual: (v: Visual) => void }) {
  const id = useSafeId();
  const def = getPrismView(visual.viewId) ?? PRISM_VIEWS[0];
  const color = visual.options.color ?? group.color;

  const roleValues: Record<string, number> = {};
  for (const r of def.roles) {
    const i = visual.bindings[r.id];
    const p = i != null ? group.params[i] : undefined;
    if (p && i != null) roleValues[r.id] = norm(p, values[i] ?? p.init);
  }
  const drawing = def.draw(roleValues);

  return (
    <div className="space-y-4">
      <div className="grid sm:grid-cols-2 gap-2">
        {PRISM_VIEWS.map((v) => (
          <button
            key={v.id}
            onClick={() => onVisual({ ...visual, viewId: v.id, bindings: autoBind(v.roles.map((r) => r.id), group) })}
            className={cn("text-left rounded-lg border p-3 transition-colors", v.id === def.id ? "border-[var(--border-accent)] bg-[var(--accent-dim)]" : "border-[var(--border)] hover:border-[var(--border-hover)]")}
          >
            <div className="text-sm font-semibold">{v.name}</div>
            <div className="text-xs text-[var(--text-tertiary)] mt-0.5">{v.desc}</div>
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] overflow-hidden">
        <svg viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`} className="w-full block" style={{ aspectRatio: `${CANVAS_W} / ${CANVAS_H}` }}>
          <FillDefs id={id} color={color} />
          <Grid />
          <path d={drawing.fill} fill={`url(#${id}-solid)`} />
          <path d={drawing.stroke} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          {drawing.points.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={1.4} fill="var(--bg-primary)" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        <div className="px-3 py-2 border-t border-[var(--border)] text-[11px] text-[var(--text-tertiary)]">
          Preview approximates the in-app view. Move the param sliders to see it respond.
        </div>
      </div>

      <div>
        <span className={labelCls}>Link roles to params</span>
        <div className="grid sm:grid-cols-2 gap-2">
          {def.roles.map((r) => (
            <label key={r.id} className="flex items-center gap-2">
              <span className="w-28 shrink-0 text-xs text-[var(--text-secondary)]">
                {r.label}
                {r.optional && <span className="text-[var(--text-tertiary)]"> (opt)</span>}
              </span>
              <ParamSelect group={group} value={visual.bindings[r.id] ?? null} onChange={(v) => onVisual({ ...visual, bindings: { ...visual.bindings, [r.id]: v } })} />
            </label>
          ))}
        </div>
      </div>

      <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
        <input type="checkbox" checked={!!visual.options.color} onChange={(e) => onVisual({ ...visual, options: { ...visual.options, color: e.target.checked ? group.color : undefined } })} />
        Override color
        {visual.options.color && (
          <input type="color" value={visual.options.color} onChange={(e) => onVisual({ ...visual, options: { ...visual.options, color: e.target.value } })} className="h-6 w-10 bg-transparent" />
        )}
      </label>
    </div>
  );
}

function ParamSelect({ group, value, onChange, placeholder = "— not linked —" }: { group: Group; value: number | null; onChange: (v: number | null) => void; placeholder?: string }) {
  return (
    <select className={inputCls} value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}>
      <option value="">{placeholder}</option>
      {group.params.map((p, i) => (
        <option key={i} value={i}>
          {i + 1}. {p.name} (CC {p.cc})
        </option>
      ))}
    </select>
  );
}

// ─── Custom visual drawing (shared by canvas + gallery) ─────────

function VisualArt({
  visual, color, fillId, positions, valueOf, showZones, activeId, solidPoints = false, pointR = 1.5,
}: {
  visual: CustomVisual;
  color: string;
  fillId: string;
  positions: Record<string, Pt>;
  valueOf: (h: Handle) => TV;
  showZones: boolean;
  activeId: string | null;
  solidPoints?: boolean;
  pointR?: number;
}) {
  const pts = visual.shape.points.map((pid) => positions[pid]).filter(Boolean);
  const d = shapeD(pts, visual.shape.curve, visual.shape.fillMode);

  return (
    <>
      {d && visual.shape.fillMode !== "none" && <path d={d} fill={fillUrl(fillId, visual.shape.fill)} stroke="none" />}
      {d && visual.shape.stroke && <path d={d} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}

      {visual.handles.map((h) => {
        if (h.motion === "fixed") return null;
        const o = handleOrigin(h, positions);
        const v = valueOf(h);
        const amount = h.motion === "y" ? v.ty : v.tx;
        const thick = h.motion === "arc" ? 4 : 2;
        return (
          <g key={`t-${h.id}`}>
            {(h.progress || showZones) && (
              <path d={trackD(h, o)} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth={h.motion === "xy" ? 1 : thick} strokeLinecap="round" strokeDasharray={showZones ? "3 3" : undefined} vectorEffect="non-scaling-stroke" />
            )}
            {h.progress && h.motion !== "xy" && (
              <path d={trackD(h, o, amount)} fill="none" stroke={color} strokeWidth={thick} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            )}
            {h.progress && h.motion === "xy" && positions[h.id] && (
              <path
                d={`M${o.x + h.zone.x},${positions[h.id].y} h${h.zone.w} M${positions[h.id].x},${o.y + h.zone.y} v${h.zone.h}`}
                fill="none"
                stroke={color}
                strokeOpacity={0.35}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </g>
        );
      })}

      {visual.handles.map((h) => {
        const p = positions[h.id];
        if (!p || h.motion === "fixed") return null;
        const linked = solidPoints || h.param != null || h.paramY != null;
        return (
          <circle
            key={`p-${h.id}`}
            cx={p.x}
            cy={p.y}
            r={activeId === h.id ? pointR * 1.25 : pointR}
            fill={linked ? color : "var(--bg-primary)"}
            stroke={color}
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
        );
      })}
    </>
  );
}

// ─── Custom visual editor ───────────────────────────────────────

interface CustomProps {
  group: Group;
  visual: CustomVisual;
  values: number[];
  onValue: (paramIndex: number, value: number) => void;
  onVisual: (v: Visual) => void;
}

type Drag = { id: string; kind: "value" | "move" | "resize"; start: Pt; zone: Zone };

function CustomEditor({ group, visual, values, onValue, onVisual }: CustomProps) {
  const id = useSafeId();
  const svgRef = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>("try");
  const [freeT, setFreeT] = useState<Record<string, TV>>({}); // positions of unlinked axes
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const color = group.color;
  const base = getBase(visual.base.id) ?? BASES[0];

  const pv = (i: number | null) => {
    const p = i != null ? group.params[i] : undefined;
    return p && i != null ? norm(p, values[i] ?? p.init) : null;
  };
  const valueOf = (h: Handle): TV => {
    const f = freeT[h.id] ?? h.home ?? { tx: 0.5, ty: 0.5 };
    if (h.motion === "y") return { tx: 0, ty: pv(h.param) ?? f.ty };
    if (h.motion === "xy") return { tx: pv(h.param) ?? f.tx, ty: pv(h.paramY) ?? f.ty };
    return { tx: pv(h.param) ?? f.tx, ty: 0 };
  };

  const positions = resolvePositions(visual.handles, valueOf);
  const movable = visual.handles.filter((h) => h.motion !== "fixed");

  const update = (patch: Partial<CustomVisual>) => onVisual({ ...visual, ...patch });
  const replaceHandle = (hid: string, next: Handle) => update({ handles: visual.handles.map((h) => (h.id === hid ? next : h)) });
  const patchHandle = (hid: string, patch: Partial<Handle>) =>
    update({ handles: visual.handles.map((h) => (h.id === hid ? { ...h, ...patch } : h)) });

  const rebuild = (def: BaseDef, amount: number) => {
    const sameBase = def.id === visual.base.id;
    const next = buildVisual(def, amount, group.params.length, sameBase ? visual : undefined);
    onVisual(next);
    if (!sameBase) {
      setFreeT({});
      seedValues(next, group, onValue);
    }
  };

  const toSvg = (e: React.PointerEvent): Pt => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const m = svg.getScreenCTM();
    const p = m ? pt.matrixTransform(m.inverse()) : pt;
    return { x: p.x, y: p.y };
  };

  /** Send a dragged value to linked params; unlinked axes stay local to the preview. */
  const apply = (h: Handle, tv: TV) => {
    const setOne = (i: number | null, t: number) => {
      const p = i != null ? group.params[i] : undefined;
      if (p && i != null) { onValue(i, denorm(p, t)); return true; }
      return false;
    };
    const free = { ...(freeT[h.id] ?? h.home ?? { tx: 0.5, ty: 0.5 }) };
    if (h.motion === "y") {
      if (!setOne(h.param, tv.ty)) free.ty = tv.ty;
    } else if (h.motion === "xy") {
      if (!setOne(h.param, tv.tx)) free.tx = tv.tx;
      if (!setOne(h.paramY, tv.ty)) free.ty = tv.ty;
    } else if (!setOne(h.param, tv.tx)) free.tx = tv.tx;
    setFreeT((f) => ({ ...f, [h.id]: free }));
  };

  const onDown = (e: React.PointerEvent, h: Handle, kind: Drag["kind"]) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setDrag({ id: h.id, kind, start: toSvg(e), zone: h.zone });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const h = visual.handles.find((x) => x.id === drag.id);
    if (!h) return;
    const p = toSvg(e);
    const snap = (v: number) => Math.round(v * 2) / 2;
    const dx = snap(p.x - drag.start.x), dy = snap(p.y - drag.start.y);
    if (drag.kind === "move") patchHandle(h.id, { zone: translateZone(drag.zone, dx, dy) });
    else if (drag.kind === "resize") patchHandle(h.id, { zone: resizeZone(h.motion, drag.zone, dx, dy) });
    else {
      const tv = projectToZone(h, handleOrigin(h, positions), p);
      if (tv) apply(h, tv);
    }
  };

  const onUp = () => setDrag(null);

  const labelFor = (h: Handle) => {
    const part = (i: number | null) => {
      const p = i != null ? group.params[i] : undefined;
      return p && i != null ? `${p.name} ${formatValue(p, values[i] ?? p.init)}` : null;
    };
    const parts = [part(h.param), h.motion === "xy" ? part(h.paramY) : null].filter(Boolean);
    return parts.length ? parts.join(" · ") : h.label;
  };

  const activeLabel = drag?.id ?? hover;

  return (
    <div className="space-y-4">
      <BaseGallery color={color} current={base.id} onPick={(def) => def.id !== base.id && rebuild(def, def.amount.default)} />

      <div className="flex flex-wrap items-center gap-3">
        <AmountControl def={base} value={visual.base.amount} onChange={(a) => rebuild(base, a)} />
        <div className="ml-auto flex gap-1 rounded-lg border border-[var(--border)] p-0.5">
          {(["try", "adjust"] as Mode[]).map((m) => (
            <button key={m} onClick={() => setMode(m)} className={cn("px-3 py-1 rounded-md text-xs capitalize", mode === m ? segOn : segOff)}>
              {m}
            </button>
          ))}
        </div>
      </div>

      {/* Canvas */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] overflow-hidden">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
          className="w-full block touch-none select-none"
          style={{ aspectRatio: `${CANVAS_W} / ${CANVAS_H}` }}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <FillDefs id={id} color={color} />
          <Grid />
          <VisualArt visual={visual} color={color} fillId={id} positions={positions} valueOf={valueOf} showZones={mode === "adjust"} activeId={drag?.id ?? null} />

          {movable.map((h) => {
            const p = positions[h.id];
            if (!p) return null;
            const cap = mode === "adjust" ? capPoint(h, handleOrigin(h, positions)) : null;
            return (
              <g key={`hit-${h.id}`}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={3.2}
                  fill="transparent"
                  className={mode === "adjust" ? "cursor-move" : "cursor-grab"}
                  onPointerDown={(e) => onDown(e, h, mode === "adjust" ? "move" : "value")}
                  onPointerEnter={() => setHover(h.id)}
                  onPointerLeave={() => setHover((x) => (x === h.id ? null : x))}
                />
                {cap && (
                  <g className="cursor-nwse-resize" onPointerDown={(e) => onDown(e, h, "resize")}>
                    <circle cx={cap.x} cy={cap.y} r={2.6} fill="transparent" />
                    <rect x={cap.x - 0.9} y={cap.y - 0.9} width={1.8} height={1.8} fill="var(--bg-primary)" stroke="var(--accent-ink)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />
                  </g>
                )}
              </g>
            );
          })}

          {activeLabel && positions[activeLabel] && (() => {
            const h = visual.handles.find((x) => x.id === activeLabel);
            if (!h) return null;
            const p = positions[activeLabel];
            const right = p.x < CANVAS_W * 0.7;
            return (
              <text
                x={clamp(p.x + (right ? 3 : -3), 1, CANVAS_W - 1)}
                y={clamp(p.y - 2.5, 3, CANVAS_H - 1)}
                textAnchor={right ? "start" : "end"}
                fontSize={2.6}
                fill="var(--text-primary)"
                style={{ paintOrder: "stroke", stroke: "var(--bg-secondary)", strokeWidth: 0.8 }}
                pointerEvents="none"
              >
                {labelFor(h)}
              </text>
            );
          })()}
        </svg>
        <div className="px-3 py-2 border-t border-[var(--border)] text-[11px] text-[var(--text-tertiary)]">
          {mode === "try"
            ? "Try: drag points to move their linked params. Filled points are linked."
            : "Adjust: drag a point to move its area, drag the small square to resize it. Changing base or amount resets these."}
        </div>
      </div>

      <LookSettings visual={visual} update={update} />

      <PointList group={group} handles={movable} color={color} onChange={replaceHandle} />
    </div>
  );
}

// ─── Base gallery + amount ──────────────────────────────────────

function BaseGallery({ color, current, onPick }: { color: string; current: string; onPick: (def: BaseDef) => void }) {
  return (
    <div>
      <span className={labelCls}>Base</span>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {BASES.map((b) => (
          <button
            key={b.id}
            onClick={() => onPick(b)}
            className={cn("text-left rounded-lg border p-1.5 transition-colors", b.id === current ? "border-[var(--border-accent)] bg-[var(--accent-dim)]" : "border-[var(--border)] hover:border-[var(--border-hover)]")}
          >
            <MiniPreview def={b} color={color} />
            <div className="px-1 pt-1.5 text-xs font-semibold">{b.name}</div>
            <div className="px-1 pb-0.5 text-[10px] text-[var(--text-tertiary)]">{b.category}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

function MiniPreview({ def, color }: { def: BaseDef; color: string }) {
  const id = useSafeId();
  const v = buildVisual(def, def.amount.default, 0);
  const valueOf = (h: Handle): TV => h.home ?? { tx: 0.55, ty: 0.6 };
  const positions = resolvePositions(v.handles, valueOf);
  return (
    <svg viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`} className="w-full block rounded-md bg-[var(--bg-secondary)]" style={{ aspectRatio: `${CANVAS_W} / ${CANVAS_H}` }}>
      <FillDefs id={id} color={color} />
      <VisualArt visual={v} color={color} fillId={id} positions={positions} valueOf={valueOf} showZones={false} activeId={null} solidPoints pointR={1.8} />
    </svg>
  );
}

function AmountControl({ def, value, onChange }: { def: BaseDef; value: number; onChange: (v: number) => void }) {
  const a = def.amount;
  if (a.names) {
    return (
      <div className="flex items-center gap-2">
        <span className={inlineLabelCls}>{a.label}</span>
        <div className="flex gap-1 rounded-lg border border-[var(--border)] p-0.5">
          {a.names.map((n, i) => (
            <button key={n} onClick={() => i !== value && onChange(i)} className={cn("px-2.5 py-1 rounded-md text-xs", i === value ? segOn : segOff)}>
              {n}
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <span className={inlineLabelCls}>{a.label}</span>
      <div className="flex items-center rounded-lg border border-[var(--border)]">
        <button disabled={value <= a.min} onClick={() => onChange(value - 1)} className="w-8 h-8 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30" aria-label="Fewer">−</button>
        <span className="w-8 text-center text-sm font-mono">{value}</span>
        <button disabled={value >= a.max} onClick={() => onChange(value + 1)} className="w-8 h-8 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30" aria-label="More">+</button>
      </div>
    </div>
  );
}

// ─── Look + points ──────────────────────────────────────────────

function LookSettings({ visual, update }: { visual: CustomVisual; update: (p: Partial<CustomVisual>) => void }) {
  const s = visual.shape;
  const setShape = (patch: Partial<CustomVisual["shape"]>) => update({ shape: { ...s, ...patch } });

  return (
    <div className="rounded-xl border border-[var(--border)] p-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
      <label>
        <span className={labelCls}>Curve</span>
        <select className={inputCls} value={s.curve} onChange={(e) => setShape({ curve: e.target.value as "linear" | "smooth" })}>
          <option value="linear">Straight</option>
          <option value="smooth">Smooth</option>
        </select>
      </label>
      <label>
        <span className={labelCls}>Fill area</span>
        <select className={inputCls} value={s.fillMode} onChange={(e) => setShape({ fillMode: e.target.value as FillMode })}>
          <option value="none">None</option>
          <option value="under">Under line</option>
          <option value="closed">Closed shape</option>
        </select>
      </label>
      <label>
        <span className={labelCls}>Fill style</span>
        <select className={inputCls} value={s.fill} onChange={(e) => setShape({ fill: e.target.value as FillStyle })}>
          <option value="none">None</option>
          <option value="solid">Glow</option>
          <option value="dots">Dots</option>
          <option value="rings">Rings</option>
          <option value="bars">Bars</option>
        </select>
      </label>
      <label className="flex items-end gap-2 pb-1.5 text-xs text-[var(--text-secondary)]">
        <input type="checkbox" checked={s.stroke} onChange={(e) => setShape({ stroke: e.target.checked })} />
        Draw line
      </label>
    </div>
  );
}

function PointList({ group, handles, color, onChange }: { group: Group; handles: Handle[]; color: string; onChange: (id: string, h: Handle) => void }) {
  if (!handles.length) return null;
  return (
    <div>
      <span className={labelCls}>Points</span>
      <div className="space-y-1.5">
        {handles.map((h) => {
          const linked = h.param != null || h.paramY != null;
          return (
            <div key={h.id} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[140px_auto_minmax(0,1fr)] gap-2 items-center rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] p-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: linked ? color : "transparent", border: `1.5px solid ${color}` }} />
                <input className={inputCls} value={h.label} onChange={(e) => onChange(h.id, { ...h, label: e.target.value })} aria-label="Point name" />
              </div>
              <div className="flex gap-0.5">
                {h.motions.map((m) => (
                  <button
                    key={m}
                    title={MOTION_NAMES[m]}
                    aria-label={MOTION_NAMES[m]}
                    onClick={() => m !== h.motion && onChange(h.id, withMotion(h, m))}
                    className={cn("w-7 h-7 rounded-md text-sm", m === h.motion ? segOn : segOff, h.motions.length === 1 && "pointer-events-none")}
                  >
                    {MOTION_ICONS[m]}
                  </button>
                ))}
              </div>
              <div className={cn("col-span-2 sm:col-span-1 grid gap-2", h.motion === "xy" && "grid-cols-2")}>
                <div className="flex items-center gap-1.5">
                  {h.motion === "xy" && <span className={inlineLabelCls}>X</span>}
                  <ParamSelect group={group} value={h.param} onChange={(v) => onChange(h.id, { ...h, param: v })} />
                </div>
                {h.motion === "xy" && (
                  <div className="flex items-center gap-1.5">
                    <span className={inlineLabelCls}>Y</span>
                    <ParamSelect group={group} value={h.paramY} onChange={(v) => onChange(h.id, { ...h, paramY: v })} />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function describeVisual(v: Visual | null): string {
  if (!v) return "No visual";
  if (v.kind === "prismView") return getPrismView(v.viewId)?.name ?? "Prism View";
  const linked = v.handles.filter((h) => h.param != null || h.paramY != null).length;
  return `${getBase(v.base?.id)?.name ?? "Custom"} · ${linked} linked`;
}
