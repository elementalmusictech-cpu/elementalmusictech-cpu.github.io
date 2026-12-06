'use strict';
// Prism MIDI Collector. Scans folders the user picks for Ableton clips (.alc) and MIDI
// files, turns clips into standard MIDI files, sorts them by role, and writes them as
// MIDI Library / Role / Pack / Clip.mid for Prism's MIDI file browser.
// Clip export and role guessing are ported from Downloads/Ableton MIDI Library/extract_midi.py.

const $ = id => document.getElementById(id);
const PPQ = 9600;
const ROLES = ['Drums', 'Fills', 'Bass', 'Harmony', 'Melody', 'Unsorted'];
const MIDI_EXT = /\.(mid|midi|smf)$/i;
const MIDI_EFFECTS = ['Arpeggiator', 'Chord', 'MidiPitcher', 'MidiRandom', 'MidiScale'];
const OUTPUT_ROOT = 'MIDI Library';

const ORGANIZE_HINTS = {
  'role': 'MIDI Library / Drums / Clip.mid',
  'role-pack': 'MIDI Library / Drums / Beat Tools / Clip.mid',
};

const state = { sources: [], output: null, organize: 'role-pack', clips: [], scanning: false, running: false, cancelled: false };

// ---------------------------------------------------------------- small helpers

const norm = s => String(s || '').normalize('NFC').toLowerCase();
const stem = name => name.replace(/\.[^.]+$/, '');
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const safeName = name => String(name).normalize('NFC')
  .replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, '_').replace(/^[. ]+|[. ]+$/g, '').trim().slice(0, 120) || 'Untitled';
const errText = e => (e && e.message) || String(e);
const tick = () => new Promise(r => setTimeout(r));
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
function checkCancelled() { if (state.cancelled) throw new DOMException('Cancelled', 'AbortError'); }

// ---------------------------------------------------------------- saved settings

const dbReady = new Promise((resolve, reject) => {
  const req = indexedDB.open('prism-midi-collector', 1);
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
  const settings = { sources: state.sources, output: state.output, organize: state.organize,
    testCount: $('test-count').value };
  try { await dbDo('readwrite', s => s.put(settings, 'settings')); } catch { /* settings are a convenience */ }
}
async function loadSettings() {
  let s;
  try { s = await dbDo('readonly', st => st.get('settings')); } catch { return; }
  if (!s) return;
  state.sources = s.sources || [];
  state.output = s.output || null;
  state.organize = s.organize in ORGANIZE_HINTS ? s.organize : state.organize;
  $('test-count').value = s.testCount || 10;
}
async function ensurePermission(handle, mode) {
  if (await handle.queryPermission({ mode }) === 'granted') return true;
  return await handle.requestPermission({ mode }) === 'granted';
}

// ---------------------------------------------------------------- folders UI

function renderFolders() {
  const folderRow = (name, action) => el('div', { className: 'folder' },
    el('div', { className: 'line' }, el('span', { className: 'name', textContent: name }), ...(action ? [action] : [])));
  const emptyRow = text => el('div', { className: 'folder empty', textContent: text });
  const box = $('sources'); box.textContent = '';
  state.sources.forEach((handle, i) => {
    const remove = el('button', { className: 'link', textContent: 'Remove' });
    remove.onclick = () => { state.sources.splice(i, 1); invalidateScan(); renderFolders(); saveSettings(); };
    box.append(folderRow(handle.name, remove));
  });
  if (!state.sources.length) box.append(emptyRow('No folder added yet'));
  const out = $('output-list'); out.textContent = '';
  out.append(state.output ? folderRow(state.output.name) : emptyRow('No folder chosen yet'));
  $('add-source').textContent = state.sources.length ? '+ Add another folder' : '+ Add folder';
  $('choose-output').textContent = state.output ? 'Change folder' : 'Choose folder';
  renderOrganize();
  updateButtons();
}

function renderOrganize() {
  for (const b of $('organize').children) b.classList.toggle('on', b.dataset.organize === state.organize);
  $('organize-hint').textContent = `Saved as ${ORGANIZE_HINTS[state.organize]}`;
}

function invalidateScan() {
  state.clips = [];
  $('clips').hidden = true; $('clip-rows').textContent = '';
  $('scan-summary').textContent = ''; $('role-counts').textContent = '';
  $('clip-tools').hidden = true;
}

function updateButtons() {
  const busy = state.running || state.scanning;
  $('add-source').disabled = busy;
  $('choose-output').disabled = busy;
  for (const b of $('organize').children) b.disabled = state.running;
  $('scan').disabled = state.running || (!state.scanning && !state.sources.length);
  $('scan').textContent = state.scanning ? 'Stop scan' : 'Scan for clips';
  $('write').disabled = busy || !state.output || !state.clips.some(c => c.include);
  $('write').hidden = state.running; $('cancel').hidden = !state.running;
}

// ---------------------------------------------------------------- Ableton clip reading

const childNamed = (node, tag) => { for (const c of node.children) if (c.tagName === tag) return c; return null; };
function at(node, path) {
  for (const tag of path.split('/')) { if (!node) return null; node = childNamed(node, tag); }
  return node;
}
function all(node, path) {
  let nodes = [node];
  for (const tag of path.split('/')) nodes = nodes.flatMap(n => [...n.children].filter(c => tag === '*' || c.tagName === tag));
  return nodes;
}
function value(node, path, fallback) {
  const n = at(node, path);
  return n && n.hasAttribute('Value') ? n.getAttribute('Value') : fallback;
}
function number(node, path, fallback) {
  const n = Number(value(node, path, fallback));
  if (!Number.isFinite(n)) throw new Error('Non-finite clip timing');
  return n;
}

function parseClip(clip) {
  const warnings = new Set();
  const looping = value(clip, 'Loop/LoopOn', 'false') === 'true';
  const start = number(clip, looping ? 'Loop/LoopStart' : 'CurrentStart', 0);
  const end = number(clip, looping ? 'Loop/LoopEnd' : 'CurrentEnd', start);
  if (end <= start) throw new Error('Clip has no positive playback region');
  if (looping && Math.abs(number(clip, 'CurrentStart', start) - start) > 0.00001)
    warnings.add('One saved loop exported; first-launch start marker differs');
  const notes = [];
  for (const keytrack of all(clip, 'Notes/KeyTracks/KeyTrack')) {
    const pitch = Math.trunc(Number(value(keytrack, 'MidiKey', -1)));
    if (!(pitch >= 0 && pitch <= 127)) throw new Error('MIDI pitch outside 0–127');
    for (const note of all(keytrack, 'Notes/MidiNoteEvent')) {
      if (note.getAttribute('IsEnabled') === 'false') continue;
      const attr = (name, fallback) => { const v = note.getAttribute(name); return v === null ? fallback : Number(v); };
      const probability = attr('Probability', 1);
      if (probability !== 1) warnings.add('Note probability flattened: every enabled nonzero-chance note plays');
      if (probability <= 0) continue;
      if (attr('VelocityDeviation', 0) !== 0) warnings.add('Velocity randomization omitted; stored velocity used');
      const time = attr('Time', 0), duration = attr('Duration', 0);
      const velocity = attr('Velocity', 100), offVelocity = attr('OffVelocity', 64);
      if (![time, duration, velocity, offVelocity].every(Number.isFinite)) throw new Error('Non-finite MIDI note value');
      if (duration <= 0 || time >= end || time + duration <= start) continue;
      const on = Math.max(0, Math.round((Math.max(time, start) - start) * PPQ));
      const off = Math.max(on + 1, Math.round((Math.min(time + duration, end) - start) * PPQ));
      notes.push([on, off, pitch, clamp(Math.round(velocity), 1, 127), clamp(Math.round(offVelocity), 0, 127)]);
      if (time < start || time + duration > end) warnings.add('Notes crossing the export region clipped at its boundaries');
    }
  }
  if (!notes.length) return null;
  notes.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3] || a[4] - b[4]);
  const signatures = [];
  for (const sig of all(clip, 'TimeSignature/TimeSignatures/RemoteableTimeSignature')) {
    const numerator = Math.trunc(Number(value(sig, 'Numerator', 4)));
    const denominator = Math.trunc(Number(value(sig, 'Denominator', 4)));
    const time = number(sig, 'Time', 0);
    if (!(numerator >= 1 && numerator <= 255) || ![1, 2, 4, 8, 16, 32, 64, 128].includes(denominator))
      throw new Error('Unsupported time signature');
    signatures.push([time, numerator, denominator]);
  }
  signatures.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  let initial = [4, 4];
  for (const [time, n, d] of signatures) if (time <= start) initial = [n, d];
  const timeSignatures = [[0, ...initial]];
  for (const [time, n, d] of signatures) if (start < time && time < end) timeSignatures.push([Math.round((time - start) * PPQ), n, d]);
  if (timeSignatures.length > 1) warnings.add('Changing meter: bar count uses the initial time signature');
  if (all(clip, 'Envelopes/Envelopes/ClipEnvelope').length) warnings.add('Clip envelopes omitted, including any sustain/CC or device automation');
  if (value(clip, 'GrooveSettings/GrooveId', '-1') !== '-1') warnings.add('Uncommitted Live groove omitted; stored note timing used');
  if (all(clip, 'Notes/PerNoteEventStore/EventLists/*').length) warnings.add('Per-note expression/MPE omitted');
  return { name: value(clip, 'Name', ''), notes, lengthTicks: Math.round((end - start) * PPQ), timeSignatures, warnings };
}

async function readLiveClips(file) {
  let bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x1f && bytes[1] === 0x8b)
    bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Not a readable Ableton clip file');
  const drums = doc.getElementsByTagName('DrumGroupDevice').length > 0;
  const effects = MIDI_EFFECTS.filter(tag => doc.getElementsByTagName(tag).length);
  let bpm = null;
  for (const trackTag of ['MasterTrack', 'MainTrack']) {
    const track = doc.getElementsByTagName(trackTag)[0];
    const tempo = track && track.getElementsByTagName('Tempo')[0];
    if (tempo) { bpm = number(tempo, 'Manual', 120); break; }
  }
  const clips = [], errors = [];
  for (const node of doc.getElementsByTagName('MidiClip')) {
    try { const clip = parseClip(node); if (clip) clips.push(clip); }
    catch (e) { errors.push(errText(e)); }
  }
  for (const clip of clips) {
    const match = /(\d+(?:\.\d+)?)\s*bpm\b/i.exec(`${stem(file.name)} ${clip.name}`);
    let tempo = match ? Number(match[1]) : bpm;
    if (tempo === null) { tempo = 120; clip.warnings.add('No saved tempo found; MIDI tempo defaults to 120 BPM'); }
    if (!(tempo >= 1 && tempo <= 1000)) throw new Error('Unsupported tempo');
    clip.bpm = tempo;
    clip.drums = drums;
    if (effects.length) clip.warnings.add(`MIDI effects not rendered: ${effects.sort().join(', ')}`);
  }
  return { clips, errors };
}

// ---------------------------------------------------------------- role guess

const ROLE_WORDS = [
  ['Fills', ['fill', 'fills', 'break', 'breaks', 'roll', 'rolls', 'transition']],
  ['Drums', ['drum', 'drums', 'percussion', 'kick', 'snare', 'hat', 'hats', 'shaker', 'clap', 'conga', 'bongo']],
  ['Bass', ['bass', 'subbass']],
  ['Harmony', ['chord', 'chords', 'harmony', 'progression', 'pad', 'pads', 'comping', 'cadence']],
  ['Melody', ['melody', 'melodic', 'lead', 'leads', 'arp', 'arpeggio', 'arpeggiated']],
];

function classify(text, notes, drums) {
  const words = new Set(norm(text).replace(/[_-]/g, ' ').match(/[a-z]+/g) || []);
  const tags = ROLE_WORDS.filter(([, list]) => list.some(w => words.has(w))).map(([role]) => role);
  if (drums && !tags.includes('Drums')) tags.splice(tags.includes('Fills') ? 1 : 0, 0, 'Drums');
  if (tags.length) return { role: tags[0], tags, basis: 'Name/folder clues or Drum Rack' };
  if (notes && notes.length >= 4) {
    // Chord voicings may be played with slightly staggered attacks.
    const clustered = notes.filter((a, i) => notes.slice(Math.max(0, i - 8), i)
      .some(b => Math.abs(a[0] - b[0]) <= PPQ * 0.04 && a[2] !== b[2])).length;
    if (clustered / notes.length >= 0.35) return { role: 'Harmony', tags: ['Harmony'], basis: 'Estimated from clustered note attacks' };
    const events = [...notes.map(n => [n[0], 1]), ...notes.map(n => [n[1], -1])].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let active = 0, peak = 0;
    for (const [, change] of events) { active += change; peak = Math.max(peak, active); }
    if (peak <= 1 && new Set(notes.map(n => n[2])).size >= 3) return { role: 'Melody', tags: ['Melody'], basis: 'Estimated from a single-note line' };
  }
  return { role: 'Unsorted', tags: [], basis: 'Insufficient evidence' };
}

// ---------------------------------------------------------------- MIDI writing

function vlq(n) {
  if (!(n >= 0 && n <= 0x0fffffff)) throw new Error('MIDI delta time exceeds the standard file range');
  const out = [n & 127];
  while ((n >>= 7)) out.unshift((n & 127) | 128);
  return out;
}
const meta = (kind, data) => [0xff, kind, ...vlq(data.length), ...data];

function midiBytes(clip, name) {
  const channel = clip.drums ? 9 : 0;
  const tempo = Math.round(60000000 / clip.bpm);
  const events = [[0, -3, meta(3, [...new TextEncoder().encode(name)])],
                  [0, -2, meta(81, [(tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255])]];
  for (const [t, n, d] of clip.timeSignatures) events.push([t, -1, meta(88, [n, Math.log2(d), 24, 8])]);
  for (const [on, off, pitch, velocity, offVelocity] of clip.notes) {
    events.push([on, 1, [0x90 | channel, pitch, velocity]]);
    events.push([off, 0, [0x80 | channel, pitch, offVelocity]]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const track = [];
  let previous = 0;
  for (const [t, , message] of events) { track.push(...vlq(t - previous), ...message); previous = t; }
  track.push(...vlq(Math.max(0, clip.lengthTicks - previous)), ...meta(47, []));
  const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, ...u32(6), 0, 0, 0, 1, PPQ >> 8, PPQ & 255,
    0x4d, 0x54, 0x72, 0x6b, ...u32(track.length), ...track]);
}

async function sha256(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- scan

// Pack name from the folder path: the folder under Factory Packs / Packs, else
// User Library / Core Library, else the source folder's name.
function packFor(parts) {
  for (let i = 0; i < parts.length - 1; i++) if (parts[i] === 'Factory Packs' || parts[i] === 'Packs') return parts[i + 1];
  for (const p of parts) if (p === 'User Library' || p === 'Core Library') return p;
  return parts[0];
}

async function listFiles() {
  const files = [];
  let seen = 0;
  async function walk(dir, parts) {
    for await (const h of dir.values()) {
      checkCancelled();
      if (++seen % 2000 === 0) { $('scan-summary').textContent = `Looking for clips… ${files.length.toLocaleString()} found`; await tick(); }
      if (h.kind === 'directory') {
        if (h.name.startsWith('.') || h.name === '__MACOSX' || h.name === 'Ableton Folder Info') continue;
        await walk(h, [...parts, h.name]); continue;
      }
      if (h.name.startsWith('.')) continue;
      if (/\.alc$/i.test(h.name) || MIDI_EXT.test(h.name)) files.push({ h, parts });
    }
  }
  for (const root of state.sources) await walk(root, [root.name]);
  return files;
}

async function scan() {
  if (state.scanning) { state.cancelled = true; return; }
  invalidateScan();
  state.scanning = true; state.cancelled = false; updateButtons();
  const byKey = new Map(), errors = [];
  let empty = 0;
  try {
    for (const s of state.sources) if (!await ensurePermission(s, 'read')) throw new Error(`Chrome was not allowed to read "${s.name}".`);
    const files = await listFiles();
    for (let i = 0; i < files.length; i++) {
      checkCancelled();
      const { h, parts } = files[i];
      const path = [...parts, h.name].join('/');
      const pack = packFor(parts);
      if (i % 25 === 0) { $('scan-summary').textContent = `Reading ${i + 1} of ${files.length.toLocaleString()}: ${h.name}`; await tick(); }
      try {
        const file = await h.getFile();
        let items;
        if (/\.alc$/i.test(h.name)) {
          const read = await readLiveClips(file);
          for (const e of read.errors) errors.push(`${path} — ${e}`);
          if (!read.clips.length) { empty++; continue; }
          items = read.clips;
        } else {
          const data = new Uint8Array(await file.arrayBuffer());
          if (data.length < 14 || String.fromCharCode(...data.slice(0, 4)) !== 'MThd') throw new Error('File does not have a standard MIDI header');
          items = [{ name: stem(h.name), data, warnings: new Set() }];
        }
        for (const item of items) {
          const name = item.name || stem(h.name);
          const guess = classify(`${parts.slice(1).join('/')}/${h.name} ${name}`, item.notes, item.drums);
          const copied = !!item.data;
          const key = copied ? `copied:${await sha256(item.data)}`
            : JSON.stringify([item.notes, item.lengthTicks, item.timeSignatures, item.bpm, item.drums]);
          const existing = byKey.get(key);
          if (existing) { existing.dups.push(path); continue; }
          const clip = { name, pack, path, dups: [], include: true, ...guess, warnings: [...item.warnings].sort(),
            bytes: copied ? item.data : midiBytes(item, name) };
          if (!copied) {
            const [, n, d] = item.timeSignatures[0];
            Object.assign(clip, { bpm: item.bpm, noteCount: item.notes.length,
              bars: Math.round(item.lengthTicks / PPQ / (n * 4 / d) * 1000) / 1000 });
          }
          byKey.set(key, clip);
        }
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        errors.push(`${path} — ${errText(e)}`);
      }
    }
    state.clips = [...byKey.values()].sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role)
      || a.pack.localeCompare(b.pack) || a.name.localeCompare(b.name));
    renderClips(files.length, empty, errors);
  } catch (e) {
    state.clips = [];
    $('scan-summary').textContent = '';
    $('scan-summary').append(el('span', { className: 'bad', textContent: e.name === 'AbortError' ? 'Scan stopped.' : `Scan stopped: ${errText(e)}` }));
  } finally {
    state.scanning = false; state.cancelled = false; updateButtons();
  }
}

function renderClips(fileCount, empty, errors) {
  const clips = state.clips;
  const dups = clips.reduce((n, c) => n + c.dups.length, 0);
  const summary = $('scan-summary'); summary.textContent = '';
  summary.append(clips.length
    ? `${clips.length.toLocaleString()} unique MIDI clips from ${fileCount.toLocaleString()} files.`
      + (dups ? ` ${dups.toLocaleString()} exact duplicates are written once.` : '')
      + (empty ? ` ${empty.toLocaleString()} Ableton clips had no notes and were left out.` : '')
    : 'No MIDI clips found in these folders.');
  if (errors.length) {
    const details = el('details', {}, el('summary', { className: 'warn', textContent: `${errors.length} clips couldn’t be read` }));
    details.append(el('pre', { textContent: errors.join('\n') }));
    summary.append(details);
  }
  const counts = $('role-counts'); counts.textContent = '';
  for (const role of ROLES) {
    const n = clips.filter(c => c.role === role).length;
    if (n) counts.append(el('span', { textContent: role }, el('b', { textContent: n.toLocaleString() })));
  }

  const roleSelect = $('role-filter'), packSelect = $('pack-filter');
  roleSelect.length = 1; packSelect.length = 1;
  for (const role of ROLES) if (clips.some(c => c.role === role)) roleSelect.append(new Option(role, role));
  for (const pack of [...new Set(clips.map(c => c.pack))].sort((a, b) => a.localeCompare(b))) packSelect.append(new Option(pack, pack));

  const body = $('clip-rows'); body.textContent = '';
  for (const clip of clips) {
    const check = el('input', { type: 'checkbox', checked: clip.include });
    check.onchange = () => { clip.include = check.checked; updateButtons(); };
    const name = el('td', { className: 'name', title: clip.path }, clip.name);
    if (clip.warnings.length) name.append(el('small', { textContent: clip.warnings.join(' · ') }));
    if (clip.dups.length) name.append(el('small', { className: 'dup', textContent: `Same as ${clip.dups.length} other clip${clip.dups.length > 1 ? 's' : ''}`, title: clip.dups.join('\n') }));
    const row = el('tr', {}, el('td', {}, check), name,
      el('td', { textContent: clip.role, title: clip.basis }), el('td', { textContent: clip.pack }),
      el('td', { className: 'num', textContent: clip.bpm ?? '' }), el('td', { className: 'num', textContent: clip.bars ?? '' }),
      el('td', { className: 'num', textContent: clip.noteCount ?? '' }));
    clip.row = row; clip.check = check;
    clip.search = norm(`${clip.name} ${clip.pack} ${clip.path}`);
    body.append(row);
  }
  $('clips').hidden = !clips.length;
  $('clip-tools').hidden = !clips.length; // search and select only appear once a scan has found clips
  applyFilter(); updateButtons();
}

function applyFilter() {
  const q = norm($('filter').value.trim()), role = $('role-filter').value, pack = $('pack-filter').value;
  for (const clip of state.clips)
    clip.row.hidden = (q && !clip.search.includes(q)) || (role && clip.role !== role) || (pack && clip.pack !== pack);
}

function selectShown(on) {
  for (const clip of state.clips) if (!clip.row.hidden) { clip.include = on; clip.check.checked = on; }
  updateButtons();
}

// ---------------------------------------------------------------- write

async function fileBytes(dir, name) {
  try { return new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer()); }
  catch (e) { if (e.name === 'NotFoundError') return null; throw e; }
}
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

async function write() {
  let clips = state.clips.filter(c => c.include);
  if ($('test-run').checked) clips = clips.slice(0, Math.max(1, Number($('test-count').value) || 10));
  state.running = true; state.cancelled = false; updateButtons();
  const report = [`Prism MIDI Collector — ${new Date().toLocaleString()}`, ''];
  let written = 0, already = 0, failed = 0;
  const progress = $('progress'); progress.hidden = false; progress.max = clips.length; progress.value = 0;
  $('report').textContent = '';
  try {
    if (!await ensurePermission(state.output, 'readwrite')) throw new Error(`Chrome was not allowed to write to "${state.output.name}".`);
    const root = await state.output.getDirectoryHandle(OUTPUT_ROOT, { create: true });
    const dirs = new Map(), taken = new Set();
    for (let i = 0; i < clips.length; i++) {
      checkCancelled();
      const clip = clips[i];
      const byPack = state.organize === 'role-pack';
      const folder = byPack ? `${clip.role}/${safeName(clip.pack)}` : clip.role;
      $('write-status').textContent = `Writing ${i + 1} of ${clips.length}: ${clip.name}`;
      try {
        if (!dirs.has(folder)) {
          const roleDir = await root.getDirectoryHandle(clip.role, { create: true });
          dirs.set(folder, byPack ? await roleDir.getDirectoryHandle(safeName(clip.pack), { create: true }) : roleDir);
        }
        const dir = dirs.get(folder);
        // Same name, different notes → " 2", " 3"… Never overwrite a different file.
        const base = safeName(clip.name);
        for (let n = 1; ; n++) {
          const name = `${n === 1 ? base : `${base} ${n}`}.mid`;
          if (taken.has(`${folder}/${name}`)) continue;
          const there = await fileBytes(dir, name);
          if (there && !sameBytes(there, clip.bytes)) continue;
          taken.add(`${folder}/${name}`);
          if (there) { already++; report.push(`SAME  ${folder}/${name} — already there`); break; }
          const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
          await w.write(clip.bytes); await w.close();
          written++; report.push(`OK    ${folder}/${name}`);
          break;
        }
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        failed++; report.push(`FAIL  ${folder}/${clip.name} — ${errText(e)}`);
      }
      progress.value = i + 1;
      if (i % 20 === 0) { $('report').textContent = report.join('\n'); await tick(); }
    }
    report.push('', `${written} written · ${already} already there · ${failed} failed`);
    $('write-status').textContent = '';
    $('write-status').append(el('span', { className: failed ? 'warn' : 'ok',
      textContent: `Done: ${written} written, ${already} already there, ${failed} failed. Saved in “${state.output.name}/${OUTPUT_ROOT}”.` }));
  } catch (e) {
    $('write-status').textContent = '';
    $('write-status').append(el('span', { className: 'bad',
      textContent: e.name === 'AbortError' ? `Cancelled after ${written} files. Files already written are complete.` : `Stopped: ${errText(e)}` }));
  } finally {
    $('report').textContent = report.join('\n');
    state.running = false; updateButtons();
  }
}

// ---------------------------------------------------------------- wiring

$('add-source').onclick = async () => {
  try {
    // Ableton keeps the User Library and Packs under ~/Music/Ableton by default, so start there.
    const handle = await showDirectoryPicker({ id: 'mc-source', startIn: 'music', mode: 'read' });
    for (const s of state.sources) if (await s.isSameEntry(handle)) return;
    state.sources.push(handle);
    invalidateScan(); renderFolders(); saveSettings();
  } catch (e) { if (e.name !== 'AbortError') alert(errText(e)); }
};
$('choose-output').onclick = async () => {
  try { state.output = await showDirectoryPicker({ id: 'mc-output', mode: 'readwrite' }); renderFolders(); saveSettings(); }
  catch (e) { if (e.name !== 'AbortError') alert(errText(e)); }
};
$('organize').onclick = e => {
  const b = e.target.closest('button'); if (!b || state.running) return;
  state.organize = b.dataset.organize; renderOrganize(); saveSettings();
};
$('scan').onclick = scan;
$('write').onclick = write;
$('cancel').onclick = () => { state.cancelled = true; };
$('filter').oninput = applyFilter;
$('role-filter').onchange = applyFilter;
$('pack-filter').onchange = applyFilter;
$('all-on').onclick = () => selectShown(true);
$('all-off').onclick = () => selectShown(false);
for (const id of ['test-run', 'test-count']) $(id).addEventListener('change', saveSettings);
window.addEventListener('beforeunload', e => { if (state.running) { e.preventDefault(); e.returnValue = ''; } });

if (typeof window.showDirectoryPicker !== 'function') {
  $('browser-note').hidden = false;
  for (const id of ['add-source', 'choose-output', 'scan', 'write']) $(id).disabled = true;
} else {
  loadSettings().finally(renderFolders);
}
