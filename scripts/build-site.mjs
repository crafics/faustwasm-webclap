/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * The examples as one small site, in `site/` — what `npm run example` serves on this machine:
 *
 *   index.html      the front page: a patch made a plugin on the page (examples/browser)
 *   host/           a plugin and its page without a DAW (examples/host)
 *   ui/             the page for any patch, with its looks (examples/ui) — the front page puts it into what it builds
 *   examples/       the example patches, and examples.json — what the front page lists
 *   plugins/        each example built with the example page (examples/ui)
 *   lib/            this package, built (dist/)
 *   faustwasm/      the Faust compiler the front page loads
 *
 * Every path in it is relative: it lies as well under a sub-path (Pages) as at a server's root. Needs `npm run build`.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = path.join(root, 'site');
const dist = path.join(root, 'dist');
const examples = path.join(root, 'examples');
if (!existsSync(path.join(dist, 'index.js')) || !existsSync(path.join(dist, 'faustwasm-webclap.wasm'))) throw new Error('nothing built yet: npm run build');

rmSync(site, { recursive: true, force: true });
mkdirSync(path.join(site, 'lib'), { recursive: true });
mkdirSync(path.join(site, 'examples'), { recursive: true });
for (const f of ['index.html', 'site.css', 'sw.js']) cpSync(path.join(examples, 'browser', f), path.join(site, f));
cpSync(path.join(examples, 'host'), path.join(site, 'host'), { recursive: true });
// (the page every plugin made on the front page brings along)
cpSync(path.join(examples, 'ui'), path.join(site, 'ui'), { recursive: true });
// the library: its modules, the adapter and the adapter's notices (no types, no command)
for (const f of readdirSync(dist)) if ((f.endsWith('.js') && f !== 'cli.js') || f.endsWith('.wasm') || f === 'THIRD-PARTY-NOTICES.md') cpSync(path.join(dist, f), path.join(site, 'lib', f));
// the host the pages play through (webclap-host, its built modules; the pages map its name to them)
const host = path.join(path.dirname(createRequire(import.meta.url).resolve('@crafics/webclap-host/package.json')), 'dist');
mkdirSync(path.join(site, 'webclap-host'), { recursive: true });
for (const f of readdirSync(host)) if (f.endsWith('.js')) cpSync(path.join(host, f), path.join(site, 'webclap-host', f));
// faustwasm: its module and the compiler it loads
const faustwasm = path.dirname(createRequire(import.meta.url).resolve('@grame/faustwasm/package.json'));
cpSync(path.join(faustwasm, 'dist', 'esm', 'index.js'), path.join(site, 'faustwasm', 'dist', 'esm', 'index.js'));
for (const f of ['libfaust-wasm.js', 'libfaust-wasm.wasm', 'libfaust-wasm.data']) cpSync(path.join(faustwasm, 'libfaust-wasm', f), path.join(site, 'faustwasm', 'libfaust-wasm', f));
for (const f of ['COPYING.txt', 'README.md']) if (existsSync(path.join(faustwasm, f))) cpSync(path.join(faustwasm, f), path.join(site, 'faustwasm', f));

// the examples, in the order the front page shows them: each built with the example page and listed with what it
// says of itself
const order = ['keys', 'pluck', 'echo', 'tremolo', 'gate'];
const slugs = readdirSync(examples)
  .filter((f) => f.endsWith('.dsp'))
  .map((f) => f.slice(0, -4))
  .sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
const list = slugs.map((slug) => {
  const file = `${slug}.dsp`;
  cpSync(path.join(examples, file), path.join(site, 'examples', file));
  // (their id: the maker's GitHub address, crafics.github.io, reversed, and this package's name)
  execFileSync(process.execPath, [path.join(dist, 'cli.js'), path.join(examples, file), '--id', `io.github.crafics.faustwasm-webclap.${slug}`, '--ui', path.join(examples, 'ui'), '--out', path.join(site, 'plugins')], { stdio: ['ignore', 'ignore', 'ignore'] });
  const source = readFileSync(path.join(examples, file), 'utf8');
  const declared = (key) => new RegExp(`^declare ${key} +"(.*)";`, 'm').exec(source)?.[1] ?? '';
  // (the bundle is named after the plugin: what the patch declares, else its file)
  const folder = `${declared('name') || slug}.wclap`;
  const bundle = path.join(site, 'plugins', folder);
  if (!existsSync(path.join(bundle, 'module.wasm'))) throw new Error(`${file} did not build`);
  const { voices } = JSON.parse(readFileSync(path.join(bundle, 'plugin.json'), 'utf8'));
  return { slug, file, bundle: folder, name: declared('name') || slug, description: declared('description'), kind: voices ? `Instrument, ${voices} voices` : 'Effect' };
});
writeFileSync(path.join(site, 'examples.json'), JSON.stringify(list, null, 2));
console.log(`${site}: the examples as a site — ${list.map((e) => e.name).join(', ')}`);
