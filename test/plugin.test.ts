/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// A patch as a WebCLAP plugin sounds as it does in faustwasm: the plugin, played
// through a small CLAP host, against faustwasm's own offline processor — sample by sample, the difference 0. An
// instrument with its effect, one without an effect (the pass-through module), an effect with its input. A stolen
// voice is where it differs, on purpose: its own rule (a raised cosine over 10 ms each way), tested on its own. Then what a host asks besides the sound:
// the descriptor, the ports, the params with their text, the state.
//
// The adapter is built here (cargo, the wasm32 target; a build that is fresh takes a moment).

import { beforeAll, describe, expect, it } from 'vitest';
import { compilePlugin, faustParts, namedSource, voicesOf } from '../src/compile.js';
import { ClapHost, validate, type ClapEvent } from '@faustwave/webclap-host';
import { isDouble, nameLabel, paramId, pluginDescription, pluginModule, soundfilesOf, withTail, type FaustPart, type PluginInfo } from '../src/plugin.js';
import { faustTools } from './faust.js';
import { measureTail } from '../src/tail.js';
import { samplesBlob } from '../src/samples.js';
import { samplesFor } from '../src/build.js';
import { presetMessage, readState, valueMessage } from '../src/gui.js';
import { numberText, valueTextOf } from '../src/text.js';

const SR = 48000;
const BLOCK = 128;
const BPM = 130;
const ARGS = '-ftz 2 -double';

const SYNTH = `declare options "[nvoices:2]";
import("stdfaust.lib");
freq = hslider("freq", 440, 20, 8000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
bright = hslider("bright[unit:Hz]", 2400, 200, 9000, 1);
process = os.sawtooth(freq) : fi.lowpass(2, bright) : *(en.adsr(0.005, 0.1, 0.6, 0.15, gate) * gain) <: _, _;
effect = par(i, 2, _ <: _, de.fdelay(9600, ma.SR * 0.115) * hslider("echo", 0.3, 0, 0.9, 0.01) :> _);
`;
const PLAIN = `declare options "[nvoices:4]";
import("stdfaust.lib");
freq = hslider("freq", 440, 20, 8000, 0.01);
gate = button("gate");
vel = hslider("vel", 64, 0, 127, 1);
process = os.triangle(freq) * en.ar(0.002, 0.3, gate) * vel / 127;
`;
const EFFECT = `import("stdfaust.lib");
cut = hslider("cut[unit:Hz]", 800, 50, 5000, 1);
process = par(i, 2, fi.highpass(1, cut) : ef.cubicnl(0.3, 0));
`;

let fw: any;
let compiler: any;
let adapter: Uint8Array;
/** The single-precision adapter (Faust's default) — `adapter` is the double one, as ARGS compiles. */
let adapterSingle: Uint8Array;

beforeAll(async () => {
  ({ fw, compiler, adapter, adapterSingle } = await faustTools());
}, 180_000);

/** A patch's two Faust modules as the build makes them: an instrument's voice and effect, or the patch and a pass-through. */
const partsOf = (source: string, voices?: number): Promise<{ faust: FaustPart; effect: FaustPart }> => faustParts(fw, compiler, source, { voices: voices ?? 0, args: ARGS });

/** Decoded samples by name, as faustwasm's addSoundfiles takes them. */
type Sounds = Record<string, { sampleRate: number; audioBuffer: Float32Array[] }>;

async function bytesOf(source: string, voices?: number, extra: Partial<PluginInfo> = {}, sounds: Sounds = {}): Promise<Uint8Array<ArrayBuffer>> {
  const { faust, effect } = await partsOf(source, voices);
  const samples = samplesFor(faust.json, Object.fromEntries(Object.entries(sounds).map(([n, x]) => [n, { sampleRate: x.sampleRate, channels: x.audioBuffer }])), effect.json);
  const bytes = pluginModule(adapter, faust, effect, {
    id: 'com.example.test.patch',
    name: 'Patch',
    vendor: 'Example',
    version: '1.2.3',
    ...(voices ? { voices } : {}),
    ...extra,
  }, samples);
  expect(WebAssembly.Module.imports(new WebAssembly.Module(bytes))).toEqual([]);
  return bytes;
}
async function pluginOf(source: string, voices?: number, extra: Partial<PluginInfo> = {}, sounds: Sounds = {}): Promise<ClapHost> {
  const host = await ClapHost.load(await bytesOf(source, voices, extra, sounds));
  host.activate(SR, BLOCK, BPM);
  return host;
}

interface Note {
  block: number;
  key: number;
  on: boolean;
}
const input = (c: number, i: number) => (i % 9000 === 0 ? 0.9 : 0) + 0.2 * Math.sin((2 * Math.PI * (110 + 55 * c) * i) / SR);

/** The largest difference between the plugin and faustwasm over `blocks`, and the reference's peak. */
async function compare(host: ClapHost, source: string, blocks: number, voices?: number, notes: Note[] = [], sounds: Sounds = {}, args = ARGS) {
  const g = voices ? new fw.FaustPolyDspGenerator() : new fw.FaustMonoDspGenerator();
  await g.compile(compiler, 'reference', source, args);
  if (Object.keys(sounds).length) g.addSoundfiles(sounds);
  const ref = voices ? await g.createOfflineProcessor(SR, BLOCK, voices) : await g.createOfflineProcessor(SR, BLOCK);
  let worst = 0;
  let peak = 0;
  for (let b = 0; b < blocks; b++) {
    const inputs = Array.from({ length: host.audioIn }, (_, c) => Float32Array.from({ length: BLOCK }, (_, i) => input(c, b * BLOCK + i)));
    for (const n of notes) if (n.block === b) n.on ? ref.keyOn(0, n.key, 100) : ref.keyOff(0, n.key, 0);
    const expected: Float32Array[] = ref.render(inputs, BLOCK);
    const events: ClapEvent[] = notes
      .filter((n) => n.block === b)
      .map((n) => ({ time: 0, type: n.on ? 'on' : 'off', key: n.key, velocity: 100 / 127 }));
    const got = host.process(events, inputs);
    expect(got.length).toBe(expected.length);
    got.forEach((ch, c) =>
      ch.forEach((v, i) => {
        worst = Math.max(worst, Math.abs(v - expected[c][i]));
        peak = Math.max(peak, Math.abs(expected[c][i]));
      }),
    );
  }
  return { worst, peak };
}

describe("single precision (Faust's default, no -double): the plugin sounds as faustwasm's float build", () => {
  const SINGLE = '-ftz 2';
  const single = async (source: string, voices?: number) => {
    const { faust, effect } = await faustParts(fw, compiler, source, { voices: voices ?? 0, args: SINGLE });
    const host = await ClapHost.load(pluginModule(adapterSingle, faust, effect, { id: 'com.example.single', name: 'S', vendor: 'E', version: '1', ...(voices ? { voices } : {}) }, []));
    host.activate(SR, BLOCK, BPM);
    return host;
  };
  it('an instrument with its effect: the chord, played and let go', async () => {
    const notes: Note[] = [
      { block: 0, key: 48, on: true },
      { block: 0, key: 55, on: true },
      { block: 150, key: 55, on: false },
      { block: 150, key: 48, on: false },
    ];
    const { worst, peak } = await compare(await single(SYNTH, 2), SYNTH, 300, 2, notes, {}, SINGLE);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
  }, 30_000);
  it('an effect: its input through it', async () => {
    const { worst, peak } = await compare(await single(EFFECT), EFFECT, 200, undefined, [], {}, SINGLE);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
  }, 30_000);
  it("the adapter and the patch of one precision only: a patch merged with the other's adapter is refused", async () => {
    const { faust, effect } = await faustParts(fw, compiler, EFFECT, { voices: 0, args: SINGLE });
    expect(isDouble(faust)).toBe(false);
    expect(() => pluginModule(adapter, faust, effect, { id: 'a.b', name: 'S', vendor: 'E', version: '1' }, [])).toThrow('the patch is compiled in single precision');
  }, 30_000);
});

describe('a patch as a WebCLAP plugin sounds as in faustwasm', () => {
  it('an instrument with its effect — a chord on two voices, a third note after the chord let go', async () => {
    const host = await pluginOf(SYNTH, 2);
    const notes: Note[] = [
      { block: 0, key: 48, on: true },
      { block: 0, key: 55, on: true },
      { block: 150, key: 55, on: false },
      { block: 150, key: 48, on: false },
      { block: 260, key: 64, on: true },
      { block: 330, key: 64, on: false },
    ];
    const { worst, peak } = await compare(host, SYNTH, 400, 2, notes);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
  }, 30_000);

  it('an instrument without an effect — through the pass-through module, the velocity on vel', async () => {
    const host = await pluginOf(PLAIN, 4);
    const notes: Note[] = [60, 64, 67].flatMap((key, i) => [
      { block: i * 10, key, on: true },
      { block: 120 + i * 10, key, on: false },
    ]);
    const { worst, peak } = await compare(host, PLAIN, 250, 4, notes);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
  }, 30_000);

  it('an instrument playing samples — a soundfile of two parts (stereo 48 kHz, mono 44.1 kHz), carried in the module', async () => {
    const SAMPLER = `declare options "[nvoices:2]";
import("stdfaust.lib");
freq = hslider("freq", 440, 20, 8000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
part = int(freq > 300);
at = ba.countup(1000000, gate > gate');
process = part, at : soundfile("smp[url:{'a.wav';'b.wav'}]", 2) : !, !, *(gain * gate), *(gain * gate);
`;
    const tone = (n: number, f: number, rate: number) => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * f * i) / rate) * (1 - i / n));
    const sounds: Sounds = {
      'a.wav': { sampleRate: 48000, audioBuffer: [tone(9000, 220, 48000), tone(9000, 330, 48000)] },
      'b.wav': { sampleRate: 44100, audioBuffer: [tone(7000, 550, 44100)] },
    };
    const host = await pluginOf(SAMPLER, 2, {}, sounds);
    const notes: Note[] = [
      { block: 0, key: 57, on: true },
      { block: 20, key: 67, on: true },
      { block: 50, key: 57, on: false },
      { block: 70, key: 67, on: false },
      { block: 80, key: 67, on: true },
      { block: 120, key: 67, on: false },
    ];
    const { worst, peak } = await compare(host, SAMPLER, 140, 2, notes, sounds);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
  }, 30_000);

  it("an instrument whose effect plays a sample: the effect's soundfile carried and given to the effect (faustwasm gives it to the voices alone)", async () => {
    // (the voices silent - no note; what sounds is the effect's sample, from its first frame, then its last frame held)
    const EFFECT_SAMPLER = `declare options "[nvoices:2]";
import("stdfaust.lib");
freq = hslider("freq", 440, 20, 8000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
process = os.osc(freq) * gain * gate <: _, _;
play = 0, ba.time : soundfile("fx[url:{'e.wav'}]", 1) : !, !, _;
effect = +(play), +(play);
`;
    const frames = 3000;
    const sample = Float32Array.from({ length: frames }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 330 * i) / 48000));
    const host = await pluginOf(EFFECT_SAMPLER, 2, {}, { 'e.wav': { sampleRate: 48000, audioBuffer: [sample] } });
    const blocks = Math.ceil((frames + 2 * BLOCK) / BLOCK);
    const out: number[] = [];
    for (let b = 0; b < blocks; b++) out.push(...host.process([], [])[0]);
    let worst = 0;
    out.forEach((v, i) => (worst = Math.max(worst, Math.abs(v - sample[Math.min(i, frames - 1)]))));
    expect(worst).toBeLessThan(1e-6);
  }, 30_000);

  it("the maths faustwasm gives a patch, as it computes them — abs of an int, isnan, round (half up), remainder (by that round)", async () => {
    // (-2.5 rounds to -2 in JavaScript, to -3 in libm; remainder(2.5, 1) is -0.5 by Math.round, 0.5 by IEEE)
    const MATHS = `import("stdfaust.lib");
h = hslider("h", -2.5, -5, 5, 0.5);
r = hslider("r", 2.5, -5, 5, 0.5);
process = _ <: (abs(int(_ * 10)) * 0.01), round(h) * 0.1, remainder(r, 1), ma.isnan(_) * 0.5, round(_ * 7) * 0.05 :> _;
`;
    const host = await pluginOf(MATHS);
    const { worst, peak } = await compare(host, MATHS, 40);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
  }, 30_000);

  it('a patch of 200 controls', async () => {
    const BIG = `process = _ * (${Array.from({ length: 200 }, (_, i) => `hslider("k${i}", 0.001, 0, 1, 0.001)`).join(' + ')});`;
    const host = await pluginOf(BIG);
    expect(host.params).toHaveLength(200);
    const { worst, peak } = await compare(host, BIG, 20);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
  }, 60_000);

  it('an effect — its input through it', async () => {
    const host = await pluginOf(EFFECT);
    expect([host.audioIn, host.audioOut]).toEqual([2, 2]);
    const { worst, peak } = await compare(host, EFFECT, 200);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
  }, 30_000);
});

describe("the host's transport plays Faust's MIDI sync controls", () => {
  const SYNC = `play = checkbox("play[midi:start][midi:stop]");
clk = checkbox("clk[midi:clock]");
process = clk, play;`;
  /** `blocks` blocks, one after another: the clock's channel and the play's. */
  const run = (host: ClapHost, blocks: number) => {
    const clk: number[] = [];
    const play: number[] = [];
    for (let b = 0; b < blocks; b++) {
      const out = host.process();
      clk.push(...out[0]);
      play.push(...out[1]);
    }
    return { clk, play };
  };
  /** The samples where a signal changes. */
  const edges = (x: number[]) => x.flatMap((v, i) => (i > 0 && v !== x[i - 1] ? [i] : []));

  it('[midi:start] 1 as the transport begins, [midi:stop] 0 as it ends; [midi:clock] toggles 24 times a quarter note, on its sample', async () => {
    const host = await pluginOf(SYNC);
    expect(host.params.map((p) => p.name)).toEqual(['clk', 'play']);
    // the transport plays them, no hand: a host shows them to no one (CLAP_PARAM_IS_HIDDEN)
    expect(host.params.map((p) => p.hidden)).toEqual([true, true]);
    // standing: nothing moves
    const still = run(host, 4);
    expect([...new Set(still.clk), ...new Set(still.play)]).toEqual([0, 0]);
    // 130 bpm at 48 kHz: a tick every 48000·60 / (130·24) = 923.07… samples, the first on the first sample played
    host.play(true);
    const { clk, play } = run(host, 40);
    expect(new Set(play)).toEqual(new Set([1]));
    expect(clk[0]).toBe(1);
    const period = (SR * 60) / (BPM * 24);
    expect(edges(clk)).toEqual(Array.from({ length: 5 }, (_, k) => Math.ceil((k + 1) * period)));
    // it stands again: play falls, the clock rests where it was
    host.play(false);
    const after = run(host, 4);
    expect(new Set(after.play)).toEqual(new Set([0]));
    expect(edges(after.clk)).toEqual([]);
  }, 30_000);

  describe("[midi:songpos]: the song position (MIDI's Song Position Pointer — proposed to Faust)", () => {
    const SONG = `play = checkbox("play[midi:start][midi:stop]");
clk = checkbox("clk[midi:clock]");
pos = hslider("pos[midi:songpos]", 0, 0, 1e9, 0.0001);
process = clk, play, pos;`;
    const beatsPerBlock = (BLOCK * BPM) / (60 * SR);
    /** Blocks from `beat` on, as a host gives them (its beat at each block's start): the clock's, the play's, the position's. */
    const play = (host: ClapHost, beat: number, blocks: number, jumps: Record<number, number> = {}) => {
      const [clk, on, pos]: number[][] = [[], [], []];
      for (let b = 0; b < blocks; b++) {
        if (jumps[b] !== undefined) beat = jumps[b];
        host.setTransport(true, BPM, beat);
        const out = host.process();
        clk.push(...out[0]);
        on.push(...out[1]);
        pos.push(...(out[2] ?? []));
        beat += beatsPerBlock;
      }
      return { clk, on, pos };
    };
    const ticksPerBeat = 24;
    const samplesPerBeat = (60 * SR) / BPM;

    it('from beat 0: 0, the first tick on the first sample', async () => {
      const r = play(await pluginOf(SONG), 0, 4);
      expect(r.pos[0]).toBe(0);
      expect(r.clk[0]).toBe(1);
    });

    it("from between two ticks: the next tick's place, in sixteenths — and that tick on the sample the beat reaches it", async () => {
      const r = play(await pluginOf(SONG), 1.51, 12);
      const grid = Math.ceil(1.51 * ticksPerBeat) / ticksPerBeat;
      // (read from the output: an f32)
      expect(r.pos[0]).toBeCloseTo(grid * 4, 5);
      expect(r.on[0]).toBe(1);
      const first = edges(r.clk)[0] ?? r.clk.indexOf(1);
      expect(Math.abs(first - (grid - 1.51) * samplesPerBeat)).toBeLessThanOrEqual(1);
    });

    it('played on: a sixth of a sixteenth on each tick — the place of the last tick, exact after many', async () => {
      const r = play(await pluginOf(SONG), 0, 300);
      const ticks = [0, ...edges(r.clk)];
      expect(ticks.length).toBeGreaterThan(40);
      // on each tick's sample the place of that tick: k / 6 (whole ticks counted, not sixths summed)
      ticks.forEach((t, k) => expect(r.pos[t]).toBe(Math.fround(k / 6)));
      // and between two ticks it stands
      expect(r.pos[ticks[3] + 1]).toBe(r.pos[ticks[3]]);
    });

    it('a loop jumping back to beat 0 without a stop: 0 again, a tick on the sample of the jump', async () => {
      // (block 30: the host's beat is 0 again — its loop's end)
      const r = play(await pluginOf(SONG), 0, 40, { 30: 0 });
      const jumpAt = 30 * BLOCK;
      // (the place moved on until the jump — and is 0 on its sample: a jump to a place seen before is seen)
      expect(r.pos[jumpAt - 1]).toBeGreaterThan(0);
      expect(r.pos[jumpAt]).toBe(0);
      expect(new Set(r.on.slice(jumpAt))).toEqual(new Set([1]));
      // the tick: the clock toggles on the jump's own sample
      expect(edges(r.clk)).toContain(jumpAt);
    });

    it('a patch that reads only the place (no [midi:clock] control — Faust drops an unread one): it moves on too', async () => {
      // (the ticks are cut only for a clock control; without one the place follows the host's beat at each block's
      // start — a host gives it every block, as the IDE's engine does. A measurement that gave the beat once and never
      // moved it saw the place stand, and took it for a fault — L2 of the IDE's PERFORMER-LAUF-FUNDE: none)
      const ONLY = `pos = hslider("pos[midi:songpos]", 0, 0, 1e9, 0.0001);
process = pos;`;
      const host = await pluginOf(ONLY);
      const pos: number[] = [];
      let beat = 40;
      for (let b = 0; b < 40; b++) {
        host.setTransport(true, BPM, beat);
        pos.push(...host.process()[0]);
        beat += beatsPerBlock;
      }
      expect(pos[0]).toBe(160);
      // 40 blocks on: as many sixteenths as the beats played, on the tick grid (a sixth of a sixteenth)
      const played = 40 * beatsPerBlock * 4;
      expect(pos.at(-1)!).toBeGreaterThan(160 + played - 1);
      expect(pos.at(-1)!).toBeLessThanOrEqual(160 + played + 1 / 6);
    });

    it('a jump forward: the new place; a patch without [midi:songpos] keeps its clock as before', async () => {
      const r = play(await pluginOf(SONG), 0, 20, { 10: 8 });
      expect(r.pos[10 * BLOCK]).toBe(32);
      const plain = play(await pluginOf(SYNC), 1.51, 4);
      // (no song position: the first tick as the play begins, as it always did)
      expect(plain.clk[0]).toBe(1);
    });
  });

  it('a transport event inside the block (CLAP_EVENT_TRANSPORT): play and tempo on its sample, as a host sends them', async () => {
    /** clap_event_transport at `time`: playing or not, at `bpm`. */
    const transport = (time: number, playing: boolean, bpm: number): ClapEvent => {
      const bytes = new Uint8Array(104);
      const d = new DataView(bytes.buffer);
      d.setUint32(0, 104, true);
      d.setUint32(4, time, true);
      d.setUint16(10, 9, true); // CLAP_EVENT_TRANSPORT
      d.setUint32(16, 1 | (playing ? 1 << 4 : 0), true); // has tempo, playing
      d.setFloat64(40, bpm, true);
      return { time, type: 'raw', bytes };
    };
    const host = await pluginOf(SYNC);
    // the block's transport stands; the host starts it at sample 100 of the block
    const first = host.process([transport(100, true, BPM)]);
    expect(first[1].indexOf(1)).toBe(100);
    expect(first[0].indexOf(1)).toBe(100);
    // (from the next block on the block's transport says what the host now is: playing — as a host's does)
    host.setTransport(true, BPM, 0);
    // the tempo halved on sample 100 of the next block (228 from the start): the wait for the next tick, left at the old
    // tempo, is twice as long from that sample on — the tick at 228 + (100 + fast - 228) · 2, not where the next
    // block's transport would put it (256 + (100 + fast - 256) · 2, 28 samples sooner)
    const all = [...first[0]];
    const fast = (SR * 60) / (BPM * 24);
    for (let b = 0; b < 20; b++) {
      all.push(...host.process(b === 0 ? [transport(100, true, BPM / 2)] : [])[0]);
      if (b === 0) host.setTransport(true, BPM / 2, 0);
    }
    const ticks = edges(all);
    const expected = 228 + (100 + fast - 228) * 2;
    expect(ticks[0]).toBe(100);
    expect(Math.abs(ticks.find((t) => t > 228)! - expected)).toBeLessThanOrEqual(1);
  }, 30_000);

  it("an instrument's effect: a control changed inside the block on its sample, as a voice's — the clock's ticks too", async () => {
    const source = `declare options "[nvoices:2]";
freq = hslider("freq", 440, 20, 8000, 0.01);
gate = button("gate");
process = 0 * freq * gate;
counter = +(1) ~ *(1 - button("zero"));
clk = checkbox("clk[midi:clock]");
effect = _ * 0 + counter + 1000000 * clk;`;
    const host = await pluginOf(source, 2);
    const zero = host.params.find((p) => p.name === 'zero')!.id;
    for (let b = 0; b < 3; b++) host.process();
    // 1 on sample 50, 0 on 51: the counter starts again on 50
    const out = host.process([
      { time: 50, type: 'param', id: zero, value: 1 },
      { time: 51, type: 'param', id: zero, value: 0 },
    ])[0];
    expect([out[49], out[50], out[51], out[127]]).toEqual([3 * BLOCK + 50, 1, 2, 78]);
    // the clock toggles on its tick, not at the block's start: the first tick on the first sample played, the next
    // 923.07… samples on (130 bpm at 48 kHz) — sample 27 of the eighth block
    host.play(true);
    const seen: number[] = [];
    for (let b = 0; b < 9; b++) seen.push(...host.process()[0].map((v) => (v >= 1000000 ? 1 : 0)));
    const edges = seen.flatMap((v, i) => (i > 0 && v !== seen[i - 1] ? [i] : []));
    expect(seen[0]).toBe(1);
    expect(edges[0]).toBe(Math.ceil((SR * 60) / (BPM * 24)));
  }, 30_000);

  it("a tempo ramp: each tick where the host's beats say, during it and after (the wait rescaled as the tempo moves)", async () => {
    const host = await pluginOf(SYNC);
    // 120 → 140 bpm over 2 s, block by block, then steady: 3 s
    const blocks = Math.round((3 * SR) / BLOCK);
    const clk: number[] = [];
    const ideal: number[] = [];
    let beats = 0;
    for (let b = 0; b < blocks; b++) {
      const t = (b * BLOCK) / SR;
      const bpm = t < 2 ? 120 + 10 * t : 140;
      host.setTransport(true, bpm, beats);
      clk.push(...host.process()[0]);
      // the ticks this block holds: where beats·24 passes a whole number (the first on the first sample)
      const step = bpm / 60 / SR;
      for (let k = Math.ceil(beats * 24 - 1e-9); k < (beats + BLOCK * step) * 24 - 1e-9; k++) if (k > 0) ideal.push(b * BLOCK + (k / 24 - beats) / step);
      beats += BLOCK * step;
    }
    const got = edges(clk);
    expect(got.length).toBe(ideal.length);
    // each within the sample it falls in (the adapter rounds a tick up to its sample)
    expect(Math.max(...got.map((g, k) => Math.abs(g - ideal[k])))).toBeLessThanOrEqual(1);
  }, 30_000);

  it('a patch without a clock control is not cut at the ticks — it plays as in faustwasm while the transport runs', async () => {
    const host = await pluginOf(SYNTH, 2);
    host.play(true);
    const { worst, peak } = await compare(host, SYNTH, 120, 2, [{ block: 0, key: 57, on: true }, { block: 80, key: 57, on: false }]);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
  }, 30_000);
});

describe('from a source to its plugin in one step', () => {
  it('the voices as the patch declares them, the tail measured and written in; without [nvoices] an effect', async () => {
    const built = await compilePlugin(fw, compiler, { single: adapterSingle, double: adapter }, SYNTH, { id: 'com.example.synth', name: 'Synth', vendor: 'Example', version: '1.0.0' }, { args: ARGS });
    expect(built.voices).toBe(2);
    expect(built.tail).toBeGreaterThan(0.15);
    const host = await ClapHost.load(built.module);
    host.activate(SR, BLOCK, BPM);
    expect(host.descriptor.features).toEqual(['instrument', 'synthesizer']);
    expect(host.tail()).toBe(Math.ceil(built.tail * SR));
    const { worst, peak } = await compare(host, SYNTH, 120, 2, [{ block: 0, key: 57, on: true }, { block: 80, key: 57, on: false }]);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
    // its presets carried into the plugin (they were dropped on the way once)
    const withPresets = await compilePlugin(fw, compiler, { single: adapterSingle, double: adapter }, SYNTH, { id: 'com.example.synth', presets: [{ name: 'Init', values: {} }] }, { args: ARGS });
    expect((await ClapHost.load(withPresets.module)).presets()?.presets.map((p) => p.name)).toEqual(['Init']);
    const effect = await compilePlugin(fw, compiler, { single: adapterSingle, double: adapter }, EFFECT, { id: 'com.example.fx', name: 'Fx', vendor: 'Example', version: '1.0.0' });
    expect(effect.voices).toBeUndefined();
    expect([built.description.instrument, effect.description.instrument]).toEqual([true, false]);
    // what the patch declares of itself, where nothing else is said: its name, its author as the vendor, its version
    const DECLARED = `declare name "Warm Pad";
declare author "Ada";
declare version "2.1";
declare license "CC0";
${EFFECT}`;
    const own = await compilePlugin(fw, compiler, { single: adapterSingle, double: adapter }, DECLARED, { id: 'com.example.warm-pad' }, { name: 'file-name' });
    expect(own.info).toEqual({ id: 'com.example.warm-pad', name: 'Warm Pad', vendor: 'Ada', version: '2.1' });
    expect(own.declared.license).toBe('CC0');
    expect((await ClapHost.load(own.module)).descriptor).toMatchObject({ id: 'com.example.warm-pad', name: 'Warm Pad', vendor: 'Ada', version: '2.1' });
    // what is given wins; without a declaration the name offered (a file's), then "Plugin"
    expect((await compilePlugin(fw, compiler, { single: adapterSingle, double: adapter }, DECLARED, { id: 'com.example.mine', name: 'Mine', vendor: 'Me' })).info).toMatchObject({ id: 'com.example.mine', name: 'Mine', vendor: 'Me', version: '2.1' });
    expect((await compilePlugin(fw, compiler, { single: adapterSingle, double: adapter }, EFFECT, { id: 'com.example.fx' }, { name: 'file-name' })).info).toMatchObject({ id: 'com.example.fx', name: 'file-name', vendor: 'Faust', version: '1.0.0' });
    expect((await compilePlugin(fw, compiler, { single: adapterSingle, double: adapter }, EFFECT, { id: 'com.example.fx' })).info.name).toBe('Plugin');
    // the id is the maker's to give (CLAP plugin.h: a reverse URI): none given, none made up
    await expect(compilePlugin(fw, compiler, { single: adapterSingle, double: adapter }, EFFECT)).rejects.toThrow('a plugin needs its id');
    // the voices declared the faust2xx way
    expect(voicesOf({ size: 0, inputs: 0, outputs: 1, ui: [], meta: [{ nvoices: '8' }] })).toBe(8);
    // a patch that plays a sample it was not given: said, not built silent
    await expect(compilePlugin(fw, compiler, { single: adapterSingle, double: adapter }, `process = 0, 0 : soundfile("s[url:{'x.wav'}]", 1) : !, !, _;`, { id: 'a.b', name: 'S', vendor: 'E', version: '1' })).rejects.toThrow('the patch plays "x.wav"');
    // (and one its instrument's effect plays: the effect's samples are the plugin's too)
    const N = String.fromCharCode(10);
    const effectPlays = ['declare options "[nvoices:2]";', 'import("stdfaust.lib");', 'freq = hslider("freq", 440, 20, 8000, 0.01);', 'gain = hslider("gain", 0.5, 0, 1, 0.01);', 'gate = button("gate");', 'process = os.osc(freq) * gain * gate <: _, _;', `play = 0, ba.time : soundfile("fx[url:{'e.wav'}]", 1) : !, !, _;`, 'effect = +(play), _;'].join(N);
    await expect(compilePlugin(fw, compiler, { single: adapterSingle, double: adapter }, effectPlays, { id: 'a.b', name: 'S', vendor: 'E', version: '1' })).rejects.toThrow('the patch plays "e.wav"');
  }, 60_000);
});

describe("every address starts with the patch's name — in its voice and its effect (Faust names a lone top group by itself)", () => {
  const addresses = (part: FaustPart) => {
    const out: string[] = [];
    const walk = (items: any[]) => items.forEach((it) => (it.items ? walk(it.items) : it.address && out.push(it.address)));
    walk(part.json.ui);
    return out;
  };
  const named = (source: string, name?: string) => faustParts(fw, compiler, source, { args: ARGS, ...(name ? { name } : {}) });
  const N = String.fromCharCode(10);
  const ONE_GROUP = `process = hgroup("fx", *(hslider("g", 0.5, 0, 1, 0.01)));`;
  const VOICE_AND_EFFECT = `declare name "Wander Ring";${N}declare options "[nvoices:2]";${N}import("stdfaust.lib");${N}process = hgroup("voice", os.osc(hslider("freq", 440, 20, 2000, 1)) * hslider("gain", 0.5, 0, 1, 0.01) * button("gate") * hslider("tone", 0.5, 0, 1, 0.01));${N}effect = hgroup("space", *(hslider("size", 0.5, 0, 1, 0.01)));`;

  it("a patch in one top group: its declared name in front, else the name given (a file's), else patch", async () => {
    expect(addresses((await named(`declare name "Space Box";${N}${ONE_GROUP}`)).faust)).toEqual(['/Space_Box/fx/g']);
    expect(addresses((await named(ONE_GROUP, 'Tremolo')).faust)).toEqual(['/Tremolo/fx/g']);
    expect(addresses((await named(ONE_GROUP)).faust)).toEqual(['/patch/fx/g']);
    // (the declared name wins over the one given, as Faust's own top group has it)
    expect(addresses((await named(`declare name "Space Box";${N}${ONE_GROUP}`, 'file-name')).faust)).toEqual(['/Space_Box/fx/g']);
  }, 60_000);

  it("the group put round a lone group of the patch's own says so ([fw:name] - its meta, no address's): a page draws the patch as that group, as before; round more than one thing, or a patch in its name already, nothing said", async () => {
    const marked = (part: FaustPart) => (part.json.ui[0] as any).meta?.some((m: Record<string, string>) => m.fw === 'name') ?? false;
    const lone = await named(ONE_GROUP, 'Tremolo');
    expect(lone.faust.json.ui[0].label).toBe('Tremolo');
    expect(marked(lone.faust)).toBe(true);
    // (libfaust names a top of more than one thing itself: the name's group is the patch's as ever)
    expect(marked((await named(`process = *(hslider("a", 0.5, 0, 1, 0.01)) : *(hslider("b", 0.5, 0, 1, 0.01));`, 'Two')).faust)).toBe(false);
    // (the patch writes its own name's group: left as it is)
    expect(marked((await named(`declare name "Fx";${N}process = hgroup("Fx", *(hslider("g", 0.5, 0, 1, 0.01)));`)).faust)).toBe(false);
    // an instrument's voice (freq, gain and gate beside its group: libfaust named it) unmarked; its effect, one group, marked
    const parts = await named(VOICE_AND_EFFECT.replace('process = hgroup("voice", os.osc(hslider("freq", 440, 20, 2000, 1)) * hslider("gain", 0.5, 0, 1, 0.01) * button("gate") * hslider("tone", 0.5, 0, 1, 0.01));', 'process = os.osc(hslider("freq", 440, 20, 2000, 1)) * hslider("gain", 0.5, 0, 1, 0.01) * button("gate") * hgroup("voice", hslider("tone", 0.5, 0, 1, 0.01));'));
    expect([marked(parts.faust), marked(parts.effect)]).toEqual([false, true]);
  }, 60_000);

  it("an instrument: its voice and its effect, each in one group of its own, both under the name; its voices kept", async () => {
    const parts = await named(VOICE_AND_EFFECT);
    expect(parts.voices).toBe(2);
    expect(addresses(parts.faust)).toEqual(['/Wander_Ring/voice/freq', '/Wander_Ring/voice/gain', '/Wander_Ring/voice/gate', '/Wander_Ring/voice/tone']);
    expect(addresses(parts.effect)).toEqual(['/Wander_Ring/space/size']);
  }, 60_000);

  it('a part already under the name is left as it is — no name twice (an effect grouped as v:Name/…, as the Wavetable example does)', async () => {
    const own = VOICE_AND_EFFECT.replace('effect = hgroup("space", *(hslider("size", 0.5, 0, 1, 0.01)));', 'effect = *(hslider("v:Wander Ring/h:space/size", 0.5, 0, 1, 0.01));');
    expect(addresses((await named(own)).effect)).toEqual(['/Wander_Ring/space/size']);
    const flat = `declare name "Space Box";${N}process = *(hslider("a", 0.5, 0, 1, 0.01)) : *(hslider("b", 0.5, 0, 1, 0.01));`;
    expect(addresses((await named(flat)).faust)).toEqual(['/Space_Box/a', '/Space_Box/b']);
  }, 60_000);

  it("the CLAP ids stay: a control's id is of its path without the name — automation in a DAW finds it again", async () => {
    const built = await compilePlugin(fw, compiler, { single: adapterSingle, double: adapter }, VOICE_AND_EFFECT, { id: 'com.example.ring' }, { args: ARGS });
    const ids = Object.fromEntries(built.description.params.map((p) => [p.address, p.id]));
    expect(ids['/Wander_Ring/voice/tone']).toBe(paramId(0, 'voice/tone'));
    expect(ids['/Wander_Ring/space/size']).toBe(paramId(1, 'space/size'));
    // a patch without a declared name: its file's name in front, its id of the path without it
    const plain = await compilePlugin(fw, compiler, adapter, ONE_GROUP, { id: 'com.example.plain' }, { args: ARGS, name: 'Tremolo' });
    expect(plain.description.params.map((p) => [p.address, p.id])).toEqual([['/Tremolo/fx/g', paramId(0, 'fx/g')]]);
    // an instrument without a declared name: the name given, in its voice and its effect, its ids of the paths without it
    const unnamed = await compilePlugin(fw, compiler, adapter, VOICE_AND_EFFECT.replace('declare name "Wander Ring";', ''), { id: 'com.example.ring' }, { args: ARGS, name: 'Ring' });
    expect(Object.fromEntries(unnamed.description.params.map((p) => [p.address, p.id]))).toMatchObject({ '/Ring/voice/tone': paramId(0, 'voice/tone'), '/Ring/space/size': paramId(1, 'space/size') });
    // a presets file names the address with the name; the one without is no control of the patch
    const preset = (address: string) => ({ presets: [{ name: 'P', values: { [address]: 0.7 } }] });
    await expect(compilePlugin(fw, compiler, adapter, VOICE_AND_EFFECT, { id: 'com.example.ring', ...preset('/Wander_Ring/space/size') }, { args: ARGS })).resolves.toBeTruthy();
    await expect(compilePlugin(fw, compiler, adapter, VOICE_AND_EFFECT, { id: 'com.example.ring', ...preset('/space/size') }, { args: ARGS })).rejects.toThrow('the patch has no control /space/size');
  }, 120_000);

  it("an error names the patch's own line, in a patch the name group is put around", async () => {
    const said = await faustParts(fw, compiler, namedSource(`process = hgroup("fx",${N}*(nope));`, 'A', { process: true }, false), { args: ARGS }).catch((e: Error) => e.message);
    expect(said).toMatch(/^patch:2 : ERROR : undefined symbol : nope/);
  }, 60_000);

  it('a name Faust could not take as a label: its quotes, brackets, slashes and backslashes left out', () => {
    expect(nameLabel('My "Big" [Pad]/2')).toBe('My Big Pad2');
    expect(nameLabel('[]')).toBe('patch');
    expect(namedSource('process = _;', 'A', { process: true })).toContain('process = vgroup("A", faustwave_patch.process);');
    expect(namedSource('process = _;', 'A', { process: false, effect: true })).toContain('effect = vgroup("A", faustwave_patch.effect);');
  });
});

describe('the build refuses what the adapter cannot hold (review 2026-11-20, R1)', () => {
  it('more than 65535 controls and bargraphs — its page is told their count in 16 bits (adapter/src/page.rs, gui.ts)', async () => {
    // (a patch of one control, its description made one of many: Faust compiling 65536 would take minutes)
    const { faust, effect } = await partsOf('process = hslider("c", 0, 0, 1, 0.001);', 0);
    const many = (n: number) => {
      const json = structuredClone(faust.json);
      const group = json.ui[0] as { items: Record<string, unknown>[] };
      const item = group.items[0];
      group.items = Array.from({ length: n }, (_, i) => ({ ...item, label: `c${i}`, address: `${String(item.address)}${i}` }));
      return () => pluginModule(adapter, { ...faust, json }, effect, { id: 'com.example.test.many', name: 'Many', vendor: 'Example', version: '1.0.0' });
    };
    expect(many(65536)).toThrow('65536 controls and bargraphs — a plugin has at most 65535: its page is told their count in 16 bits');
    // (at the limit, not that: whatever else it says of a description no patch has)
    let said = '';
    try {
      many(65535)();
    } catch (e) {
      said = String(e);
    }
    expect(said).not.toContain('at most 65535');
  }, 120_000);

  it('more than 8 channels a side, more than 32 voices, more than 16 soundfiles — said, never clamped', async () => {
    // (clamped, a Faust module of 9 outputs still wrote all 9: past the adapter's pointer tables into the instance)
    await expect(bytesOf('process = par(i, 9, _);')).rejects.toThrow('9 inputs — a plugin has at most 8 channels a side');
    await expect(bytesOf('process = 0 <: par(i, 9, _);')).rejects.toThrow('9 outputs — a plugin has at most 8 channels a side');
    await expect(bytesOf(PLAIN, 33)).rejects.toThrow('33 voices — an instrument has 1 to 32');
    const one = { index: 0, parts: [{ sampleRate: SR, channels: [new Float32Array(4)] }] };
    expect(() => samplesBlob(Array.from({ length: 17 }, () => one))).toThrow('17 soundfiles — a plugin carries at most 16');
    expect(() => samplesBlob(Array.from({ length: 16 }, () => one))).not.toThrow();
  }, 30_000);
});

// text.ts: the value's text a host's widget shows is the plugin's own (value_to_text) — one rule, the adapter's
describe("a value's text: valueTextOf as the plugin writes it", () => {
  it('the step\'s places always written, the unit after a space, negatives and halves rounded as the plugin rounds', async () => {
    const host = await pluginOf(`process = _ * (hslider("a", 0, -10, 10, 1) + hslider("b[unit:Hz]", 800, 20, 20000, 0.25)
      + hslider("c[unit:s]", 0.12, 0.001, 8, 0.001) + hslider("d", 0.5, -1, 1, 0.01) + nentry("e[unit:dB]", -6, -60, 6, 0.1));`);
    const step: Record<string, number> = { a: 1, b: 0.25, c: 0.001, d: 0.01, e: 0.1 };
    const unit: Record<string, string> = { b: 'Hz', c: 's', e: 'dB' };
    const values = [-10, -0.004, -0.005, 0, 0.0005, 0.125, 0.5, 0.71, 1.005, 2, 12.345, 800, 19999.875, 20000];
    for (const p of host.params) {
      for (const v of values) {
        if (v < p.min || v > p.max) continue;
        expect(valueTextOf(v, step[p.name], unit[p.name]), `${p.name} @${v}`).toBe(host.valueToText(p.id, v));
      }
    }
    expect(numberText(2, 0.001)).toBe('2.000');
    expect(numberText(0.71, 0.001)).toBe('0.710');
    // a negative value that rounds to nothing says no sign: "-0" read back is 0 and says "0" (param-conversions)
    expect(numberText(-0.24, 1)).toBe('0');
    expect(numberText(-0.004, 0.01)).toBe('0.00');
    expect(numberText(-0.6, 1)).toBe('-1');
    const d = host.params.find((p) => p.name === 'd')!;
    expect(host.valueToText(d.id, -0.004)).toBe('0.00');
    expect(host.valueToText(d.id, -0.006)).toBe('-0.01');
  }, 30_000);
});

describe('what a host asks of the plugin', () => {
  it('the descriptor and the ports say what it is', async () => {
    const synth = await pluginOf(SYNTH, 2);
    expect(synth.descriptor).toEqual({
      id: 'com.example.test.patch',
      name: 'Patch',
      vendor: 'Example',
      version: '1.2.3',
      features: ['instrument', 'synthesizer'],
    });
    expect([synth.notes, synth.audioIn, synth.audioOut]).toEqual([true, 0, 2]);
    const effect = await pluginOf(EFFECT);
    expect(effect.descriptor.features).toEqual(['audio-effect']);
    // a patch that takes no sound in is an instrument, with voices or without (as faust2clap tells a host)
    expect((await pluginOf('import("stdfaust.lib");' + String.fromCharCode(10) + 'process = os.osc(440);')).descriptor.features).toEqual(['instrument']);
    expect(effect.notes).toBe(false);
    // its description: what the patch declares (clap_plugin_descriptor.description), else empty
    expect(effect.descriptorFields('factory').description).toBe('');
    const said = await pluginOf('import("stdfaust.lib");' + String.fromCharCode(10) + 'declare description "A tone, ünd sö on.";' + String.fromCharCode(10) + 'process = os.osc(440);');
    expect(said.descriptorFields('factory').description).toBe('A tone, ünd sö on.');
    // (after its presets' table: the description and the presets both read as written)
    const both = await pluginOf(EFFECT.replace('process', 'declare description "With presets.";' + String.fromCharCode(10) + 'process'), 0, { presets: [{ name: 'A', values: {} }, { name: 'B', values: {} }] });
    expect(both.descriptorFields('factory').description).toBe('With presets.');
    expect(both.presets()?.presets.map((p) => p.name)).toEqual(['A', 'B']);
  }, 30_000);

  it("the params: the patch's controls (not those the notes and the transport play), with unit and steps", async () => {
    const host = await pluginOf(SYNTH, 2);
    expect(host.params.map((p) => [p.name, p.min, p.max, p.init, p.stepped])).toEqual([
      ['bright', 200, 9000, 2400, true],
      ['echo', 0, 0.9, 0.3, false],
    ]);
    // (CLAP_PARAM_IS_AUTOMATABLE, bit 5: a host records and plays their automation)
    expect(host.params.every((p) => p.automatable)).toBe(true);
    // a hand's controls are shown
    expect(host.params.some((p) => p.hidden)).toBe(false);
    const [bright, echo] = host.params.map((p) => p.id);
    expect(host.valueToText(bright, 2400)).toBe('2400 Hz');
    expect(host.valueToText(echo, 0.3)).toBe('0.30');
    expect(host.textToValue(bright, '1234.5 Hz')).toBe(1234.5);
    expect(host.textToValue(echo, 'loud')).toBeNull();
  }, 30_000);

it("a control's id is a hash of its path (the patch's own name not in it, an effect's marked apart)", async () => {
    const host = await pluginOf(SYNTH, 2);
    expect(host.params.map((p) => p.id)).toEqual([paramId(0, 'bright'), paramId(1, 'echo')]);
    expect(paramId(0, 'echo')).not.toBe(paramId(1, 'echo'));
    // a patch whose controls all lie in one group of their own has no root of its name: the group stays in the path
    const grouped = await pluginOf('process = _ * hslider("h:amp/level", 0.5, 0, 1, 0.01) * hslider("h:amp/trim", 1, 0, 2, 0.01);');
    expect(grouped.params.map((p) => [p.module, p.name, p.id])).toEqual([
      ['amp', 'level', paramId(0, 'amp/level')],
      ['amp', 'trim', paramId(0, 'amp/trim')],
    ]);
  }, 30_000);

  it('the state: the controls where the hand left them, found by their id after the patch changed', async () => {
    const host = await pluginOf(SYNTH, 2);
    const [bright, echo] = host.params.map((p) => p.id);
    host.flush([
      { time: 0, type: 'param', id: bright, value: 5000 },
      { time: 0, type: 'param', id: echo, value: 0.6 },
    ]);
    const saved = host.saveState()!;
    host.flush([{ time: 0, type: 'param', id: bright, value: 300 }]);
    expect(host.value(bright)).toBe(300);
    expect(host.rescansAsked).toBe(0);
    expect(host.loadState(saved)).toBe(true);
    expect([host.value(bright), host.value(echo)]).toEqual([5000, 0.6]);
    // the host is told its values changed (clap.params rescan) — clap-validator's state-reproducibility asks it
    expect(host.rescansAsked).toBe(1);
    expect(host.logs).toEqual([]);
    expect(host.loadState(new Uint8Array([1, 2, 3]))).toBe(false);
    // why, told the host (clap.log, CLAP_LOG_ERROR) — not only a `false`
    expect(host.logs).toEqual([{ severity: 3, message: 'faustwasm-webclap: state: not a state of this plugin (no FCS1 head) - the settings stay as they are' }]);
    // a state cut short changes nothing — not even the values before the cut (the host would not hear of them) — said
    host.flush([
      { time: 0, type: 'param', id: bright, value: 700 },
      { time: 0, type: 'param', id: echo, value: 0.1 },
    ]);
    expect(host.loadState(saved.slice(0, 8 + 12))).toBe(false);
    expect([host.value(bright), host.value(echo)]).toEqual([700, 0.1]);
    expect(host.rescansAsked).toBe(1);
    expect(host.logs.at(-1)).toEqual({ severity: 3, message: 'faustwasm-webclap: state: cut short - nothing of it is taken, the settings stay as they are' });
    // a control added before them: theirs come back, the new one keeps its own
    // (a control the sound uses — one it did not use, Faust would drop — and named before them: the places move)
    const grown = await pluginOf(
      SYNTH.replace('bright = ', 'drive = hslider("[0]drive", 0.2, 0, 1, 0.01);\nbright = ').replace('os.sawtooth(freq) :', 'os.sawtooth(freq) * (1 + drive) :'),
      2,
    );
    expect(grown.params.map((p) => p.name)).toEqual(['drive', 'bright', 'echo']);
    expect(grown.loadState(saved)).toBe(true);
    expect(grown.params.map((p) => [p.name, grown.value(p.id)])).toEqual([
      ['drive', 0.2],
      ['bright', 5000],
      ['echo', 0.6],
    ]);
  }, 30_000);

  it('its presets: found as a CLAP host finds them (preset discovery), loaded through clap.preset-load — the values a state would set', async () => {
    // (the controls' Faust addresses, as a .presets.json names them)
    const { faust, effect } = await partsOf(SYNTH, 2);
    const addressOf = (json: { ui: any[] }, end: string) => {
      const walk = (items: any[]): string[] => items.flatMap((it) => (it.items ? walk(it.items) : [it.address]));
      return walk(json.ui).find((a) => a.endsWith(end))!;
    };
    const [bright, echo] = [addressOf(faust.json, '/bright'), addressOf(effect.json, '/echo')];
    const presets = [
      { name: 'Init', values: {} },
      { name: 'Dark Echo', values: { [bright]: 400, [echo]: 0.8 } },
      // (beyond its range: kept in it)
      { name: 'Bright', values: { [bright]: 99999 } },
    ];
    const host = await pluginOf(SYNTH, 2, { presets });
    const found = host.presets()!;
    expect(found.providers).toEqual([{ id: 'com.example.test.patch.presets', name: 'Patch', vendor: 'Example', sameDescriptor: true }]);
    expect(found.presets.map((p) => [p.name, p.key, p.location, p.pluginIds, p.flags])).toEqual(
      presets.map((p, k) => [p.name, String(k), { kind: 1, path: null }, [{ abi: 'clap', id: 'com.example.test.patch' }], 1]),
    );
    const [brightId, echoId] = host.params.map((p) => p.id);
    expect(host.loadPreset(found.presets[1])).toBe(true);
    expect([host.value(brightId), host.value(echoId)]).toEqual([400, 0.8]);
    expect(host.toldHost.presetsLoaded).toBe(1);
    expect(host.rescansAsked).toBe(1);
    // what a preset does not name stands at its start
    expect(host.loadPreset(found.presets[0])).toBe(true);
    expect([host.value(brightId), host.value(echoId)]).toEqual([2400, 0.3]);
    expect(host.loadPreset(found.presets[2])).toBe(true);
    expect(host.value(brightId)).toBe(9000);
    // a key it does not have: refused, the host told why
    expect(host.loadPreset({ location: { kind: 1, path: null }, key: '7' })).toBe(false);
    expect(host.toldHost.presetErrors).toEqual(['OS error code 0: faustwasm-webclap: no such preset of this plugin']);
    // its page's preset bar loads one the same way — every value at once, the host told (a rescan) — in a host that
    // never asks for its presets too; one it does not have, dropped
    const paged = await pluginOf(SYNTH, 2, { presets, gui: { width: 400, height: 300 } });
    expect(paged.fromPage(presetMessage(1))).toBe(true);
    expect([paged.value(brightId), paged.value(echoId)]).toEqual([400, 0.8]);
    expect(paged.rescansAsked).toBe(1);
    expect(paged.fromPage(presetMessage(7))).toBe(false);
    // a value the page set before the preset and the host had not taken yet does not come after it
    expect(paged.fromPage(valueMessage(brightId, 1234))).toBe(true);
    expect(paged.fromPage(presetMessage(1))).toBe(true);
    paged.process();
    expect(paged.value(brightId)).toBe(400);
    // the validator's three preset tests
    const results = await validate(await bytesOf(SYNTH, 2, { presets }), { only: ['preset-discovery-crawl', 'preset-discovery-descriptor-consistency', 'preset-discovery-load'] });
    expect(results.map((r) => [r.test, r.status, r.details])).toEqual([
      ['preset-discovery-crawl', 'passed', undefined],
      ['preset-discovery-descriptor-consistency', 'passed', undefined],
      ['preset-discovery-load', 'passed', undefined],
    ]);
    // what the transport plays ([midi:start]) is left as it stands: the transport's, not a preset's
    const synced = await pluginOf(EFFECT.replace('process = ', 'run = checkbox("run[midi:start]");\nprocess = *(1 - run * 0.5) <: '), 0, { presets: [{ name: 'P', values: {} }] });
    const run = synced.params.find((p) => p.name === 'run')!;
    synced.flush([{ time: 0, type: 'param', id: run.id, value: 1 }]);
    expect(synced.value(run.id)).toBe(1);
    expect(synced.loadPreset(synced.presets()!.presets[0])).toBe(true);
    expect(synced.value(run.id)).toBe(1);
    // and what the keys play ([midi:key N]): a key held stays held — an arpeggiator's chord goes on through a preset
    const keyed = await pluginOf(EFFECT.replace('process = ', 'held = checkbox("held[midi:key 60]");\nprocess = *(1 - held * 0.5) <: '), 0, { presets: [{ name: 'P', values: {} }] });
    const held = keyed.params.find((p) => p.name === 'held')!;
    keyed.flush([{ time: 0, type: 'on', key: 60, velocity: 0.8 }]);
    expect(keyed.value(held.id)).toBeGreaterThan(0);
    expect(keyed.loadPreset(keyed.presets()!.presets[0])).toBe(true);
    expect(keyed.value(held.id)).toBeGreaterThan(0);
    // a plugin without presets offers no factory: the tests skip
    expect((await validate(await bytesOf(SYNTH, 2), { only: ['preset-discovery-crawl'] }))[0].status).toBe('skipped');
    expect((await pluginOf(SYNTH, 2)).presets()).toBeNull();
    // a preset naming a control the patch lacks, or two of one name: refused at the build
    await expect(bytesOf(SYNTH, 2, { presets: [{ name: 'X', values: { '/nope': 1 } }] })).rejects.toThrow('the patch has no control /nope');
    await expect(bytesOf(SYNTH, 2, { presets: [{ name: 'A', values: {} }, { name: 'A', values: {} }] })).rejects.toThrow('two presets share a name');
    await expect(bytesOf(SYNTH, 2, { presets: [{ name: 'A', values: {}, start: true }, { name: 'B', values: {}, start: true }] })).rejects.toThrow('two presets say "start"');
  }, 60_000);

  it('its start preset ("start": true): a new instance plays its values, kept through activate — its defaults, as CLAP asks', async () => {
    const { faust, effect } = await partsOf(SYNTH, 2);
    const addressOf = (json: { ui: any[] }, end: string) => {
      const walk = (items: any[]): string[] => items.flatMap((it) => (it.items ? walk(it.items) : [it.address]));
      return walk(json.ui).find((a) => a.endsWith(end))!;
    };
    const [bright, echo] = [addressOf(faust.json, '/bright'), addressOf(effect.json, '/echo')];
    const host = await pluginOf(SYNTH, 2, { presets: [{ name: 'Init', values: {} }, { name: 'Dark', values: { [bright]: 400, [echo]: 0.8 }, start: true }] });
    const [brightId, echoId] = host.params.map((p) => p.id);
    expect([host.value(brightId), host.value(echoId)]).toEqual([400, 0.8]);
    host.activate(SR, BLOCK, BPM);
    expect([host.value(brightId), host.value(echoId)]).toEqual([400, 0.8]);
    // (where a new instance stands is its default — clap-validator's param-default-values: a host's "reset to default" goes there)
    expect(host.params.map((p) => p.init).slice(0, 2)).toEqual([400, 0.8]);
    // none marked: the patch's own start, as before
    const plain = await pluginOf(SYNTH, 2, { presets: [{ name: 'Dark', values: { [bright]: 400 } }] });
    expect(plain.value(plain.params[0].id)).toBe(2400);
  }, 30_000);

  it('a preset holds the controls only — bargraphs keep no value; as many presets as the patch brings', async () => {
    // (two controls and 300 bargraphs: a table with a value for each bargraph too held 6 presets of them)
    const METERS = `import("stdfaust.lib");
declare name "Meters";
a = hslider("a", 0.5, 0, 1, 0.01);
b = hslider("b", 0.5, 0, 1, 0.01);
process = *(a * b) <: attach(_, (_ <: par(i, 300, abs : hbargraph("h:m/m%i", 0, 1)) :> _));
`;
    const presets = Array.from({ length: 8 }, (_, k) => ({ name: `P${k}`, values: { '/Meters/a': k / 10, '/Meters/b': (10 - k) / 10 } }));
    const host = await pluginOf(METERS, 0, { presets });
    const [a, b] = host.params.map((p) => p.id);
    expect(host.loadPreset(host.presets()!.presets[7])).toBe(true);
    expect([host.value(a), host.value(b)]).toEqual([0.7, 0.3]);
    expect(host.loadPreset(host.presets()!.presets[2])).toBe(true);
    expect([host.value(a), host.value(b)]).toEqual([0.2, 0.8]);
    // a bargraph is no control a preset names
    await expect(bytesOf(METERS, 0, { presets: [{ name: 'X', values: { '/Meters/m/m0': 1 } }] })).rejects.toThrow('the patch has no control /Meters/m/m0');
    // (a thousand: the config's tables are as long as they need — the 64 KB block held 330 of them)
    const many = Array.from({ length: 1000 }, (_, k) => ({ name: `P${k}`, values: { '/Meters/a': k / 1000 } }));
    const lots = await pluginOf(METERS, 0, { presets: many });
    expect(lots.presets()!.presets).toHaveLength(1000);
    expect(lots.loadPreset(lots.presets()!.presets[999])).toBe(true);
    expect(lots.value(a)).toBe(0.999);
  }, 60_000);

  it('no most controls: a patch of thousands builds, the last control set, read, saved and loaded as the first', async () => {
    // (1500 controls and 200 bargraphs: the 64 KB block held 401 of both. Not 2000: Faust 2.95.5 runs out of Node's
    // call stack on a sum that wide once the process has compiled the suite's patches — 2.90.19 did not)
    const WIDE = `declare name "Wide";
process = *(par(i, 1500, hslider("c%i", 0, 0, 1, 0.001)) :> _) <: attach(_, (_ <: par(i, 200, hbargraph("m%i", 0, 1)) :> _));
`;
    // (built once — Faust compiling it is most of the test's time — and played as two plugins: one saves, one loads)
    const bytes = await bytesOf(WIDE, 0);
    const played = async () => {
      const h = await ClapHost.load(bytes);
      h.activate(SR, BLOCK, BPM);
      return h;
    };
    const host = await played();
    expect(host.params).toHaveLength(1500);
    const [first, last] = [host.params[0].id, host.params[1499].id];
    host.flush([{ time: 0, type: 'param', id: first, value: 0.25 }, { time: 0, type: 'param', id: last, value: 0.75 }]);
    expect([host.value(first), host.value(last)]).toEqual([0.25, 0.75]);
    const other = await played();
    expect(other.loadState(host.saveState()!)).toBe(true);
    expect([other.value(first), other.value(last)]).toEqual([0.25, 0.75]);
  }, 120_000);

  it('latency none; the tail as long as it sounds on — measured on the built plugin, endless when it never falls silent', async () => {
    const synth = await bytesOf(SYNTH, 2);
    const { seconds, silent } = await measureTail(synth);
    expect(silent).toBe(false);
    // (the voice's release, 0.15 s, and the echo's feedback at 0.3: a few repeats)
    expect(seconds).toBeGreaterThan(0.15);
    expect(seconds).toBeLessThan(5);
    const host = await ClapHost.load(withTail(synth, seconds));
    host.activate(SR, BLOCK);
    expect(host.latency()).toBe(0);
    expect(host.tail()).toBe(Math.ceil(seconds * SR));
    expect((await measureTail(await bytesOf(EFFECT))).seconds).toBeLessThan(0.01);
    expect(await measureTail(await bytesOf('process = +~_;'))).toEqual({ seconds: -1, silent: false });
    // a level knob scales the sound, not how long it rings; at zero there is nothing to measure — said, and endless
    const quiet = await measureTail(await bytesOf(SYNTH.replace('* gain) <: _, _;', '* gain * hslider("level", 0.01, 0, 1, 0.01)) <: _, _;'), 2));
    expect(Math.abs(quiet.seconds - seconds)).toBeLessThan(0.05);
    expect(await measureTail(await bytesOf(SYNTH.replace('* gain) <: _, _;', '* gain * hslider("level", 0, 0, 1, 0.01)) <: _, _;'), 2))).toEqual({ seconds: -1, silent: true });
    // (not measured yet: endless, as configure writes it)
    const unmeasured = await ClapHost.load(synth);
    unmeasured.activate(SR, BLOCK);
    expect(unmeasured.tail()).toBe(0xffffffff);
  }, 60_000);

  it('the tail: the longest of its defaults and its presets — a preset with a long release rings on past the defaults', async () => {
    const LONG = SYNTH.replace('en.adsr(0.005, 0.1, 0.6, 0.15, gate)', 'en.adsr(0.005, 0.1, 0.6, hslider("release", 0.15, 0.01, 5, 0.01), gate)');
    const plain = await measureTail(await bytesOf(LONG, 2));
    // (the release's Faust address, as a .presets.json names it)
    const { faust } = await partsOf(LONG, 2);
    const address = (faust.json.ui as any[]).flatMap(function walk(it: any): string[] { return it.items ? it.items.flatMap(walk) : [it.address]; }).find((a) => a.endsWith('/release'))!;
    const release = (v: number) => ({ name: `release ${v}`, values: { [address]: v } });
    const long = await measureTail(await bytesOf(LONG, 2, { presets: [release(0.05), release(3)] }));
    expect(long.silent).toBe(false);
    expect(long.seconds).toBeGreaterThan(plain.seconds + 2);
    // a preset shorter than the defaults: the defaults' tail
    const short = await measureTail(await bytesOf(LONG, 2, { presets: [release(0.05)] }));
    expect(short.seconds).toBe(plain.seconds);
  }, 120_000);

  it("clap.voice-info: an instrument's voices, all usable, overlapping notes not claimed; an effect offers none", async () => {
    const synth = await pluginOf(SYNTH, 2);
    synth.activate(SR, BLOCK);
    expect(synth.voiceInfo()).toEqual({ count: 2, capacity: 2, flags: 0 });
    const mono = await pluginOf(SYNTH, 1);
    mono.activate(SR, BLOCK);
    expect(mono.voiceInfo()).toEqual({ count: 1, capacity: 1, flags: 0 });
    expect((await pluginOf(EFFECT)).voiceInfo()).toBeNull();
  }, 30_000);

  it('CLAP_PROCESS_SLEEP once quiet for longer than the tail — not a drone, not a patch the transport or a held key plays; a silent channel flagged constant', async () => {
    const built = async (source: string, voices?: number) => {
      const bytes = await bytesOf(source, voices);
      const host = await ClapHost.load(withTail(bytes, (await measureTail(bytes)).seconds));
      host.activate(SR, BLOCK);
      return host;
    };
    const blocks = (seconds: number) => Math.ceil((seconds * SR) / BLOCK);
    const noise = () => [0, 1].map(() => Float32Array.from({ length: BLOCK }, () => Math.random() - 0.5));
    const silence = () => [0, 1].map(() => new Float32Array(BLOCK));
    // an effect: awake while fed; quiet, it sleeps after its tail — and the next input wakes it
    const fx = await built(EFFECT);
    const fxTail = fx.tail()!;
    fx.process([], noise());
    expect(fx.lastStatus).toBe(1);
    const statuses: number[] = [];
    for (let k = 0; k < Math.ceil(fxTail / BLOCK) + 3; k++) {
      fx.process([], silence());
      statuses.push(fx.lastStatus);
    }
    expect(statuses.at(-1)).toBe(4);
    // (not before its tail has passed)
    expect(statuses.indexOf(4) * BLOCK).toBeGreaterThanOrEqual(fxTail - BLOCK);
    fx.process([], noise());
    expect(fx.lastStatus).toBe(1);
    // constant_mask: a channel exactly the same all through the block (a fresh plugin fed silence), never a sounding one
    // (nor the faint ring after a tail: below the tail's threshold, yet not constant)
    const fresh = await built(EFFECT);
    expect(fresh.processChecked(BLOCK, [], silence(), 0).constantMask).toBe(3n);
    expect(fresh.processChecked(BLOCK, [], noise(), 0).constantMask).toBe(0n);
    // an instrument: awake while a voice sounds, however long it is held; after its release and its effect's tail, asleep
    const synth = await built(SYNTH, 2);
    synth.process([{ time: 0, type: 'on', key: 60, velocity: 1 }]);
    for (let k = 0; k < blocks(2); k++) synth.process();
    expect(synth.lastStatus).toBe(1);
    synth.process([{ time: 0, type: 'off', key: 60 }]);
    for (let k = 0; k < blocks(0.5) + Math.ceil(synth.tail()! / BLOCK) + 2; k++) synth.process();
    expect(synth.lastStatus).toBe(4);
    // never asleep: a drone (an endless tail), a patch the transport plays, one a held key plays
    // (the two others pass their input — a finite tail — and add a tone the transport or the key turns on)
    const tone = (control: string) => `import("stdfaust.lib");\nprocess = _ + os.osc(440) * ${control};`;
    for (const source of ['process = +~_;', tone('checkbox("run[midi:start]")'), tone('hslider("k[midi:key 60]", 0, 0, 1, 0.01)')]) {
      const host = await built(source);
      if (source !== 'process = +~_;') expect(host.tail()).toBeLessThan(BLOCK);
      for (let k = 0; k < blocks(1); k++) host.process([], [new Float32Array(BLOCK)]);
      expect(host.lastStatus).toBe(1);
    }
  }, 60_000);

  it('a module is the group a control sits in; two groups of one name keep their whole path', async () => {
    const host = await pluginOf(`import("stdfaust.lib");
a = hslider("h:osc A/h:env/attack", 0.1, 0, 1, 0.01);
b = hslider("h:osc B/h:env/attack", 0.1, 0, 1, 0.01);
c = hslider("h:osc B/h:filter/cutoff", 0.1, 0, 1, 0.01);
process = _ * a * b * c;`);
    expect(host.params.map((p) => [p.module, p.name])).toEqual([
      ['osc A/env', 'attack'],
      ['osc B/env', 'attack'],
      ['filter', 'cutoff'],
    ]);
  }, 60_000);

  it("clap.remote-controls/2: a page of 8 per Faust group, named by it; the controls outside any group the plugin's page; no bargraph, no hidden control", async () => {
    const host = await pluginOf(`import("stdfaust.lib");
level = hslider("level", 0.5, 0, 1, 0.01);
fs = par(i, 10, hgroup("filter", hslider("f%i", 0.1, 0, 1, 0.01))) :> _;
att = vgroup("synth", vgroup("env", hslider("attack", 0.1, 0, 1, 0.01)));
hid = hslider("secret[hidden:1]", 1, 0, 1, 0.01);
process = _ * level * fs * att * hid : hbargraph("meter", 0, 1);`);
    const id = (name: string) => host.params.find((p) => p.name === name)!.id;
    const NONE = 0xffffffff;
    const pages = host.remotePages()!;
    const byName = new Map(pages.map((p) => [p.name, p]));
    expect([...byName.keys()].sort()).toEqual([host.descriptor.name, 'env', 'filter 1', 'filter 2'].sort());
    expect(pages.map((p) => p.id)).toEqual(pages.map((_, i) => i));
    expect(pages.every((p) => !p.forPreset)).toBe(true);
    expect(byName.get(host.descriptor.name)).toMatchObject({ section: host.descriptor.name, params: [id('level'), ...Array(7).fill(NONE)] });
    // (a module is the group the control sits in — env, not synth/env: one level in a host's menu)
    expect(byName.get('env')).toMatchObject({ section: 'env', params: [id('attack'), ...Array(7).fill(NONE)] });
    // the group's ten in the params' order: eight, then two
    const filter = host.params.filter((p) => p.module === 'filter').map((p) => p.id);
    expect(filter).toHaveLength(10);
    expect(byName.get('filter 1')).toMatchObject({ section: 'filter', params: filter.slice(0, 8) });
    expect(byName.get('filter 2')).toMatchObject({ section: 'filter', params: [...filter.slice(8), ...Array(6).fill(NONE)] });
    // pages in the order their groups first come among the params
    const order = [...new Set(host.params.filter((p) => !p.readonly && !p.hidden).map((p) => p.module))];
    const groupOf = (p: { section: string; name: string }) => {
      const base = p.name.replace(/ \d+$/, '');
      return base === host.descriptor.name ? '' : base === p.section ? base : `${p.section}/${base}`;
    };
    expect([...new Set(pages.map(groupOf))]).toEqual(order);
  }, 30_000);

  it('thousands of groups and keys: the pages and the named keys at once — found once, each question an entry read (review 2026-12-12: minutes before)', async () => {
    // (1000 groups of one control each, each bound to a key: 125 keys, each 8 times)
    const host = await pluginOf(`process = attach(_, par(j, 8, par(i, 125, hgroup("g%j", hgroup("h%i", checkbox("k%i[midi:key %i]"))))) :> _);`);
    expect(host.params).toHaveLength(1000);
    const t0 = performance.now();
    const pages = host.remotePages()!;
    const names = host.noteNames()!;
    const took = performance.now() - t0;
    expect(pages).toHaveLength(1000);
    // (each key once — in the params' order —, named by its control's label)
    expect(names.map((n) => n.key).sort((a, b) => a - b)).toEqual(Array.from({ length: 125 }, (_, i) => i));
    expect(names.every((n) => n.name === `k${n.key}`)).toBe(true);
    expect(took).toBeLessThan(1000);
  }, 120_000);

  it('the page: clap.gui with the webview API and clap.webview/3 when the package carries one — its values and gestures reach the host', async () => {
    expect((await pluginOf(SYNTH, 2)).page).toBe(false);
    const host = await pluginOf(SYNTH, 2, { gui: { width: 640, height: 360 } });
    expect(host.page).toBe(true);
    // a file: URI under the bundle's path the host gave at init — a host maps it to where the bundle's files are
    expect(host.pageUri()).toBe('file:///plugin.wclap/index.html');
    expect(host.pageSize()).toEqual({ width: 640, height: 360 });
    const bright = host.params[0].id;
    const message = (kind: number, value?: number) => {
      const b = new Uint8Array(value === undefined ? 5 : 13);
      const d = new DataView(b.buffer);
      d.setUint8(0, kind);
      d.setUint32(1, bright, true);
      if (value !== undefined) d.setFloat64(5, value, true);
      return b;
    };
    expect(host.fromPage(message(7))).toBe(true);
    expect(host.fromPage(message(5, 99999))).toBe(true);
    expect(host.fromPage(message(8))).toBe(true);
    expect(host.fromPage(new Uint8Array([5, 1, 2, 3, 4]))).toBe(false);
    // applied on the audio side at the next block, and told to the host — the value held to its range
    host.process();
    expect(host.told()).toEqual([
      { type: 'begin', id: bright },
      { type: 'value', id: bright, value: 9000 },
      { type: 'end', id: bright },
    ]);
    expect(host.value(bright)).toBe(9000);
  }, 30_000);

  it('MIDI onto the controls as MidiUI maps them: [midi:ctrl N], [midi:ctrl N M] on its channel, [midi:pitchwheel], on one channel too, and [midi:pitchbend]; CC 123 lets the voices go', async () => {
    const source = `declare options "[nvoices:2]";
import("stdfaust.lib");
freq = hslider("freq", 440, 20, 2000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
cut = hslider("cut[midi:ctrl 74]", 0.5, 0, 1, 0.001);
ch2 = hslider("ch2[midi:ctrl 7 2]", 0, 0, 10, 0.1);
bend = hslider("bend[midi:pitchwheel]", 0, -2, 2, 0.001);
bend2 = hslider("bend2[midi:pitchwheel 2]", 0, -2, 2, 0.001);
alias = hslider("alias[midi:pitchbend]", 0, -2, 2, 0.001);
process = os.osc(freq * (1 + (bend + bend2 + alias) * 0.01)) * gain * gate * (cut + ch2) <: _, _;`;
    const host = await pluginOf(source, 2);
    const id = (name: string) => host.params.find((p) => p.name === name)!.id;
    const midi = (...data: [number, number, number]): ClapEvent => ({ time: 0, type: 'midi', data });
    host.process([midi(0xb0, 74, 127)]);
    expect(host.value(id('cut'))).toBe(1);
    host.process([midi(0xb0, 74, 0)]);
    expect(host.value(id('cut'))).toBe(0);
    // [midi:ctrl 7 2]: channel 2 only (status 0xB1), not channel 1
    host.process([midi(0xb0, 7, 127)]);
    expect(host.value(id('ch2'))).toBe(0);
    host.process([midi(0xb1, 7, 127)]);
    expect(host.value(id('ch2'))).toBe(10);
    // the wheel: 0..16383 laid onto -2..2 — its middle (8192) a hair above 0, as faustwasm's remap has it
    host.process([midi(0xe0, 0, 0x40)]);
    expect(host.value(id('bend'))).toBeCloseTo(-2 + (8192 / 16383) * 4, 12);
    // [midi:pitchbend]: the same wheel; [midi:pitchwheel 2]: channel 2 only (as the C++ MidiUI reads them)
    expect(host.value(id('alias'))).toBeCloseTo(-2 + (8192 / 16383) * 4, 12);
    expect(host.value(id('bend2'))).toBe(0);
    host.process([midi(0xe1, 0x7f, 0x7f)]);
    expect(host.value(id('bend2'))).toBe(2);
    // a note sounding; CC 123 on its channel lets it go — the gate falls, the patch (no envelope) is silent
    const loud = (out: Float32Array[]) => out[0].some((x) => Math.abs(x) > 1e-4);
    expect(loud(host.process([{ time: 0, type: 'on', key: 69, velocity: 1 }]))).toBe(true);
    host.process([midi(0xb0, 123, 0)]);
    expect(loud(host.process())).toBe(false);
    // what MIDI moved, the plugin tells the host (clap params.h): one value a control and block, the one it was left at —
    // the host's automation lane and its knob show it
    host.told();
    host.process([midi(0xb0, 74, 20), midi(0xb0, 74, 127), midi(0xe1, 0, 0x40)]);
    // (the wheel on channel 2 moves all three it reaches back from 2: bend and alias hear every channel)
    const wheel = -2 + (8192 / 16383) * 4;
    const toldNow = host.told().filter((e) => e.type === 'value');
    expect(new Map(toldNow.map((e) => [e.id, (e as { value: number }).value]))).toEqual(new Map([[id('cut'), 1], [id('bend'), wheel], [id('bend2'), wheel], [id('alias'), wheel]]));
    expect(toldNow).toHaveLength(4);
    // nothing moved, nothing told
    host.process();
    expect(host.told()).toEqual([]);
    // an effect that listens to MIDI has a note input, one that does not has none
    expect((await pluginOf('process = _ * hslider("vol[midi:ctrl 1]", 1, 0, 1, 0.01);')).notes).toBe(true);
    expect((await pluginOf('process = _ * hslider("vol", 1, 0, 1, 0.01);')).notes).toBe(false);
  }, 30_000);

  /** The plugin and faustwasm given the same MIDI bytes before the same blocks: the largest difference, the peak. */
  async function compareMidi(source: string, voices: number | undefined, blocks: number, steps: { block: number; data: [number, number, number] }[]) {
    const host = await pluginOf(source, voices);
    const g = voices ? new fw.FaustPolyDspGenerator() : new fw.FaustMonoDspGenerator();
    await g.compile(compiler, 'reference', source, ARGS);
    const ref = voices ? await g.createOfflineProcessor(SR, BLOCK, voices) : await g.createOfflineProcessor(SR, BLOCK);
    let worst = 0;
    let peak = 0;
    for (let b = 0; b < blocks; b++) {
      const at = steps.filter((s) => s.block === b);
      const inputs = Array.from({ length: host.audioIn }, (_, c) => Float32Array.from({ length: BLOCK }, (_, i) => input(c, b * BLOCK + i)));
      for (const s of at) ref.midiMessage(s.data);
      const expected: Float32Array[] = ref.render(inputs, BLOCK);
      const got = host.process(at.map((s) => ({ time: 0, type: 'midi' as const, data: s.data })), inputs);
      got.forEach((ch, c) =>
        ch.forEach((v, i) => {
          worst = Math.max(worst, Math.abs(v - expected[c][i]));
          peak = Math.max(peak, Math.abs(expected[c][i]));
        }),
      );
    }
    return { host, worst, peak };
  }

  it('[midi:key N], [midi:keyon N], [midi:keyoff N] (on a channel or any) on a patch without voices — as faustwasm', async () => {
    const source = `import("stdfaust.lib");
k60 = hslider("k60[midi:key 60]", 0, 0, 10, 0.01);
on62 = hslider("on62[midi:keyon 62]", 0, -1, 1, 0.001);
off62 = hslider("off62[midi:keyoff 62]", 0, 0, 1, 0.001);
k64 = hslider("k64[midi:key 64 2]", 0, 0, 1, 0.001);
process = _ * (k60 + on62 + off62 + k64 * 3);`;
    const { host, worst, peak } = await compareMidi(source, undefined, 70, [
      { block: 5, data: [0x90, 60, 100] },
      { block: 15, data: [0x80, 60, 30] },
      { block: 20, data: [0x90, 62, 127] },
      { block: 30, data: [0x90, 62, 0] },
      { block: 40, data: [0x80, 62, 64] },
      { block: 45, data: [0x90, 64, 100] },
      { block: 50, data: [0x91, 64, 100] },
      { block: 60, data: [0x81, 64, 0] },
    ]);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
    // a host's notes (CLAP, velocity 0..1, their channel) reach them the same way — and give an effect a note input
    expect(host.notes).toBe(true);
    const id = (name: string) => host.params.find((p) => p.name === name)!.id;
    host.process([{ time: 0, type: 'on', key: 62, velocity: 0.5 }]);
    expect(host.value(id('on62'))).toBe(0);
    host.process([{ time: 0, type: 'off', key: 62, velocity: 0.25 }]);
    expect(host.value(id('off62'))).toBe(0.25);
    host.process([{ time: 0, type: 'on', key: 64, velocity: 1, channel: 0 }]);
    expect(host.value(id('k64'))).toBe(0);
    host.process([{ time: 0, type: 'on', key: 64, velocity: 1, channel: 1 }]);
    expect(host.value(id('k64'))).toBe(1);
    // clap.note-name: the keys by their controls' labels, in the params' order — 62 once (the first of its two controls
    // there names it), 64 on its channel (2 → CLAP's 1)
    expect(host.params.filter((p) => p.name !== 'k60').map((p) => p.name)).toEqual(['k64', 'off62', 'on62']);
    expect(host.noteNames()).toEqual([
      { name: 'k60', port: 0, key: 60, channel: -1 },
      { name: 'k64', port: 0, key: 64, channel: 1 },
      { name: 'off62', port: 0, key: 62, channel: -1 },
    ]);
    // an instrument plays every key: it names none
    expect((await pluginOf(SYNTH, 2)).noteNames()).toBeNull();
  }, 30_000);

  it("a note's end finds its voice by channel and key — two voices on one key, one let go", async () => {
    const source = `declare options "[nvoices:3]";
import("stdfaust.lib");
freq = hslider("freq", 440, 20, 2000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
process = os.osc(freq) * gain * gate <: _, _;`;
    const { worst, peak } = await compareMidi(source, 3, 60, [
      { block: 0, data: [0x90, 60, 127] },
      { block: 2, data: [0x91, 60, 32] },
      { block: 20, data: [0x81, 60, 0] },
      { block: 40, data: [0x80, 60, 0] },
    ]);
    expect(peak).toBeGreaterThan(0.5);
    expect(worst).toBe(0);
  }, 30_000);

  it("CLAP's wildcards and the choke (review 2026-11-20, R3): a note-off of key -1 releases every voice, a choke stops at once", async () => {
    const peakOf = (h: ClapHost, events: ClapEvent[] = []) => Math.max(...h.process(events).flatMap((c) => [...c].map(Math.abs)));
    const chord = (h: ClapHost) => h.process([60, 64, 67].map((key) => ({ time: 0, type: 'on' as const, key, velocity: 1, channel: k(key) })));
    const k = (key: number) => (key === 64 ? 1 : 0);
    // PLAIN: a triangle by en.ar(0.002, 0.3, gate) — it sounds out over 0.3 s after its gate falls
    const off = await pluginOf(PLAIN, 4);
    off.activate(SR, BLOCK);
    chord(off);
    for (let b = 0; b < 10; b++) off.process();
    off.process([{ time: 0, type: 'off', key: -1, channel: -1 }]);
    // released, not cut: still sounding a moment later, gone after the release (before: no voice matched -1, they hung)
    expect(peakOf(off)).toBeGreaterThan(0.01);
    for (let b = 0; b < Math.ceil((0.5 * SR) / BLOCK); b++) off.process();
    expect(peakOf(off)).toBeLessThan(1e-4);

    const choke = await pluginOf(PLAIN, 4);
    choke.activate(SR, BLOCK);
    chord(choke);
    for (let b = 0; b < 10; b++) choke.process();
    // a choke of one key on its channel stops that voice alone; of every key, all at once — no release
    choke.process([{ time: 0, type: 'choke', key: -1, channel: -1 }]);
    expect(peakOf(choke)).toBe(0);
  }, 30_000);

  it('[midichannel:N] — the patch hears that channel alone, notes and controls', async () => {
    const source = `declare options "[nvoices:2][midichannel:2]";
import("stdfaust.lib");
freq = hslider("freq", 440, 20, 2000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
cut = hslider("cut[midi:ctrl 74]", 0.5, 0, 1, 0.001);
process = os.osc(freq) * gain * gate * cut <: _, _;`;
    const { host, worst, peak } = await compareMidi(source, 2, 60, [
      { block: 0, data: [0x90, 60, 127] },
      { block: 5, data: [0x91, 64, 127] },
      { block: 10, data: [0xb0, 74, 127] },
      { block: 20, data: [0xb1, 74, 20] },
      { block: 40, data: [0x81, 64, 0] },
    ]);
    expect(peak).toBeGreaterThan(0.05);
    expect(worst).toBe(0);
    const loud = (out: Float32Array[]) => out[0].some((x) => Math.abs(x) > 1e-4);
    expect(loud(host.process([{ time: 0, type: 'on', key: 69, velocity: 1, channel: 0 }]))).toBe(false);
    expect(loud(host.process([{ time: 0, type: 'on', key: 69, velocity: 1, channel: 1 }]))).toBe(true);
  }, 30_000);

  it("bargraphs told to the page after the values: the effect's, then the voice's (read from voice 0, as faustwasm)", async () => {
    const source = `declare options "[nvoices:2]";
import("stdfaust.lib");
freq = hslider("freq", 440, 20, 2000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
lfo = os.osc(3) : hbargraph("lfo", -1, 1);
process = os.osc(freq) * gain * gate * (1 + lfo * 0.001) <: _, _;
effect = _, _ : attach(_, 0.75 : hbargraph("fxout", 0, 1)), _;`;
    const { faust, effect } = await partsOf(source, 2);
    const described = pluginDescription(faust.json, effect.json, { id: 'a.b', name: 'P', vendor: 'V', version: '1', voices: 2 });
    // the bargraphs: no CLAP params (params.h: the host is the controller of the params; CLAP has no meters) - the
    // page is told them; the effect's, then the voice's
    expect(described.bargraphs.map((b) => b.label)).toEqual(['fxout', 'lfo']);
    expect([...described.params, ...described.bargraphs].every((p) => p.address.startsWith('/') && p.address.endsWith('/' + p.label))).toBe(true);
    const host = await pluginOf(source, 2, { gui: { width: 640, height: 360 } });
    expect(host.params.map((p) => p.id)).toEqual(described.params.map((p) => p.id));
    expect(host.params.some((p) => p.readonly)).toBe(false);
    const [fx, lfo] = described.bargraphs;
    const tell = () => {
      host.fromPage(new Uint8Array([0]));
      return readState(host.toPage.at(-1)!, described)!.bargraphs;
    };
    host.process([{ time: 0, type: 'on', key: 69, velocity: 1 }]);
    const [fx1, lfo1] = tell();
    expect(fx1).toBe(0.75);
    for (let k = 0; k < 20; k++) host.process();
    const [, lfo2] = tell();
    // the voice's LFO moves while its note sounds
    expect(lfo2).not.toBe(lfo1);
    expect(Math.abs(lfo2)).toBeLessThanOrEqual(1);
    // a bargraph is no param: a host and the page set none, and the host is told no value of it
    host.told();
    host.process([{ time: 0, type: 'param', id: fx.id, value: 0.1 }]);
    expect(tell()[0]).toBe(0.75);
    expect(host.fromPage(valueMessage(lfo.id, 0.1))).toBe(false);
    expect(host.told().some((e) => e.id === fx.id || e.id === lfo.id)).toBe(false);
  }, 30_000);

  it('a bargraph without a page: the host is told nothing of it - no param, no value event; a state carries the controls', async () => {
    const host = await pluginOf(`import("stdfaust.lib");
process = os.osc(2) : hbargraph("lfo", -1, 1);`);
    expect(host.page).toBe(false);
    expect(host.params).toEqual([]);
    for (let k = 0; k < 10; k++) {
      host.process();
      expect(host.pushed()).toEqual([]);
    }
    expect(host.saveState()!.length).toBe(8);
  }, 30_000);

  it("a hand's long drag while the host does not process: its begin, its last value and its end reach the host, a flush asked", async () => {
    const host = await pluginOf(SYNTH, 2, { gui: { width: 640, height: 360 } });
    const id = host.params[0].id;
    const message = (kind: number, value?: number) => {
      const b = new Uint8Array(value === undefined ? 5 : 13);
      const d = new DataView(b.buffer);
      d.setUint8(0, kind);
      d.setUint32(1, id, true);
      if (value !== undefined) d.setFloat64(5, value, true);
      return b;
    };
    // (a value a picture for longer than the queue holds — a host may block the param's automation till the end)
    expect(host.fromPage(message(7))).toBe(true);
    for (let k = 0; k < 200; k++) expect(host.fromPage(message(5, 1000 + k))).toBe(true);
    expect(host.fromPage(message(8))).toBe(true);
    expect(host.flushesAsked).toBeGreaterThan(0);
    host.flush();
    expect(host.told()).toEqual([
      { type: 'begin', id },
      { type: 'value', id, value: 1199 },
      { type: 'end', id },
    ]);
  }, 30_000);

  it('the page asks how things stand (a message of kind 0) and is told at once: playing, tempo, beat, every value', async () => {
    const host = await pluginOf(SYNTH, 2, { gui: { width: 640, height: 360 } });
    const told = () => {
      expect(host.fromPage(new Uint8Array([0]))).toBe(true);
      const b = host.toPage.at(-1)!;
      const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const n = d.getUint16(2, true);
      expect(b.byteLength).toBe(24 + n * 20);
      return {
        kind: d.getUint8(0),
        playing: d.getUint8(1) === 1,
        bpm: d.getFloat64(8, true),
        beat: d.getFloat64(16, true),
        values: Object.fromEntries(Array.from({ length: n }, (_, i) => [d.getUint32(24 + i * 20, true), d.getFloat64(28 + i * 20, true)])),
      };
    };
    // standing
    host.process();
    const still = told();
    expect(still.kind).toBe(1);
    expect(still.playing).toBe(false);
    expect(still.bpm).toBe(BPM);
    expect(still.values).toEqual(Object.fromEntries(host.params.map((p) => [p.id, host.value(p.id)])));
    // playing; a changed value is told as it stands
    host.play(true);
    host.process([{ time: 0, type: 'on', key: 69, velocity: 1 }]);
    for (let k = 0; k < 10; k++) host.process();
    host.fromPage(new Uint8Array([5, ...new Uint8Array(new Uint32Array([host.params[0].id]).buffer), ...new Uint8Array(new Float64Array([4000]).buffer)]));
    host.process();
    const loud = told();
    expect(loud.playing).toBe(true);
    expect(loud.values[host.params[0].id]).toBe(4000);
    // without a page: nothing to tell
    expect((await pluginOf(SYNTH, 2)).page).toBe(false);
    // the page knows the params as the plugin offers them: the same ids, in the same order, with their ranges
    const { faust, effect } = await partsOf(SYNTH, 2);
    expect(pluginDescription(faust.json, effect.json, { id: 'a.b', name: 'P', vendor: 'V', version: '1', voices: 2 }).params.map(({ id, min, max }) => ({ id, min, max }))).toEqual(host.params.map(({ id, min, max }) => ({ id, min, max })));
  }, 30_000);
});

// clap plugin.h, reset: "Clears all buffers, performs a full reset of the processing state (filters, oscillators,
// envelopes, lfo, ...) and kills all voices. The parameter's value remain unchanged." A host that keeps a plugin between
// plays (stop_processing while its transport stands, reset before the next play) must hear what a new one plays.
describe('reset: the plugin as a new one, its params kept', () => {
  // a count since the play began (fwsync.lib's, reset by the transport's start), one since the instance began, a note
  const PATCH = `import("stdfaust.lib");
play = checkbox("play[midi:start][midi:stop]");
started = play > play';
level = hslider("level", 0.5, 0, 1, 0.01);
process = (+(1) : *(1 - started)) ~ _, (+(1) ~ _), os.osc(440) * level;`;
  const playFor = (host: ClapHost, blocks: number, first: ClapEvent[] = []) => {
    const out: number[][] = [[], [], []];
    for (let b = 0; b < blocks; b++) {
      host.setTransport(true, BPM, (b * BLOCK * BPM) / (60 * SR));
      host.process(b === 0 ? first : []).forEach((ch, c) => out[c].push(...ch));
    }
    return out;
  };

  it('plays after a play, a stop and a reset exactly what a new instance plays — the level it was given kept', async () => {
    const level = (host: ClapHost) => host.params.find((p) => p.name === 'level')!.id;
    const fresh = await pluginOf(PATCH);
    const expected = playFor(fresh, 20, [{ time: 0, type: 'param', id: level(fresh), value: 0.8 }]);

    const kept = await pluginOf(PATCH);
    playFor(kept, 30, [{ time: 0, type: 'param', id: level(kept), value: 0.8 }]);
    // the host's transport stops; it calls process no more (the plugin never hears the stop), then plays again
    kept.stopProcessing();
    kept.reset();
    expect(kept.value(level(kept))).toBeCloseTo(0.8, 6);
    expect(playFor(kept, 20)).toEqual(expected);
  }, 30_000);

  it('stands after a reset as a new one stands: the transport\'s controls and a held [midi:key] at their start', async () => {
    const SOURCE = `play = checkbox("play[midi:start][midi:stop]");
gate = button("gate[midi:key 60]");
process = play, gate;`;
    const standing = (host: ClapHost) => {
      const out = host.process();
      return [out[0][BLOCK - 1], out[1][BLOCK - 1]];
    };
    const fresh = await pluginOf(SOURCE);
    expect(standing(fresh)).toEqual([0, 0]);
    const kept = await pluginOf(SOURCE);
    kept.setTransport(true, BPM, 0);
    // key 60 held as the transport plays; then the host stops calling process and resets — no note-off follows
    const playing = kept.process([{ time: 0, type: 'on', key: 60, velocity: 1 }]);
    expect([playing[0][BLOCK - 1], playing[1][BLOCK - 1]]).toEqual([1, 1]);
    kept.stopProcessing();
    kept.reset();
    kept.setTransport(false, BPM, 0);
    expect(standing(kept)).toEqual([0, 0]);
  }, 30_000);
});

describe('two plugins of one module instance (a host with two tracks of it)', () => {
  // The wclap-bridge keeps ONE instance per .wclap and asks its factory for each plugin a DAW makes
  // (wclap-bridge source/_generic/wclap-plugin-factory.h, module.mainThread->call(create_plugin)) - each must be its own.
  // (Until 2026-11-20 the adapter's state was static and the factory handed out one plugin: b showed a's values.)
  const noise = (n: number, seed: number) => Float32Array.from({ length: n }, (_, i) => Math.sin(i * 12.9898 + seed) * 0.5);

  it('an effect: each keeps its own values, and sounds as a plugin of a module of its own', async () => {
    const a = await pluginOf(EFFECT);
    const b = a.another();
    b.activate(SR, BLOCK, BPM);
    const cut = a.params[0].id;
    a.flush([{ time: 0, type: 'param', id: cut, value: 4000 }]);
    expect(a.value(cut)).toBe(4000);
    expect(b.value(cut)).toBe(800);
    const [alone4000, alone800] = [await pluginOf(EFFECT), await pluginOf(EFFECT)];
    alone4000.flush([{ time: 0, type: 'param', id: cut, value: 4000 }]);
    for (let k = 0; k < 8; k++) {
      const input = [noise(BLOCK, k), noise(BLOCK, k + 0.5)];
      // (interleaved, as a host plays two tracks block by block)
      const [oa, ob] = [a.process([], input), b.process([], input)];
      expect(oa).toEqual(alone4000.process([], input));
      expect(ob).toEqual(alone800.process([], input));
    }
  });

  it('an instrument: each its own voices — a note on one is not heard on the other', async () => {
    const a = await pluginOf(SYNTH, 2);
    const b = a.another();
    b.activate(SR, BLOCK, BPM);
    const alone = await pluginOf(SYNTH, 2);
    const blocks = [[{ time: 0, type: 'on' as const, key: 57, velocity: 0.8 }], [], [], []];
    for (const events of blocks) {
      const oa = a.process(events);
      const ob = b.process([]);
      expect(oa).toEqual(alone.process(events));
      expect(ob.every((c) => c.every((x) => x === 0))).toBe(true);
    }
  });

  it('a plugin destroyed leaves its memory to the next one made — a host making and removing tracks does not grow it', async () => {
    const a = await pluginOf(SYNTH, 2);
    const cycle = () => {
      const b = a.another();
      b.activate(SR, BLOCK, BPM);
      b.process([{ time: 0, type: 'on', key: 60, velocity: 0.8 }]);
      b.deactivate();
      b.destroy();
    };
    cycle();
    // (the host's own bits for each plugin — its trampolines, its event pool — are the host's: made once here)
    const after = a.memoryBytes();
    for (let k = 0; k < 40; k++) cycle();
    expect(a.memoryBytes()).toBe(after);
    // and one made from the spares sounds as a fresh one
    const again = a.another();
    again.activate(SR, BLOCK, BPM);
    const fresh = await pluginOf(SYNTH, 2);
    const on = [{ time: 0, type: 'on' as const, key: 57, velocity: 0.8 }];
    expect(again.process(on)).toEqual(fresh.process(on));
    expect(again.process([])).toEqual(fresh.process([]));
  });

  it('making a second does not reset the first', async () => {
    const a = await pluginOf(EFFECT);
    const cut = a.params[0].id;
    a.flush([{ time: 0, type: 'param', id: cut, value: 2500 }]);
    a.another();
    expect(a.value(cut)).toBe(2500);
  });
});

describe("the memory: a module's own, no maximum declared - it grows as its instances need", () => {
  it('declares none, and 64 instances of one module (as the wclap-bridge keeps one for every track) start and play', async () => {
    const bytes = await bytesOf(SYNTH, 2);
    const mem = (new WebAssembly.Instance(await WebAssembly.compile(bytes), {}).exports as { memory: WebAssembly.Memory }).memory;
    // (a memory without a maximum grows past where a declared one would stop: 16 instances' worth was 20.11.'s)
    expect(() => mem.grow(1)).not.toThrow();
    const first = await ClapHost.load(bytes);
    first.activate(192000, 8192);
    const all = [first];
    for (let k = 1; k < 64; k++) {
      const h = first.another();
      h.activate(192000, 8192);
      all.push(h);
    }
    for (const h of all) expect(h.process([{ time: 0, type: 'on', key: 60, velocity: 1 }])[0].every(Number.isFinite)).toBe(true);
  }, 120_000);
});

describe("clap-validator's tests, carried over (webclap-host's validate): each patch kind passes them", () => {
  // (a patch with bargraphs: read-only params, which the validator sets none of)
  const METERED = 'import("stdfaust.lib");\nprocess = _ <: attach(_, an.amp_follower(0.1) : hbargraph("level", 0, 1));';
  for (const [kind, source, voices] of [['an effect', EFFECT, undefined], ['an instrument with its effect', SYNTH, 2], ['an instrument without', PLAIN, 4], ['an effect with a bargraph', METERED, undefined]] as const) {
    it(kind, async () => {
      const results = await validate(await bytesOf(source, voices));
      const failed = results.filter((x) => x.status === 'failed').map((x) => x.test);
      // (the patch with a bargraph failed param-set-wrong-namespace while a bargraph was a read-only param - P0; since
      // E2 a bargraph is no param, told the page only)
      expect(failed).toEqual([]);
      expect(results.filter((x) => x.status === 'passed').length).toBeGreaterThan(25);
    }, 300_000);
  }
});

// review R8#16: a text was cut at a byte — its field could end in half a UTF-8 character; an id cut silently
describe('the texts a plugin carries', () => {
  it('a name too long is cut at a character, never inside one; an id too long is refused', async () => {
    // 'ä' is two bytes: 31 of them are 62 bytes, the 63-byte field ends between two characters, not in one
    const host = await pluginOf(EFFECT, undefined, { name: 'x' + 'ä'.repeat(40) });
    expect(host.descriptor.name).toBe('x' + 'ä'.repeat(31));
    await expect(bytesOf(EFFECT, undefined, { id: 'com.example.' + 'a'.repeat(60) })).rejects.toThrow(/longer than 63 bytes/);
  });
});

describe('a stolen voice: its old note fades out over 10 ms, then its new one in — a raised cosine each (not faustwasm: half a block, linear)', () => {
  // (each voice sounds its frequency / 1000 as a constant: what comes out is the fades themselves)
  const DC = 'declare options "[nvoices:VOICES]";\nfreq = hslider("freq", 440, 20, 8000, 0.01);\ngain = hslider("gain", 0.5, 0, 1, 0.01);\ngate = button("gate");\nprocess = freq / 1000 <: _, _;\n';
  const F = 480; // 10 ms at 48 kHz
  const f = (key: number) => (440 * 2 ** ((key - 69) / 12)) / 1000;
  const out = (t: number) => 0.5 * (1 + Math.cos((Math.PI * t) / F));
  const into = (t: number) => 0.5 * (1 - Math.cos((Math.PI * t) / F));
  /** The plugin over `blocks`, the notes on the first sample of their block: its left channel, one array. */
  async function played(voices: number, blocks: number, notes: { block: number; key: number; on: boolean }[]): Promise<Float32Array> {
    const host = await pluginOf(DC.replace('VOICES', String(voices)), voices);
    const all = new Float32Array(blocks * BLOCK);
    for (let b = 0; b < blocks; b++) {
      const events: ClapEvent[] = notes.filter((n) => n.block === b).map((n) => ({ time: 0, type: n.on ? 'on' : 'off', key: n.key, velocity: 100 / 127 }));
      all.set(host.process(events)[0], b * BLOCK);
    }
    return all;
  }

  it('the oldest released voice is taken: from the top of the next block it fades out, then the new note in', async () => {
    const got = await played(2, 32, [
      { block: 0, key: 48, on: true },
      { block: 0, key: 55, on: true },
      { block: 10, key: 55, on: false },
      { block: 20, key: 60, on: true },
    ]);
    // (the block the note came in: the old note still sounds)
    for (let i = 20 * BLOCK; i < 21 * BLOCK; i++) expect(got[i]).toBeCloseTo(f(48) + f(55), 6);
    for (let t = 0; t < 1100; t++) {
      const want = f(48) + (t < F ? out(t) * f(55) : t < 2 * F ? into(t - F) * f(60) : f(60));
      expect(got[21 * BLOCK + t]).toBeCloseTo(want, 6);
    }
  }, 30_000);

  it('taken again while its new note fades in: it fades out from where it stands — no step anywhere', async () => {
    const got = await played(1, 30, [
      { block: 0, key: 48, on: true },
      { block: 5, key: 60, on: true },
      { block: 11, key: 64, on: true },
    ]);
    let step = 0;
    for (let i = 1; i < got.length; i++) step = Math.max(step, Math.abs(got[i] - got[i - 1]));
    // (a raised cosine's steepest: π / 2F of what it fades — here at most 0.33; faustwasm's half block of 128, linear: 0.33 / 64)
    expect(step).toBeLessThan((Math.PI / (2 * F)) * 0.34 + 1e-6);
    expect(got[got.length - 1]).toBeCloseTo(f(64), 6);
  }, 30_000);

  it('taken again in the block its fade-out ends on: the newest note is the one that starts', async () => {
    // (at 51.2 kHz a fade is 512 frames, four blocks of 128: the fade-out from block 5 ends with block 8)
    const host = await ClapHost.load(await bytesOf(DC.replace('VOICES', '1'), 1));
    host.activate(51200, BLOCK, BPM);
    const notes = [
      { block: 0, key: 48 },
      { block: 4, key: 60 },
      { block: 8, key: 64 },
    ];
    let last = new Float32Array(0);
    for (let b = 0; b < 20; b++) last = host.process(notes.filter((n) => n.block === b).map((n) => ({ time: 0, type: 'on', key: n.key, velocity: 100 / 127 })))[0];
    expect(last[BLOCK - 1]).toBeCloseTo(f(64), 6);
  }, 30_000);

  it('its new note let go before it started: the old one fades out, and the voice is silent and free', async () => {
    const got = await played(1, 20, [
      { block: 0, key: 48, on: true },
      { block: 5, key: 60, on: true },
      { block: 7, key: 60, on: false },
    ]);
    for (let t = 0; t < F; t++) expect(got[6 * BLOCK + t]).toBeCloseTo(out(t) * f(48), 6);
    for (let i = 6 * BLOCK + F; i < got.length; i++) expect(got[i]).toBe(0);
  }, 30_000);
});
