// Tristep's own page: the hardware's face — three sequencer strips, sixteen knobs, sixteen steps, sixteen pads —
// talking to the plugin through faustwasm-webclap's gui.
import { connect } from '@faustwave/faustwasm-webclap/gui';

const plugin = await connect();
const D = plugin.description;
const $ = (id) => document.getElementById(id);
const N = 16;

// ---------- the plugin's controls, by their path (spaces left out: "T 0", "T_0" are T0) ----------
const norm = (path) => path.replace(/[\s_]+/g, '').replace(/^Tristep\//, '');
const byPath = new Map(D.params.map((p) => [norm(p.path), p]));
const P = (path) => { const p = byPath.get(path); if (!p) throw new Error(`no control ${path}`); return p; };
const bgIndex = new Map(D.bargraphs.map((b, i) => [norm(b.path), i]));

const TRACKS = [
  { name: 'SEQUENCER 1', key: 'SEQ1', color: 'var(--seq1)', modes: ['pitch', 'velocity', 'gate'] },
  { name: 'SEQUENCER 2', key: 'SEQ2', color: 'var(--seq2)', modes: ['pitch', 'velocity', 'gate'] },
  { name: 'DRUM', key: 'DRUM', color: 'var(--drum)', modes: ['velocity', 'note'] },
];
for (const t of TRACKS) {
  t.len = P(`${t.key}/length`);
  t.mute = P(`${t.key}/mute`);
  if (t.key !== 'DRUM') { t.scale = P(`${t.key}/scale`); t.octave = P(`${t.key}/octave`); }
  t.rate = P(`${t.key}/rate`); t.triplet = P(`${t.key}/triplet`); t.direction = P(`${t.key}/direction`);
  t.marker = t.key === 'DRUM' ? null : bgIndex.get(`${t.key}/step`);
  t.pattern = P(`${t.key}/pattern`); t.playing = bgIndex.get(`${t.key}/playing`);
  t.chainLength = P(`${t.key}/chainlength`); t.chain = Array.from({ length: 16 }, (_, j) => P(`${t.key}/chain/${j}`));
  t.mode = 0;
}

// ---------- what we show: the plugin's values, our own hand's ahead of its answer ----------
const vals = new Map(D.params.map((p) => [p.id, p.init]));
const mine = new Map();
let bars = [], playing = false, tempo = 0;
plugin.onState((s) => {
  const now = performance.now();
  for (const [id, v] of s.values) if (!(mine.get(id) > now - 400)) vals.set(id, v);
  bars = s.bargraphs; playing = s.playing; tempo = s.tempo;
  draw();
});
const val = (p) => vals.get(p.id);
function put(p, v) {
  v = Math.min(p.max, Math.max(p.min, Math.round(v / (p.step || 1)) * (p.step || 1)));
  plugin.set(p.id, v); vals.set(p.id, v); mine.set(p.id, performance.now()); draw();
}
function tap(p, v) { plugin.begin(p.id); put(p, v); plugin.end(p.id); }

let cur = 0;          // the strip selected
// the strip's name clicked while it is shown: the pads are its sixteen patterns, until one is chosen (on the hardware:
// the strip's button held)
let choosing = false;
// the Roller/Looper strip: a rate clicked holds it (as a finger on the hardware's strip), clicked again lets go; it is on
// the strip shown. On DRUM a pad held down rolls its track
const ROLLER = P('global/roller'), ROLLER_ON = P('global/rolleron'), LOOPER = P('global/rollermode'), WAIT = P('global/waittoload');
// DRUM's polyrhythm (SHIFT + Step 16): each track its own length — LST STEP sets the selected track's; the steps run
// as that track's do
const POLY = P('DRUM/polyrhythm');
const lenOf = (k) => (k === 2 && val(POLY) > 0.5 ? P(`DRUM/length/T${drumTrack}`) : TRACKS[k].len);
const markerOf = (k) => (k === 2 ? bgIndex.get(`DRUM/steps/T${drumTrack}`) : TRACKS[k].marker);
const ROLLS = ['1/4', '1/8', '1/16', '1/32'];
let shift = false;    // SHIFT: the pads are the strip's rate and direction
let drumTrack = 0;    // DRUM: the track the steps show
const selStep = [0, 0]; // SEQ1, SEQ2: the step a pad sets the note of

// what the steps, knobs and pads of the selected strip are
// the pattern shown: the one asked for — edited while the one before plays to its end
// (a chain playing: the pattern it plays)
const chained = (k) => val(TRACKS[k].chainLength) > 0;
const pat = (k) => (chained(k) ? Math.round(bars[TRACKS[k].playing] ?? 0) : Math.round(val(TRACKS[k].pattern)));
// a pattern chosen: the chain ends
function choosePattern(k, q) { const t = TRACKS[k]; if (chained(k)) tap(t.chainLength, 0); tap(t.pattern, q); }
// SHIFT, a strip's name, then steps (as the hardware's SHIFT + SEQ + Steps): its chain, a pattern a step — the name
// or SHIFT again ends it
let chaining = -1;
function addToChain(k, q) {
  const t = TRACKS[k], j = Math.round(val(t.chainLength));
  if (j < 16) { tap(t.chain[j], q); tap(t.chainLength, j + 1); }
}
const chainText = (k) => '⛓ ' + TRACKS[k].chain.slice(0, Math.round(val(TRACKS[k].chainLength))).map((p) => val(p) + 1).join(' ');
const inPat = (k, rest) => P(`${TRACKS[k].key}/P${pat(k)}/${rest}`);
const stepParam = (i) => (cur === 2 ? inPat(2, `tracks/T${drumTrack}/${i}`) : inPat(cur, `on/${i}`));
// (DRUM: VELO — the selected track's sixteen steps, as on the hardware; NOTE — the sixteen tracks' keys)
const knobParam = (i) => (cur === 2 ? (TRACKS[2].mode === 0 ? inPat(2, `velocity/T${drumTrack}/${i}`) : P(`DRUM/note/T${i}`)) : inPat(cur, `${TRACKS[cur].modes[TRACKS[cur].mode]}/${i}`));

// ---------- the strips ----------
const strips = TRACKS.map((t, k) => {
  const el = document.createElement('div');
  el.className = 'track'; el.style.background = t.color;
  el.innerHTML = `<div class="row"><div class="lcd"><b></b><small class="chain"></small></div><div class="modes">${t.modes.map((m) => `<span data-m="${m}"><i></i>${m === 'velocity' ? 'VELO' : m.toUpperCase()}</span>`).join('')}</div></div>
    <div class="row"><button class="arrow" data-d="-1">&lsaquo;</button><button class="arrow" data-d="1">&rsaquo;</button><span class="len-label">PATTERN</span><span class="info"></span></div>
    <div class="row"><button class="name">${t.name}</button><button class="mute">MUTE</button></div>`;
  el.addEventListener('click', (e) => {
    const d = e.target.closest('[data-d]'), m = e.target.closest('[data-m]');
    if (d) choosePattern(k, Math.max(0, Math.min(15, pat(k) + Number(d.dataset.d))));
    // (MUTE mutes, as on the hardware: the strip shown stays)
    if (e.target.closest('.mute')) { tap(t.mute, val(t.mute) > 0.5 ? 0 : 1); return; }
    if (m) t.mode = t.modes.indexOf(m.dataset.m);
    const name = !!e.target.closest('.name');
    if (name && shift) { chaining = k; shift = false; choosing = false; tap(t.chainLength, 0); cur = k; draw(); return; }
    if (name && chaining === k) { chaining = -1; cur = k; draw(); return; }
    chaining = -1;
    choosing = name && cur === k && !choosing;
    if (choosing) shift = false;
    if (val(ROLLER) > 0 && cur !== k) tap(ROLLER_ON, k);
    cur = k; draw();
  });
  $('tracks').append(el);
  return el;
});

// ---------- knobs ----------
const ARC = 270, R = 22;
const polar = (a) => [29 + R * Math.sin(a), 29 - R * Math.cos(a)];
const arc = (from, to) => {
  const [x0, y0] = polar(from), [x1, y1] = polar(to);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${R} ${R} 0 ${to - from > Math.PI ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};
/** A knob turning the control `paramOf()` names now: dragged up and down, a double click its first value. */
/** A knob; `many()` (when given and it answers) the controls a drag moves together instead: each by the same amount
 *  ('offset'), or all to the first one's value moved ('set'). */
function makeKnob(paramOf, name, into, many) {
  const el = document.createElement('div');
  el.className = 'knob';
  el.innerHTML = `<svg viewBox="0 0 58 58"><path class="track-arc" fill="none" stroke="#c4c9cd" stroke-width="4" stroke-linecap="round"/><path class="val-arc" fill="none" stroke-width="4" stroke-linecap="round"/><circle cx="29" cy="29" r="16" fill="var(--knob)" stroke="var(--knob-hi)" stroke-width="2"/><line class="ptr" x1="29" y1="29" x2="29" y2="15" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></svg><span class="v"></span><span class="n">${name}</span>`;
  el.querySelector('.track-arc').setAttribute('d', arc(-ARC / 2 * Math.PI / 180, ARC / 2 * Math.PI / 180));
  el.addEventListener('pointerdown', (e) => {
    const group = many?.();
    if (group) {
      const { how, params } = group, y0 = e.clientY, v0s = params.map(val);
      el.setPointerCapture(e.pointerId); params.forEach((p) => plugin.begin(p.id));
      const move = (m) => {
        const d = ((y0 - m.clientY) / 150) * (params[0].max - params[0].min);
        params.forEach((p, j) => put(p, (how === 'offset' ? v0s[j] : v0s[0]) + d));
      };
      const up = () => { params.forEach((p) => plugin.end(p.id)); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
      return;
    }
    const p = paramOf(), y0 = e.clientY, v0 = val(p);
    el.setPointerCapture(e.pointerId); plugin.begin(p.id);
    const move = (m) => put(p, v0 + ((y0 - m.clientY) / 150) * (p.max - p.min));
    const up = () => { plugin.end(p.id); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  });
  el.addEventListener('dblclick', () => { const p = paramOf(); tap(p, p.init); });
  $(into).append(el);
  return el;
}
/** A knob drawn at its control's value, its arc in `color`. */
function paintKnob(el, p, color) {
  const f = (val(p) - p.min) / (p.max - p.min || 1);
  const a0 = -ARC / 2 * Math.PI / 180, a = a0 + f * ARC * Math.PI / 180;
  el.querySelector('.val-arc').setAttribute('d', f > 0.005 ? arc(a0, a) : '');
  el.querySelector('.val-arc').setAttribute('stroke', color);
  el.querySelector('.ptr').setAttribute('transform', `rotate(${(a * 180) / Math.PI} 29 29)`);
}
// SHIFT + Knob 1: the shown value of all active steps offset; SHIFT + Knob 2: set (the drum keys are no steps')
const activeSteps = () => Array.from({ length: N }, (_, j) => j).filter((j) => val(stepParam(j)) > 0.5);
const allActive = (i) => () => {
  if (!shift || i > 1 || (cur === 2 && TRACKS[2].mode === 1)) return null;
  const params = activeSteps().map(knobParam);
  return params.length ? { how: i === 0 ? 'offset' : 'set', params } : null;
};
const knobs = Array.from({ length: N }, (_, i) => makeKnob(() => knobParam(i), i + 1, 'knobs', allActive(i)));
// the knobs for all, as on the hardware's left
const GLOBALS = ['swing', 'randomness', 'probability'].map((name) => ({ p: P(`global/${name}`), el: makeKnob(() => P(`global/${name}`), name.toUpperCase(), 'globals') }));

// ---------- steps ----------
let tieFrom = -1;
const steps = Array.from({ length: N }, (_, i) => {
  const el = document.createElement('button');
  el.className = 'step'; el.textContent = i + 1;
  el.addEventListener('click', () => {
    // LST STEP, then a step: the strip's length ends there
    if (last) { tap(lenOf(cur), i + 1); last = false; draw(); return; }
    if (chaining === cur) { addToChain(cur, i); draw(); return; }
    if (saving) { saveOn(cur, i); saving = false; draw(); return; }
    if (projecting) { plugin.loadPreset(i); projecting = false; draw(); return; }
    if (shift) { if (i === 0) clearPattern(cur, false); if (i === 1) clearPattern(cur, true); if (i === 8) tap(LOOPER, val(LOOPER) > 0.5 ? 0 : 1); if (i === 13) tap(WAIT, val(WAIT) > 0.5 ? 0 : 1); if (i === 15 && cur === 2) tap(POLY, val(POLY) > 0.5 ? 0 : 1); shift = false; draw(); return; }
    if (cur < 2) selStep[cur] = i;
    // a tied step clicked: untied (its tie ends before it)
    if (cur < 2 && val(inPat(cur, `tie/${i}`)) > 0.5) { tap(inPat(cur, `tie/${i}`), 0); return; }
    const p = stepParam(i); tap(p, val(p) > 0.5 ? 0 : 1);
  });
  // pressed on one step, let go on a later one (as the hardware's Step + Step): the steps after it tied on to it
  el.addEventListener('pointerdown', () => { tieFrom = cur < 2 && !last && !shift && !saving && !projecting && chaining !== cur ? i : -1; });
  el.addEventListener('pointerup', () => {
    if (tieFrom < 0 || i <= tieFrom) return;
    const on = inPat(cur, `on/${tieFrom}`);
    if (val(on) < 0.5 && val(inPat(cur, `tie/${tieFrom}`)) < 0.5) tap(on, 1);
    for (let j = tieFrom + 1; j <= i; j++) tap(inPat(cur, `tie/${j}`), 1);
    tieFrom = -1;
  });
  $('steps').append(el);
  return el;
});

// ---------- pads: SEQ — an octave of keys (the selected step's note); DRUM — the sixteen tracks ----------
// the hardware's pads: the black keys above, the white below
const TOP = [1, 3, null, 6, 8, 10, null, null], BOTTOM = [0, 2, 4, 5, 7, 9, 11, 12];
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (m) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const pads = Array.from({ length: N }, (_, k) => {
  const el = document.createElement('button');
  el.className = 'pad';
  el.innerHTML = '<span class="lbl"></span><span class="m" title="mute the track">M</span>';
  el.addEventListener('pointerdown', () => {
    if (cur === 2 && !shift && !choosing && val(ROLLER) > 0 && val(LOOPER) < 0.5) { letGo(); held = k; tap(P(`DRUM/hold/T${k}`), 1); }
  });
  el.addEventListener('click', (e) => {
    if (choosing) { choosePattern(cur, k); choosing = false; draw(); return; }
    if (shift) { shifted(k); return; }
    if (cur === 2 && e.target.closest('.m')) { const p = P(`DRUM/mute/T${k}`); tap(p, val(p) > 0.5 ? 0 : 1); return; }
    if (cur === 2) { drumTrack = k; draw(); return; }
    // OCT− and OCT+: the sequencer an octave down or up
    if (k === 6 || k === 7) { const o = TRACKS[cur].octave; tap(o, val(o) + (k === 6 ? -1 : 1)); return; }
    const semi = (k < 8 ? TOP : BOTTOM)[k % 8];
    if (semi === null) return;
    const t = TRACKS[cur], root = val(P(`${t.key}/root`));
    const old = val(inPat(cur, `pitch/${selStep[cur]}`));
    // the pad's key in the octave the step is in now
    const oct = Math.floor((root + old) / 12) * 12;
    tap(inPat(cur, `pitch/${selStep[cur]}`), oct + semi - root);
  });
  $('pads').append(el);
  return el;
});
// a track's name: General MIDI's drum on its key (35–81), else the key's name
const GM = { 35: 'BD2', 36: 'BD', 37: 'RS', 38: 'SD', 39: 'CP', 40: 'SD2', 41: 'LT2', 42: 'CH', 43: 'LT', 44: 'PH', 45: 'MT2', 46: 'OH', 47: 'MT', 48: 'HT2', 49: 'CR', 50: 'HT', 51: 'RD', 52: 'CHN', 53: 'BEL', 54: 'TAM', 55: 'SPL', 56: 'COW', 57: 'CR2', 58: 'VIB', 59: 'RD2', 60: 'BNG', 61: 'BNG2', 62: 'CNG', 63: 'CNG2', 64: 'CNG3', 65: 'TIM', 66: 'TIM2', 67: 'AGO', 68: 'AGO2', 69: 'CAB', 70: 'MRC', 71: 'WHS', 72: 'WHL', 73: 'GUI', 74: 'GUL', 75: 'CLV', 76: 'WB', 77: 'WB2', 78: 'CUI', 79: 'CUL', 80: 'TRI', 81: 'TRO', 82: 'SHK' };
const drumKey = (t) => val(P(`DRUM/note/T${t}`));
const drumName = (t) => GM[drumKey(t)] ?? noteName(drumKey(t));

// the root: the selected melodic strip's
const rootStep = (d) => { if (cur < 2) { const p = P(`${TRACKS[cur].key}/root`); tap(p, val(p) + d); } };
$('root-dn').onclick = () => rootStep(-1);
$('root-up').onclick = () => rootStep(1);

// SHIFT, as on the hardware: the upper pads the melodic strip's scale (Random where the hardware's user scale is), the
// lower ones its direction, triplets and rate
const SCALE_NAMES = ['CHROMATIC', 'MAJOR', 'MINOR', 'DORIAN', 'MIXOLYDIAN', 'HARM MINOR', 'BLUES'];
const SHIFTED = [...SCALE_NAMES, 'RANDOM', 'FORWARD', 'REVERSE', 'ALTERNATE', 'TRIPLET', '1/4', '1/8', '1/16', '1/32'];
const SCALE_OF = Object.fromEntries(SCALE_NAMES.map((n, i) => [n, i]));
const SCALE_SHORT = ['', ' MAJ', ' MIN', ' DOR', ' MIX', ' HMIN', ' BLUES'];
const DIRECTION_OF = { FORWARD: 0, REVERSE: 1, ALTERNATE: 2, RANDOM: 3 };
const RATE_OF = { '1/4': 0, '1/8': 1, '1/16': 2, '1/32': 3 };
function shifted(k) {
  const t = TRACKS[cur], what = SHIFTED[k];
  if (what in DIRECTION_OF) tap(t.direction, DIRECTION_OF[what]);
  else if (what in RATE_OF) tap(t.rate, RATE_OF[what]);
  else if (what === 'TRIPLET') tap(t.triplet, val(t.triplet) > 0.5 ? 0 : 1);
  else if (what in SCALE_OF && t.scale) tap(t.scale, SCALE_OF[what]);
}
$('shift').onclick = () => { shift = chaining < 0 && !shift; chaining = -1; choosing = false; projecting = false; draw(); };
let last = false;
// SAVE, then a step: the shown pattern saved on that pattern (as the hardware's Save + Step)
let saving = false;
$('save').onclick = () => { saving = !saving; last = false; shift = false; projecting = false; draw(); };
// PROJECT, then a step: that project loaded (as the hardware's PROJECT + a step) — Tristep's presets, by their order;
// the step of the one loaded lit
const PROJECT = P('global/project');
let projecting = false;
$('project').onclick = () => { projecting = !projecting; saving = false; last = false; shift = false; chaining = -1; choosing = false; draw(); };
const R16 = Array.from({ length: N }, (_, i) => i);
// every control of a strip's pattern, by its path below the pattern; the steps' on/off first
const FIELDS = (k) => (k < 2
  ? ['on', 'pitch', 'velocity', 'gate', 'tie'].flatMap((f) => R16.map((i) => `${f}/${i}`))
  : ['tracks', 'velocity'].flatMap((f) => R16.flatMap((t) => R16.map((i) => `${f}/T${t}/${i}`))));
const isStep = (rest) => rest.startsWith('on/') || rest.startsWith('tie/') || rest.startsWith('tracks/');
const inPattern = (k, q, rest) => P(`${TRACKS[k].key}/P${q}/${rest}`);
// SHIFT + Step 1: the whole pattern back as it began; SHIFT + Step 2: its steps off, their values kept
function clearPattern(k, stepsOnly) {
  for (const rest of FIELDS(k)) if (!stepsOnly || isStep(rest)) { const p = inPattern(k, pat(k), rest); if (val(p) !== p.init) tap(p, p.init); }
}
function saveOn(k, q) {
  if (q === pat(k)) return;
  for (const rest of FIELDS(k)) { const from = val(inPattern(k, pat(k), rest)), to = inPattern(k, q, rest); if (val(to) !== from) tap(to, from); }
}
$('last').onclick = () => { last = !last; projecting = false; draw(); };
const ARROWS = ['▶', '◀', '⇄', '?'];
const rateText = (t) => `${['1/4', '1/8', '1/16', '1/32'][val(t.rate)]}${val(t.triplet) > 0.5 ? 'T' : ''} ${ARROWS[val(t.direction)]}${t.scale ? SCALE_SHORT[val(t.scale)] : ''}`;

const zones = ROLLS.map((name, i) => {
  const el = document.createElement('button');
  el.textContent = name;
  el.onclick = () => {
    if (val(ROLLER) === i + 1) { tap(ROLLER, 0); return; }
    tap(ROLLER_ON, cur); tap(ROLLER, i + 1);
  };
  $('roller').append(el);
  return el;
});
let held = -1;
const letGo = () => { if (held >= 0) { tap(P(`DRUM/hold/T${held}`), 0); held = -1; } };
document.addEventListener('pointerup', letGo);

// ---------- drawing ----------
const notesOf = (ch) => D.bargraphs.map((b, i) => [norm(b.path), i]).filter(([p]) => p.startsWith(`notes${ch}/`));
const NOTE_BG = [notesOf(1), notesOf(2)];
// each melodic step's key as it plays — Faust's (root, octave, scale): the page computes no note
const keyOf = (c, i) => Math.round(bars[bgIndex.get(`SEQ${c + 1}/keys/k${i}`)] ?? 0);
const DRUM_BG = Array.from({ length: 128 }, (_, m) => bgIndex.get(`drumnotes/n${m}`));
function sounding(c) { for (const [p, i] of NOTE_BG[c]) if (bars[i] > 0) return Number(p.slice(p.indexOf('/n') + 2)); return -1; }

let queued = false;
function draw() { if (!queued) { queued = true; requestAnimationFrame(paint); } }
function paint() {
  queued = false;
  const t = TRACKS[cur];
  $('tempo').textContent = tempo > 0 ? Math.round(tempo) : '---';
  $('led-play').className = playing ? 'on' : '';
  $('shift').classList.toggle('on', shift);
  $('last').classList.toggle('on', last);
  $('save').classList.toggle('on', saving);
  $('project').classList.toggle('on', projecting);
  zones.forEach((z, i) => z.classList.toggle('on', val(ROLLER) === i + 1));
  $('mode-roller').classList.toggle('on', val(LOOPER) < 0.5);
  $('mode-looper').classList.toggle('on', val(LOOPER) > 0.5);
  const oct = cur < 2 ? val(t.octave) : 0;
  $('root').textContent = cur < 2 ? noteName(val(P(`${t.key}/root`))) + (oct ? ` ${oct > 0 ? '+' : ''}${oct}` : '') : '--';
  document.documentElement.style.setProperty('--c', t.color);

  TRACKS.forEach((tr, k) => {
    const el = strips[k];
    el.classList.toggle('sel', k === cur);
    el.querySelector('.name').classList.toggle('on', (k === cur && choosing) || k === chaining);
    // the pattern asked for; blinking until it plays
    el.querySelector('.lcd b').textContent = String(pat(k) + 1).padStart(2, ' ');
    el.querySelector('.lcd').classList.toggle('pending', !chained(k) && val(WAIT) > 0.5 && playing && Math.round(bars[tr.playing] ?? 0) !== pat(k));
    el.querySelectorAll('[data-m]').forEach((m) => m.classList.toggle('on', m.dataset.m === tr.modes[tr.mode]));
    el.classList.toggle('muted', val(tr.mute) > 0.5);
    el.querySelector('.info').textContent = rateText(tr);
    el.querySelector('.chain').textContent = k === chaining || chained(k) ? chainText(k) : '';
  });

  const len = Math.round(val(lenOf(cur))), now = playing ? Math.round(bars[markerOf(cur)] || 0) - 1 : -1;
  steps.forEach((el, i) => {
    el.classList.toggle('tied', cur < 2 && chaining !== cur && !projecting && val(inPat(cur, `tie/${i}`)) > 0.5);
    // (SHIFT: the steps' settings — 9 the Looper, 14 waiting to load)
    el.classList.toggle('on', projecting ? val(PROJECT) === i : shift ? (i === 8 && val(LOOPER) > 0.5) || (i === 13 && val(WAIT) > 0.5) || (i === 15 && cur === 2 && val(POLY) > 0.5) : chaining === cur ? t.chain.slice(0, Math.round(val(t.chainLength))).some((p) => val(p) === i) : val(stepParam(i)) > 0.5);
    el.classList.toggle('now', !projecting && i === now);
    el.classList.toggle('sel', cur < 2 && i === selStep[cur]);
    el.classList.toggle('off', !projecting && i >= len);
    el.style.setProperty('--c', t.color);
  });

  knobs.forEach((el, i) => {
    const p = knobParam(i), v = val(p);
    paintKnob(el, p, t.color);
    const mode = t.modes[t.mode];
    el.querySelector('.v').textContent = cur === 2 ? (mode === 'note' ? noteName(v) : v) : mode === 'pitch' ? noteName(keyOf(cur, i)) : mode === 'gate' ? `${v}%` : v;
    el.querySelector('.n').textContent = cur === 2 && mode === 'note' ? drumName(i) : i + 1;
  });

  for (const g of GLOBALS) { paintKnob(g.el, g.p, 'var(--red)'); g.el.querySelector('.v').textContent = `${val(g.p)}%`; }

  const playingKey = cur < 2 ? sounding(cur) : -1;
  const selKey = cur < 2 ? keyOf(cur, selStep[cur]) : -1;
  pads.forEach((el, k) => {
    el.style.setProperty('--c', t.color);
    el.classList.toggle('drum', cur === 2 && !shift);
    el.classList.toggle('shifted', shift);
    el.classList.toggle('pattern', choosing);
    if (choosing) {
      // the pattern asked for framed (blinking until it plays), the one playing lit
      const asked = pat(cur), now = Math.round(bars[t.playing] ?? 0);
      el.classList.remove('empty', 'muted', 'drum');
      el.querySelector('.lbl').textContent = String(k + 1);
      el.classList.toggle('sel', k === asked);
      el.classList.toggle('pending', k === asked && playing && now !== asked);
      el.classList.toggle('hit', playing && k === now);
      return;
    }
    el.classList.remove('pending');
    if (shift) {
      const what = SHIFTED[k];
      el.classList.remove('muted', 'hit');
      el.querySelector('.lbl').textContent = what ?? '';
      el.classList.toggle('empty', what === null || (cur === 2 && what in SCALE_OF));
      el.classList.toggle('sel', (what in SCALE_OF && t.scale && val(t.scale) === SCALE_OF[what]) || (what in DIRECTION_OF && val(t.direction) === DIRECTION_OF[what]) || (what in RATE_OF && val(t.rate) === RATE_OF[what]) || (what === 'TRIPLET' && val(t.triplet) > 0.5));
      return;
    }
    if (cur === 2) {
      el.classList.remove('empty');
      el.querySelector('.lbl').textContent = drumName(k);
      el.classList.toggle('muted', val(P(`DRUM/mute/T${k}`)) > 0.5);
      el.classList.toggle('sel', k === drumTrack);
      el.classList.toggle('hit', bars[DRUM_BG[drumKey(k)]] > 0);
      return;
    }
    if (k === 6 || k === 7) {
      el.classList.remove('empty', 'muted', 'hit', 'sel');
      el.querySelector('.lbl').textContent = k === 6 ? 'OCT−' : 'OCT+';
      return;
    }
    const semi = (k < 8 ? TOP : BOTTOM)[k % 8];
    el.classList.toggle('empty', semi === null);
    el.querySelector('.lbl').textContent = semi === null ? '' : NAMES[semi % 12];
    el.classList.remove('muted');
    el.classList.toggle('sel', semi !== null && ((selKey % 12) + 12) % 12 === semi % 12 && (semi !== 12 || false));
    el.classList.toggle('hit', semi !== null && playingKey >= 0 && playingKey % 12 === semi % 12 && semi !== 12);
  });
}
draw();
