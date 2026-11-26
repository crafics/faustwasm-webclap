// T1 (docs/AUDIO-WEBCLAP-REFACTOR-FAKTEN-ZIEL.md): does this package's host keep CLAP's plugin lifecycle — by the rules
// of free-audio/clap-helpers (test/lifecycle.ts)? Each way the package plays a plugin, watched.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { faustParts } from '../src/compile.js';
import { conformance } from '../src/conformance.js';
import { ClapHost } from '../src/host.js';
import { pluginModule } from '../src/plugin.js';
import { measureTail } from '../src/tail.js';
import { watchLifecycle } from './lifecycle.js';

const EFFECT = `import("stdfaust.lib");
cut = hslider("cut[unit:Hz]", 800, 50, 5000, 1);
process = par(i, 2, fi.highpass(1, cut) : ef.cubicnl(0.3, 0));
`;

let effect: Uint8Array<ArrayBuffer>;
let watch: ReturnType<typeof watchLifecycle> | null = null;

beforeAll(async () => {
  const dir = path.dirname(createRequire(import.meta.url).resolve('@grame/faustwasm/package.json'));
  const fw = await import(pathToFileURL(path.join(dir, 'dist/esm/index.js')).href);
  const compiler = new fw.FaustCompiler(new fw.LibFaust(await fw.instantiateFaustModuleFromFile(path.join(dir, 'libfaust-wasm/libfaust-wasm.js'))));
  const crate = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'adapter');
  execFileSync('cargo', ['build', '--release'], { cwd: crate, stdio: 'pipe' });
  const adapter = new Uint8Array(readFileSync(path.join(crate, 'target', 'wasm32-unknown-unknown', 'release', 'faustwasm_webclap.wasm')));
  const parts = await faustParts(fw, compiler, EFFECT, { voices: 0, args: '-ftz 2 -double' });
  effect = pluginModule(adapter, parts.faust, parts.effect, { id: 'com.example.test.lifecycle', name: 'Lifecycle', vendor: 'Example', version: '1.0.0' }, []);
}, 180_000);

afterEach(() => {
  watch?.stop();
  watch = null;
});

const watching = () => (watch = watchLifecycle());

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
