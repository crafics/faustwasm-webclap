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
    // (a control's module names its last group alone where that is unique: the drum steps' is "T 0", not DRUM/tracks/T 0)
    const want = norm(path);
    const id = byPath.get(want) ?? [...byPath].find(([k]) => want.endsWith('/' + k))?.[1];
    assert.ok(id !== undefined, `no control ${path}`);
    pending.push({ time: 0, type: 'param', id, value });
  };
  host.activate(SR, FRAMES); host.startProcessing();
  /** Plays from sixteenth `from` for `sixteenths` (the transport running, or standing): each note with its place. */
  const play = (sixteenths, { from = 0, playing = true } = {}) => {
    const notes = [];
    const blocks = Math.ceil((sixteenths / 4) * (60 / BPM) * SR / FRAMES);
    for (let b = 0; b < blocks; b++) {
      const beats = from / 4 + (b * FRAMES * BPM) / 60 / SR;
      host.setTransport(playing, BPM, beats);
      host.process(pending.splice(0));
      for (const n of host.sentNotes()) notes.push({ at: +(beats * 4).toFixed(2), type: n.type, ch: n.channel + 1, key: n.key, vel: n.velocity });
    }
    return notes;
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
  p.set('SEQ1/steps/on/0', 1); p.set('SEQ1/steps/on/6', 1);
  const n = ons(p.play(16));
  assert.deepEqual(n.map((x) => [x.ch, x.key]), [[1, 48], [1, 48]]);
  near(n[0].at, 0, 'step 1'); near(n[1].at, 6, 'step 7');
});

test('SEQ1: a step\'s pitch and the root set its key', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/steps/on/0', 1); p.set('SEQ1/steps/pitch/0', 7);
  p.set('SEQ1/steps/on/1', 1); p.set('SEQ1/steps/pitch/1', -12);
  assert.deepEqual(ons(p.play(4)).map((x) => x.key), [55, 36]);
  p.set('SEQ1/root', 60);
  assert.deepEqual(ons(p.play(4, { from: 16 })).map((x) => x.key), [67, 48]);
});

test('SEQ1: a step\'s velocity is the note\'s', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/steps/on/0', 1); p.set('SEQ1/steps/velocity/0', 64);
  const [n] = ons(p.play(2));
  assert.ok(Math.abs(n.vel - 64 / 127) < 0.01, `velocity ${n.vel}`);
});

test('SEQ1: the gate ends the note inside its step', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/steps/on/0', 1); p.set('SEQ1/steps/gate/0', 25);
  p.set('SEQ1/steps/on/4', 1); p.set('SEQ1/steps/gate/4', 75);
  const offs = p.play(8).filter((x) => x.type === 'off').map((x) => x.at);
  near(offs[0], 0.25, 'gate 25%'); near(offs[1], 4.75, 'gate 75%');
});

test('SEQ1: the length loops the pattern', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/steps/on/0', 1); p.set('SEQ1/steps/on/5', 1); p.set('SEQ1/length', 4);
  // step 6 lies past the loop: never heard; step 1 every fourth sixteenth
  ons(p.play(16)).forEach((x, i) => near(x.at, i * 4, `round ${i + 1}`));
  assert.equal(ons(p.play(16, { from: 16 })).length, 4);
});

test('SEQ2 plays on channel 2, apart from SEQ1', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/steps/on/0', 1); p.set('SEQ2/steps/on/2', 1); p.set('SEQ2/root', 36);
  assert.deepEqual(ons(p.play(4)).map((x) => [x.ch, x.key]), [[1, 48], [2, 36]]);
});

test('DRUM: each track plays its key on channel 10 — General MIDI\'s 36–51 at first', { timeout: 20000 }, async () => {
  const p = await plugin();
  for (let t = 0; t < 16; t++) p.set(`DRUM/tracks/T${t}/${t}`, 1);
  const n = ons(p.play(16));
  assert.deepEqual(n.map((x) => [x.ch, x.key]), Array.from({ length: 16 }, (_, t) => [10, 36 + t]));
  n.forEach((x, t) => near(x.at, t, `track ${t + 1}`));
});

test('DRUM: a track\'s note knob sets its key', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('DRUM/tracks/T2/0', 1); p.set('DRUM/note/T2', 60);
  assert.deepEqual(ons(p.play(2)).map((x) => x.key), [60]);
});

test('DRUM: two tracks on one key play one note, the louder', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('DRUM/tracks/T0/0', 1); p.set('DRUM/velocity/T0', 40);
  p.set('DRUM/tracks/T1/0', 1); p.set('DRUM/note/T1', 36); p.set('DRUM/velocity/T1', 120);
  const n = ons(p.play(2));
  assert.equal(n.length, 1);
  assert.ok(Math.abs(n[0].vel - 120 / 127) < 0.01, `velocity ${n[0].vel}`);
});

test('DRUM: a track\'s velocity, and the length looping all tracks', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('DRUM/tracks/T0/0', 1); p.set('DRUM/velocity/T0', 30); p.set('DRUM/length', 8);
  const n = ons(p.play(16));
  assert.equal(n.length, 2);
  near(n[1].at, 8, 'second round');
  assert.ok(Math.abs(n[0].vel - 30 / 127) < 0.01, `velocity ${n[0].vel}`);
});

test('a standing transport plays nothing; stopping ends a sounding note', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/steps/on/0', 1); p.set('SEQ1/steps/gate/0', 100);
  assert.deepEqual(p.play(4, { playing: false }), []);
  assert.equal(ons(p.play(0.5)).length, 1);
  const after = p.play(1, { from: 0.5, playing: false });
  assert.ok(after.some((x) => x.type === 'off' && x.key === 48), 'the note ends with the transport');
});

test('a jump in the song lands on its step', { timeout: 20000 }, async () => {
  const p = await plugin();
  p.set('SEQ1/steps/on/3', 1); p.set('SEQ1/steps/on/11', 1);
  const n = ons(p.play(4, { from: 10 }));
  assert.equal(n.length, 1);
  near(n[0].at, 11, 'step 12 after a jump to sixteenth 11');
});

test('the presets: House and Broken load and play Lino Drum\'s kit', { timeout: 20000 }, async () => {
  const p = await plugin();
  const found = p.host.presets();
  assert.deepEqual(found.presets.map((x) => x.name), ['House', 'Broken']);
  assert.ok(p.host.loadPreset(found.presets[0]));
  const keys = new Set(ons(p.play(16)).map((x) => x.key));
  for (const k of [36, 82, 39, 63, 42, 46]) assert.ok(keys.has(k), `House plays key ${k}: ${[...keys]}`);
  assert.ok(p.host.loadPreset(found.presets[1]));
  const broken = new Set(ons(p.play(16, { from: 16 })).map((x) => x.key));
  assert.ok(broken.has(38) && broken.has(60) && !broken.has(82), `Broken: ${[...broken]}`);
});
