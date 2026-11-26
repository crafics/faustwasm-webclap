// T1 (docs/AUDIO-WEBCLAP-REFACTOR-FAKTEN-ZIEL.md): does this package's host keep CLAP's plugin lifecycle — by the rules
// of free-audio/clap-helpers (test/lifecycle.ts)? Each way the package plays a plugin, watched.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ClapHost, conformance } from '@crafics/webclap-host';
import { measureTail } from '../src/tail.js';
import { moduleOf } from './faust.js';
// (the strict mode of webclap-host's tests, by path until it is the host's own: P3)
import { watchLifecycle } from '../../webclap-host/test/lifecycle.js';

const EFFECT = `import("stdfaust.lib");
cut = hslider("cut[unit:Hz]", 800, 50, 5000, 1);
process = par(i, 2, fi.highpass(1, cut) : ef.cubicnl(0.3, 0));
`;

let effect: Uint8Array<ArrayBuffer>;
let watch: ReturnType<typeof watchLifecycle> | null = null;

beforeAll(async () => {
  effect = await moduleOf(EFFECT, 'com.example.test.lifecycle');
}, 180_000);

afterEach(() => {
  watch?.stop();
  watch = null;
});

const watching = () => (watch = watchLifecycle(ClapHost));

describe('T1: the plugin lifecycle (clap-helpers, plugin.hxx)', () => {
  it('the checker reports a host that skips start_processing, and is quiet for one that keeps the order', async () => {
    const w = watching();
    const bad = await ClapHost.load(effect);
    bad.activate(48000, 128);
    bad.process();
    expect(w.violations).toEqual(['Host called clap_plugin.process() without calling clap_plugin.start_processing()']);
    w.violations.length = 0;
    const good = await ClapHost.load(effect);
    good.activate(48000, 128);
    good.latency();
    good.tail();
    expect(good.startProcessing()).toBe(true);
    good.process();
    good.stopProcessing();
    good.deactivate();
    good.destroy();
    expect(w.violations).toEqual([]);
  });

  // KNOWN RED (measured 26.11., P1): the package's own ways of playing a plugin. Pinned, so each fix shows; P3 empties them.
  it("measureTail - the build's tail measurement", async () => {
    const w = watching();
    await measureTail(effect);
    expect([...new Set(w.violations)]).toEqual(['Host called clap_plugin.process() without calling clap_plugin.start_processing()']);
  });

  it("conformance - clap-validator's tests, carried over", async () => {
    const w = watching();
    await conformance(effect);
    expect([...new Set(w.violations)]).toEqual([]);
  }, 300_000);
});
