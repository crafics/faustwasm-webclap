// T2 + T3 (docs/AUDIO-WEBCLAP-REFACTOR-FAKTEN-ZIEL.md): each kind of patch through the NATIVE clap-validator (through the
// wclap-bridge, scripts/validator.mjs) — and the carried-over tests (webclap-host's conformance) must say the same: the same
// tests, the same failures. Runs where CLAP_VALIDATOR and WCLAP_BRIDGE name the validator and the bridge (see
// scripts/validator.mjs), skipped elsewhere. The validator to use is the one webclap-host's conformance follows (built from its
// commit, 5bc2ef3727).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { conformance } from '@crafics/webclap-host';
// @ts-expect-error - a script of this package, plain JavaScript
import { validateNative, wclapFolder } from '../scripts/validator.mjs';
import { moduleOf } from './faust.js';

const PATCHES = [
  { name: 'an effect', id: 'com.example.native.effect', voices: 0, source: 'import("stdfaust.lib");\ncut = hslider("cut[unit:Hz]", 800, 50, 5000, 1);\nprocess = par(i, 2, fi.highpass(1, cut) : ef.cubicnl(0.3, 0));\n' },
  { name: 'an instrument', id: 'com.example.native.synth', voices: 4, source: 'declare options "[nvoices:4]";\nimport("stdfaust.lib");\nfreq = hslider("freq", 440, 20, 8000, 0.01);\ngain = hslider("gain", 0.5, 0, 1, 0.01);\ngate = button("gate");\nbright = hslider("bright[unit:Hz]", 2400, 200, 9000, 1);\nprocess = os.sawtooth(freq) : fi.lowpass(2, bright) : *(en.adsr(0.005, 0.1, 0.6, 0.15, gate) * gain) <: _, _;\n' },
  { name: 'an effect with a control and a bargraph', id: 'com.example.native.metered', voices: 0, source: 'import("stdfaust.lib");\ndepth = hslider("depth", 0.5, 0, 1, 0.01);\nprocess = par(i, 2, *(1 - depth * (os.osc(5) + 1) / 2)) : (_ <: attach(_, an.amp_follower(0.1) : hbargraph("level", 0, 1))), _;\n' },
];

/**
 * KNOWN RED, measured 26.11. (P1): a bargraph is a read-only param whose value follows the sound, and the validator
 * compares every param — natively and carried over alike. (This patch fails one of the three Tremolo fails: whether
 * the two param-set tests see the bargraph move depends on what it follows.) Pinned, so a fix shows; P2 decides how a
 * meter is told.
 */
const KNOWN: Record<string, string[]> = {
  'an effect with a control and a bargraph': ['param-set-wrong-namespace'],
};

const ready = !!(process.env.CLAP_VALIDATOR && process.env.WCLAP_BRIDGE && wclapFolder());
const tmp = ready ? mkdtempSync(path.join(os.tmpdir(), 'faustwasm-webclap-native-')) : '';
afterAll(() => tmp && rmSync(tmp, { recursive: true, force: true }));

describe.skipIf(!ready)('T2 + T3: the native clap-validator, and the carried-over tests saying the same', () => {
  for (const p of PATCHES) {
    it(p.name, async () => {
      const module = await moduleOf(p.source, p.id, p.voices);
      const bundle = path.join(tmp, `${p.id}.wclap`);
      mkdirSync(bundle, { recursive: true });
      writeFileSync(path.join(bundle, 'module.wasm'), module);
      const [native] = validateNative({ bundle, id: p.id });
      expect(native, 'the validator gave no result (it crashed)').not.toBeNull();
      const ported = await conformance(module);
      const failed = (r: { test: string; status: string }[]) => r.filter((t) => t.status === 'failed').map((t) => t.test).sort();
      // T2: what the validator says
      expect(failed(native)).toEqual(KNOWN[p.name] ?? []);
      // T3: the carried-over tests are the validator's (ours, fw-*, beside them) and fail where it fails
      expect(ported.map((t) => t.test).filter((t) => !t.startsWith('fw-')).sort()).toEqual(native.map((t: { test: string }) => t.test).sort());
      expect(failed(ported)).toEqual(failed(native));
    }, 300_000);
  }
});
