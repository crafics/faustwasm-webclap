// T0 (docs/AUDIO-WEBCLAP-REFACTOR-FAKTEN-ZIEL.md): the refactor changes no sound but what it names. The five examples
// as the starting point built them (5de043b, double precision; kept beside the IDE in
// project-backups/faustwasm-webclap-P0-5de043b, FW_T0_REFERENCE names another place) and as this package builds them
// in double precision now: the same notes, the same input, the same transport through both - the same samples.
// (Named changes, not seen here: single precision is the default now - a sound of its own, as faustwasm's float build;
// a subnormal input is taken as 0.) Skipped where the references are not.
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClapHost, type ClapEvent } from '@crafics/webclap-host';
import { untar } from '@crafics/webclap-host';
import { compilePlugin } from '../src/compile.js';
import { faustTools } from './faust.js';

const REFERENCE = process.env.FW_T0_REFERENCE ?? path.resolve(import.meta.dirname, '../../../../project-backups/faustwasm-webclap-P0-5de043b');
// (each with its level since then: Keys and Pluck turned down on 2026-12-01 — a chord clipped, test/examples.test.ts — by
// a factor in a linear chain, so their sound is the reference's times it)
const EXAMPLES = [
  ['Faust Keys', 'keys.dsp', 0.4],
  ['Pluck', 'pluck.dsp', 0.55],
  ['Tape Echo', 'echo.dsp', 1],
  ['Tremolo', 'tremolo.dsp', 1],
  ['Clock Gate', 'gate.dsp', 1],
] as const;
const SR = 48000;
const BLOCK = 128;
const BLOCKS = 600;

/** Every output sample of `host` over BLOCKS: a chord and its release for an instrument, a deterministic input for an
 *  effect, the transport playing at 120 bpm from beat 0. */
function render(host: ClapHost): Float32Array[] {
  host.activate(SR, BLOCK, 120);
  let seed = 1;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 31 - 1) * 0.3;
  const out = Array.from({ length: host.audioOut }, () => new Float32Array(BLOCKS * BLOCK));
  for (let b = 0; b < BLOCKS; b++) {
    host.setTransport(true, 120, (b * BLOCK * 120) / 60 / SR);
    const events: ClapEvent[] = host.notes
      ? b === 2
        ? [48, 55, 64].map((key) => ({ time: 17, type: 'on' as const, key, velocity: 0.8 }))
        : b === 300
          ? [48, 55, 64].map((key) => ({ time: 5, type: 'off' as const, key }))
          : []
      : [];
    const inputs = Array.from({ length: host.audioIn }, (_, c) => Float32Array.from({ length: BLOCK }, (_, i) => noise() + 0.2 * Math.sin((2 * Math.PI * (110 + 55 * c) * (b * BLOCK + i)) / SR)));
    host.process(events, inputs).forEach((ch, c) => out[c].set(ch, b * BLOCK));
  }
  return out;
}

describe.skipIf(!existsSync(REFERENCE))('T0: the examples sound as at the starting point (5de043b), built in double precision', () => {
  for (const [name, file, level] of EXAMPLES) {
    it(name, async () => {
      const { fw, compiler, adapter } = await faustTools();
      const files = untar(gunzipSync(readFileSync(path.join(REFERENCE, `${name}.wclap.tar.gz`))));
      const before = render(await ClapHost.load(new Uint8Array(files.get('module.wasm')!)));
      const source = readFileSync(path.join(import.meta.dirname, '..', 'examples', file), 'utf8');
      const { module } = await compilePlugin(fw, compiler, adapter, source, { id: `com.example.t0.${file}` }, { args: '-ftz 2 -double' });
      const now = render(await ClapHost.load(module));
      expect(now.length).toBe(before.length);
      let worst = 0;
      let peak = 0;
      now.forEach((ch, c) => ch.forEach((v, i) => ((worst = Math.max(worst, Math.abs(v - before[c][i] * level))), (peak = Math.max(peak, Math.abs(v))))));
      expect(peak).toBeGreaterThan(0.01);
      // (unchanged: the same samples. Turned down: the same times its level — Keys to the float's last bits; Pluck too until
      // the keys let go, then its released voices are freed a little earlier, quieter as they are: measured 2026-12-01,
      // the difference begins at 1.17 s, after the release at 0.8 s, and is at most 1.3e-4, the reference's tail there)
      if (level === 1) expect(worst).toBe(0);
      else expect(worst).toBeLessThan(name === 'Pluck' ? 2e-4 : 1e-6);
    }, 120_000);
  }
});
