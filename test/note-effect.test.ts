/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// A patch that sends notes — Faust's own MIDI output, a bargraph tagged `[midi:keyon N]`, `[midi:key N]` or
// `[midi:keyoff N]` (MidiUI.h) — is a CLAP note effect: the feature `note-effect` (plugin-features.h), a note output
// port, no audio ports. Its bargraphs' changes are its notes, sent as MidiUI sends them: on a change of the value, the
// velocity the value laid onto 0..127, a key-on of velocity 0 the note's end (CLAP's NOTE_OFF: events.h has no off in a
// NOTE_ON of velocity 0).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClapHost, validate, type ClapEvent } from '@faustwave/webclap-host';
import { faustTools, moduleOf } from './faust.js';
import { faustParts } from '../src/compile.js';
import { pluginDescription, pluginModule, withTail } from '../src/plugin.js';
import { measureTail } from '../src/tail.js';

const SR = 48000;
const BLOCK = 128;

/** A patch whose bargraphs show what its sliders are set to: each slider's value is a bargraph's. */
const MIRROR = `import("stdfaust.lib");
a = hslider("a", 0, 0, 1, 0.001) : hbargraph("c4[midi:keyon 60]", 0, 1);
b = hslider("b", 0, 0, 1, 0.001) : hbargraph("e4 on channel 3[midi:keyon 64 3]", 0, 1);
c = hslider("c", 0, 0, 1, 0.001) : hbargraph("f4 off[midi:keyoff 65]", 0, 1);
d = hslider("d", 0, 0, 3, 0.001) : hbargraph("g4 held[midi:key 67]", 0, 2);
process = attach(0, a + b + c + d);
`;

async function hostOf(source: string): Promise<ClapHost> {
  const host = await ClapHost.load(await moduleOf(source, 'com.example.test.notes'));
  host.activate(SR, BLOCK);
  host.startProcessing();
  return host;
}
const set = (host: ClapHost, name: string, value: number): ClapEvent => ({ time: 0, type: 'param', id: host.params.find((p) => p.name === name)!.id, value });

describe('a patch that sends notes', () => {
  it('is described as one (plugin.json): a note effect, no instrument', async () => {
    const { fw, compiler } = await faustTools();
    const parts = await faustParts(fw, compiler, MIRROR, { voices: 0, args: '-ftz 2 -double' });
    const d = pluginDescription(parts.faust.json, parts.effect.json, { id: 'com.example.test.notes', name: 'Notes', vendor: 'Example', version: '1.0.0' });
    expect([d.noteEffect, d.instrument]).toEqual([true, false]);
    expect(d.features).toEqual(['note-effect']);
    // (a patch that plays by itself and sends none stays an instrument)
    const plain = await faustParts(fw, compiler, 'import("stdfaust.lib");\nprocess = os.osc(440);', { voices: 0, args: '-ftz 2 -double' });
    const p = pluginDescription(plain.faust.json, plain.effect.json, { id: 'com.example.test.osc', name: 'Osc', vendor: 'Example', version: '1.0.0' });
    expect([p.noteEffect, p.instrument]).toEqual([undefined, true]);
    expect(p.features).toEqual(['instrument']);
  }, 180_000);

  it('says the instrument it names (declare instrument): plugin.json instrumentAfter — none named, none said', async () => {
    const { fw, compiler } = await faustTools();
    const info = { id: 'com.example.test.notes', name: 'Notes', vendor: 'Example', version: '1.0.0' };
    const named = await faustParts(fw, compiler, `declare instrument " warm-keys ";
${MIRROR}`, { voices: 0, args: '-ftz 2 -double' });
    expect(pluginDescription(named.faust.json, named.effect.json, info).instrumentAfter).toBe('warm-keys');
    const parts = await faustParts(fw, compiler, MIRROR, { voices: 0, args: '-ftz 2 -double' });
    expect('instrumentAfter' in pluginDescription(parts.faust.json, parts.effect.json, info)).toBe(false);
    // (one that sends no notes says none — its build is refused: an instrument after it would hear nothing)
    const silent = await faustParts(fw, compiler, 'declare instrument "warm-keys";\nimport("stdfaust.lib");\nprocess = os.osc(440);', { voices: 0, args: '-ftz 2 -double' });
    expect('instrumentAfter' in pluginDescription(silent.faust.json, silent.effect?.json, info)).toBe(false);
  }, 180_000);

  it('says the instruments it names a channel each (declare instrument "1: …; 3: …"): each with its note output port — a channel it sends on not, one twice, no slug: refused', async () => {
    const { fw, compiler } = await faustTools();
    const info = { id: 'com.example.test.notes', name: 'Notes', vendor: 'Example', version: '1.0.0' };
    const of = async (declared: string) => {
      const parts = await faustParts(fw, compiler, `declare instrument "${declared}";\n${MIRROR}`, { voices: 0, args: '-ftz 2 -double' });
      return pluginDescription(parts.faust.json, parts.effect.json, info);
    };
    // (MIRROR sends on channels 1 — a tag without one — and 3: ports 0 and 1)
    const d = await of('3: tine-73; 1: cellar-pipe');
    expect(d.instruments).toEqual([{ channel: 3, port: 1, slug: 'tine-73' }, { channel: 1, port: 0, slug: 'cellar-pipe' }]);
    expect('instrumentAfter' in d).toBe(false);
    await expect(of('2: tine-73')).rejects.toThrow(/channel 2 — the patch sends on 1, 3/);
    await expect(of('1: tine-73; 1: lino-drum')).rejects.toThrow(/channel 1 twice/);
    await expect(of('1: Tine 73')).rejects.toThrow(/a channel and an instrument's name/);
  }, 180_000);

  it('is a note effect: the feature, one note output port — a port a channel where it names an instrument a channel —, no audio ports', async () => {
    const host = await hostOf(MIRROR);
    expect(host.descriptor.features).toEqual(['note-effect']);
    expect(host.inPorts).toEqual([]);
    expect(host.outPorts).toEqual([]);
    // (MIRROR sends on channels 1 and 3: one port, the channels in its notes — as a DAW routes them)
    expect(host.noteOutPorts).toEqual([{ supported: 3, preferred: 1, name: 'notes out' }]);
    // naming an instrument a channel: a port each
    const parts = await hostOf(`declare instrument "1: cellar-pipe; 3: tine-73";\n${MIRROR}`);
    expect(parts.noteOutPorts).toEqual([{ supported: 3, preferred: 1, name: 'notes out ch 1' }, { supported: 3, preferred: 1, name: 'notes out ch 3' }]);
    // (it hears no notes: none of its controls listens to MIDI — its bargraphs' tags are what it sends — and names
    // no key: clap.note-name names the keys it hears)
    expect(host.notePorts).toEqual([]);
    expect(host.noteNames() ?? []).toEqual([]);
  }, 180_000);

  it("sends a bargraph's change as MidiUI sends it: a key-on of the velocity, at the block's last sample", async () => {
    const host = await hostOf(MIRROR);
    host.process();
    expect(host.sentNotes()).toEqual([]);
    host.process([set(host, 'a', 1)]);
    expect(host.sentNotes()).toEqual([{ time: BLOCK - 1, type: 'on', key: 60, velocity: 1, channel: 0, port: 0, noteId: -1 }]);
    // (no change, no note)
    host.process();
    expect(host.sentNotes()).toEqual([]);
    // a key-on of velocity 0 is MIDI's note off — CLAP's NOTE_OFF
    host.process([set(host, 'a', 0)]);
    expect(host.sentNotes()).toEqual([{ time: BLOCK - 1, type: 'off', key: 60, velocity: 0, channel: 0, port: 0, noteId: -1 }]);
  }, 180_000);

  it('lays the value onto 0..127 as MidiUI does (clipped to the range, rounded): the velocity is a MIDI one', async () => {
    const host = await hostOf(MIRROR);
    host.process([set(host, 'a', 0.5)]);
    expect(host.sentNotes().map((n) => n.velocity)).toEqual([64 / 127]); // 63.5, rounded away from 0
    host.process([set(host, 'a', 0.002)]);
    // (0.254: 0 — the note's end)
    expect(host.sentNotes().map((n) => [n.type, n.velocity])).toEqual([['off', 0]]);
    // a value over the range: clipped to its top (the slider of d reaches 3, its bargraph's range is 0..2)
    host.process([set(host, 'd', 3)]);
    expect(host.sentNotes().map((n) => [n.type, n.key, n.velocity])).toEqual([['on', 67, 1]]);
  }, 180_000);

  it('reads its tag as MidiUI does (sscanf): to the top of the range, no space needed, channel 0 as none', async () => {
    const source = `import("stdfaust.lib");
a = hslider("a", 0, 0, 1, 0.01) : hbargraph("top[midi:keyon 127 16]", 0, 1);
b = hslider("b", 0, 0, 1, 0.01) : hbargraph("tight[midi:keyon61]", 0, 1);
c = hslider("c", 0, 0, 1, 0.01) : hbargraph("any[midi:keyon 62 0]", 0, 1);
process = attach(0, a + b + c);
`;
    const host = await hostOf(source);
    host.process([set(host, 'a', 1), set(host, 'b', 1), set(host, 'c', 1)]);
    // (the notes of one sample in the bargraphs' order, as Faust lists them)
    expect(host.sentNotes().map((n) => [n.key, n.channel]).sort((x, y) => x[0] - y[0])).toEqual([[61, 0], [62, 0], [127, 15]]);
  }, 180_000);

  it("sends a [midi:ctrl N] bargraph's change as MidiUI does: a control change of the value laid onto 0..127, on its channel, at first and as it comes to another number", async () => {
    const source = `import("stdfaust.lib");
n = hslider("n", 0, 0, 1, 0.001) : hbargraph("note[midi:keyon 60]", 0, 1);
c = hslider("c", 0, 0, 2, 0.001) : hbargraph("cutoff[midi:ctrl 74 2]", 0, 2);
process = attach(0, n + c);
`;
    const host = await hostOf(source);
    // the first block sends it, its default too (MidiUI's first reflectZone) — an instrument after it knows it at once
    host.process();
    expect(host.sentNotes()).toEqual([{ time: BLOCK - 1, type: 'midi', data: [0xb1, 74, 0], port: 0 }]);
    host.process();
    expect(host.sentNotes()).toEqual([]);
    host.process([set(host, 'c', 1), set(host, 'n', 1)]);
    // (beside the note, in the bargraphs' order; channel 2: status 0xB1)
    expect(host.sentNotes()).toContainEqual({ time: BLOCK - 1, type: 'midi', data: [0xb1, 74, 64], port: 0 });
    // a change too small for another of MIDI's numbers is none
    host.process([set(host, 'c', 1.001)]);
    expect(host.sentNotes()).toEqual([]);
    // clipped to its range, as a note's velocity
    host.process([set(host, 'c', 2)]);
    expect(host.sentNotes()).toEqual([{ time: BLOCK - 1, type: 'midi', data: [0xb1, 74, 127], port: 0 }]);
  }, 180_000);

  it("a patch that sends no notes: its meter tagged [midi:ctrl N] sends nothing, adds no note port, and builds whatever its tags", async () => {
    // (an effect's meter, tagged as MidiUI would send it: here a meter, no controller — a log one too)
    const source = `import("stdfaust.lib");
process = _ <: attach(_, abs : hbargraph("level[midi:ctrl 7][scale:log]", 0.001, 1));
`;
    const host = await hostOf(source);
    expect(host.noteOutPorts).toEqual([]);
    const loud = [new Float32Array(BLOCK).fill(0.5)];
    host.process([], loud);
    host.process([], [new Float32Array(BLOCK).fill(0.01)]);
    expect(host.sentNotes()).toEqual([]);
  }, 180_000);

  it("sends on its tag's channel — on the first without one (a CLAP note on names one)", async () => {
    const host = await hostOf(MIRROR);
    host.process([set(host, 'a', 1), set(host, 'b', 1)]);
    expect(host.sentNotes().map((n) => [n.key, n.channel])).toEqual([[60, 0], [64, 2]]);
  }, 180_000);

  it("naming an instrument a channel, sends each note on its channel's port: a port each channel sent on, in the channels' order (a sequencer's tracks, each its own instrument) — else all on its one", async () => {
    // three parts as a step sequencer has them: two lines on channels 1 and 2, drums on 10 — sent in another order
    const source = `declare instrument "1: cellar-pipe; 2: tine-73; 10: lino-drum";
import("stdfaust.lib");
d = hslider("d", 0, 0, 1, 0.001) : hbargraph("kick[midi:keyon 36 10]", 0, 1);
b = hslider("b", 0, 0, 1, 0.001) : hbargraph("lead[midi:keyon 72 2]", 0, 1);
a = hslider("a", 0, 0, 1, 0.001) : hbargraph("bass[midi:keyon 48 1]", 0, 1);
process = attach(0, d + b + a);
`;
    const host = await hostOf(source);
    expect(host.noteOutPorts.length).toBe(3);
    host.process([set(host, 'a', 1), set(host, 'b', 1), set(host, 'd', 1)]);
    const sent = host.sentNotes().map((n) => [n.key, n.channel, n.port]).sort((x, y) => x[0] - y[0]);
    expect(sent).toEqual([[36, 9, 2], [48, 0, 0], [72, 1, 1]]);
    // naming none so: one port, every note on it, its channel in it
    const one = await hostOf(source.replace(/^declare instrument .*\n/, ''));
    expect(one.noteOutPorts.length).toBe(1);
    one.process([set(one, 'a', 1), set(one, 'b', 1), set(one, 'd', 1)]);
    expect(one.sentNotes().map((n) => [n.key, n.channel, n.port]).sort((x, y) => x[0] - y[0])).toEqual([[36, 9, 0], [48, 0, 0], [72, 1, 0]]);
  }, 180_000);

  it('a reset while a note sounds does not send it again', async () => {
    // (g4's bargraph is tagged [midi:key 67]: a reset sets what a held key holds back — a control's, not a bargraph's)
    const host = await hostOf(MIRROR.replace('hslider("d", 0,', 'hslider("d", 2,'));
    host.process();
    expect(host.sentNotes().map((n) => [n.type, n.key])).toEqual([['on', 67]]);
    host.reset();
    host.process();
    // (the slider stays at 2: after the reset its bargraph is 2 again — no change, no note)
    expect(host.sentNotes()).toEqual([]);
  }, 180_000);

  it('[midi:keyoff N] sends a key-off on every change, its value the release velocity', async () => {
    const host = await hostOf(MIRROR);
    host.process([set(host, 'c', 1)]);
    expect(host.sentNotes().map((n) => [n.type, n.key, n.velocity])).toEqual([['off', 65, 1]]);
    host.process([set(host, 'c', 0)]);
    expect(host.sentNotes().map((n) => [n.type, n.key, n.velocity])).toEqual([['off', 65, 0]]);
  }, 180_000);

  it('has a note input when a control listens to a key — beside its output', async () => {
    const source = MIRROR.replace('process =', 'hear = checkbox("held[midi:key 48]");\nprocess = attach(hear,');
    const host = await hostOf(source.replace(/;\n$/, ');\n'));
    expect(host.notePorts.length).toBe(1);
    expect(host.noteOutPorts.length).toBe(1);
  }, 180_000);

  it("passes clap-validator's tests as webclap-host carries them", async () => {
    const failed = (await validate(await moduleOf(MIRROR, 'com.example.test.notes'))).filter((r) => r.status === 'failed');
    expect(failed.map((r) => `${r.test}: ${r.details}`)).toEqual([]);
    // (and with a note output port a channel)
    const ports = (await validate(await moduleOf(`declare instrument "1: cellar-pipe; 3: tine-73";\n${MIRROR}`, 'com.example.test.notes'))).filter((r) => r.status === 'failed');
    expect(ports.map((r) => `${r.test}: ${r.details}`)).toEqual([]);
  }, 180_000);
});

describe('what cannot send notes is no plugin', () => {
  const build = async (source: string, voices = 0) => {
    const { fw, compiler, adapter } = await faustTools();
    const parts = await faustParts(fw, compiler, source, { voices, args: '-ftz 2 -double' });
    return () => pluginModule(adapter, parts.faust, parts.effect, { id: 'com.example.test.no', name: 'No', vendor: 'Example', version: '1.0.0', ...(voices ? { voices } : {}) }, []);
  };
  it('a voice of an instrument (its notes would be one voice\'s; its effect\'s are played by its voices)', async () => {
    const voice = 'freq = hslider("freq", 440, 20, 8000, 1);\ngate = button("gate");\nprocess = attach(gate * 0, gate : hbargraph("n[midi:keyon 60]", 0, 1)) <: _, _;\n';
    expect(await build(voice, 2)).toThrow(/a voice sends no notes/);
  }, 180_000);
  it("an instrument named by a patch that sends no notes, or a name that is none of the catalog's", async () => {
    expect(await build('declare instrument "warm-keys";\nimport("stdfaust.lib");\nprocess = os.osc(440);')).toThrow(/names the instrument after a note effect — this patch sends no notes/);
    // (an instrument is none: it plays its own notes)
    expect(await build('declare instrument "warm-keys";\nimport("stdfaust.lib");\nprocess = os.osc(hslider("freq", 440, 20, 2000, 1)) * button("gate") <: _, _;', 2)).toThrow(/an instrument plays its own notes/);
    for (const name of ['Warm Keys', '-warm', 'warm_keys', ''])
      expect(await build(`declare instrument "${name}";\nprocess = attach(0, 1 : hbargraph("n[midi:keyon 60]", 0, 1));`)).toThrow(`declare instrument "${name}" — an instrument's name in the catalog`);
  }, 180_000);
  it('a patch that hears sound', async () => {
    expect(await build('process = _ <: attach(_, _ : abs : hbargraph("n[midi:keyon 60]", 0, 1));')).toThrow(/hears no sound — it has 1 inputs/);
  }, 180_000);
  it('a key past 127, a channel past 16 — also where they no longer fit the config\'s byte', async () => {
    for (const tag of ['keyon 200', 'keyon 255', 'keyon 300', 'keyon 60 17', 'keyon 60 256'])
      expect(await build(`process = attach(0, 1 : hbargraph("n[midi:${tag}]", 0, 1));`)).toThrow(/a note is key 0..127, channel 1..16/);
  }, 180_000);
  it('two notes on one bargraph, another MIDI tag beside a note — before it or after —, a velocity on a log or exp scale (MidiUI would send otherwise)', async () => {
    expect(await build('process = attach(0, 1 : hbargraph("n[midi:keyon 60][midi:keyon 64]", 0, 1));')).toThrow(/a bargraph sends one note/);
    for (const other of ['ctrl 7', 'pitchwheel 3', 'pitchwheel']) {
      expect(await build(`process = attach(0, 1 : hbargraph("n[midi:${other}][midi:keyon 60]", 0, 1));`)).toThrow(/sends nothing else/);
      expect(await build(`process = attach(0, 1 : hbargraph("n[midi:keyon 60][midi:${other}]", 0, 1));`)).toThrow(/sends nothing else/);
    }
    for (const scale of ['log', 'exp']) expect(await build(`process = attach(0, 1 : hbargraph("n[midi:keyon 60][scale:${scale}]", 0.01, 1));`)).toThrow(/velocity is linear here/);
    // a controller as a note: one alone, MIDI's numbers, linear
    const cc = (tags: string) => build(`process = attach(0, 1 : hbargraph("c${tags}", 0, 1)) + attach(0, 1 : hbargraph("n[midi:keyon 60]", 0, 1));`);
    expect(await cc('[midi:ctrl 74][midi:ctrl 71]')).toThrow(/sends a controller sends nothing else/);
    expect(await cc('[midi:ctrl 128]')).toThrow(/a controller is 0..127, channel 1..16/);
    expect(await cc('[midi:ctrl 74 17]')).toThrow(/a controller is 0..127, channel 1..16/);
    expect(await cc('[midi:ctrl 74][scale:log]')).toThrow(/controller's value is linear here/);
  }, 180_000);
});

describe('examples/chord.dsp — a chord from each key', () => {
  const key = (type: 'on' | 'off', k: number): ClapEvent => ({ time: 0, type, key: k, velocity: type === 'on' ? 0.8 : 0 });
  const notes = (host: ClapHost) => host.sentNotes().map((n) => `${n.type} ${n.key}`).sort();
  it("plays the key held and its chord's notes above it — the chord changed while held, its notes change; let go, all end", async () => {
    const host = await hostOf(readFileSync(path.join(import.meta.dirname, '..', 'examples', 'chord.dsp'), 'utf8'));
    expect(host.descriptor.features).toEqual(['note-effect']);
    expect(host.notePorts.length).toBe(1);
    host.process([key('on', 60)]);
    expect(notes(host)).toEqual(['on 60', 'on 64', 'on 67']);
    // the velocity moved while they sound: no note sent again (a key-on with no key-off between would hang a voice —
    // Faust's MidiUI sends one on every change of a note's value)
    host.process([set(host, 'velocity', 0.5)]);
    expect(notes(host)).toEqual([]);
    // minor: the third a semitone down, the root and the fifth go on
    host.process([set(host, 'chord', 1)]);
    expect(notes(host)).toEqual(['off 64', 'on 63']);
    // seventh: a major third again, and the minor seventh
    // sus4: the fourth in the third's place
    host.process([set(host, 'chord', 2)]);
    expect(notes(host)).toEqual(['off 63', 'on 65']);
    host.process([set(host, 'chord', 3)]);
    expect(notes(host)).toEqual(['off 65', 'on 64', 'on 70']);
    // a key held whose chord shares a note (E: E G# B D) — the shared one sounds on while either is held
    host.process([key('on', 64)]);
    expect(notes(host)).toEqual(['on 68', 'on 71', 'on 74']);
    host.process([key('off', 60)]);
    expect(notes(host)).toEqual(['off 60', 'off 67', 'off 70']);
    host.process([key('off', 64)]);
    expect(notes(host)).toEqual(['off 64', 'off 68', 'off 71', 'off 74']);
  }, 180_000);
});

describe('examples/arp.dsp — an arpeggiator', () => {
  it('the velocity moved while it plays: each note still ends before its key begins again — no key-on sent twice', async () => {
    const host = await hostOf(readFileSync(path.join(import.meta.dirname, '..', 'examples', 'arp.dsp'), 'utf8'));
    const sounding = new Set<number>();
    let ons = 0;
    for (let b = 0; b < Math.ceil((8 * 6000) / BLOCK); b++) {
      host.setTransport(true, 120, (b * BLOCK * 120) / (60 * SR));
      const keys = b === 0 ? [60, 64].map((k) => ({ time: 0, type: 'on' as const, key: k, velocity: 0.8 })) : [];
      host.process([...keys, set(host, 'velocity', 0.3 + 0.6 * ((b * 7) % 10) / 10)]);
      for (const n of host.sentNotes()) {
        if (n.type === 'on') {
          expect(sounding.has(n.key), `key ${n.key} sent on again at block ${b}`).toBe(false);
          sounding.add(n.key);
          ons++;
        } else sounding.delete(n.key);
      }
    }
    expect(ons).toBeGreaterThanOrEqual(7);
  }, 180_000);

  it('plays the keys held upwards, a sixteenth each, in time with the host', async () => {
    const source = readFileSync(path.join(import.meta.dirname, '..', 'examples', 'arp.dsp'), 'utf8');
    const host = await hostOf(source);
    expect(host.descriptor.features).toEqual(['note-effect']);
    expect(host.notePorts.length).toBe(1);
    // 120 BPM: a sixteenth is 6000 samples; three keys held from the start, the transport running for 16 sixteenths
    const sent: { at: number; type: string; key: number }[] = [];
    const blocks = Math.ceil((16 * 6000) / BLOCK);
    for (let b = 0; b < blocks; b++) {
      host.setTransport(true, 120, (b * BLOCK * 120) / (60 * SR));
      host.process(b === 0 ? [60, 64, 67].map((key) => ({ time: 0, type: 'on' as const, key, velocity: 0.8 })) : []);
      for (const n of host.sentNotes()) sent.push({ at: b * BLOCK + n.time, type: n.type, key: n.key });
    }
    const ons = sent.filter((n) => n.type === 'on');
    // upwards, from the lowest again past the highest: C E G C E G …
    expect(ons.map((n) => n.key)).toEqual(Array.from({ length: ons.length }, (_, i) => [60, 64, 67][i % 3]));
    expect(ons.length).toBeGreaterThanOrEqual(15);
    // a sixteenth apart (to the block: a note is sent at the end of the block it began in)
    for (let i = 1; i < ons.length; i++) expect(Math.abs(ons[i].at - ons[i - 1].at - 6000)).toBeLessThan(BLOCK);
    // each note ends before the next begins: half a step later
    const offs = sent.filter((n) => n.type === 'off');
    for (const on of ons.slice(0, -1)) {
      const off = offs.find((o) => o.key === on.key && o.at > on.at)!;
      expect(Math.abs(off.at - on.at - 3000)).toBeLessThan(2 * BLOCK);
    }
    // the transport stands: no note begins, and every one that began has ended
    const standing: string[] = [];
    for (let b = 0; b < 100; b++) {
      host.setTransport(false, 120, (blocks * BLOCK * 120) / (60 * SR));
      host.process();
      for (const n of host.sentNotes()) {
        standing.push(n.type);
        sent.push({ at: (blocks + b) * BLOCK + n.time, type: n.type, key: n.key });
      }
    }
    expect(standing.filter((t) => t === 'on')).toEqual([]);
    expect(sent.filter((n) => n.type === 'off').length).toBe(ons.length);
  }, 180_000);
});

// An instrument (voices) whose patch has such bargraphs plays them itself: its voices take the notes as notes played to
// it — a sequencer in the patch strikes the instrument it is part of. It stays an instrument (audio out, no note out).
describe('an instrument whose patch sends notes', () => {
  // (the voice: a decaying sine while its gate is on; the effect: a slider shown as a key-on of key 69 — the sequencer)
  const SELF = `import("stdfaust.lib");
declare options "[midi:on][nvoices:4]";
process = os.osc(hslider("freq", 440, 20, 2000, 0.01)) * hslider("gain", 0.5, 0, 1, 0.01) * en.asr(0.001, 1, 0.05, button("gate"));
effect = _, attach(_, hslider("seq", 0, 0, 1, 0.001) : hbargraph("a4[midi:keyon 69]", 0, 1));
`;
  it('is an instrument, not a note effect', async () => {
    const { fw, compiler } = await faustTools();
    const parts = await faustParts(fw, compiler, SELF, { voices: 4, args: '-ftz 2 -double' });
    const d = pluginDescription(parts.faust.json, parts.effect.json, { id: 'com.example.test.self', name: 'Self', vendor: 'Example', version: '1.0.0', voices: 4 });
    expect([d.noteEffect, d.instrument]).toEqual([undefined, true]);
    expect(d.features).toContain('instrument');
  }, 180_000);

  it('sounds the notes its bargraphs send, and lets them go — none sent out', async () => {
    const host = await ClapHost.load(await moduleOf(SELF, 'com.example.test.self', 4));
    host.activate(SR, BLOCK);
    host.startProcessing();
    const seq = host.params.find((p) => p.name === 'seq')!.id;
    const level = (o: Float32Array[]) => Math.max(...o[0].map(Math.abs));
    const run = (n: number, events: ClapEvent[] = []) => { let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, level(host.process(i === 0 ? events : []))); return { peak, out: host.sentNotes().length }; };
    expect(run(8).peak).toBe(0);
    const on = run(8, [{ time: 0, type: 'param', id: seq, value: 1 }]);
    expect(on.peak).toBeGreaterThan(0.1);
    expect(on.out).toBe(0);
    // (let go: it rings out over its release, 50 ms — some 20 blocks)
    run(30, [{ time: 0, type: 'param', id: seq, value: 0 }]);
    expect(run(10).peak).toBeLessThan(1e-4);
  }, 180_000);

  const selfHost = async (source = SELF) => {
    const host = await ClapHost.load(await moduleOf(source, 'com.example.test.self', 4));
    host.activate(SR, BLOCK);
    host.startProcessing();
    const seq = host.params.find((p) => p.name === 'seq')!.id;
    const peak = (n: number, events: ClapEvent[] = []) => { let m = 0; for (let i = 0; i < n; i++) m = Math.max(m, ...host.process(i === 0 ? events : [])[0].map(Math.abs)); return m; };
    return { host, seq, peak };
  };
  it('a velocity moving while its key is on strikes it again, the note before ended — let go, none is left sounding', async () => {
    const { seq, peak } = await selfHost();
    for (const v of [1, 0.9, 0.8, 0.7, 0.6]) peak(2, [{ time: 0, type: 'param', id: seq, value: v }]);
    peak(30, [{ time: 0, type: 'param', id: seq, value: 0 }]);
    expect(peak(10)).toBeLessThan(1e-4);
  }, 180_000);
  it("moves its voices' controls by its own [midi:ctrl N] — as it plays its own notes: none sent out", async () => {
    // (the effect's slider shown as controller 102; the voice's level listens to 102 — a sequencer bending its own voices)
    const source = SELF.replace('hslider("gain", 0.5, 0, 1, 0.01)', 'hslider("gain", 0.5, 0, 1, 0.01) * hslider("lvl[midi:ctrl 102]", 1, 0, 1, 0.001)')
      .replace('effect = _, attach(_, ', 'effect = _, attach(attach(_, hslider("bend", 1, 0, 1, 0.001) : hbargraph("out[midi:ctrl 102]", 0, 1)), ');
    const { host, seq, peak } = await selfHost(source);
    const bend = host.params.find((p) => p.name === 'bend')!.id;
    const full = peak(8, [{ time: 0, type: 'param', id: seq, value: 1 }]);
    expect(full).toBeGreaterThan(0.1);
    expect(host.sentNotes()).toEqual([]);
    // (the controller at a quarter: the voice a quarter as loud — from the next block on, as its own notes)
    peak(2, [{ time: 0, type: 'param', id: bend, value: 0.25 }]);
    expect(peak(4) / full).toBeCloseTo(32 / 127, 1);
    expect(host.sentNotes()).toEqual([]);
    // (not at its start: a voice's control the host sets in the first block stays — the effect's controller moves it only
    // as it changes)
    const set = await selfHost(source);
    const lvl = set.host.params.find((p) => p.name === 'lvl')!.id;
    const quarter = set.peak(8, [{ time: 0, type: 'param', id: lvl, value: 0.25 }, { time: 0, type: 'param', id: set.seq, value: 1 }]);
    expect(quarter / full).toBeCloseTo(0.25, 1);
    // (and no note output port for them: nothing leaves)
    expect(host.noteOutPorts).toEqual([]);
  }, 180_000);
  it("refuses a voice's [midi:ctrl N] bargraph once it plays its own notes: one voice's would move every voice", async () => {
    const source = SELF.replace('* en.asr(0.001, 1, 0.05, button("gate"))', '* en.asr(0.001, 1, 0.05, button("gate")) : attach(_, button("gate") : hbargraph("env[midi:ctrl 74]", 0, 1))');
    await expect(moduleOf(source, 'com.example.test.self', 4)).rejects.toThrow(/a voice sends no controllers/);
  }, 180_000);
  it('has no note output port: its notes are its own voices\'', async () => {
    const { host } = await selfHost();
    expect(host.noteOutPorts).toEqual([]);
  }, 180_000);
  it('plays its own notes whatever channel it hears ([midichannel:N] is for notes from outside)', async () => {
    const { seq, peak } = await selfHost(SELF.replace('[midi:on][nvoices:4]', '[midi:on][nvoices:4][midichannel:2]'));
    expect(peak(8, [{ time: 0, type: 'param', id: seq, value: 1 }])).toBeGreaterThan(0.1);
  }, 180_000);
  it('never sleeps, its tail known: its own sequencer strikes without an event', async () => {
    const bytes = await moduleOf(SELF, 'com.example.test.self', 4);
    const { seconds } = await measureTail(bytes);
    expect(seconds).toBeGreaterThanOrEqual(0);
    const host = await ClapHost.load(withTail(bytes, seconds));
    host.activate(SR, BLOCK);
    host.startProcessing();
    for (let k = 0; k < 400; k++) host.process([], [new Float32Array(BLOCK), new Float32Array(BLOCK)]);
    expect(host.lastStatus).not.toBe(4);
  }, 180_000);
  it('a reset while its key is on: struck again after it — also where its bargraph\'s range puts velocity 0 elsewhere than at 0', async () => {
    const { host, seq, peak } = await selfHost();
    expect(peak(8, [{ time: 0, type: 'param', id: seq, value: 1 }])).toBeGreaterThan(0.1);
    host.reset();
    expect(peak(8)).toBeGreaterThan(0.1);
    // (-1 … 1: its value 0 is velocity 64)
    const mid = await selfHost(SELF.replace('hslider("seq", 0, 0, 1, 0.001) : hbargraph("a4[midi:keyon 69]", 0, 1)', 'hslider("seq", -1, -1, 1, 0.001) : hbargraph("a4[midi:keyon 69]", -1, 1)'));
    expect(mid.peak(8, [{ time: 0, type: 'param', id: mid.seq, value: 0 }])).toBeGreaterThan(0.05);
    mid.host.reset();
    expect(mid.peak(8)).toBeGreaterThan(0.05);
  }, 180_000);
});
