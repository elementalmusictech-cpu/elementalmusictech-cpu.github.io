'use strict';
// Flint Kit Converter. One page, three directions:
//   NI (.mxgrp) → Ableton Drum Rack, NI → Flint kit, Ableton (.adg) → Flint kit.
// Readers fill one kit model; writers turn it into files in the chosen output folder.
// Ported from NIKitConverter (MaschineParser, AbletonTemplate), FlintKitBuilder
// (kit-format.js) and the Prism handoff map (prism_handoff_map.py flint_params).

const $ = id => document.getElementById(id);
const AUDIO = /\.(wav|aif|aiff|aifc|ogg|flac|mp3|m4a|caf)$/i;
const STRUCTURAL = new Set(['group', 'groups', 'kit', 'kits']);
const DIRECTIONS = {
  'ni-ableton': { reader: 'ni', writer: 'ableton', ext: '.mxgrp' },
  'ni-flint': { reader: 'ni', writer: 'flint', ext: '.mxgrp' },
};
const FLINT_DEFAULTS = [1, 0, 0, 1, 0, 0, 20000, 0, 20, 0, 0.001, 0.2, 1, 0.05];
const FLINT_MIN = [0, -1, 0, 0, -24, 0, 20, 0, 20, 0, 0.001, 0.001, 0, 0.001];
const FLINT_MAX = [1, 1, 1, 1, 24, 5, 20000, 1, 20000, 1, 2, 2, 1, 5];

const state = {
  direction: 'ni-flint', sources: [], output: null, kits: [], index: null,
  running: false, cancelled: false,
};

// ---------------------------------------------------------------- small helpers

const norm = s => String(s || '').normalize('NFC').toLowerCase();
const basename = p => String(p || '').replaceAll('\\', '/').split('/').pop();
const stem = name => name.replace(/\.[^.]+$/, '');
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const num = (v, d) => { const n = Number(v); return v === null || v === undefined || v === '' || Number.isNaN(n) ? d : n; };
const safeName = name => String(name).normalize('NFC')
  .replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, '_').replace(/^\.+|[. ]+$/g, '').trim().slice(0, 100) || 'Untitled';
const xmlEscape = s => String(s).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const xmlUnescape = s => String(s).replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
const errText = e => (e && e.message) || String(e);
const sizeLabel = b => b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(1)} MB`;
const tick = () => new Promise(r => setTimeout(r));
function checkCancelled() { if (state.cancelled) throw new DOMException('Cancelled', 'AbortError'); }

// ---------------------------------------------------------------- saved settings

const dbReady = new Promise((resolve, reject) => {
  const req = indexedDB.open('flint-kit-converter', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('settings');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
async function dbDo(mode, fn) {
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('settings', mode);
    const req = fn(tx.objectStore('settings'));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
  });
}
async function saveSettings() {
  const settings = {
    direction: state.direction,
    sources: state.sources.map(s => ({ handle: s.handle, realPath: s.realPath })),
    output: state.output,
    packName: $('pack-name').value, organize: $('organize').checked, skipExisting: $('skip-existing').checked,
    testRun: $('test-run').checked, testCount: $('test-count').value,
  };
  try { await dbDo('readwrite', s => s.put(settings, 'settings')); } catch { /* settings are a convenience */ }
}
async function loadSettings() {
  let s;
  try { s = await dbDo('readonly', st => st.get('settings')); } catch { return; }
  if (!s) return;
  state.direction = s.direction in DIRECTIONS ? s.direction : state.direction;
  state.sources = (s.sources || []).map(x => ({ handle: x.handle, realPath: x.realPath || '' }));
  state.output = s.output || null;
  $('pack-name').value = s.packName || 'NI Kits';
  $('organize').checked = !!s.organize;
  $('skip-existing').checked = !!s.skipExisting;
  $('test-count').value = s.testCount || 10;
}
async function ensurePermission(handle, mode) {
  if (await handle.queryPermission({ mode }) === 'granted') return true;
  return await handle.requestPermission({ mode }) === 'granted';
}

// ---------------------------------------------------------------- folders UI

function guessRealPath(name) { return name === 'Shared' ? '/Users/Shared' : ''; }

function renderFolders() {
  const dir = DIRECTIONS[state.direction];
  for (const b of $('direction').children) b.classList.toggle('on', b.dataset.dir === state.direction);
  const needsReal = dir.writer === 'ableton';
  $('real-hint').hidden = !needsReal;
  $('pack-label').hidden = !needsReal;
  const folderRow = (name, action) => {
    const row = document.createElement('div'); row.className = 'folder';
    const line = document.createElement('div'); line.className = 'line';
    line.append(Object.assign(document.createElement('span'), { className: 'name', textContent: name }));
    if (action) line.append(action);
    row.append(line);
    return row;
  };
  const emptyRow = text => Object.assign(document.createElement('div'), { className: 'folder empty', textContent: text });
  const box = $('sources'); box.textContent = '';
  state.sources.forEach((s, i) => {
    const remove = Object.assign(document.createElement('button'), { className: 'link', textContent: 'Remove' });
    remove.onclick = () => { state.sources.splice(i, 1); invalidateScan(); renderFolders(); saveSettings(); };
    const row = folderRow(s.handle.name, remove);
    if (needsReal) {
      const input = document.createElement('input'); input.type = 'text'; input.value = s.realPath;
      input.placeholder = `Location on your computer, e.g. /Users/Shared or D:\\NI Content\\${s.handle.name}`;
      input.oninput = () => { s.realPath = input.value.trim(); saveSettings(); };
      row.append(input);
    }
    box.append(row);
  });
  if (!state.sources.length) box.append(emptyRow('No folder added yet'));
  const out = $('output-list'); out.textContent = '';
  out.append(state.output ? folderRow(state.output.name) : emptyRow('No folder chosen yet'));
  $('add-source').textContent = state.sources.length ? '+ Add another folder' : '+ Add folder';
  $('choose-output').textContent = state.output ? 'Change folder' : 'Choose folder';
  updateButtons();
}

function invalidateScan() {
  state.kits = []; state.index = null;
  $('kits').hidden = true; $('kits').textContent = '';
  $('scan-summary').textContent = '';
  $('kit-tools').hidden = true;
}

function updateButtons() {
  const r = state.running;
  for (const id of ['add-source', 'choose-output', 'scan']) $(id).disabled = r;
  for (const b of $('direction').children) b.disabled = r;
  $('scan').disabled = r || !state.sources.length;
  $('convert').disabled = r || !state.output || !state.kits.some(k => k.include && !k.error);
  $('convert').hidden = r; $('cancel').hidden = !r;
}

// ---------------------------------------------------------------- scan / index

async function buildIndex() {
  const index = { audio: new Map(), kits: [], niPreviews: new Map(), adgPreviews: new Map() };
  const want = DIRECTIONS[state.direction].ext;
  const push = (map, key, value) => { if (!map.has(key)) map.set(key, []); map.get(key).push(value); };
  let files = 0;
  for (let src = 0; src < state.sources.length; src++) {
    const root = state.sources[src].handle;
    async function walk(dir, rel) {
      for await (const h of dir.values()) {
        checkCancelled();
        const r = rel ? `${rel}/${h.name}` : h.name;
        if (h.kind === 'directory') {
          if (h.name === '__MACOSX' || h.name === '.Trash' || h.name === '.Trashes') continue;
          await walk(h, r); continue;
        }
        const entry = { h, src, rel: r, path: `${root.name}/${r}` };
        const lower = h.name.toLowerCase();
        if (lower.endsWith(want) && !/(^|\/)Ableton Folder Info\//.test(r)) index.kits.push(entry);
        if (lower.endsWith('.adg.ogg')) push(index.adgPreviews, norm(h.name), entry);
        else if (lower.endsWith('.ogg') && /(^|\/)\.previews$/i.test(rel)) push(index.niPreviews, norm(h.name), entry);
        if (AUDIO.test(lower)) push(index.audio, norm(h.name), entry);
        if (++files % 3000 === 0) { $('scan-summary').textContent = `Scanning… ${files.toLocaleString()} files`; await tick(); }
      }
    }
    await walk(root, '');
  }
  index.kits.sort((a, b) => a.path.localeCompare(b.path));
  return index;
}

async function scan() {
  state.running = true; state.cancelled = false; updateButtons();
  invalidateScan();
  try {
    for (const s of state.sources) {
      if (!await ensurePermission(s.handle, 'read')) throw new Error(`Chrome was not allowed to read "${s.handle.name}".`);
    }
    $('scan-summary').textContent = 'Scanning…';
    const index = await buildIndex();
    const reader = DIRECTIONS[state.direction].reader;
    const kits = [];
    let skipped = 0, protectedKits = 0, synthKits = 0;
    for (let i = 0; i < index.kits.length; i++) {
      const entry = index.kits[i];
      if (i % 10 === 0) { $('scan-summary').textContent = `Reading kit ${i + 1} of ${index.kits.length}…`; await tick(); }
      let kit;
      try { kit = reader === 'ni' ? await readMaschineKit(entry, index) : await readAbletonRack(entry, index); }
      catch (e) {
        if (e.notDrum) { skipped++; continue; } // synth and effect racks aren't kits; leave them out of the list
        if (e.protectedKit) { protectedKits++; continue; } // every sample is Ableton-protected; nothing to convert
        if (e.synthKit) { synthKits++; continue; } // drum kits built from synths have no samples to convert
        kit = { name: stem(entry.h.name), entry, group: '', pads: [], preview: null, notes: [], error: errText(e), missingDirs: e.missingDirs || [] };
      }
      kit.include = !kit.error;
      kits.push(kit);
    }
    state.index = index; state.kits = kits; state.skippedRacks = skipped; state.protectedKits = protectedKits; state.synthKits = synthKits;
    renderKits();
  } catch (e) {
    $('scan-summary').innerHTML = '';
    $('scan-summary').append(Object.assign(document.createElement('span'), { className: 'bad', textContent: e.name === 'AbortError' ? 'Scan cancelled.' : `Scan stopped: ${errText(e)}` }));
  } finally { state.running = false; updateButtons(); }
}

// ---------------------------------------------------------------- kit list UI

function kitStatus(kit) {
  if (kit.error) return ['can’t convert', 'bad'];
  if (kit.notes.length) return ['warnings', 'warn'];
  return ['ready', 'ok'];
}

function renderKits() {
  const box = $('kits'); box.textContent = ''; box.hidden = !state.kits.length;
  const ready = state.kits.filter(k => !k.error && !k.notes.length).length;
  const warn = state.kits.filter(k => !k.error && k.notes.length).length;
  const bad = state.kits.filter(k => k.error).length;
  $('scan-summary').textContent = state.kits.length
    ? `${state.kits.length} kits found — ${ready} ready, ${warn} with warnings, ${bad} can’t convert. Click a kit to see its pads.`
    : 'No kits found in these folders.';
  if (state.skippedRacks) $('scan-summary').textContent += ` ${state.skippedRacks} other racks (synths, effects) were left out.`;
  if (state.protectedKits) $('scan-summary').textContent += ` ${state.protectedKits} kits use only protected Ableton pack samples (only Live can play them) and were left out.`;
  if (state.synthKits) $('scan-summary').textContent += ` ${state.synthKits} kits use synths instead of samples and were left out.`;
  const counts = new Map();
  for (const k of state.kits) for (const d of k.missingDirs || []) counts.set(d, (counts.get(d) || 0) + 1);
  if (counts.size) {
    const list = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const box = Object.assign(document.createElement('div'), { className: 'warn', textContent: 'Missing samples were saved in these folders — add them as sources and scan again:' });
    for (const [d, n] of list) box.append(Object.assign(document.createElement('div'), { textContent: `• ${d} (${n} sample${n > 1 ? 's' : ''})` }));
    if (counts.size > list.length) box.append(Object.assign(document.createElement('div'), { textContent: `• …and ${counts.size - list.length} more` }));
    $('scan-summary').append(box);
  }
  $('kit-tools').hidden = !state.kits.length; // filter and select only appear once a scan has found kits
  for (const kit of state.kits) {
    const el = document.createElement('div'); el.className = 'kit';
    const head = document.createElement('div'); head.className = 'head';
    const check = document.createElement('input'); check.type = 'checkbox'; check.checked = kit.include; check.disabled = !!kit.error;
    check.onclick = e => e.stopPropagation();
    check.onchange = () => { kit.include = check.checked; updateButtons(); };
    const name = Object.assign(document.createElement('span'), { className: 'kname', textContent: kit.name });
    const group = Object.assign(document.createElement('span'), { className: 'group', textContent: kit.group });
    const [label, cls] = kitStatus(kit);
    const badge = Object.assign(document.createElement('span'), { className: `badge ${cls}`, textContent: label });
    head.append(check, name, group, badge);
    if (kit.preview) {
      const play = Object.assign(document.createElement('button'), { className: 'small', textContent: '▶ Preview' });
      play.onclick = e => { e.stopPropagation(); playPreview(kit, play); };
      head.append(play);
    }
    const detail = document.createElement('div'); detail.className = 'detail'; detail.hidden = true;
    head.onclick = () => { if (detail.hidden && !detail.childElementCount) fillDetail(kit, detail); detail.hidden = !detail.hidden; };
    el.append(head, detail);
    el.dataset.search = norm(`${kit.name} ${kit.group}`);
    kit.el = el; kit.check = check;
    box.append(el);
  }
  applyFilter(); updateButtons();
}

function fillDetail(kit, detail) {
  if (kit.error) {
    detail.append(Object.assign(document.createElement('ul'), { className: 'notes bad', innerHTML: `<li>${xmlEscape(kit.error)}</li>` }));
    return;
  }
  const grid = document.createElement('div'); grid.className = 'pads';
  // Drum-pad layout: pad 1 bottom left, pad 16 top right.
  for (const row of [3, 2, 1, 0]) for (let col = 0; col < 4; col++) {
    const i = row * 4 + col, pad = kit.pads[i];
    const cell = document.createElement('div'); cell.className = 'pad';
    const label = Object.assign(document.createElement('b'), { textContent: `P${String(i + 1).padStart(2, '0')}` });
    cell.append(label);
    if (!pad) cell.classList.add('empty');
    else if (!pad.file) { cell.classList.add('missing'); cell.append(`${pad.name || '?'} (missing)`); }
    else cell.append(pad.name);
    grid.append(cell);
  }
  detail.append(grid);
  const src = Object.assign(document.createElement('p'), { className: 'hint', textContent: kit.entry.path });
  src.style.margin = '8px 0 0';
  detail.append(src);
  if (kit.notes.length) {
    const ul = document.createElement('ul'); ul.className = 'notes';
    for (const n of kit.notes) ul.append(Object.assign(document.createElement('li'), { textContent: n }));
    detail.append(ul);
  }
}

let previewAudio = null;
async function playPreview(kit, button) {
  if (previewAudio) { previewAudio.pause(); URL.revokeObjectURL(previewAudio.src); const was = previewAudio.kit; previewAudio = null; if (was === kit) return; }
  try {
    const url = URL.createObjectURL(await kit.preview.h.getFile());
    previewAudio = new Audio(url); previewAudio.kit = kit;
    previewAudio.onended = () => { URL.revokeObjectURL(url); previewAudio = null; };
    await previewAudio.play();
  } catch (e) { button.textContent = 'Can’t play'; }
}

function applyFilter() {
  const q = norm($('filter').value.trim());
  for (const kit of state.kits) kit.el.hidden = q && !kit.el.dataset.search.includes(q);
}

// ---------------------------------------------------------------- shared resolution

function groupFor(entry, fallback) {
  const parts = entry.rel.split('/').slice(0, -1);
  for (const p of parts) if (!p.startsWith('.') && !STRUCTURAL.has(p.toLowerCase())) return p;
  return fallback || state.sources[entry.src].handle.name;
}

function alnum(s) { return norm(s).replace(/[^\p{L}\p{N}]/gu, ''); }
function hintScore(path, hint) {
  const h = alnum(hint); if (!h) return 0;
  let score = 0;
  for (const part of path.split('/')) {
    const k = alnum(part); if (!k) continue;
    if (k === h) score = Math.max(score, 100); else if (k.includes(h) || h.includes(k)) score = Math.max(score, 80);
  }
  return score;
}
function sharedPrefix(a, b) {
  const x = a.split('/'), y = b.split('/'); let i = 0;
  while (i < x.length && i < y.length && norm(x[i]) === norm(y[i])) i++;
  return i;
}
function pickBest(candidates, kitPath, hint) {
  if (candidates.length <= 1) return candidates[0] || null;
  const ranked = candidates.map(c => ({ c, s: hintScore(c.path, hint) * 100 + sharedPrefix(c.path, kitPath) })).sort((a, b) => b.s - a.s);
  return ranked[0].s > ranked[1].s ? ranked[0].c : null;
}

// ---------------------------------------------------------------- NI reader

function isPathish(s) { const l = s.toLowerCase(); return (l.endsWith('.wav') || l.endsWith('.aif') || l.endsWith('.aiff')) && (s.includes('/') || s.includes('\\')); }

function cleanupRef(s) {
  s = s.replace(/^[\0\r\n\t '"<>[\](){}]+|[\0\r\n\t '"<>[\](){}]+$/g, '');
  const anchors = ['Samples/', 'Samples\\'].map(a => s.indexOf(a)).filter(i => i >= 0);
  if (anchors.length) s = s.slice(Math.min(...anchors));
  s = s.replace(/^[/*]+/, '');
  return s.replaceAll('\\', '/');
}

// Sample paths are stored as plain (or UTF-16) text inside the binary group file.
function extractSampleStrings(bytes) {
  const found = [];
  const lowerAt = i => { const b = bytes[i]; return b >= 65 && b <= 90 ? b + 32 : b; };
  const matchExt = i => {
    for (const ext of ['aiff', 'aif', 'wav']) {
      let ok = true, j = i + 1, k = 0;
      for (; k < ext.length; k++, j++) {
        while (bytes[j] === 0 && j < bytes.length) j++; // UTF-16 zero bytes
        if (lowerAt(j) !== ext.charCodeAt(k)) { ok = false; break; }
      }
      if (ok) { const next = lowerAt(j); if (!((next >= 97 && next <= 122) || (next >= 48 && next <= 57))) return j; }
    }
    return -1;
  };
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 46) continue; // '.'
    const end = matchExt(i);
    if (end < 0) continue;
    let buffer = '', best = '';
    for (let k = Math.max(0, i - 768); k < end; k++) {
      const b = bytes[k];
      if (b >= 32 && b < 127) buffer += String.fromCharCode(b);
      else if (b === 0 && buffer) continue;
      else { if (isPathish(buffer)) best = buffer; buffer = ''; }
    }
    if (isPathish(buffer)) best = buffer;
    if (best) found.push(cleanupRef(best));
    i = end - 1;
  }
  const seen = new Set(), out = [];
  for (const s of found) if (!seen.has(norm(s))) { seen.add(norm(s)); out.push(s); }
  return out;
}

function printableRuns(bytes, minLength) {
  const out = []; let cur = '';
  for (const b of bytes) { if (b >= 32 && b < 127) cur += String.fromCharCode(b); else { if (cur.length >= minLength) out.push(cur); cur = ''; } }
  if (cur.length >= minLength) out.push(cur);
  return out;
}
function embeddedExpansion(bytes) {
  const marker = [...'serialization::archive'].map(c => c.charCodeAt(0));
  outer: for (let i = 0; i + marker.length <= bytes.length; i++) {
    for (let j = 0; j < marker.length; j++) if (bytes[i + j] !== marker[j]) continue outer;
    const runs = printableRuns(bytes.subarray(i + marker.length, Math.min(bytes.length, i + marker.length + 1024)), 4)
      .map(s => s.trim().replace(/^[^A-Za-z0-9]+/, '')).filter(s => s && !s.startsWith('NI::') && !isPathish(s));
    return runs.length >= 2 && runs[0] === runs[1] ? runs[0] : (runs[0] || '');
  }
  return '';
}

function resolveNiSample(ref, kitEntry, index, hint) {
  const parts = ref.split('/');
  let si = -1; parts.forEach((p, i) => { if (p.toLowerCase() === 'samples') si = i; });
  const tail = norm(si >= 0 ? parts.slice(si).join('/') : ref).replace(/^\/+/, '');
  const candidates = (index.audio.get(norm(basename(ref))) || []).filter(c => {
    const rel = norm(c.rel);
    return norm(c.path).endsWith(`/${tail}`) || rel === tail || tail.endsWith(`/${rel}`);
  });
  return pickBest(candidates, kitEntry.path, hint);
}

function resolveNiPreview(kitEntry, index, hint) {
  const dir = kitEntry.path.split('/').slice(0, -1).join('/');
  const names = [`${kitEntry.h.name}.ogg`, `${stem(kitEntry.h.name)}.ogg`];
  const candidates = names.flatMap(n => index.niPreviews.get(norm(n)) || []);
  const local = candidates.find(c => norm(c.path.split('/').slice(0, -1).join('/')) === norm(`${dir}/.previews`));
  return local || pickBest(candidates, kitEntry.path, hint);
}

async function readMaschineKit(entry, index) {
  const file = await entry.h.getFile();
  if (file.size > 64 * 1024 * 1024) throw new Error('This group file is too large.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const refs = extractSampleStrings(bytes);
  const hint = embeddedExpansion(bytes);
  const notes = [];
  if (!refs.length) throw new Error('No samples are referenced in this group (it may use a plug-in instead of samples).');
  if (refs.length > 16) notes.push(`This group references ${refs.length} samples; only the first 16 are used. It may be an instrument rather than a drum kit.`);
  const pads = refs.slice(0, 16).map(ref => {
    const hit = resolveNiSample(ref, entry, index, hint);
    if (!hit) notes.push(`Sample not found: ${ref}`);
    return { name: stem(basename(ref)), file: hit, params: null };
  });
  while (pads.length < 16) pads.push(null);
  if (!pads.some(p => p && p.file)) throw new Error('None of this kit’s samples were found in the source folders.');
  const preview = resolveNiPreview(entry, index, hint);
  if (!preview) notes.push('No Maschine preview found.');
  return { name: stem(entry.h.name), entry, group: groupFor(entry, hint), pads, preview, notes, error: '' };
}

// ---------------------------------------------------------------- Ableton reader

async function rackText(file) {
  if (file.size > 16 * 1024 * 1024) throw new Error('This rack exceeds the 16 MB limit.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
const kid = (el, tag) => el ? [...el.children].find(c => c.tagName === tag) || null : null;
const at = (el, path) => path.split('/').reduce((e, t) => kid(e, t), el);
const val = (el, path) => { const e = at(el, path); return e ? e.getAttribute('Value') : null; };
const bool = (el, path) => val(el, path) === 'true';

// Simpler settings → Flint's 14 values (prism_handoff_map.flint_params, plus reverse).
function flintParams(simpler, chainGain, chainPan) {
  const p = FLINT_DEFAULTS.slice();
  // Simpler's default −12 dB becomes Flint 0.75 (headroom); other levels stay relative to it.
  const db = num(val(simpler, 'VolumeAndPan/Volume/Manual'), -12);
  p[0] = db <= -36 ? 0 : clamp(0.75 * 10 ** ((db + 12) / 20) * chainGain, 0, 1);
  p[1] = clamp(num(val(simpler, 'VolumeAndPan/Panorama/Manual'), 0) + chainPan, -1, 1);
  const part = at(simpler, 'Player/MultiSampleMap/SampleParts/MultiSamplePart');
  const length = num(val(part, 'SampleRef/DefaultDuration'), 0);
  const endMarker = val(part, 'SampleEnd');
  if (length > 1 && endMarker !== null) {
    const last = length - 1;
    let start = clamp(num(val(part, 'SampleStart'), 0) / last, 0, 1), end = clamp(num(endMarker, last) / last, 0, 1);
    if (end < start) [start, end] = [end, start];
    const span = end - start;
    const sStart = clamp(num(val(simpler, 'Player/LoopModulators/SampleStart/Manual'), 0), 0, 1);
    const sLen = clamp(num(val(simpler, 'Player/LoopModulators/SampleLength/Manual'), 1), 0, 1);
    p[2] = start + sStart * span;
    p[3] = clamp(p[2] + sLen * span, p[2], 1);
  }
  p[4] = clamp(num(val(simpler, 'Pitch/TransposeKey/Manual'), 0) + num(val(simpler, 'Pitch/TransposeFine/Manual'), 0) / 100, -24, 24);
  const mode = num(val(simpler, 'Globals/PlaybackMode'), 0);
  const loop = mode === 0 && bool(simpler, 'Player/LoopModulators/LoopOn/Manual');
  const reverse = bool(simpler, 'Player/Reverse/Manual');
  p[5] = reverse ? (loop ? 4 : 3) : (loop ? 1 : 0);
  const F = 'Filter/Slot/Value/SimplerFilter/';
  const ftype = num(val(simpler, F + 'Type/Manual'), -1);
  if (bool(simpler, 'Filter/IsOn/Manual') && (ftype === 0 || ftype === 1)) {
    const hz = clamp(num(val(simpler, F + 'Freq/Manual'), 20000), 20, 20000);
    const res = clamp(num(val(simpler, F + 'Res/Manual'), 0) / 1.25, 0, 1);
    if (ftype === 0) { p[6] = hz; p[7] = res; } else { p[8] = hz; p[9] = res; }
  }
  if (mode === 1) { // One-Shot: fades stand in for the envelope
    p[10] = clamp(num(val(simpler, 'VolumeAndPan/OneShotEnvelope/FadeInTime/Manual'), 1) / 1000, 0.001, 2);
    p[13] = clamp(num(val(simpler, 'VolumeAndPan/OneShotEnvelope/FadeOutTime/Manual'), 50) / 1000, 0.001, 5);
    p[12] = 1;
  } else {
    const E = 'VolumeAndPan/Envelope/';
    p[10] = clamp(num(val(simpler, E + 'AttackTime/Manual'), 1) / 1000, 0.001, 2);
    p[11] = clamp(num(val(simpler, E + 'DecayTime/Manual'), 200) / 1000, 0.001, 2);
    p[12] = clamp(num(val(simpler, E + 'SustainLevel/Manual'), 1), 0, 1);
    p[13] = clamp(num(val(simpler, E + 'ReleaseTime/Manual'), 50) / 1000, 0.001, 5);
  }
  return p.map((v, i) => clamp(v, FLINT_MIN[i], FLINT_MAX[i]));
}

function chainSample(branch, label, notes) {
  const devices = [...(at(branch, 'DevicePresets') || { children: [] }).children].map(p => kid(p, 'Device')).filter(Boolean)
    .map(d => d.firstElementChild).filter(Boolean);
  const simpler = devices.find(d => d.tagName === 'OriginalSimpler');
  if (simpler) return { fileRef: at(simpler, 'Player/MultiSampleMap/SampleParts/MultiSamplePart/SampleRef/FileRef'), simpler };
  const sampler = devices.find(d => d.tagName === 'MultiSampler');
  if (sampler) {
    const parts = [...(at(sampler, 'Player/MultiSampleMap/SampleParts') || { children: [] }).children];
    if (parts.length > 1) notes.push(`${label}: Sampler with ${parts.length} zones — used the first zone, default settings.`);
    else notes.push(`${label}: Sampler — default settings used.`);
    return { fileRef: parts.length ? at(parts[0], 'SampleRef/FileRef') : null, simpler: null };
  }
  const nested = branch.querySelector('SampleRef > FileRef');
  if (nested) { notes.push(`${label}: nested rack or other device — used its first sample, default settings.`); return { fileRef: nested, simpler: null }; }
  return { fileRef: null, simpler: null };
}

function resolveRackSample(pad, index) {
  const candidates = index.audio.get(norm(pad.expectedName)) || [];
  const pathMatches = candidates.filter(c => pad.paths.some(p => {
    const s = norm(p), sel = norm(c.path);
    return s === sel || s.endsWith(`/${sel}`) || sel.endsWith(`/${s}`) || s.endsWith(`/${norm(c.rel)}`);
  }));
  if (pathMatches.length === 1) return pathMatches[0];
  return null;
}
async function resolveRackSampleBySize(pad, index) {
  if (!pad.expectedSize) return null;
  const candidates = index.audio.get(norm(pad.expectedName)) || [];
  const sized = [];
  for (const c of candidates) if ((await c.h.getFile()).size === pad.expectedSize) sized.push(c);
  return sized.length === 1 ? sized[0] : null;
}

function resolveRackPreview(entry, index) {
  const candidates = index.adgPreviews.get(norm(`${entry.h.name}.ogg`)) || [];
  const mirrored = candidates.find(c => {
    const i = c.path.indexOf('/Ableton Folder Info/Previews/');
    return i >= 0 && norm(c.path.slice(0, i) + '/' + c.path.slice(i + 30).replace(/\.ogg$/i, '')) === norm(entry.path);
  });
  return mirrored || (candidates.length === 1 ? candidates[0] : null);
}

async function readAbletonRack(entry, index) {
  const text = await rackText(await entry.h.getFile());
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('Rack XML with document type declarations is not supported.');
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('Not a valid Ableton rack file.');
  // The first Drum Rack in the file is the outermost one; packs often wrap it in an Instrument Rack.
  const drum = xml.querySelector('DrumGroupDevice');
  if (!drum) throw Object.assign(new Error('Not a drum kit (no Drum Rack inside).'), { notDrum: true });
  const branches = [...(kid(drum.parentElement.parentElement, 'BranchPresets') || { children: [] }).children].filter(b => b.tagName === 'DrumBranchPreset');
  if (!branches.length) throw new Error('No drum pads were found in this rack.');
  const notes = [];
  const chains = branches.map((b, i) => {
    const raw = val(b, 'ZoneSettings/ReceivingNote');
    const label = val(b, 'Name') || `Chain ${i + 1}`;
    return { b, label, note: raw === null ? null : 128 - Number(raw) }; // Live stores the note inverted
  });
  // Pad order follows the note: C1 (36) = P01 … D#2 (51) = P16. Racks with nothing in that
  // range start from their lowest note instead.
  const withNotes = chains.filter(c => Number.isInteger(c.note));
  if (!withNotes.length) { chains.forEach((c, i) => { c.note = i; }); notes.push('The rack stores no pad notes; pads follow chain order.'); }
  const base = chains.some(c => c.note >= 36 && c.note <= 51) ? 36 : Math.min(...chains.filter(c => Number.isInteger(c.note)).map(c => c.note));
  const slots = new Array(16).fill(null), dropped = [];
  for (const c of chains) {
    const slot = Number.isInteger(c.note) ? c.note - base : -1;
    if (slot < 0 || slot > 15) { dropped.push(c.label); continue; }
    if (slots[slot]) { notes.push(`${c.label}: shares a note with ${slots[slot].label} — only the first chain is used.`); continue; }
    slots[slot] = c;
  }
  if (dropped.length) notes.push(`${dropped.length} pad${dropped.length > 1 ? 's' : ''} outside the 16-pad range left out: ${dropped.join(', ')}.`);
  const rackDir = entry.path.split('/').slice(0, -1).join('/');
  const pads = [], missingDirs = [];
  let protectedPads = 0;
  for (let i = 0; i < 16; i++) {
    const c = slots[i];
    if (!c) { pads.push(null); continue; }
    const { fileRef, simpler } = chainSample(c.b, c.label, notes);
    if (!fileRef) { notes.push(`${c.label}: no sample on this pad.`); pads.push(null); continue; }
    const absolute = xmlUnescape(val(fileRef, 'Path') || '');
    const relative = xmlUnescape(val(fileRef, 'RelativePath') || '');
    const expectedName = basename(absolute || relative);
    if (!AUDIO.test(expectedName)) { notes.push(`${c.label}: unsupported sample format.`); pads.push(null); continue; }
    const pad = { name: c.label, expectedName, expectedSize: Number(val(fileRef, 'OriginalFileSize') || 0),
      paths: [absolute, relative ? `${rackDir}/${relative}` : '', relative].filter(Boolean), file: null, params: null };
    pad.file = resolveRackSample(pad, index) || await resolveRackSampleBySize(pad, index);
    if (pad.file && await isAbletonProtected(pad.file)) { pad.file = null; protectedPads++; notes.push(`${c.label}: protected Ableton pack sample — only Live can play it.`); }
    else if (!pad.file) { notes.push(`${c.label}: sample not found (${expectedName}).`); if (absolute.startsWith('/')) missingDirs.push(sampleRoot(absolute)); }
    const mixer = at(c.b, 'MixerPreset/AbletonDevicePreset/Device/AudioBranchMixerDevice');
    if (simpler) pad.params = flintParams(simpler, num(val(mixer, 'Volume/Manual'), 1), num(val(mixer, 'Panorama/Manual'), 0));
    pads.push(pad);
  }
  if (!pads.some(p => p && p.file)) {
    // No pad holds a sample at all: the pads are synths (Operator, Max for Live…), so there is nothing to copy.
    if (!pads.some(p => p)) throw Object.assign(new Error('The pads are synths, not samples.'), { synthKit: true });
    if (protectedPads && !missingDirs.length) throw Object.assign(new Error('Uses protected Ableton pack samples.'), { protectedKit: true });
    const e = new Error('None of this rack’s samples were found in the source folders.'); e.missingDirs = missingDirs; throw e;
  }
  const preview = resolveRackPreview(entry, index);
  if (!preview) notes.push('No Ableton preview found.');
  return { name: stem(entry.h.name), entry, group: groupFor(entry, ''), pads, preview, notes, error: '', missingDirs };
}

// Ableton's own pack samples are AIFC files encoded as "Ableton Content", which only Live can play.
async function isAbletonProtected(entry) {
  if (!/\.aiff?$/i.test(entry.h.name)) return false;
  const head = await (await entry.h.getFile()).slice(0, 2048).arrayBuffer();
  return new TextDecoder('latin1').decode(head).includes('Ableton Content');
}

// The folder worth adding for a missing sample: its drive or home folder plus one more level,
// e.g. /Users/Shared/Maschine 2 Library or /Volumes/SSD/Samples.
function sampleRoot(absolute) {
  const parts = absolute.split('/').filter(Boolean).slice(0, -1);
  const keep = (parts[0] === 'Users' || parts[0] === 'Volumes') ? 3 : 2;
  return '/' + parts.slice(0, keep).join('/');
}

// ---------------------------------------------------------------- audio helpers

async function audioInfo(file) {
  const read = async (o, n) => new Uint8Array(await file.slice(o, o + n).arrayBuffer());
  const str = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
  const le = (b, o, n) => { let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + b[o + i]; return v; };
  const be = (b, o, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[o + i]; return v; };
  const h = await read(0, 12);
  if (str(h, 0, 4) === 'RIFF' && str(h, 8, 4) === 'WAVE') {
    let rate = 0, align = 0, dataSize = -1;
    for (let o = 12; o + 8 <= file.size;) {
      const c = await read(o, 8), size = le(c, 4, 4);
      if (str(c, 0, 4) === 'fmt ') { const f = await read(o + 8, 16); rate = le(f, 4, 4); align = le(f, 12, 2); }
      else if (str(c, 0, 4) === 'data') dataSize = size;
      if (rate && dataSize >= 0) return { frames: Math.floor(dataSize / Math.max(1, align)), rate };
      o += 8 + size + (size & 1);
    }
  }
  if (str(h, 0, 4) === 'FORM' && (str(h, 8, 4) === 'AIFF' || str(h, 8, 4) === 'AIFC')) {
    for (let o = 12; o + 8 <= file.size;) {
      const c = await read(o, 8), size = be(c, 4, 4);
      if (str(c, 0, 4) === 'COMM') {
        const d = await read(o + 8, 18);
        const frames = be(d, 2, 4);
        const exp = ((d[8] & 0x7f) << 8 | d[9]) - 16383, mant = be(d, 10, 4) * 2 ** 32 + be(d, 14, 4);
        return { frames, rate: Math.round(mant * 2 ** (exp - 63)) };
      }
      o += 8 + size + (size & 1);
    }
  }
  return null;
}

function oggRate(bytes) {
  for (let i = 0; i < Math.min(bytes.length - 16, 200); i++) {
    if (bytes[i] === 1 && String.fromCharCode(...bytes.subarray(i + 1, i + 7)) === 'vorbis') {
      return bytes[i + 12] | bytes[i + 13] << 8 | bytes[i + 14] << 16 | bytes[i + 15] << 24;
    }
  }
  return 44100;
}

async function decodeToWav(file) {
  if (file.size > 64 * 1024 * 1024) throw new Error(`${file.name}: over the 64 MB limit for decoding.`);
  const bytes = await file.arrayBuffer();
  const rate = oggRate(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 256))) || 44100;
  let buffer;
  try { buffer = await new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes); }
  catch (e) { throw new Error(`${file.name}: can’t decode (${errText(e)}).`); }
  const channels = Math.min(buffer.numberOfChannels, 2), frames = buffer.length, dataSize = frames * channels * 2;
  if (dataSize > 512 * 1024 * 1024) throw new Error(`${file.name}: too long to convert.`);
  const out = new ArrayBuffer(44 + dataSize), v = new DataView(out);
  const text = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); v.setUint32(4, 36 + dataSize, true); text(8, 'WAVE'); text(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true);
  v.setUint32(24, buffer.sampleRate, true); v.setUint32(28, buffer.sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, dataSize, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let f = 0; f < frames; f++) for (let c = 0; c < channels; c++) {
    const s = Math.max(-1, Math.min(1, data[c][f])); v.setInt16(o, Math.round(s * (s < 0 ? 32768 : 32767)), true); o += 2;
  }
  return new Blob([out], { type: 'audio/wav' });
}

// ---------------------------------------------------------------- file writing

async function dirAt(root, parts, create = true) {
  let d = root;
  for (const p of parts) d = await d.getDirectoryHandle(p, { create });
  return d;
}
async function exists(dir, name, kind) {
  try { await (kind === 'directory' ? dir.getDirectoryHandle(name) : dir.getFileHandle(name)); return true; }
  catch { return false; }
}
async function writeBlob(dir, name, blob) {
  checkCancelled();
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  try { await w.write(blob); await w.close(); } catch (e) { try { await w.abort(); } catch { /* already closed */ } throw e; }
  return blob.size;
}
async function copyFile(dir, name, sourceFile) {
  checkCancelled();
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await sourceFile.stream().pipeTo(w); // closes the writable
  return sourceFile.size;
}

// ---------------------------------------------------------------- Flint writer

async function writeFlintKit(kit, outDir, folderName) {
  const kitDir = await outDir.getDirectoryHandle(folderName, { create: true });
  let bytes = 0;
  const petals = [];
  for (let i = 0; i < 16; i++) {
    const pad = kit.pads[i];
    let sampleFilename = null;
    if (pad && pad.file) {
      const file = await pad.file.h.getFile();
      const ext = file.name.split('.').pop().toLowerCase();
      sampleFilename = `P${String(i + 1).padStart(2, '0')}_${safeName(stem(file.name))}.${ext === 'ogg' ? 'wav' : ext}`;
      bytes += ext === 'ogg' ? await writeBlob(kitDir, sampleFilename, await decodeToWav(file)) : await copyFile(kitDir, sampleFilename, file);
    }
    // Pads without translated settings (NI kits, Sampler/nested pads) start at 0.75 volume for headroom.
    const params = pad && pad.params ? pad.params : [0.75, ...FLINT_DEFAULTS.slice(1)];
    const parameters = {}; params.forEach((v, n) => { parameters[String(n)] = Math.round(v * 1e6) / 1e6; });
    petals.push({ petalIndex: i, sampleFilename, sourceFolderPath: null, sourceFolderBookmark: null, parameters });
  }
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const manifest = { name: kit.name, createdAt: now, updatedAt: now, petalCount: 16, petals };
  if (kit.preview) {
    bytes += await writeBlob(kitDir, 'preview.wav', await decodeToWav(await kit.preview.h.getFile()));
    manifest.previewFilename = 'preview.wav';
  }
  // The manifest goes last: a folder without kit.json is not shown as a kit in Flint.
  bytes += await writeBlob(kitDir, 'kit.json', new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }));
  return bytes;
}

// ---------------------------------------------------------------- Ableton writer

let templateCache = null;
async function template() {
  if (templateCache) return templateCache;
  if (!window.KC_TEMPLATE_ADG) throw new Error('template.js is missing next to index.html.');
  const bytes = Uint8Array.from(atob(window.KC_TEMPLATE_ADG), c => c.charCodeAt(0));
  const xml = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const blocks = [];
  const re = /<DrumBranchPreset Id="\d+">[\s\S]*?<\/DrumBranchPreset>/g;
  let m;
  while ((m = re.exec(xml))) {
    const recv = Number((m[0].match(/<ReceivingNote Value="(\d+)"/) || [])[1]);
    blocks.push({ start: m.index, end: m.index + m[0].length, text: m[0], note: 128 - recv });
  }
  if (blocks.length < 16) throw new Error('The bundled template has fewer than 16 pads.');
  const ordered = blocks.slice().sort((a, b) => a.note - b.note).slice(0, 16);
  templateCache = { head: xml.slice(0, blocks[0].start), tail: xml.slice(blocks[blocks.length - 1].end), pads: ordered };
  return templateCache;
}

const reTag = tag => tag.replace(/[^A-Za-z]/g, '');
function setFirst(text, tag, value) { return text.replace(new RegExp(`(<${reTag(tag)}\\b[^>]*\\bValue=")[^"]*(")`), (_, a, b) => a + value + b); }
function setAll(text, tag, value) { return text.replace(new RegExp(`(<${reTag(tag)}\\b[^>]*\\bValue=")[^"]*(")`, 'g'), (_, a, b) => a + value + b); }
function setInSection(text, section, tag, value) {
  return text.replace(new RegExp(`(<${reTag(section)}\\b[^>]*>[\\s\\S]*?<${reTag(tag)}\\b[^>]*\\bValue=")[^"]*(")`), (_, a, b) => a + value + b);
}

function patchPad(block, id, name, absolutePath, size, mtime, info) {
  const escapedName = xmlEscape(name);
  const oldAudio = (block.match(/<(?:RelativePath|Path) Value="([^"]+\.(?:wav|aif|aiff))"/i) || [])[1];
  if (oldAudio) { const oldStem = xmlEscape(stem(basename(xmlUnescape(oldAudio)))); if (oldStem) block = block.split(oldStem).join(escapedName); }
  block = block.replace(/<SampleRef>[\s\S]*?<\/SampleRef>/g, ref => {
    ref = ref.replace(/<FileRef(?: Id="[^"]+")?>[\s\S]*?<\/FileRef>/g, fr => {
      fr = setAll(fr, 'RelativePathType', '0');
      fr = setAll(fr, 'RelativePath', '');
      fr = setAll(fr, 'Path', xmlEscape(absolutePath));
      fr = setAll(fr, 'Type', '2');
      fr = setAll(fr, 'LivePackName', ''); fr = setAll(fr, 'LivePackId', '');
      fr = setAll(fr, 'OriginalFileSize', String(size)); fr = setAll(fr, 'OriginalCrc', '0');
      return fr;
    });
    ref = setAll(ref, 'LastModDate', String(mtime));
    ref = ref.replace(/<SourceContext>\s*<SourceContext\b[\s\S]*?<\/SourceContext>\s*<\/SourceContext>/g, '<SourceContext />');
    return ref.replace(/<SourceContext>[\s\S]*?<\/SourceContext>/g, '<SourceContext />');
  });
  block = block.replace(/^<DrumBranchPreset Id="\d+">/, `<DrumBranchPreset Id="${id}">`);
  block = setFirst(block, 'Name', escapedName);
  const mm = block.indexOf('<MultiSamplePart');
  if (mm >= 0) block = block.slice(0, mm) + setFirst(block.slice(mm), 'Name', escapedName);
  if (info) {
    const frames = String(info.frames);
    block = block.replace(/(<SampleEnd\b[^>]*\bValue=")\d+(")/g, (_, a, b) => a + frames + b);
    block = block.replace(/(<DefaultDuration\b[^>]*\bValue=")\d+(")/g, (_, a, b) => a + frames + b);
    block = setInSection(block, 'SustainLoop', 'End', frames);
    block = setInSection(block, 'ReleaseLoop', 'End', frames);
    if (info.rate) block = setAll(block, 'DefaultSampleRate', String(info.rate));
  }
  return block;
}

// Racks store each sample's full location: /Users/… on a Mac, C:/… on Windows (Live uses forward slashes there too).
function realPathFor(entry) {
  const real = state.sources[entry.src].realPath.replaceAll('\\', '/').replace(/\/+$/, '');
  return `${real}/${entry.rel}`;
}
const isFullPath = p => p.startsWith('/') || /^[a-z]:[\\/]/i.test(p) || p.startsWith('\\\\');

async function writeAbletonRack(kit, rackDir, rackName, previewDir) {
  const t = await template();
  const blocks = [];
  for (let i = 0; i < 16; i++) {
    const pad = kit.pads[i];
    if (!pad || !pad.file) continue; // unused pads are left out instead of keeping the template's sample
    const file = await pad.file.h.getFile();
    const info = await audioInfo(file);
    if (!info) kit.notes.push(`${pad.name}: couldn’t read the sample length; Live will recalculate it.`);
    blocks.push(patchPad(t.pads[i].text, blocks.length, pad.name, realPathFor(pad.file), file.size, Math.floor(file.lastModified / 1000), info));
  }
  let head = t.head.replace(/(<UserName Value=")[^"]*(")/, (_, a, b) => a + xmlEscape(kit.name) + b);
  const xml = head + blocks.join('\n\t\t\t') + t.tail;
  const gz = await new Response(new Blob([xml]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
  let bytes = await writeBlob(rackDir, `${rackName}.adg`, gz);
  if (kit.preview) bytes += await copyFile(previewDir, `${rackName}.adg.ogg`, await kit.preview.h.getFile());
  return bytes;
}

async function ensurePackProperties(packDir, displayName) {
  const info = await packDir.getDirectoryHandle('Ableton Folder Info', { create: true });
  if (await exists(info, 'Properties.cfg', 'file')) return;
  const cfg = `Ableton#04I\n\nFolderConfigData\n{\n  String PackUniqueID = "${crypto.randomUUID()}";\n  String PackDisplayName = "${displayName.replaceAll('"', "'")}";\n  String PackVendor = "";\n  Int PackMinorVersion = 0;\n  Int PackMajorVersion = 1;\n  Int PackRevision = 0;\n  Int ProductId = 0;\n  Int MinSoftwareProductId = 0;\n}\n`;
  await writeBlob(info, 'Properties.cfg', new Blob([cfg]));
}

// ---------------------------------------------------------------- convert

function outputNames(kits, organize) {
  // Unique, case-insensitive names per output folder. In one-folder mode a clash gets the library name.
  const used = new Set(), counts = new Map(), names = new Map();
  for (const k of kits) { const key = norm(safeName(k.name)); counts.set(key, (counts.get(key) || 0) + 1); }
  for (const k of kits) {
    const folder = organize && k.group ? safeName(k.group) : '';
    let base = safeName(k.name);
    if (!organize && counts.get(norm(base)) > 1 && k.group) base = safeName(`${k.name} — ${k.group}`);
    let name = base, n = 2;
    while (used.has(norm(`${folder}/${name}`))) name = `${base} ${n++}`;
    used.add(norm(`${folder}/${name}`));
    names.set(k, { folder, name });
  }
  return names;
}

async function convert() {
  const dir = DIRECTIONS[state.direction];
  let kits = state.kits.filter(k => k.include && !k.error);
  if ($('test-run').checked) kits = kits.slice(0, Math.max(1, Number($('test-count').value) || 10));
  if (dir.writer === 'ableton') {
    const missing = [...new Set(kits.flatMap(k => k.pads.filter(p => p && p.file).map(p => p.file.src)))]
      .filter(i => !isFullPath(state.sources[i].realPath));
    if (missing.length) {
      $('convert-status').innerHTML = '';
      $('convert-status').append(Object.assign(document.createElement('span'), { className: 'bad', textContent: `Enter the real location for: ${missing.map(i => state.sources[i].handle.name).join(', ')}.` }));
      return;
    }
  }
  state.running = true; state.cancelled = false; updateButtons();
  const report = [`Flint Kit Converter — ${$('direction').querySelector('.on').textContent}`, new Date().toLocaleString(), ''];
  let done = 0, failed = 0, skipped = 0, bytes = 0;
  const progress = $('progress'); progress.hidden = false; progress.max = kits.length; progress.value = 0;
  $('report').textContent = '';
  try {
    if (!await ensurePermission(state.output, 'readwrite')) throw new Error(`Chrome was not allowed to write to "${state.output.name}".`);
    for (const s of state.sources) if (!await ensurePermission(s.handle, 'read')) throw new Error(`Chrome was not allowed to read "${s.handle.name}".`);
    const organize = $('organize').checked, skipExisting = $('skip-existing').checked;
    const names = outputNames(kits, organize);
    let root, previewRoot;
    if (dir.writer === 'ableton') {
      const packName = safeName($('pack-name').value.trim() || 'NI Kits');
      root = await state.output.getDirectoryHandle(packName, { create: true });
      await ensurePackProperties(root, packName);
      previewRoot = await dirAt(root, ['Ableton Folder Info', 'Previews']);
    } else {
      root = await state.output.getDirectoryHandle('Flint Kits', { create: true });
    }
    for (let i = 0; i < kits.length; i++) {
      checkCancelled();
      const kit = kits[i], { folder, name } = names.get(kit);
      const shown = folder ? `${folder}/${name}` : name;
      $('convert-status').textContent = `Converting ${i + 1} of ${kits.length}: ${kit.name}`;
      try {
        const outDir = folder ? await dirAt(root, [folder]) : root;
        const already = dir.writer === 'flint' ? await exists(outDir, name, 'directory') : await exists(outDir, `${name}.adg`, 'file');
        if (already && skipExisting) { skipped++; report.push(`SKIP  ${shown} — already in the output`); continue; }
        if (already && dir.writer === 'flint') await outDir.removeEntry(name, { recursive: true });
        const noteCount = kit.notes.length;
        bytes += dir.writer === 'flint'
          ? await writeFlintKit(kit, outDir, name)
          : await writeAbletonRack(kit, outDir, name, folder ? await dirAt(previewRoot, [folder]) : previewRoot);
        done++;
        report.push(`OK    ${shown}`);
        for (const n of kit.notes) report.push(`        · ${n}`);
        kit.notes.length = noteCount;
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        failed++; report.push(`FAIL  ${shown} — ${errText(e)}`);
      }
      progress.value = i + 1;
      $('report').textContent = report.join('\n');
    }
    report.push('', `${done} converted · ${skipped} skipped · ${failed} failed · ${sizeLabel(bytes)} written`);
    await writeBlob(state.output, 'Kit Converter Report.txt', new Blob([report.join('\n')]));
    $('convert-status').innerHTML = '';
    $('convert-status').append(Object.assign(document.createElement('span'), { className: failed ? 'warn' : 'ok',
      textContent: `Done: ${done} converted, ${skipped} skipped, ${failed} failed. Saved in “${state.output.name}/${root.name}”.` }));
  } catch (e) {
    $('convert-status').innerHTML = '';
    $('convert-status').append(Object.assign(document.createElement('span'), { className: 'bad',
      textContent: e.name === 'AbortError' ? `Cancelled after ${done} kits. Kits already written are complete.` : `Stopped: ${errText(e)}` }));
  } finally {
    $('report').textContent = report.join('\n');
    state.running = false; updateButtons();
  }
}

// ---------------------------------------------------------------- wiring

$('direction').onclick = e => {
  const b = e.target.closest('button'); if (!b || state.running || b.dataset.dir === state.direction) return;
  state.direction = b.dataset.dir; invalidateScan(); renderFolders(); saveSettings();
};
$('add-source').onclick = async () => {
  try {
    // Ableton keeps the User Library and Packs under ~/Music/Ableton by default, so start there.
    const opts = DIRECTIONS[state.direction].reader === 'ni' ? { id: 'kc-source', mode: 'read' } : { startIn: 'music', mode: 'read' };
    const handle = await showDirectoryPicker(opts);
    for (const s of state.sources) if (await s.handle.isSameEntry(handle)) return;
    state.sources.push({ handle, realPath: guessRealPath(handle.name) });
    invalidateScan(); renderFolders(); saveSettings();
  } catch (e) { if (e.name !== 'AbortError') alert(errText(e)); }
};
$('choose-output').onclick = async () => {
  try { state.output = await showDirectoryPicker({ id: 'kc-output', mode: 'readwrite' }); renderFolders(); saveSettings(); }
  catch (e) { if (e.name !== 'AbortError') alert(errText(e)); }
};
$('scan').onclick = scan;
$('convert').onclick = convert;
$('cancel').onclick = () => { state.cancelled = true; $('cancel').disabled = true; };
$('filter').oninput = applyFilter;
$('all-on').onclick = () => { for (const k of state.kits) if (!k.error && !k.el.hidden) { k.include = true; k.check.checked = true; } updateButtons(); };
$('all-off').onclick = () => { for (const k of state.kits) if (!k.el.hidden) { k.include = false; k.check.checked = false; } updateButtons(); };
for (const id of ['pack-name', 'organize', 'skip-existing', 'test-run', 'test-count']) $(id).addEventListener('change', saveSettings);
window.addEventListener('beforeunload', e => { if (state.running) { e.preventDefault(); e.returnValue = ''; } });

if (typeof window.showDirectoryPicker !== 'function') {
  $('browser-note').hidden = false;
  for (const id of ['add-source', 'choose-output', 'scan', 'convert']) $(id).disabled = true;
} else {
  loadSettings().finally(renderFolders);
}
