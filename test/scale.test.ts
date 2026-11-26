/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// A control's scale, read as Faust means it, and the knob's position of a value and back under it.

import { describe, expect, it } from 'vitest';
import { scaleOf } from '../src/plugin.js';
import { partBetween, positionOf, valueAt, valueBetween, valueMovedBy } from '../src/scale.js';

describe('a control under its scale', () => {
  it('reads [scale:log] / [scale:exp]; any other is linear', () => {
    expect(scaleOf({ meta: [{ scale: 'log' }] })).toBe('log');
    expect(scaleOf({ meta: [{ unit: 'Hz' }, { scale: 'exp' }] })).toBe('exp');
    expect(scaleOf({ meta: [{ scale: 'cubic' }] })).toBe('linear');
    expect(scaleOf({})).toBe('linear');
  });

  it('log: the middle of the knob is the geometric middle; a position and its value go back and forth', () => {
    expect(valueAt(0.5, 20, 20000, 'log')).toBeCloseTo(Math.sqrt(20 * 20000), 6);
    for (const scale of ['linear', 'log', 'exp'] as const)
      for (const pos of [0, 0.1, 0.37, 0.5, 0.9, 1]) expect(positionOf(valueAt(pos, 20, 20000, scale), 20, 20000, scale)).toBeCloseTo(pos, 9);
  });

  it('a value moved by a part of the travel: linear as base + part × range, log by ratios — held in range', () => {
    // linear: exactly what a linear modulation added before
    expect(valueMovedBy(0.5, 0.25, 0, 1, 'linear')).toBe(0.75);
    expect(valueMovedBy(800, -0.1, 20, 2000, 'linear')).toBeCloseTo(800 - 0.1 * 1980, 9);
    // log: a quarter of the travel up from 200 Hz on 200..16000 is 200 · 80^0.25
    expect(valueMovedBy(200, 0.25, 200, 16000, 'log')).toBeCloseTo(200 * 80 ** 0.25, 6);
    // the same part down and up again: back where it was
    expect(valueMovedBy(valueMovedBy(1000, -0.3, 200, 16000, 'log'), 0.3, 200, 16000, 'log')).toBeCloseTo(1000, 6);
    // past either end: the end
    expect(valueMovedBy(0.9, 0.5, 0, 1, 'linear')).toBe(1);
    expect(valueMovedBy(300, -2, 200, 16000, 'log')).toBe(200);
    // the top of a log range is its max, exactly (a controller at 127)
    expect(valueBetween(1, 20, 20000, 20, 20000, 'log')).toBe(20000);
    expect(valueAt(0, 20, 20000, 'log')).toBe(20);
  });

  it('a part of the way across a sub-range: linear as lo + part × (hi − lo), log by ratios; partBetween its inverse', () => {
    expect(valueBetween(0.25, 0.2, 0.6, 0, 1, 'linear')).toBeCloseTo(0.3, 12);
    expect(valueBetween(20 / 127, 200, 16000, 200, 16000, 'linear')).toBeCloseTo(200 + (20 / 127) * 15800, 9);
    // the Performer's say-cutoff at 20 of 127 on SAY's log Cutoff: ≈ 400 Hz, not ≈ 2700
    expect(valueBetween(20 / 127, 200, 16000, 200, 16000, 'log')).toBeCloseTo(200 * 80 ** (20 / 127), 6);
    // a sub-range of a log control: its ends are its ends, its middle the geometric one
    expect(valueBetween(0.5, 400, 1600, 20, 20000, 'log')).toBeCloseTo(800, 6);
    expect(partBetween(800, 400, 1600, 20, 20000, 'log')).toBeCloseTo(0.5, 12);
    expect(partBetween(valueBetween(0.3, 0.1, 0.9, 0, 1, 'linear'), 0.1, 0.9, 0, 1, 'linear')).toBeCloseTo(0.3, 12);
  });

  it('a range the scale does not allow is linear — a value, never a NaN', () => {
    expect(valueAt(0.5, 0, 1, 'log')).toBe(0.5);
    expect(positionOf(3, 5, 5, 'log')).toBe(0);
  });
});
