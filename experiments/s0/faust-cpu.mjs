// S0: Faust's own compute, without the adapter — the patch compiled by libfaust (as the CLI does), compute(128) timed
// node faust-cpu.mjs <patch.dsp>
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(import.meta.url);
const fwDir = path.dirname(require.resolve('@grame/faustwasm/package.json'));
const { pathToFileURL } = await import('node:url');
const faustwasm = await import(pathToFileURL(path.join(fwDir, 'dist/esm/index.js')).href);
const compiler = new faustwasm.FaustCompiler(new faustwasm.LibFaust(await faustwasm.instantiateFaustModuleFromFile(path.join(fwDir, 'libfaust-wasm/libfaust-wasm.js'))));
const file = process.argv[2];
const t0 = performance.now();
const factory = await compiler.createMonoDSPFactory('p', readFileSync(file, 'utf8'), '-ftz 2 -double');
const t1 = performance.now();
const json = JSON.parse(factory.json);
console.log('imports', WebAssembly.Module.imports(factory.module).filter((i) => i.kind !== 'function').map((i) => i.module + '.' + i.name + ':' + i.kind).join(' '), 'exports', WebAssembly.Module.exports(factory.module).map((x) => x.name + ':' + x.kind).join(' '), 'size', json.size);
const env = {};
for (const i of WebAssembly.Module.imports(factory.module)) {
  const n = i.name.replace(/^_/, '').replace(/f$/, '');
  env[i.name] = Math[n] ?? { fmod: (x, y) => x % y, remainder: (x, y) => x - Math.round(x / y) * y, rint: Math.round, isnan: Number.isNaN, isinf: (x) => !Number.isFinite(x), copysign: (x, y) => Math.sign(y) * Math.abs(x), max_: Math.max, min_: Math.min, max_i: Math.max, min_i: Math.min, abs: Math.abs }[n] ?? (() => { throw new Error('no ' + i.name); });
}
const inst = await WebAssembly.instantiate(factory.module, { env });
const e = inst.exports;
e.init(0, 48000);
// outputs: one channel, 128 floats, after the dsp; the pointer table after it
const memory = e.memory;
const out = json.size + 64, table = out + 128 * 8;
if (memory.buffer.byteLength < table + 64) memory.grow(1);
new Uint32Array(memory.buffer, table, 1)[0] = out;
const N = 2000;
const t2 = performance.now();
const count = Number(process.argv[3] ?? 128);
for (let b = 0; b < N; b++) e.compute(0, count, 0, table);
const ms = (performance.now() - t2) / N;
console.log(`${path.basename(file)}: wasm ${(factory.code.byteLength / 1024).toFixed(0)} KB, libfaust ${((t1 - t0) / 1000).toFixed(1)} s, dsp ${(json.size / 1024).toFixed(0)} KB, compute ${ms.toFixed(3)} ms per ${count} = ${(100 * ms / 2.667).toFixed(0)} %`);
