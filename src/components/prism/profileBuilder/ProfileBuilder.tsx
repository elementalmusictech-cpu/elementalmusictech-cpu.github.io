"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import {
  MAX_GROUPS, PARAM_TYPES, allCCs, clamp, clone, exportProfile, formatValue, importProfile, newGroup, newParam, newProfile, norm, uid,
  type Group, type Param, type ParamType, type Profile, type Visual,
} from "./model";
import VisualEditor, { describeVisual } from "./VisualEditor";

const DRAFT_KEY = "prism-profile-builder:draft";
const CLIP_KEY = "prism-profile-builder:clipboard";

const inputCls =
  "w-full bg-[var(--bg-tertiary)] border border-[var(--border)] rounded-md px-2 py-1.5 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-accent)]";
const labelCls = "block font-mono text-[10px] tracking-widest uppercase text-[var(--text-tertiary)] mb-1";
const btnCls =
  "px-3 py-1.5 rounded-md border border-[var(--border)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-hover)] transition-colors disabled:opacity-40 disabled:pointer-events-none";
const panelCls = "rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4";

function store(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}
function load<T>(key: string): T | null {
  try { const s = localStorage.getItem(key); return s ? (JSON.parse(s) as T) : null; } catch { return null; }
}

/** Keep visual links pointing at the right params after one is removed. */
function remapVisualAfterRemove(v: Visual | null, removed: number): Visual | null {
  if (!v) return v;
  const fix = (i: number | null) => (i == null || i === removed ? null : i > removed ? i - 1 : i);
  if (v.kind === "prismView") {
    return { ...v, bindings: Object.fromEntries(Object.entries(v.bindings).map(([k, i]) => [k, fix(i)])) };
  }
  return { ...v, handles: v.handles.map((h) => ({ ...h, param: fix(h.param), paramY: fix(h.paramY) })) };
}

export default function ProfileBuilder() {
  const [profile, setProfile] = useState<Profile>(() => newProfile());
  const [selectedId, setSelectedId] = useState<string>(() => profile.groups[0].id);
  const [values, setValues] = useState<Record<string, number[]>>({});
  const [clipboard, setClipboard] = useState<Group | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Restore draft + clipboard once on mount.
  useEffect(() => {
    const draft = load<unknown>(DRAFT_KEY);
    if (draft) {
      try {
        const p = importProfile(draft);
        if (p.groups.length) {
          setProfile(p);
          setSelectedId(p.groups[0].id);
        }
      } catch { /* ignore broken draft */ }
    }
    setClipboard(load<Group>(CLIP_KEY));
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (loaded) store(DRAFT_KEY, exportProfile(profile));
  }, [profile, loaded]);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 2800);
    return () => clearTimeout(t);
  }, [message]);

  const group = profile.groups.find((g) => g.id === selectedId) ?? profile.groups[0];
  const groupValues = group ? group.params.map((p, i) => values[group.id]?.[i] ?? p.init) : [];

  const setGroups = (fn: (groups: Group[]) => Group[]) => setProfile((p) => ({ ...p, groups: fn(p.groups) }));
  const updateGroup = (patch: Partial<Group>) => setGroups((gs) => gs.map((g) => (g.id === group.id ? { ...g, ...patch } : g)));
  const updateParam = (i: number, patch: Partial<Param>) => updateGroup({ params: group.params.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const setValue = (i: number, v: number) =>
    setValues((vals) => {
      const arr = [...(vals[group.id] ?? group.params.map((p) => p.init))];
      arr[i] = v;
      return { ...vals, [group.id]: arr };
    });

  // ─── Group actions ───
  const insertGroup = (g: Group) => {
    if (profile.groups.length >= MAX_GROUPS) return setMessage(`A profile holds up to ${MAX_GROUPS} groups.`);
    const idx = profile.groups.findIndex((x) => x.id === group.id);
    setGroups((gs) => [...gs.slice(0, idx + 1), g, ...gs.slice(idx + 1)]);
    setSelectedId(g.id);
  };

  const withFreshCCs = (g: Group): Group => {
    const used = allCCs(profile);
    const params = g.params.map((p) => {
      let cc = p.cc;
      while (used.includes(cc) && cc < 127) cc++;
      used.push(cc);
      return { ...p, cc };
    });
    return { ...clone(g), id: uid(), params };
  };

  const copyGroup = () => {
    const c = clone(group);
    setClipboard(c);
    store(CLIP_KEY, c);
    setMessage(`Copied “${group.name}” with its visual.`);
  };

  const pasteGroup = () => {
    if (!clipboard) return;
    insertGroup(withFreshCCs(clipboard));
    setMessage(`Pasted “${clipboard.name}”. CCs moved to free numbers.`);
  };

  const deleteGroup = () => {
    if (profile.groups.length <= 1) return setMessage("A profile needs at least one group.");
    const idx = profile.groups.findIndex((g) => g.id === group.id);
    const next = profile.groups[idx + 1] ?? profile.groups[idx - 1];
    setGroups((gs) => gs.filter((g) => g.id !== group.id));
    setSelectedId(next.id);
  };

  // ─── File actions ───
  const download = () => {
    const blob = new Blob([JSON.stringify(exportProfile(profile), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${profile.name.trim().replace(/[^\w-]+/g, "_") || "profile"}.prismprofile.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const p = importProfile(JSON.parse(await file.text()));
      if (!p.groups.length) throw new Error("Profile has no groups.");
      setProfile(p);
      setSelectedId(p.groups[0].id);
      setValues({});
      setMessage(`Loaded “${p.name}”.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not read that file.");
    }
    if (fileRef.current) fileRef.current.value = "";
  };

  const startNew = () => {
    if (!window.confirm("Start a new profile? Your current draft will be replaced (export it first to keep it).")) return;
    const p = newProfile();
    setProfile(p);
    setSelectedId(p.groups[0].id);
    setValues({});
  };

  if (!group) return null;

  return (
    <div className="space-y-4">
      {/* Profile bar */}
      <div className={cn(panelCls, "flex flex-wrap items-end gap-3")}>
        <label className="flex-1 min-w-[180px]">
          <span className={labelCls}>Profile name</span>
          <input className={inputCls} value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
        </label>
        <label className="w-24">
          <span className={labelCls}>Channel</span>
          <input type="number" min={1} max={16} className={inputCls} value={profile.channel} onChange={(e) => setProfile({ ...profile, channel: clamp(Number(e.target.value) || 1, 1, 16) })} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className={btnCls} onClick={startNew}>New</button>
          <button className={btnCls} onClick={() => fileRef.current?.click()}>Import</button>
          <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => onImport(e.target.files?.[0])} />
          <button
            className="px-4 py-1.5 rounded-md bg-[var(--cta)] text-[var(--bg-primary)] text-xs font-semibold hover:bg-[var(--cta-hover)] transition-colors"
            onClick={download}
          >
            Export profile
          </button>
        </div>
      </div>

      {message && (
        <div className="rounded-lg border border-[var(--border-accent)] bg-[var(--accent-dim)] px-3 py-2 text-xs text-[var(--accent-ink)]">{message}</div>
      )}

      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,0.9fr)_minmax(0,1.3fr)]">
        {/* Groups */}
        <section className={panelCls}>
          <div className="flex items-center justify-between mb-3">
            <span className={labelCls}>Groups {profile.groups.length}/{MAX_GROUPS}</span>
          </div>
          <div className="space-y-1 mb-3">
            {profile.groups.map((g, i) => (
              <button
                key={g.id}
                onClick={() => setSelectedId(g.id)}
                className={cn(
                  "w-full text-left rounded-lg px-2.5 py-2 flex items-center gap-2.5 transition-colors",
                  g.id === group.id ? "bg-[var(--bg-tertiary)] ring-1 ring-[var(--border-accent)]" : "hover:bg-[var(--bg-secondary)]",
                )}
              >
                <span className="w-5 text-[10px] font-mono text-[var(--text-tertiary)]">{i + 1}</span>
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: g.color }} />
                <span className="min-w-0">
                  <span className="block text-sm truncate">{g.name}</span>
                  <span className="block text-[10px] text-[var(--text-tertiary)] truncate">{g.params.length} params · {describeVisual(g.visual)}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button className={btnCls} disabled={profile.groups.length >= MAX_GROUPS} onClick={() => insertGroup(newGroup(profile.groups.length, allCCs(profile)))}>+ Group</button>
            <button className={btnCls} disabled={profile.groups.length >= MAX_GROUPS} onClick={() => insertGroup({ ...withFreshCCs(group), name: `${group.name} copy` })}>Duplicate</button>
            <button className={btnCls} onClick={copyGroup}>Copy</button>
            <button className={btnCls} disabled={!clipboard || profile.groups.length >= MAX_GROUPS} onClick={pasteGroup}>Paste</button>
            <button className={cn(btnCls, "col-span-2")} onClick={deleteGroup}>Delete group</button>
          </div>
          {clipboard && <p className="mt-2 text-[10px] text-[var(--text-tertiary)]">Clipboard: {clipboard.name}. Stays available after New or Import.</p>}

          <div className="mt-5 pt-4 border-t border-[var(--border)] space-y-3">
            <label className="block">
              <span className={labelCls}>Group name</span>
              <input className={inputCls} value={group.name} onChange={(e) => updateGroup({ name: e.target.value })} />
            </label>
            <div className="grid grid-cols-[1fr_auto] gap-2 items-end">
              <ChannelField value={group.channel} onChange={(c) => updateGroup({ channel: c })} inheritLabel="Profile" />
              <label>
                <span className={labelCls}>Color</span>
                <input type="color" value={group.color} onChange={(e) => updateGroup({ color: e.target.value })} className="h-[34px] w-12 bg-transparent cursor-pointer" />
              </label>
            </div>
          </div>
        </section>

        {/* Params */}
        <section className={panelCls}>
          <div className="flex items-center justify-between mb-3">
            <span className={labelCls}>Params · {group.name}</span>
            <button className={btnCls} onClick={() => updateGroup({ params: [...group.params, newParam(group.params.length, allCCs(profile))] })}>+ Param</button>
          </div>
          <div className="space-y-2">
            {group.params.length === 0 && <p className="text-xs text-[var(--text-tertiary)]">No params yet.</p>}
            {group.params.map((p, i) => (
              <ParamRow
                key={i}
                index={i}
                param={p}
                value={groupValues[i]}
                color={group.color}
                onChange={(patch) => updateParam(i, patch)}
                onValue={(v) => setValue(i, v)}
                onDelete={() => {
                  updateGroup({ params: group.params.filter((_, j) => j !== i), visual: remapVisualAfterRemove(group.visual, i) });
                  setValues((vals) => ({ ...vals, [group.id]: (vals[group.id] ?? []).filter((_, j) => j !== i) }));
                }}
              />
            ))}
          </div>
        </section>

        {/* Visual */}
        <section className={cn(panelCls, "lg:col-span-2 xl:col-span-1")}>
          <div className="mb-3">
            <span className={labelCls}>Group visual</span>
            <p className="text-xs text-[var(--text-tertiary)]">Saved with the group, so copy/paste carries it into other profiles.</p>
          </div>
          <VisualEditor group={group} values={groupValues} onValue={setValue} onVisual={(v) => updateGroup({ visual: v })} />
        </section>
      </div>
    </div>
  );
}

function ChannelField({ value, onChange, inheritLabel }: { value: number | null; onChange: (v: number | null) => void; inheritLabel: string }) {
  return (
    <label className="block">
      <span className={labelCls}>Channel</span>
      <select className={inputCls} value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}>
        <option value="">{inheritLabel}</option>
        {Array.from({ length: 16 }, (_, i) => (
          <option key={i + 1} value={i + 1}>Ch {i + 1}</option>
        ))}
      </select>
    </label>
  );
}

function ParamRow({
  index, param, value, color, onChange, onValue, onDelete,
}: {
  index: number;
  param: Param;
  value: number;
  color: string;
  onChange: (patch: Partial<Param>) => void;
  onValue: (v: number) => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const blank = param.type === "BLNK";
  const options = param.max - param.min + 1;

  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] p-2">
      <div className="grid grid-cols-[18px_minmax(0,1fr)_64px_68px_auto] gap-1.5 items-center">
        <span className="text-[10px] font-mono text-[var(--text-tertiary)]">{index + 1}</span>
        <input className={inputCls} value={param.name} onChange={(e) => onChange({ name: e.target.value })} aria-label="Param name" />
        <input type="number" min={0} max={127} className={inputCls} value={param.cc} onChange={(e) => onChange({ cc: clamp(Number(e.target.value) || 0, 0, 127) })} aria-label="CC number" title="CC number" />
        <select
          className={inputCls}
          value={param.type}
          onChange={(e) => {
            const type = e.target.value as ParamType;
            const patch: Partial<Param> = { type };
            if (type === "0|1") Object.assign(patch, { min: 0, max: 127 });
            if (type === "#X") Object.assign(patch, { min: 0, max: 3, init: 0 });
            onChange(patch);
          }}
          aria-label="Type"
        >
          {PARAM_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <div className="flex gap-0.5">
          <button onClick={() => setOpen((o) => !o)} className={cn("px-1.5 py-1 text-xs rounded", open ? "text-[var(--accent)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)]")} aria-label="More settings">✎</button>
          <button onClick={onDelete} className="px-1.5 py-1 text-xs rounded text-[var(--text-tertiary)] hover:text-[#FF1744]" aria-label="Delete param">✕</button>
        </div>
      </div>

      {!blank && (
        <div className="flex items-center gap-2 mt-2 pl-[22px]">
          <input
            type="range"
            min={param.min}
            max={param.max}
            step={param.type === "0|1" ? param.max - param.min || 1 : 1}
            value={value}
            onChange={(e) => onValue(Number(e.target.value))}
            className="flex-1 h-1"
            style={{ accentColor: color }}
            aria-label={`${param.name} preview value`}
          />
          <span className="w-16 text-right text-[11px] font-mono text-[var(--text-secondary)]">{formatValue(param, value)}</span>
        </div>
      )}

      {open && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2 pt-2 border-t border-[var(--border)]">
          <ChannelField value={param.channel} onChange={(c) => onChange({ channel: c })} inheritLabel="Group" />
          <label>
            <span className={labelCls}>Init</span>
            <input type="number" className={inputCls} value={param.init} min={param.min} max={param.max} onChange={(e) => onChange({ init: clamp(Number(e.target.value) || 0, param.min, param.max) })} />
          </label>
          {param.type === "#X" ? (
            <>
              <label>
                <span className={labelCls}># Options</span>
                <input type="number" min={2} max={128} className={inputCls} value={options} onChange={(e) => onChange({ max: param.min + clamp(Number(e.target.value) || 2, 2, 128 - param.min) - 1 })} />
              </label>
              <label>
                <span className={labelCls}>Offset</span>
                <input type="number" min={0} max={126} className={inputCls} value={param.min} onChange={(e) => { const o = clamp(Number(e.target.value) || 0, 0, 127 - (options - 1)); onChange({ min: o, max: o + options - 1, init: o }); }} />
              </label>
            </>
          ) : (
            <>
              <label>
                <span className={labelCls}>Min</span>
                <input type="number" min={0} max={127} className={inputCls} value={param.min} onChange={(e) => onChange({ min: clamp(Number(e.target.value) || 0, 0, param.max) })} />
              </label>
              <label>
                <span className={labelCls}>Max</span>
                <input type="number" min={0} max={127} className={inputCls} value={param.max} onChange={(e) => onChange({ max: clamp(Number(e.target.value) || 0, param.min, 127) })} />
              </label>
            </>
          )}
          <p className="col-span-full text-[10px] text-[var(--text-tertiary)]">Preview position: {Math.round(norm(param, value) * 100)}% of range.</p>
        </div>
      )}
    </div>
  );
}
