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
  // (the ends are the ends, exactly: exp(ln(max)) is a hair below max — a controller at its top must reach it)
  if (pos <= 0) return min;
  if (pos >= 1) return max;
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

/** A value moved from `base` by `by` — a fraction of the knob's travel (-1..1) — along the knob: how a modulation, a
 *  controller or any hand that is not the knob itself turns a control, so a [scale:log] cutoff moves for them as it does
 *  under the knob (equal parts of the travel, equal ratios of the value). Linear: `base + by × (max − min)`, held in range. */
export function valueMovedBy(base: number, by: number, min: number, max: number, scale: ControlScale): number {
  const pos = positionOf(base, min, max, scale) + by;
  return valueAt(pos < 0 ? 0 : pos > 1 ? 1 : pos, min, max, scale);
}

/** The value a part (0..1) of the way from `lo` to `hi` — a sub-range of the control's `min..max` — along its knob: a
 *  controller's CC/127, a Performer's knob, a value track's step onto the range they name. Linear: `lo + part × (hi − lo)`. */
export function valueBetween(part: number, lo: number, hi: number, min: number, max: number, scale: ControlScale): number {
  const a = positionOf(lo, min, max, scale);
  const b = positionOf(hi, min, max, scale);
  return valueAt(a + part * (b - a), min, max, scale);
}

/** The inverse of valueBetween: which part of the way from `lo` to `hi` a value lies (what a controller's LED shows). */
export function partBetween(value: number, lo: number, hi: number, min: number, max: number, scale: ControlScale): number {
  const a = positionOf(lo, min, max, scale);
  const b = positionOf(hi, min, max, scale);
  return b === a ? 0 : (positionOf(value, min, max, scale) - a) / (b - a);
}
