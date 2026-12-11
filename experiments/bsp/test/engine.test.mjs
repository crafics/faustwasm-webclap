// Tristep's engine: what it plays, played by a CLAP host in Node (webclap-host) on its own transport.
// Run after `node experiments/bsp/build.mjs`:  node --test experiments/bsp/test/engine.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ClapHost } from 'file:///C:/Users/Mani%20Weber/Projects/faustwave/faustwave-ide/packages/webclap-host/dist/index.js';

const BUNDLE = readFileSync(new URL('../out/tristep.wclap.tar.gz', import.meta.url));
const SR = 48000, FRAMES = 128, BPM = 120;

/** A fresh plugin; `set(path, value)` by the control's path (spaces and underscores left out: "T 0" is T0). */
async function plugin() {
  const host = await ClapHost.loadBundle(BUNDLE);
  const norm = (s) => s.replace(/[\s_]+/g, '');
  const byPath = new Map(host.params.map((p) => [norm(`${p.module}/${p.name}`), p.id]));
  const pending = [];
  const set = (path, value) => {
    // (a control's module names its last group alone where that is unique: the drum steps' is "T 0", not DRUM/P0/tracks/T 0)
    const want = norm(path);
    const id = byPath.get(want) ?? [...byPath].find(([k]) => want.endsWith('/' + k))?.[1];
    assert.ok(id !== undefined, `no control ${path}`);
    pending.push({ time: 0, type: 'param', id, value });
  };
  host.activate(SR, FRAMES); host.startProcessing();
  /** Plays from sixteenth `from` for `sixteenths` (the transport running, or standing): each note with its place. */
  let carried = [];
  const play = (sixteenths, { from = 0, playing = true } = {}) => {
    const notes = carried.filter((x) => x.at >= from - 0.05);
    const blocks = Math.ceil((sixteenths / 4) * (60 / BPM) * SR / FRAMES);
    for (let b = 0; b < blocks; b++) {
      const beats = from / 4 + (b * FRAMES * BPM) / 60 / SR;
      host.setTransport(playing, BPM, beats);
      host.process(pending.splice(0));
      for (const n of host.sentNotes()) notes.push({ at: +(beats * 4).toFixed(2), type: n.type, ch: n.channel + 1, key: n.key, vel: n.velocity });
    }
    // (the last block reaches a hair past the end: a note that begins on the end is the next window's — kept for it)
    const late = (x) => x.type === 'on' && x.at >= from + sixteenths - 0.05;
    carried = notes.filter(late);
    return notes.filter((x) => !late(x));
  };
  return { host, set, play };
}
const ons = (notes) => notes.filter((n) => n.type === 'on');
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.1, `${what}: ${a}, not ${b}`);

test('an empty pattern plays nothing', { timeout: 20000 }, async () => {
  const p = await plugin();
  assert.deepEqual(p.play(16), []);
});

test('SEQ1: a step on plays the root on channel 1, on its sixteenth', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P0/on/6', 1);
  const n = ons(p.play(16));
  assert.deepEqual(n.map((x) => [x.ch, x.key]), [[1, 48], [1, 48]]);
  near(n[0].at, 0, 'step 1'); near(n[1].at, 6, 'step 7');
});

test('SEQ1: a step\'s pitch and the root set its key', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P0/pitch/0', 7);
  p.set('SEQ1/P0/on/1', 1); p.set('SEQ1/P0/pitch/1', -12);
  assert.deepEqual(ons(p.play(4)).map((x) => x.key), [55, 36]);
  p.set('SEQ1/root', 60);
  assert.deepEqual(ons(p.play(4, { from: 16 })).map((x) => x.key), [67, 48]);
});

test('SEQ1: a step\'s velocity is the note\'s', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P0/velocity/0', 64);
  const [n] = ons(p.play(2));
  assert.ok(Math.abs(n.vel - 64 / 127) < 0.01, `velocity ${n.vel}`);
});

test('SEQ1: the gate ends the note inside its step', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P0/gate/0', 25);
  p.set('SEQ1/P0/on/4', 1); p.set('SEQ1/P0/gate/4', 75);
  const offs = p.play(8).filter((x) => x.type === 'off').map((x) => x.at);
  near(offs[0], 0.25, 'gate 25%'); near(offs[1], 4.75, 'gate 75%');
});

test('SEQ1: the length loops the pattern', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P0/on/5', 1); p.set('SEQ1/length', 4);
  // step 6 lies past the loop: never heard; step 1 every fourth sixteenth
  ons(p.play(16)).forEach((x, i) => near(x.at, i * 4, `round ${i + 1}`));
  assert.equal(ons(p.play(16, { from: 16 })).length, 4);
});

test('SEQ2 plays on channel 2, apart from SEQ1', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ2/P0/on/2', 1); p.set('SEQ2/root', 36);
  assert.deepEqual(ons(p.play(4)).map((x) => [x.ch, x.key]), [[1, 48], [2, 36]]);
});

test('DRUM: each track plays its key on channel 10 — General MIDI\'s 36–51 at first', { timeout: 20000 }, async () => {
  const p = await plugin();
  for (let t = 0; t < 16; t++) p.set(`DRUM/P0/tracks/T${t}/${t}`, 1);
  const n = ons(p.play(16));
  assert.deepEqual(n.map((x) => [x.ch, x.key]), Array.from({ length: 16 }, (_, t) => [10, 36 + t]));
  n.forEach((x, t) => near(x.at, t, `track ${t + 1}`));
});

test('DRUM: a track\'s note knob sets its key', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('DRUM/P0/tracks/T2/0', 1); p.set('DRUM/note/T2', 60);
  assert.deepEqual(ons(p.play(2)).map((x) => x.key), [60]);
});

test('DRUM: two tracks on one key play one note, the louder', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('DRUM/P0/tracks/T0/0', 1); p.set('DRUM/P0/velocity/T0/0', 40);
  p.set('DRUM/P0/tracks/T1/0', 1); p.set('DRUM/note/T1', 36); p.set('DRUM/P0/velocity/T1/0', 120);
  const n = ons(p.play(2));
  assert.equal(n.length, 1);
  assert.ok(Math.abs(n[0].vel - 120 / 127) < 0.01, `velocity ${n[0].vel}`);
});

test("DRUM: a step's velocity, and the length looping all tracks", { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('DRUM/P0/tracks/T0/0', 1); p.set('DRUM/P0/velocity/T0/0', 30); p.set('DRUM/length', 8);
  const n = ons(p.play(16));
  assert.equal(n.length, 2);
  near(n[1].at, 8, 'second round');
  assert.ok(Math.abs(n[0].vel - 30 / 127) < 0.01, `velocity ${n[0].vel}`);
});

test('a standing transport plays nothing; stopping ends a sounding note', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P0/gate/0', 100);
  assert.deepEqual(p.play(4, { playing: false }), []);
  assert.equal(ons(p.play(0.5)).length, 1);
  const after = p.play(1, { from: 0.5, playing: false });
  assert.ok(after.some((x) => x.type === 'off' && x.key === 48), 'the note ends with the transport');
});

test('a jump in the song lands on its step', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/3', 1); p.set('SEQ1/P0/on/11', 1);
  const n = ons(p.play(4, { from: 10 }));
  assert.equal(n.length, 1);
  near(n[0].at, 11, 'step 12 after a jump to sixteenth 11');
});

test('the presets: House and Broken load and play Lino Drum\'s kit', { timeout: 20000 }, async () => {
  const p = await plugin();
  const found = p.host.presets();
  assert.deepEqual(found.presets.map((x) => x.name).slice(0, 2), ['House', 'Broken']);
  assert.ok(p.host.loadPreset(found.presets[0]));
  const drums = (n) => ons(n).filter((x) => x.ch === 10);   // (a project's lines play on channels 1 and 2)
  const keys = new Set(drums(p.play(16)).map((x) => x.key));
  for (const k of [36, 82, 39, 63, 42, 46]) assert.ok(keys.has(k), `House plays key ${k}: ${[...keys]}`);
  assert.ok(p.host.loadPreset(found.presets[1]));
  const broken = new Set(drums(p.play(16, { from: 16 })).map((x) => x.key));
  assert.ok(broken.has(38) && broken.has(60) && !broken.has(82), `Broken: ${[...broken]}`);
});

// ---- mutes ----------------------------------------------------------------------------------------------------------
test('MUTE: a muted sequencer is silent, the others play on', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ2/P0/on/0', 1); p.set('DRUM/P0/tracks/T0/0', 1);
  p.set('SEQ1/mute', 1);
  assert.deepEqual(ons(p.play(2)).map((x) => x.ch).sort(), [10, 2]);
  p.set('SEQ1/mute', 0); p.set('DRUM/mute', 1);
  assert.deepEqual(ons(p.play(2, { from: 16 })).map((x) => x.ch).sort(), [1, 2]);
});

test('MUTE: a muted drum track is silent, the other tracks play on', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('DRUM/P0/tracks/T0/0', 1); p.set('DRUM/P0/tracks/T2/0', 1); p.set('DRUM/mute/T0', 1);
  assert.deepEqual(ons(p.play(2)).map((x) => x.key), [38]);
});

// ---- swing ----------------------------------------------------------------------------------------------------------
test('SWING: 75 % sets every second sixteenth half a sixteenth late, the others on time', { timeout: 20000 }, async () => {
  const p = await plugin();
  for (const s of [0, 1, 2, 3]) p.set(`SEQ1/P0/on/${s}`, 1);
  p.set('global/swing', 75);
  const at = ons(p.play(4)).map((x) => x.at);
  assert.equal(at.length, 4);
  near(at[0], 0, 'step 1'); near(at[1], 1.5, 'step 2, swung'); near(at[2], 2, 'step 3'); near(at[3], 3.5, 'step 4, swung');
});

test('SWING: 62 % is a quarter of a sixteenth late; the drums swing too', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/1', 1); p.set('DRUM/P0/tracks/T0/3', 1); p.set('global/swing', 62);
  const n = ons(p.play(4));
  near(n[0].at, 1.24, 'SEQ1 step 2'); near(n[1].at, 3.24, 'DRUM step 4');
});

// ---- probability ----------------------------------------------------------------------------------------------------
test('PROBABILITY: 0 % plays nothing, 50 % some of the steps — not all, not none', { timeout: 20000 }, async () => {
  const p = await plugin();
  for (let s = 0; s < 16; s++) p.set(`SEQ1/P0/on/${s}`, 1);
  p.set('global/probability', 0);
  assert.equal(ons(p.play(16)).length, 0);
  p.set('global/probability', 50);
  const n = ons(p.play(64, { from: 16 })).length;
  assert.ok(n > 15 && n < 49, `of 64 steps at 50 %: ${n}`);
});

test('PROBABILITY: each drum track throws its own die', { timeout: 20000 }, async () => {
  const p = await plugin();
  for (let s = 0; s < 16; s++) { p.set(`DRUM/P0/tracks/T0/${s}`, 1); p.set(`DRUM/P0/tracks/T2/${s}`, 1); }
  p.set('global/probability', 50);
  const n = ons(p.play(64));
  const steps = (key) => n.filter((x) => x.key === key).map((x) => Math.round(x.at)).join();
  assert.notEqual(steps(36), steps(38), 'the two tracks play other steps');
});

// ---- randomness -----------------------------------------------------------------------------------------------------
test('RANDOMNESS: 0 % plays the steps in order, 100 % at random — every one a step of the pattern', { timeout: 20000 }, async () => {
  const p = await plugin();
  for (let s = 0; s < 16; s++) { p.set(`SEQ1/P0/on/${s}`, 1); p.set(`SEQ1/P0/pitch/${s}`, s); }
  const inOrder = ons(p.play(16)).map((x) => x.key - 48);
  assert.deepEqual(inOrder, Array.from({ length: 16 }, (_, s) => s));
  p.set('global/randomness', 100);
  const random = ons(p.play(32, { from: 16 })).map((x) => x.key - 48);
  assert.equal(random.length, 32);
  assert.ok(random.every((s) => s >= 0 && s < 16), `steps: ${random}`);
  assert.notDeepEqual(random.slice(0, 16), inOrder, 'not in order');
});

test('RANDOMNESS keeps within the length', { timeout: 20000 }, async () => {
  const p = await plugin();
  for (let s = 0; s < 16; s++) { p.set(`SEQ1/P0/on/${s}`, 1); p.set(`SEQ1/P0/pitch/${s}`, s); }
  p.set('SEQ1/length', 4); p.set('global/randomness', 100);
  const steps = ons(p.play(32)).map((x) => x.key - 48);
  assert.ok(steps.every((s) => s < 4), `steps: ${steps}`);
  assert.ok(new Set(steps).size > 1, 'more than one step');
});

test('DRUM: each step its own velocity, each track its own steps\' velocities', { timeout: 20000 }, async () => {
  const p = await plugin();
  for (const s of [0, 4, 8]) { p.set(`DRUM/P0/tracks/T0/${s}`, 1); p.set(`DRUM/P0/tracks/T2/${s}`, 1); }
  p.set('DRUM/P0/velocity/T0/0', 127); p.set('DRUM/P0/velocity/T0/4', 64); p.set('DRUM/P0/velocity/T0/8', 20);
  p.set('DRUM/P0/velocity/T2/4', 10);
  const n = ons(p.play(12));
  const vel = (key) => n.filter((x) => x.key === key).map((x) => Math.round(x.vel * 127));
  assert.deepEqual(vel(36), [127, 64, 20]);
  assert.deepEqual(vel(38), [100, 10, 100]);
});

// ---- rate and direction ---------------------------------------------------------------------------------------------
/** SEQ1 with all sixteen steps on, each step's pitch its number: the keys played say the steps (48 + step). */
async function numbered(len = 16) {
  const p = await plugin();
  for (let s = 0; s < 16; s++) { p.set(`SEQ1/P0/on/${s}`, 1); p.set(`SEQ1/P0/pitch/${s}`, s); }
  p.set('SEQ1/length', len);
  return p;
}
const stepsOf = (notes) => ons(notes).map((x) => x.key - 48);

test('RATE: 1/4, 1/8, 1/16, 1/32 — a step four, two, one, half a sixteenth long', { timeout: 20000 }, async () => {
  for (const [rate, span] of [[0, 4], [1, 2], [2, 1], [3, 0.5]]) {
    const p = await numbered();
    p.set('SEQ1/rate', rate);
    const n = ons(p.play(8));
    assert.equal(n.length, 8 / span, `rate ${rate}: ${n.length} notes`);
    n.forEach((x, i) => { near(x.at, i * span, `rate ${rate}, step ${i + 1}`); assert.equal(x.key - 48, i); });
  }
});

test('RATE: triplets — three steps in the time of two', { timeout: 20000 }, async () => {
  const p = await numbered();
  p.set('SEQ1/triplet', 1);
  const n = ons(p.play(4));
  assert.equal(n.length, 6);
  n.forEach((x, i) => near(x.at, (i * 2) / 3, `triplet step ${i + 1}`));
});

test('RATE: the gate is a part of the step at any rate', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P0/gate/0', 50); p.set('SEQ1/rate', 0);
  const off = p.play(4).find((x) => x.type === 'off');
  near(off.at, 2, 'half of a quarter');
});

test('RATE: each sequencer its own — SEQ1 in eighths, DRUM in sixteenths', { timeout: 20000 }, async () => {
  const p = await plugin();
  for (let s = 0; s < 4; s++) { p.set(`SEQ1/P0/on/${s}`, 1); p.set(`DRUM/P0/tracks/T0/${s}`, 1); }
  p.set('SEQ1/rate', 1);
  const n = ons(p.play(4));
  assert.deepEqual(n.filter((x) => x.ch === 1).map((x) => Math.round(x.at)), [0, 2]);
  assert.deepEqual(n.filter((x) => x.ch === 10).map((x) => Math.round(x.at)), [0, 1, 2, 3]);
});

test('DIRECTION: reverse plays the pattern from its last step back', { timeout: 20000 }, async () => {
  const p = await numbered(4);
  p.set('SEQ1/direction', 1);
  assert.deepEqual(stepsOf(p.play(8)), [3, 2, 1, 0, 3, 2, 1, 0]);
});

test('DIRECTION: alternate goes there and back, the ends once', { timeout: 20000 }, async () => {
  const p = await numbered(4);
  p.set('SEQ1/direction', 2);
  assert.deepEqual(stepsOf(p.play(10)), [0, 1, 2, 3, 2, 1, 0, 1, 2, 3]);
});

test('DIRECTION: random plays steps of the pattern, not in order', { timeout: 20000 }, async () => {
  const p = await numbered(8);
  p.set('SEQ1/direction', 3);
  const steps = stepsOf(p.play(32));
  assert.equal(steps.length, 32);
  assert.ok(steps.every((s) => s < 8), `steps: ${steps}`);
  assert.notDeepEqual(steps.slice(0, 8), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.ok(new Set(steps).size >= 5, `steps: ${steps}`);
});

test('DIRECTION: the drums turn too', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('DRUM/P0/tracks/T0/0', 1); p.set('DRUM/P0/tracks/T2/3', 1); p.set('DRUM/length', 4); p.set('DRUM/direction', 1);
  assert.deepEqual(ons(p.play(4)).map((x) => x.key), [38, 36]);
});

test('SWING at another rate: every second step late, by a part of its own length', { timeout: 20000 }, async () => {
  const p = await numbered();
  p.set('SEQ1/rate', 1); p.set('global/swing', 75);
  const at = ons(p.play(8)).map((x) => x.at);
  near(at[0], 0, 'step 1'); near(at[1], 3, 'step 2: an eighth late by half an eighth'); near(at[2], 4, 'step 3');
});

// ---- scales and octaves ---------------------------------------------------------------------------------------------
/** The twelve semitones of an octave (and a step below and above it) as SEQ1 plays them in a scale. */
async function inScale(scale, pitches) {
  const p = await plugin();
  pitches.forEach((x, s) => { p.set(`SEQ1/P0/on/${s}`, 1); p.set(`SEQ1/P0/pitch/${s}`, x); });
  p.set('SEQ1/length', pitches.length); p.set('SEQ1/scale', scale);
  return ons(p.play(pitches.length)).map((x) => x.key - 48);
}
const OCTAVE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

test('SCALE: chromatic plays every semitone', { timeout: 20000 }, async () => {
  assert.deepEqual(await inScale(0, OCTAVE), OCTAVE);
});

test('SCALE: each scale sets a semitone off it down to its next note', { timeout: 30000 }, async () => {
  const want = {
    1: [0, 0, 2, 2, 4, 5, 5, 7, 7, 9, 9, 11],     // major
    2: [0, 0, 2, 3, 3, 5, 5, 7, 8, 8, 10, 10],    // minor
    3: [0, 0, 2, 3, 3, 5, 5, 7, 7, 9, 10, 10],    // dorian
    4: [0, 0, 2, 2, 4, 5, 5, 7, 7, 9, 10, 10],    // mixolydian
    5: [0, 0, 2, 3, 3, 5, 5, 7, 8, 8, 8, 11],     // harmonic minor
    6: [0, 0, 0, 3, 3, 5, 6, 7, 7, 7, 10, 10],    // blues
  };
  for (const [scale, keys] of Object.entries(want)) assert.deepEqual(await inScale(Number(scale), OCTAVE), keys, `scale ${scale}`);
});

test('SCALE: below the root and an octave up the scale holds too', { timeout: 20000 }, async () => {
  // minor: B below the root is B♭, C# an octave up is C, E two octaves down is E♭
  assert.deepEqual(await inScale(2, [-1, 13, -20]), [-2, 12, -21]);
});

test('OCTAVE: a sequencer an octave up or two down — the other one stays, the drums too', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ2/P0/on/0', 1); p.set('DRUM/P0/tracks/T0/0', 1);
  p.set('SEQ1/octave', 1); p.set('SEQ2/octave', -2);
  const n = ons(p.play(2));
  assert.deepEqual(n.map((x) => [x.ch, x.key]).sort((a, b) => a[0] - b[0]), [[1, 60], [2, 24], [10, 36]]);
});

test('SCALE is a sequencer\'s own: SEQ2 stays chromatic', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P0/pitch/0', 1);
  p.set('SEQ2/P0/on/0', 1); p.set('SEQ2/P0/pitch/0', 1);
  p.set('SEQ1/scale', 1);
  assert.deepEqual(ons(p.play(2)).map((x) => [x.ch, x.key]).sort(), [[1, 48], [2, 49]]);
});

// ---- patterns -------------------------------------------------------------------------------------------------------
test('PATTERNS: each of the sixteen keeps its own steps; the one asked for plays', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P1/on/4', 1); p.set('SEQ1/P15/on/8', 1); p.set('SEQ1/P15/pitch/8', 12);
  assert.deepEqual(ons(p.play(16)).map((x) => x.at), [0]);
  p.set('SEQ1/pattern', 15);
  const n = ons(p.play(16, { from: 16 }));
  assert.deepEqual(n.map((x) => [Math.round(x.at), x.key]), [[24, 60]]);
});

test('PATTERNS: asked for while playing, the next comes in at the end of the one playing', { timeout: 20000 }, async () => {
  const p = await plugin();
  for (const s of [0, 4, 8, 12]) p.set(`SEQ1/P0/on/${s}`, 1);
  p.set('SEQ1/P1/on/2', 1); p.set('SEQ1/P1/pitch/2', 7);
  const first = ons(p.play(6));                     // P0 plays: steps 1, 5
  assert.deepEqual(first.map((x) => Math.round(x.at)), [0, 4]);
  p.set('SEQ1/pattern', 1);                         // asked for at the 7th sixteenth
  const rest = ons(p.play(26, { from: 6 }));
  // P0 to its end (steps 9, 13), then P1 from the bar's start: its step 3
  assert.deepEqual(rest.map((x) => [Math.round(x.at), x.key]), [[8, 48], [12, 48], [18, 55]]);
});

test('PATTERNS: with a shorter length the change comes at the end of the length', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/length', 4);
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P1/on/1', 1); p.set('SEQ1/P1/pitch/1', 2);
  ons(p.play(1));
  p.set('SEQ1/pattern', 1);
  const n = ons(p.play(7, { from: 1 }));
  assert.deepEqual(n.map((x) => [Math.round(x.at), x.key]), [[5, 50]]);
});

test('PATTERNS: while the transport stands the change is at once', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P3/on/0', 1); p.set('SEQ1/P3/pitch/0', 5);
  p.play(1, { playing: false });
  p.set('SEQ1/pattern', 3);
  p.play(1, { playing: false });
  assert.deepEqual(ons(p.play(2)).map((x) => x.key), [53]);
});

test('PATTERNS: each sequencer its own — the drums\' patterns too', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P2/on/0', 1); p.set('SEQ1/P2/pitch/0', 1);
  p.set('DRUM/P0/tracks/T0/0', 1); p.set('DRUM/P2/tracks/T2/0', 1); p.set('DRUM/P2/velocity/T2/0', 50);
  p.set('DRUM/pattern', 2);
  p.play(1, { playing: false });
  const n = ons(p.play(2));
  assert.deepEqual(n.map((x) => [x.ch, x.key]).sort((a, b) => a[0] - b[0]), [[1, 48], [10, 38]]);
  assert.equal(Math.round(n.find((x) => x.ch === 10).vel * 127), 50);
});

// ---- Roller/Looper ------------------------------------------------------------------------------------------------
/** SEQ1 numbered, played to its 6th step; then the strip touched at a rate (1 = 1/4 … 4 = 1/32). */
async function looped(rate, on = 0, mode = 1) {
  const p = await numbered();
  p.play(5);
  p.set('global/roller mode', mode); p.set('global/roller on', on); p.set('global/roller', rate);
  return p;
}

test('LOOPER 1/4 on SEQ1: the four steps from where it was, again and again; let go — where the song is', { timeout: 20000 }, async () => {
  const p = await looped(1);
  assert.deepEqual(stepsOf(p.play(7.5, { from: 5 })), [5, 6, 7, 8, 5, 6, 7, 8]);
  p.set('global/roller', 0);                         // let go halfway into a step: the song's next one
  assert.deepEqual(stepsOf(p.play(3.5, { from: 12.5 })), [13, 14, 15]);
});

test('LOOPER 1/8 and 1/16: two steps, one', { timeout: 20000 }, async () => {
  assert.deepEqual(stepsOf((await looped(2)).play(6, { from: 5 })), [5, 6, 5, 6, 5, 6]);
  assert.deepEqual(stepsOf((await looped(3)).play(4, { from: 5 })), [5, 5, 5, 5]);
});

test('LOOPER 1/32: the step twice in its time', { timeout: 20000 }, async () => {
  const n = ons((await looped(4)).play(2, { from: 5 }));
  assert.deepEqual(n.map((x) => x.key - 48), [5, 5, 5, 5]);
  assert.deepEqual(n.map((x) => Math.round(x.at * 2) / 2), [5, 5.5, 6, 6.5]);
});

test('LOOPER: only the sequencer it is on — SEQ2 and the drums play on', { timeout: 20000 }, async () => {
  const p = await looped(3, 1);                      // on SEQ2: SEQ1 goes on
  assert.deepEqual(stepsOf(p.play(3, { from: 5 })), [5, 6, 7]);
});

/** Drum track t hits on step t: its key (36 + t) says the step. */
async function drumSteps() {
  const p = await plugin();
  for (let t = 0; t < 16; t++) p.set(`DRUM/P0/tracks/T${t}/${t}`, 1);
  return p;
}
const drumStepsOf = (notes) => ons(notes).filter((x) => x.ch === 10).map((x) => x.key - 36);

test('LOOPER on DRUM: its steps loop', { timeout: 20000 }, async () => {
  const p = await drumSteps();
  p.play(4);
  p.set('global/roller mode', 1); p.set('global/roller on', 2); p.set('global/roller', 2);
  p.set('DRUM/hold/T9', 1);                          // a pad held rolls nothing in the Looper
  assert.deepEqual(drumStepsOf(p.play(6, { from: 4 })), [4, 5, 4, 5, 4, 5]);
});

test('ROLLER: a pad held on DRUM — its track hits on each of the rate\'s notes; the rest plays on, unlooped', { timeout: 20000 }, async () => {
  const p = await drumSteps();
  p.set('DRUM/note/T3', 70);                         // the rolled track on a key of its own
  p.play(4);
  p.set('global/roller on', 2); p.set('global/roller', 3); p.set('DRUM/hold/T3', 1);
  const n = ons(p.play(4, { from: 4 })).filter((x) => x.ch === 10);
  assert.deepEqual(n.filter((x) => x.key === 70).map((x) => Math.round(x.at)), [4, 5, 6, 7]);
  assert.deepEqual(n.filter((x) => x.key !== 70).map((x) => x.key - 36), [4, 5, 6, 7]);
  p.set('global/roller', 4);
  assert.deepEqual(ons(p.play(1.25, { from: 8 })).filter((x) => x.key === 70).map((x) => Math.round(x.at * 2) / 2), [8, 8.5, 9], '1/32: two a sixteenth');
  p.set('DRUM/hold/T3', 0);
  assert.equal(ons(p.play(2, { from: 9.25 })).filter((x) => x.key === 70).length, 0, 'let go: T3 has no steps there');
});

test('ROLLER: a pad held does nothing while the strip is untouched', { timeout: 20000 }, async () => {
  const p = await drumSteps();
  p.set('DRUM/note/T3', 70); p.set('DRUM/hold/T3', 1);
  assert.deepEqual(ons(p.play(8)).filter((x) => x.key === 70).map((x) => Math.round(x.at)), [3]);
});

test("ROLLER on SEQ1: the step it was on, again on each of the rate's notes — let go, where the song is", { timeout: 20000 }, async () => {
  const p = await looped(3, 0, 0);                   // 1/16: the step each sixteenth
  assert.deepEqual(stepsOf(p.play(3.5, { from: 5 })), [5, 5, 5, 5]);
  p.set('global/roller', 0);
  assert.deepEqual(stepsOf(p.play(2.5, { from: 8.5 })), [9, 10]);
  const q = await looped(1, 0, 0);                   // 1/4: the step each beat
  assert.deepEqual(ons(q.play(8, { from: 5 })).map((x) => [x.key - 48, Math.round(x.at)]), [[5, 5], [5, 9]]);
});

test('ROLLER is the strip as it begins', { timeout: 20000 }, async () => {
  const p = await plugin();
  const mode = p.host.params.find((x) => /roller mode/.test(x.name));
  assert.equal(mode.init, 0);
});

// ---- chains ---------------------------------------------------------------------------------------------------------
/** SEQ1 four steps long; pattern q's first step on, its key q semitones up — a note says its pattern. */
async function patterns() {
  const p = await plugin();
  p.set('SEQ1/length', 4);
  for (let q = 0; q < 4; q++) { p.set(`SEQ1/P${q}/on/0`, 1); p.set(`SEQ1/P${q}/pitch/0`, q); }
  return p;
}
const chainOf = (p, list, seq = 'SEQ1') => { list.forEach((q, j) => p.set(`${seq}/chain/${j}`, q)); p.set(`${seq}/chain length`, list.length); };

test('CHAIN: its patterns one after the other, again and again', { timeout: 20000 }, async () => {
  const p = await patterns();
  chainOf(p, [0, 0, 2, 1]);
  assert.deepEqual(stepsOf(p.play(32)), [0, 0, 2, 1, 0, 0, 2, 1]);
});

test('CHAIN: none (0 long) — the pattern asked for; from the song\'s start the chain\'s first again', { timeout: 20000 }, async () => {
  const p = await patterns();
  p.set('SEQ1/pattern', 3);
  chainOf(p, [1, 2]);
  p.set('SEQ1/chain length', 0);
  assert.deepEqual(stepsOf(p.play(8)), [3, 3]);
  p.set('SEQ1/chain length', 2);
  assert.deepEqual(stepsOf(p.play(12, { from: 8 })), [1, 2, 1], 'the chain from the third pattern on…');
  assert.deepEqual(stepsOf(p.play(12)), [1, 2, 1], '…and back at its start (a jump while playing)');
});

test('CHAIN: each sequencer its own — the drums\' too', { timeout: 20000 }, async () => {
  const p = await patterns();
  chainOf(p, [1, 3]);
  for (let q = 0; q < 3; q++) p.set(`DRUM/P${q}/tracks/T${q}/0`, 1);
  p.set('DRUM/length', 4);
  chainOf(p, [2, 0, 1], 'DRUM');
  const n = ons(p.play(12));
  assert.deepEqual(n.filter((x) => x.ch === 1).map((x) => x.key - 48), [1, 3, 1]);
  assert.deepEqual(n.filter((x) => x.ch === 10).map((x) => x.key - 36), [2, 0, 1]);
});

// ---- the transport stopped and started again ----------------------------------------------------------------------
test('STOP, back to the start, PLAY: its first step sounds', { timeout: 20000 }, async () => {
  const p = await numbered();
  p.play(4);
  p.play(1, { playing: false });                     // stopped at the start a while
  assert.deepEqual(stepsOf(p.play(4)), [0, 1, 2, 3]);
});

test('STOP halfway into the first step, back to its start, PLAY: it sounds again', { timeout: 20000 }, async () => {
  const p = await numbered();
  assert.deepEqual(stepsOf(p.play(0.9)), [0]);
  p.play(0.5, { playing: false });
  assert.deepEqual(stepsOf(p.play(2)), [0, 1]);
});

// ---- ties -----------------------------------------------------------------------------------------------------------
/** SEQ1: step 1 on (5 semitones up), steps 2–4 tied on to it, step 5 on (7 up). */
async function tied() {
  const p = await plugin();
  p.set('SEQ1/P0/on/0', 1); p.set('SEQ1/P0/pitch/0', 5);
  for (const i of [1, 2, 3]) p.set(`SEQ1/P0/tie/${i}`, 1);
  p.set('SEQ1/P0/on/4', 1); p.set('SEQ1/P0/pitch/4', 7);
  return p;
}

test('TIE: steps tied on are one note — the first step\'s, to the last one\'s gate', { timeout: 20000 }, async () => {
  const p = await tied();
  const n = p.play(6).filter((x) => x.ch === 1);
  assert.deepEqual(ons(n).map((x) => [Math.round(x.at), x.key]), [[0, 53], [4, 55]]);
  const off = n.find((x) => x.type === 'off' && x.key === 53);
  assert.ok(off && off.at > 3.3 && off.at < 3.7, `the tied note ends halfway into step 4: ${off?.at}`);
});

test('TIE: swung, it stays one note', { timeout: 20000 }, async () => {
  const p = await tied();
  p.set('global/swing', 75);
  assert.deepEqual(ons(p.play(6)).map((x) => x.key), [53, 55]);
});

test('TIE: the die of its first step — at probability 0 the tie plays not at all', { timeout: 20000 }, async () => {
  const p = await tied();
  p.set('global/probability', 0);
  assert.deepEqual(ons(p.play(6)), []);
});

test('TIE: none — each step its own (the steps tied to are off: silent)', { timeout: 20000 }, async () => {
  const p = await tied();
  for (const i of [1, 2, 3]) p.set(`SEQ1/P0/tie/${i}`, 0);
  const n = p.play(6).filter((x) => x.ch === 1);
  assert.deepEqual(ons(n).map((x) => [Math.round(x.at), x.key]), [[0, 53], [4, 55]]);
  const off = n.find((x) => x.type === 'off' && x.key === 53);
  assert.ok(off && off.at < 0.7, `step 1 alone: its own gate — off at ${off?.at}`);
});

// ---- wait to load ---------------------------------------------------------------------------------------------------
test('WAIT TO LOAD off: a pattern asked for plays at once, on the step the song is on', { timeout: 20000 }, async () => {
  const p = await plugin();
  for (const s of [0, 4, 8, 12]) p.set(`SEQ1/P0/on/${s}`, 1);
  for (const s of [0, 4, 8, 12]) { p.set(`SEQ1/P1/on/${s + 2}`, 1); p.set(`SEQ1/P1/pitch/${s + 2}`, 7); }
  p.set('global/wait to load', 0);
  assert.deepEqual(stepsOf(p.play(6)), [0, 0]);     // P0: steps 1, 5
  p.set('SEQ1/pattern', 1);
  // P1 at once: its steps 7, 11, 15 — not P0's 9, 13
  assert.deepEqual(ons(p.play(10, { from: 6 })).map((x) => [Math.round(x.at), x.key - 48]), [[6, 7], [10, 7], [14, 7]]);
});

test('WAIT TO LOAD is on as Tristep begins: the change waits for the pattern\'s end', { timeout: 20000 }, async () => {
  const p = await plugin();
  assert.equal(p.host.params.find((x) => /wait to load/.test(x.name)).init, 1);
});

// ---- polyrhythm -----------------------------------------------------------------------------------------------------
/** Tracks 1–3 three, four, five steps long, each hitting its first step (keys 36, 37, 38). */
async function poly(on) {
  const p = await plugin();
  [3, 4, 5].forEach((len, t) => { p.set(`DRUM/P0/tracks/T${t}/0`, 1); p.set(`DRUM/length/T${t}`, len); });
  p.set('DRUM/polyrhythm', on);
  return p;
}
const hitsOf = (notes, key) => ons(notes).filter((x) => x.ch === 10 && x.key === key).map((x) => Math.round(x.at));

test('POLYRHYTHM: each track loops its own length (the manual\'s 3 × 4 × 5)', { timeout: 20000 }, async () => {
  const n = (await poly(1)).play(20);
  assert.deepEqual(hitsOf(n, 36), [0, 3, 6, 9, 12, 15, 18]);
  assert.deepEqual(hitsOf(n, 37), [0, 4, 8, 12, 16]);
  assert.deepEqual(hitsOf(n, 38), [0, 5, 10, 15]);
});

test('POLYRHYTHM off: the tracks\' lengths wait — all the pattern\'s', { timeout: 20000 }, async () => {
  const n = (await poly(0)).play(20);
  for (const key of [36, 37, 38]) assert.deepEqual(hitsOf(n, key), [0, 16]);
});

test('POLYRHYTHM: a pattern asked for comes in at the end of the longest track', { timeout: 20000 }, async () => {
  const p = await poly(1);
  for (let t = 3; t < 16; t++) p.set(`DRUM/length/T${t}`, 5); // the longest five steps (the pattern sixteen)
  p.set('DRUM/P1/tracks/T5/0', 1);                  // pattern 2: key 41 on its first step
  p.play(2);
  p.set('DRUM/pattern', 1);
  assert.deepEqual(hitsOf(p.play(10, { from: 2 }), 41), [5, 10]);
});

// ---- projects -------------------------------------------------------------------------------------------------------
test('PROJECTS: Tristep\'s presets, in order, each setting its number — the page\'s PROJECT + a step', { timeout: 20000 }, async () => {
  const p = await plugin();
  const found = p.host.presets().presets;
  assert.deepEqual(found.map((x) => x.name), ['House', 'Broken', 'Techno', 'Electro']);
  const project = p.host.params.find((x) => /global/.test(x.module) && x.name === 'project').id;
  for (const [k, preset] of found.entries()) { assert.ok(p.host.loadPreset(preset)); p.play(1); assert.equal(p.host.value(project), k, preset.name); }
});

test('PROJECTS: each plays all three — SEQ1 under the kit, SEQ2 over it, DRUM on Lino Drum\'s; the fill on the fourth bar', { timeout: 30000 }, async () => {
  for (const preset of (await plugin()).host.presets().presets) {
    const p = await plugin();
    assert.ok(p.host.loadPreset(preset));
    const n = ons(p.play(64));
    const of = (ch) => n.filter((x) => x.ch === ch);
    assert.ok(of(1).length && of(1).every((x) => x.key >= 48 && x.key < 60), `${preset.name}: SEQ1 ${of(1).map((x) => x.key)}`);
    assert.ok(of(2).length && of(2).every((x) => x.key >= 72), `${preset.name}: SEQ2 ${of(2).map((x) => x.key)}`);
    const bar = (b) => of(10).filter((x) => x.at >= 16 * b && x.at < 16 * b + 16).map((x) => `${Math.round(x.at - 16 * b)}:${x.key}`).sort().join(' ');
    assert.equal(bar(1), bar(0), `${preset.name}: bars 1 and 2 alike`);
    assert.equal(bar(2), bar(0), `${preset.name}: bars 1 and 3 alike`);
    assert.notEqual(bar(3), bar(0), `${preset.name}: the fourth the fill`);
  }
});

test('PROJECTS: a project loaded replaces what was — a step set before is gone', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/P0/on/15', 1); p.set('SEQ1/P0/pitch/15', 5);
  assert.ok(ons(p.play(16)).some((x) => x.ch === 1 && Math.round(x.at) === 15));
  assert.ok(p.host.loadPreset(p.host.presets().presets[0]));
  assert.ok(!ons(p.play(16, { from: 16 })).some((x) => x.ch === 1 && Math.round(x.at) === 31));
});

test('PROJECTS: a project loads at once — its ten thousand controls set in a moment, not a second', { timeout: 20000 }, async () => {
  const p = await plugin();
  const found = p.host.presets().presets;
  p.host.loadPreset(found[0]);                       // (the first: the engine's code warm)
  const t = performance.now();
  for (const preset of found) assert.ok(p.host.loadPreset(preset));
  const each = (performance.now() - t) / found.length;
  assert.ok(each < 100, `${each.toFixed(1)} ms a project`);
});
