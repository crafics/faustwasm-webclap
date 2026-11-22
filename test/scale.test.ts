/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// A control's scale, read as Faust means it, and the knob's position of a value and back under it.

import { describe, expect, it } from 'vitest';
import { scaleOf } from '../src/plugin.js';
import { positionOf, valueAt } from '../src/scale.js';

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

  it('a range the scale does not allow is linear — a value, never a NaN', () => {
    expect(valueAt(0.5, 0, 1, 'log')).toBe(0.5);
    expect(positionOf(3, 5, 5, 'log')).toBe(0);
  });
});
