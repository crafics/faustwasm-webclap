/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// A patch's samples found for its soundfiles — the one way from parts to a plugin (build.ts).

import { describe, expect, it } from 'vitest';
import { samplesFor } from '../src/build.js';

const json = {
  ui: [{ type: 'vgroup', label: 'p', items: [{ type: 'soundfile', label: 'kit', url: "{'kick.wav';'snare.wav'}", address: '/p/kit', index: 4 }] }],
} as never;
const sound = (rate: number) => ({ sampleRate: rate, channels: [new Float32Array(4)] });

describe('the samples of a patch', () => {
  it('each soundfile at its zone, its parts in the order its url names them', () => {
    const kick = sound(44100);
    const snare = sound(48000);
    expect(samplesFor(json, { 'snare.wav': snare, 'kick.wav': kick })).toEqual([{ index: 4, parts: [kick, snare] }]);
  });
  it('a name it was not given: said, with the name', () => {
    expect(() => samplesFor(json, { 'kick.wav': sound(44100) })).toThrow('the patch plays "snare.wav" — no such sound was given');
  });
});
