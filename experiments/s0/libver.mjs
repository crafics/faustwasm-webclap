import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const fwDir = path.dirname(require.resolve('@grame/faustwasm/package.json'));
const faustwasm = await import(pathToFileURL(path.join(fwDir, 'dist/esm/index.js')).href);
const compiler = new faustwasm.FaustCompiler(new faustwasm.LibFaust(await faustwasm.instantiateFaustModuleFromFile(path.join(fwDir, 'libfaust-wasm/libfaust-wasm.js'))));
console.log('libfaust', compiler.version());
