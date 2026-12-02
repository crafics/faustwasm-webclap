/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// Every example patch (examples/*.dsp) — the patches to start from, faustwave.io/webclap's too — builds as a plugin,
// passes clap-validator's tests as webclap-host carries them, and sounds: an instrument at a chord, an effect at noise.
// One with presets (examples/<name>.presets.json) carries them, and sounds at each of them too.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClapHost, conformance } from '@faustwave/webclap-host';
import { compilePlugin } from '../src/compile.js';
import { parsePresets, presetsFileOf } from '../src/presets.js';
import { faustTools } from './faust.js';

const DIR = path.join(import.meta.dirname, '..', 'examples');
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.dsp'));

describe('the example patches', () => {
  for (const file of FILES) {
    it(file, async () => {
      const { fw, compiler, adapter } = await faustTools();
      const source = readFileSync(path.join(DIR, file), 'utf8');
      const presetsFile = path.join(DIR, presetsFileOf(file));
      const presets = existsSync(presetsFile) ? parsePresets(readFileSync(presetsFile, 'utf8')) : [];
      const id = `com.example.examples.${file.replace(/\.dsp$/, '')}`;
      const { module, voices } = await compilePlugin(fw, compiler, adapter, source, { id, presets }, { args: '-ftz 2 -double' });
      const failed = (await conformance(module)).filter((r) => r.status === 'failed');
      expect(failed.map((r) => `${r.test}: ${r.details}`)).toEqual([]);
      // its presets, as a host finds them
      expect((await ClapHost.load(module)).presets()?.presets.map((p) => p.name) ?? []).toEqual(presets.map((p) => p.name));
      // it sounds: a chord held for an instrument, noise through an effect (the transport playing: a gate on its clock) —
      // at its defaults, and at each of its presets
      for (const k of [-1, ...presets.keys()]) {
        const host = await ClapHost.load(module);
        host.activate(48000, 128);
        if (k >= 0) expect(host.loadPreset(host.presets()!.presets[k])).toBe(true);
        host.startProcessing();
        host.play(true);
        let peak = 0;
        for (let b = 0; b < 375; b++) {
          const events = b === 0 && (voices || host.audioIn === 0) ? [48, 55, 64].map((key) => ({ time: 0, type: 'on' as const, key, velocity: 0.8 })) : [];
          const inputs = Array.from({ length: host.audioIn }, () => Float32Array.from({ length: 128 }, () => Math.random() * 0.5 - 0.25));
          for (const ch of host.process(events, inputs)) for (const v of ch) peak = Math.max(peak, Math.abs(v));
        }
        const at = k < 0 ? 'its defaults' : presets[k].name;
        expect(peak, `it sounds — ${at}`).toBeGreaterThan(0.01);
        expect(peak, `under full scale — ${at}`).toBeLessThanOrEqual(1);
      }
    }, 180_000);
  }
});
