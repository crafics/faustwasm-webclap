/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// A patch's samples found for its soundfiles — the one way from parts to a plugin (build.ts).

import { describe, expect, it } from 'vitest';
import { samplesFor, soundOf } from '../src/build.js';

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
  it("an instrument's effect's soundfiles after the voices', each said to be the effect's (its zone is in the effect's module)", () => {
    const kick = sound(44100);
    const snare = sound(48000);
    const room = sound(48000);
    const effect = { ui: [{ type: 'vgroup', label: 'p', items: [{ type: 'soundfile', label: 'ir', url: "{'room.wav'}", address: '/p/ir', index: 8 }] }] } as never;
    expect(samplesFor(json, { 'kick.wav': kick, 'snare.wav': snare, 'room.wav': room }, effect)).toEqual([
      { index: 4, parts: [kick, snare] },
      { index: 8, effect: true, parts: [room] },
    ]);
  });
  it('a name it was not given: said, with the name', () => {
    expect(() => samplesFor(json, { 'kick.wav': sound(44100) })).toThrow('the patch plays "snare.wav" — no such sound was given');
  });
  it('a decoded buffer as a sound: its rate and each channel, a copy of it', () => {
    const data = [Float32Array.of(0.1, 0.2), Float32Array.of(-0.1, -0.2)];
    const buffer = { sampleRate: 44100, numberOfChannels: 2, getChannelData: (c: number) => data[c] };
    const s = soundOf(buffer);
    expect(s).toEqual({ sampleRate: 44100, channels: [Float32Array.of(0.1, 0.2), Float32Array.of(-0.1, -0.2)] });
    data[0][0] = 9; // (the buffer's own channel changed — or detached — leaves the sound as it was)
    expect(s.channels[0][0]).toBeCloseTo(0.1);
  });
});
