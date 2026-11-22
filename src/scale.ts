/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * A control's position on its knob (0..1) and its value, under Faust's `[scale:log]` / `[scale:exp]` — the knob a host
 * draws turns the param as Faust means it. `log`: equal steps of the knob are equal ratios of the value (a frequency);
 * `exp`, its inverse: the values crowd at the bottom. Linear when the range does not allow the scale (log of a range that
 * touches 0 or below, a collapsed one) — a value, never a NaN.
 */

export type ControlScale = 'linear' | 'log' | 'exp';

const ln = (x: number): number => Math.log(Math.max(Number.EPSILON, x));
const within = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

/** The value at a knob's position. */
export function valueAt(pos: number, min: number, max: number, scale: ControlScale): number {
  if (scale === 'log' && min > 0 && max > 0) return within(Math.exp(ln(min) + (ln(max) - ln(min)) * pos), min, max);
  if (scale === 'exp' && min > 0 && max > min) {
    const x = within(min + pos * (max - min), min, max);
    return min + (max - min) * ((ln(x) - ln(min)) / (ln(max) - ln(min)));
  }
  return min + pos * (max - min);
}

/** The knob's position of a value — the inverse of valueAt. */
export function positionOf(value: number, min: number, max: number, scale: ControlScale): number {
  if (scale === 'log' && min > 0 && max > 0) return (ln(within(value, min, max)) - ln(min)) / (ln(max) - ln(min)) || 0;
  if (scale === 'exp' && min > 0 && max > min) {
    const t = (value - min) / (max - min) || 0;
    return (within(Math.exp(ln(min) + (ln(max) - ln(min)) * t), min, max) - min) / (max - min) || 0;
  }
  return (value - min) / (max - min) || 0;
}
