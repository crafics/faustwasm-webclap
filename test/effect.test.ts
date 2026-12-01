/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// An instrument's effect is compiled only when the patch defines one: for an instrument without, faustwasm's poly
// generator tries the effect anyway — libfaust fails it with an exception it cannot catch ("Aborted(…exception
// catching…)" on the console) — and then compiles the patch alone, which faustParts has compiled already.

import { describe, expect, it } from 'vitest';
import { definesEffect, faustParts } from '../src/compile.js';
import { faustTools } from './faust.js';

const ARGS = '-ftz 2 -double';
const VOICE = 'import("stdfaust.lib");\nfreq = hslider("freq", 440, 20, 8000, 0.01);\ngate = button("gate");\nprocess = os.osc(freq) * en.ar(0.01, 0.2, gate) <: _, _;\n';

/** The compiler, every source it is given recorded. */
async function recording() {
  const { fw, compiler } = await faustTools();
  const sources: string[] = [];
  const rec = Object.create(compiler);
  rec.createPolyDSPFactory = (name: string, code: string, args: string) => {
    sources.push(code);
    return compiler.createPolyDSPFactory(name, code, args);
  };
  return { fw, compiler, rec, sources };
}

describe("an instrument's effect", () => {
  it('is defined at the top of a patch — not by a name that begins so, not in a comment', () => {
    expect(definesEffect('process = _;\neffect = fi.highpass(2, 180);')).toBe(true);
    expect(definesEffect('effect(x) = x;')).toBe(true);
    expect(definesEffect('effectMix = 0.3;\nprocess = _;')).toBe(false);
    expect(definesEffect('// effect = _;\nprocess = _;')).toBe(false);
  });

  it('is not tried for an instrument without one — its voice is the patch, compiled once', async () => {
    const { fw, compiler, rec, sources } = await recording();
    const parts = await faustParts(fw, rec, VOICE, { voices: 4, args: ARGS });
    expect(parts.voices).toBe(4);
    expect(sources.some((s) => s.includes('.effect'))).toBe(false);
    // the same voice as faustwasm's path without an effect: the patch compiled as it is
    const plain = await compiler.createPolyDSPFactory('patch', VOICE, ARGS);
    expect(Buffer.from(parts.faust.code).equals(Buffer.from(plain.code))).toBe(true);
  }, 180_000);

  it('is compiled for an instrument that defines one', async () => {
    const { fw, rec, sources } = await recording();
    const parts = await faustParts(fw, rec, `${VOICE}effect = _, _ : par(i, 2, fi.lowpass(1, 2000));\n`, { voices: 4, args: ARGS });
    expect(sources.some((s) => s.includes('dsp_code.effect'))).toBe(true);
    expect(parts.effect.json.name).toBeDefined();
  }, 180_000);
});
