/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// A patch's presets file and the one rule of what a preset sets — the plugin's and a host's alike.

import { describe, expect, it } from 'vitest';
import { parsePresets, presetsFileOf, presetsText, presetValue } from '../src/presets.js';

describe('presets', () => {
  it('the file beside the patch', () => {
    expect(presetsFileOf('asset:assets/wavetable.dsp')).toBe('asset:assets/wavetable.presets.json');
  });

  it('read as written; a file of another shape refused, saying what it should be', () => {
    const presets = [{ name: 'Init', values: {} }, { name: 'Dark', values: { '/P/cut': 400 } }];
    expect(parsePresets(presetsText(presets))).toEqual(presets);
    expect(() => parsePresets('{')).toThrow(/not JSON/);
    expect(() => parsePresets('{"presets":[]}')).toThrow(/not a presets file/);
    expect(() => parsePresets('{"format":"presets","presets":[{"name":"","values":{}}]}')).toThrow(/preset 1/);
    expect(() => parsePresets('{"format":"presets","presets":[{"name":"A","values":{"/a":"x"}}]}')).toThrow(/preset 1/);
    // the one it starts with: kept as read; two refused
    const started = [{ name: 'A', values: {} }, { name: 'B', values: {}, start: true }];
    expect(parsePresets(presetsText(started))).toEqual(started);
    expect(() => parsePresets('{"format":"presets","presets":[{"name":"A","values":{},"start":true},{"name":"B","values":{},"start":true}]}')).toThrow(/two presets say "start"/);
    expect(() => parsePresets('{"format":"presets","presets":[{"name":"A","values":{},"start":1}]}')).toThrow(/preset 1/);
  });

  it('a value kept in its range; one not named at its start', () => {
    const p = { name: 'P', values: { '/a': 5, '/b': -1 } };
    const range = { min: 0, max: 1, init: 0.3 };
    expect([presetValue(p, '/a', range), presetValue(p, '/b', range), presetValue(p, '/c', range)]).toEqual([1, 0, 0.3]);
  });
});
