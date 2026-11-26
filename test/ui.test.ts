/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// A plugin's page and the plugin understand each other: the page's messages (src/ui.ts) given to the built plugin as a
// host hands them over, the plugin's answer read by the page's own reader — and plugin.json names what the plugin has.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { faustParts } from '../src/compile.js';
import { ClapHost } from '@crafics/webclap-host';
import { pluginDescription, pluginModule, type PluginInfo } from '../src/plugin.js';
import { askMessage, gestureMessage, hostMessage, isOutput, readHost, readState, valueMessage, type PluginDescription } from '../src/ui.js';

const SOURCE = `declare options "[nvoices:2]";
import("stdfaust.lib");
freq = hslider("freq", 440, 20, 8000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
cut = hslider("h:filter/cut[unit:Hz][scale:log]", 2400, 200, 9000, 1);
hard = checkbox("hard");
wave = nentry("v:osc/wave[style:menu{'Saw':0;'Soft saw':1}]", 0, 0, 1, 1);
lfo = os.osc(3) : hbargraph("lfo", -1, 1);
process = os.sawtooth(freq) * (1 - wave * 0.5) : fi.lowpass(2, cut * (1 + lfo * 0.01)) : *(gate * gain * (1 + hard)) <: _, _;
effect = _, _ : attach(_, 0.75 : vbargraph("level", 0, 1)), _;`;

const INFO: PluginInfo = { id: 'com.example.ui', name: 'Ui', vendor: 'Example', version: '1.0.0', voices: 2, ui: { width: 640, height: 400 } };
let host: ClapHost;
let description: PluginDescription;

beforeAll(async () => {
  const dir = path.dirname(createRequire(import.meta.url).resolve('@grame/faustwasm/package.json'));
  const fw = await import(pathToFileURL(path.join(dir, 'dist/esm/index.js')).href);
  const compiler = new fw.FaustCompiler(new fw.LibFaust(await fw.instantiateFaustModuleFromFile(path.join(dir, 'libfaust-wasm/libfaust-wasm.js'))));
  const crate = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'adapter');
  execFileSync('cargo', ['build', '--release'], { cwd: crate, stdio: 'pipe' });
  const adapter = new Uint8Array(readFileSync(path.join(crate, 'target', 'wasm32-unknown-unknown', 'release', 'faustwasm_webclap.wasm')));
  const { faust, effect } = await faustParts(fw, compiler, SOURCE, { voices: 2 });
  description = pluginDescription(faust.json, effect.json, INFO);
  host = await ClapHost.load(pluginModule(adapter, faust, effect, INFO));
  host.activate(48000, 128, 96);
}, 180_000);

/** The page asks; what the plugin sent it, read as the page reads it. */
const ask = () => {
  expect(host.fromPage(askMessage())).toBe(true);
  return readState(host.toPage.at(-1)!)!;
};

describe("a plugin's page", () => {
  it('plugin.json names what the plugin has: its controls with the ids the host knows, then its bargraphs (read-only)', () => {
    expect(description).toMatchObject({ id: 'com.example.ui', name: 'Ui', vendor: 'Example', version: '1.0.0', instrument: true, voices: 2 });
    expect(description.params.map((p) => [p.path, p.group, p.label, p.type, p.min, p.max, p.init, p.step, p.unit, p.scale, p.style])).toEqual([
      ['filter/cut', 'filter', 'cut', 'hslider', 200, 9000, 2400, 1, 'Hz', 'log', ''],
      ['hard', '', 'hard', 'checkbox', 0, 1, 0, 1, '', 'linear', ''],
      ['osc/wave', 'osc', 'wave', 'nentry', 0, 1, 0, 1, '', 'linear', 'menu'],
      // the effect's bargraph, then the voice's
      ['level', '', 'level', 'vbargraph', 0, 1, 0, 0, '', 'linear', ''],
      ['lfo', '', 'lfo', 'hbargraph', -1, 1, 0, 0, '', 'linear', ''],
    ]);
    expect(description.params.map((p) => p.values)).toEqual([[], [], [{ label: 'Saw', value: 0 }, { label: 'Soft saw', value: 1 }], [], []]);
    expect(description.params.map((p) => [isOutput(p), p.hidden])).toEqual([[false, false], [false, false], [false, false], [true, false], [true, false]]);
    // the same ids, in the same order, as the plugin offers a host
    expect(description.params.map(({ id, min, max }) => ({ id, min, max }))).toEqual(host.params.map(({ id, min, max }) => ({ id, min, max })));
    // a host is told the same: the groups as the param's module, the named values as its text
    expect(host.params.map((p) => [p.name, p.module, p.named, p.stepped, p.readonly])).toEqual([
      ['cut', 'filter', false, true, false],
      ['hard', '', false, true, false],
      ['wave', 'osc', true, true, false],
      ['level', '', false, false, true],
      ['lfo', '', false, false, true],
    ]);
    const wave = description.params[2].id;
    expect([host.valueToText(wave, 0), host.valueToText(wave, 1), host.valueToText(wave, 0.8)]).toEqual(['Saw', 'Soft saw', 'Soft saw']);
    expect([host.textToValue(wave, 'Soft saw'), host.textToValue(wave, 'Saw'), host.textToValue(wave, '1'), host.textToValue(wave, 'Square')]).toEqual([1, 0, 1, null]);
  });

  it('is told which host it is in — by the name the host gives itself, to look at home there', () => {
    expect(host.fromPage(hostMessage())).toBe(true);
    expect(readHost(host.toPage.at(-1)!)).toBe(ClapHost.NAME);
    expect(readHost(askMessage())).toBeNull();
    expect(readState(host.toPage.at(-1)!)).toBeNull();
  });

  it('is told how things stand: the transport, every value by its id, the bargraphs among them', () => {
    host.process([{ time: 0, type: 'on', key: 69, velocity: 1 }]);
    const state = ask();
    expect([state.playing, state.tempo]).toEqual([false, 96]);
    const [level, lfo] = description.params.filter(isOutput);
    expect([...state.values].slice(0, 3)).toEqual(description.params.slice(0, 3).map((p) => [p.id, p.init]));
    expect(state.values.get(level.id)).toBe(0.75);
    host.play(true);
    for (let k = 0; k < 20; k++) host.process();
    const later = ask();
    expect(later.playing).toBe(true);
    expect(later.values.get(lfo.id)).not.toBe(state.values.get(lfo.id));
    // (what is no answer of the plugin is not read as one)
    expect(readState(new Uint8Array([1, 0, 0]))).toBeNull();
    expect(readState(valueMessage(1, 2))).toBeNull();
  });

  it("a hand on a control: its gesture and its value reach the plugin and the host, the value held to the control's range", () => {
    const [cut, hard, wave] = description.params;
    host.process();
    host.told();
    for (const m of [gestureMessage(cut.id, true), valueMessage(cut.id, 5000), gestureMessage(cut.id, false), valueMessage(hard.id, 7)]) expect(host.fromPage(m)).toBe(true);
    host.process();
    const controls = new Set([cut.id, hard.id, wave.id]);
    expect(host.told().filter((e) => controls.has(e.id))).toEqual([
      { type: 'begin', id: cut.id },
      { type: 'value', id: cut.id, value: 5000 },
      { type: 'end', id: cut.id },
      { type: 'value', id: hard.id, value: 1 },
    ]);
    expect(Object.fromEntries([...ask().values].filter(([id]) => controls.has(id)))).toEqual({ [cut.id]: 5000, [hard.id]: 1, [wave.id]: 0 });
  });
});
