/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// A plugin's page and the plugin understand each other: the page's messages (src/ui.ts) given to the built plugin as a
// host hands them over, the plugin's answer read by the page's own reader — and plugin.json names what the plugin has.

import { beforeAll, describe, expect, it } from 'vitest';
import { faustParts } from '../src/compile.js';
import { ClapHost } from '@faustwave/webclap-host';
import { faustTools } from './faust.js';
import { pluginDescription, pluginModule, type PluginInfo } from '../src/plugin.js';
import { askMessage, gestureMessage, hostMessage, readHost, readState, resizeMessage, valueMessage, type PluginDescription } from '../src/ui.js';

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
  const { fw, compiler, adapter } = await faustTools();
  const { faust, effect } = await faustParts(fw, compiler, SOURCE, { voices: 2, args: '-ftz 2 -double' });
  description = pluginDescription(faust.json, effect.json, INFO);
  host = await ClapHost.load(pluginModule(adapter, faust, effect, INFO));
  host.activate(48000, 128, 96);
}, 180_000);

/** The page asks; what the plugin sent it, read as the page reads it. */
const ask = () => {
  expect(host.fromPage(askMessage())).toBe(true);
  return readState(host.toPage.at(-1)!, description)!;
};

describe("a plugin's page", () => {
  it('plugin.json names what the plugin has: its controls with the ids the host knows, and its bargraphs (no params)', () => {
    expect(description).toMatchObject({ id: 'com.example.ui', name: 'Ui', vendor: 'Example', version: '1.0.0', instrument: true, voices: 2 });
    expect(description.params.map((p) => [p.path, p.group, p.label, p.type, p.min, p.max, p.init, p.step, p.unit, p.scale, p.style])).toEqual([
      ['filter/cut', 'filter', 'cut', 'hslider', 200, 9000, 2400, 1, 'Hz', 'log', ''],
      ['hard', '', 'hard', 'checkbox', 0, 1, 0, 1, '', 'linear', ''],
      ['osc/wave', 'osc', 'wave', 'nentry', 0, 1, 0, 1, '', 'linear', 'menu'],
    ]);
    expect(description.params.map((p) => p.values)).toEqual([[], [], [{ label: 'Saw', value: 0 }, { label: 'Soft saw', value: 1 }]]);
    // the effect's bargraph, then the voice's: told the page, no CLAP params (params.h: the host controls its params)
    expect(description.bargraphs.map((b) => [b.path, b.group, b.label, b.type, b.min, b.max, b.unit, b.hidden])).toEqual([
      ['level', '', 'level', 'vbargraph', 0, 1, '', false],
      ['lfo', '', 'lfo', 'hbargraph', -1, 1, '', false],
    ]);
    // the same ids, in the same order, as the plugin offers a host
    expect(description.params.map(({ id, min, max }) => ({ id, min, max }))).toEqual(host.params.map(({ id, min, max }) => ({ id, min, max })));
    // a host is told the same: the groups as the param's module, the named values as its text
    expect(host.params.map((p) => [p.name, p.module, p.named, p.stepped, p.readonly])).toEqual([
      ['cut', 'filter', false, true, false],
      ['hard', '', false, true, false],
      ['wave', 'osc', true, true, false],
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

  it('is told how things stand: the transport, every control by its id, the bargraphs', () => {
    host.process([{ time: 0, type: 'on', key: 69, velocity: 1 }]);
    const state = ask();
    expect([state.playing, state.tempo]).toEqual([false, 96]);
    expect([...state.values]).toEqual(description.params.map((p) => [p.id, p.init]));
    expect(state.bargraphs[0]).toBe(0.75);
    host.play(true);
    for (let k = 0; k < 20; k++) host.process();
    const later = ask();
    expect(later.playing).toBe(true);
    expect(later.bargraphs[1]).not.toBe(state.bargraphs[1]);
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

  it('its size: built with one, resizable both ways (clap.gui) — the page asks for its own, the host that takes it makes it the size', () => {
    expect(host.pageSize()).toEqual({ width: 640, height: 400 });
    // a host without a window refuses — the size stays
    host.onResize = null;
    expect(host.fromPage(resizeMessage(300, 180))).toBe(false);
    expect(host.toldHost.resizeAsked).toEqual({ width: 300, height: 180 });
    expect(host.pageSize()).toEqual({ width: 640, height: 400 });
    // one with a window takes it; smaller than the smallest is held to it (240 × 120)
    const asked: [number, number][] = [];
    host.onResize = (w, h) => (asked.push([w, h]), true);
    expect(host.fromPage(resizeMessage(520, 260))).toBe(true);
    expect(host.pageSize()).toEqual({ width: 520, height: 260 });
    expect(host.fromPage(resizeMessage(10, 10))).toBe(true);
    expect(asked).toEqual([[520, 260], [240, 120]]);
    expect(host.pageSize()).toEqual({ width: 240, height: 120 });
    host.onResize = null;
  });
});
