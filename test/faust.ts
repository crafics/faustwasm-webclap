// A patch as a plugin module, for the tests of the refactor's suite (lifecycle, native): faustwasm and the adapter
// loaded once, a patch compiled as the build compiles it. (test/plugin.test.ts keeps its own, older setup.)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { faustParts } from '../src/compile.js';
import { pluginModule } from '../src/plugin.js';

let loaded: Promise<{ fw: any; compiler: any; adapter: Uint8Array }> | null = null;

/** faustwasm, its compiler and the double adapter, loaded once. */
export function faustTools() {
  return load();
}
function load() {
  return (loaded ??= (async () => {
    const dir = path.dirname(createRequire(import.meta.url).resolve('@grame/faustwasm/package.json'));
    const fw = await import(pathToFileURL(path.join(dir, 'dist/esm/index.js')).href);
    const compiler = new fw.FaustCompiler(new fw.LibFaust(await fw.instantiateFaustModuleFromFile(path.join(dir, 'libfaust-wasm/libfaust-wasm.js'))));
    const crate = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'adapter');
    execFileSync('cargo', ['build', '--release'], { cwd: crate, stdio: 'pipe' });
    const adapter = new Uint8Array(readFileSync(path.join(crate, 'target', 'wasm32-unknown-unknown', 'release', 'faustwasm_webclap.wasm')));
    return { fw, compiler, adapter };
  })());
}

/** `source` as a plugin module with the id `id`: an instrument with `voices`, else an effect. */
export async function moduleOf(source: string, id: string, voices = 0): Promise<Uint8Array<ArrayBuffer>> {
  const { fw, compiler, adapter } = await load();
  const parts = await faustParts(fw, compiler, source, { voices, args: '-ftz 2 -double' });
  return pluginModule(adapter, parts.faust, parts.effect, { id, name: id.split('.').pop()!, vendor: 'Example', version: '1.0.0', ...(voices ? { voices } : {}) }, []);
}
