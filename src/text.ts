/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * A control's value as text, as the plugin writes it (its clap.params value_to_text, adapter/src/params.rs) — for a host's
 * own widgets to show what a DAW shows: the step's decimal places, always written (0.710 for 0.71 under a step of 0.001,
 * the width steady while a knob turns), a space and the unit. The adapter's rule step by step: the decimals are the
 * places of the step (at most 4; no step: 2), the value rounded half away from zero. A menu's entries are named by the
 * menu, not here.
 */

/** The decimal places a step has — 1 → 0, 0.25 → 2, 0.001 → 3, at most 4; no step (0) as 0.01. */
export function decimalsOf(step: number): number {
  let d = 0;
  let scaled = step > 0 ? step : 0.01;
  while (d < 4 && Math.abs(scaled - Math.round(scaled)) > 1e-9) {
    scaled *= 10;
    d++;
  }
  return d;
}

/** The number with its step's decimal places ("-0.50", "20000.00"). */
export function numberText(value: number, step: number): string {
  const d = decimalsOf(step);
  const scale = 10 ** d;
  const whole = Math.round(Math.abs(value) * scale);
  const int = Math.floor(whole / scale);
  const frac = whole % scale;
  // (the sign only for what is left after rounding: "-0" read back is 0 and says "0" — as the adapter writes it)
  return `${value < 0 && whole > 0 ? '-' : ''}${int}${d > 0 ? `.${String(frac).padStart(d, '0')}` : ''}`;
}

/** The value as the plugin says it: the number, and its unit after a space (at most 16 characters of it). */
export function valueTextOf(value: number, step: number, unit = ''): string {
  return `${numberText(value, step)}${unit ? ` ${unit.slice(0, 16)}` : ''}`;
}
