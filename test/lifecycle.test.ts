// T1 (docs/AUDIO-WEBCLAP-REFACTOR-FAKTEN-ZIEL.md): does this package's host keep CLAP's plugin lifecycle — by the rules
// of free-audio/clap-helpers (test/lifecycle.ts)? Each way the package plays a plugin, watched.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ClapHost, conformance } from '@crafics/webclap-host';
import { measureTail } from '../src/tail.js';
import { moduleOf, PRECISIONS } from './faust.js';
// (the strict mode of webclap-host's tests, by path until it is the host's own: P3)
import { watchLifecycle } from '../../webclap-host/test/lifecycle.js';

const EFFECT = `import("stdfaust.lib");
cut = hslider("cut[unit:Hz]", 800, 50, 5000, 1);
process = par(i, 2, fi.highpass(1, cut) : ef.cubicnl(0.3, 0));
`;

let watch: ReturnType<typeof watchLifecycle> | null = null;

afterEach(() => {
  watch?.stop();
  watch = null;
});

const watching = () => (watch = watchLifecycle(ClapHost));

for (const precision of PRECISIONS) describe(`T1: the plugin lifecycle (clap-helpers, plugin.hxx), ${precision} precision`, () => {
  let effect: Uint8Array<ArrayBuffer>;
  beforeAll(async () => {
    effect = await moduleOf(EFFECT, 'com.example.test.lifecycle', 0, precision);
  }, 180_000);

  it('a caller that skips steps (no start, activated twice, destroyed while active): the host keeps the order', async () => {
    const w = watching();
    const host = await ClapHost.load(effect);
    host.activate(48000, 128);
    host.process();
    host.activate(44100, 256);
    host.process();
    host.latency();
    host.tail();
    host.destroy();
    expect(w.violations).toEqual([]);
  });

  // (measured 26.11. in P1: it processed without start_processing; the host keeps the order since P3)
  it("measureTail - the build's tail measurement", async () => {
    const w = watching();
    await measureTail(effect);
    expect([...new Set(w.violations)]).toEqual([]);
  });

  it("conformance - clap-validator's tests, carried over", async () => {
    const w = watching();
    await conformance(effect);
    expect([...new Set(w.violations)]).toEqual([]);
  }, 300_000);
});
