/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * The examples as one small site, in `site/` — what `npm run example` serves and what GitHub Pages shows:
 *
 *   index.html     the patch on the page made a plugin (examples/browser)
 *   host/          a plugin and its page without a DAW (examples/host)
 *   plugins/       the example patch built with the example page
 *   lib/           this package, built (dist/)
 *   faustwasm/     the Faust compiler the page loads
 *
 * Every path in it is relative: it lies as well under a sub-path (Pages) as at a server's root. Needs `npm run build`.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = path.join(root, 'site');
const dist = path.join(root, 'dist');
if (!existsSync(path.join(dist, 'index.js')) || !existsSync(path.join(dist, 'faust-webclap.wasm'))) throw new Error('nothing built yet: npm run build');

rmSync(site, { recursive: true, force: true });
mkdirSync(path.join(site, 'lib'), { recursive: true });
cpSync(path.join(root, 'examples', 'browser', 'index.html'), path.join(site, 'index.html'));
cpSync(path.join(root, 'examples', 'host'), path.join(site, 'host'), { recursive: true });
// the library: its modules and the adapter (no types, no command)
for (const f of readdirSync(dist)) if ((f.endsWith('.js') && f !== 'cli.js') || f.endsWith('.wasm')) cpSync(path.join(dist, f), path.join(site, 'lib', f));
// faustwasm: its module and the compiler it loads
const faustwasm = path.dirname(createRequire(import.meta.url).resolve('@grame/faustwasm/package.json'));
cpSync(path.join(faustwasm, 'dist', 'esm', 'index.js'), path.join(site, 'faustwasm', 'dist', 'esm', 'index.js'));
for (const f of ['libfaust-wasm.js', 'libfaust-wasm.wasm', 'libfaust-wasm.data']) cpSync(path.join(faustwasm, 'libfaust-wasm', f), path.join(site, 'faustwasm', 'libfaust-wasm', f));
for (const f of ['COPYING.txt', 'README.md']) if (existsSync(path.join(faustwasm, f))) cpSync(path.join(faustwasm, f), path.join(site, 'faustwasm', f));
// the example patch as a plugin with the example page — under a name without a space, for its address
execFileSync(process.execPath, [path.join(dist, 'cli.js'), path.join(root, 'examples', 'keys.dsp'), '--name', 'keys', '--ui', path.join(root, 'examples', 'ui'), '--out', path.join(site, 'plugins')], { stdio: ['ignore', 'ignore', 'ignore'] });
if (!existsSync(path.join(site, 'plugins', 'keys.wclap', 'module.wasm'))) throw new Error('the example plugin did not build');
console.log(`${site}: the examples as a site`);
