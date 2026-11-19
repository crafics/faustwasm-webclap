/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * The adapter built (Rust, the wasm32-unknown-unknown target) and staged as the package ships it: `dist/faust-webclap.wasm`
 * and `dist/THIRD-PARTY-NOTICES.md` — the crates compiled into it (and so into every plugin made with it), each with its
 * own licence files.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const crate = path.join(root, 'adapter');
const target = 'wasm32-unknown-unknown';
const out = path.join(root, 'dist');

execFileSync('cargo', ['build', '--release'], { cwd: crate, stdio: 'inherit' });
mkdirSync(out, { recursive: true });
copyFileSync(path.join(crate, 'target', target, 'release', 'faust_webclap.wasm'), path.join(out, 'faust-webclap.wasm'));

// "<name> v<version>|<licence>" for every crate compiled in; one met again is marked " (*)"
const tree = execFileSync('cargo', ['tree', '--target', target, '-e', 'normal', '--prefix', 'none', '-f', '{p}|{l}'], { cwd: crate, encoding: 'utf8' });
const crates = [...new Set(tree.split('\n').map((l) => l.trim().replace(/ \(\*\)$/, '')).filter(Boolean))]
  .map((l) => {
    const [p, licence] = l.split('|');
    const [name, version] = p.replace(/ \(.*\)$/, '').split(' ');
    return { name, version: version.replace(/^v/, ''), licence: licence || 'see its files' };
  })
  .filter((c) => c.name !== 'faust-webclap')
  .sort((a, b) => a.name.localeCompare(b.name));

const registry = path.join(process.env.CARGO_HOME ?? path.join(homedir(), '.cargo'), 'registry', 'src');
const sourceOf = (c) => (existsSync(registry) ? readdirSync(registry) : []).map((index) => path.join(registry, index, `${c.name}-${c.version}`)).find((dir) => existsSync(dir));
const lines = [
  '# The plugin adapter — third-party notices',
  '',
  'The part of a plugin that speaks CLAP (faust-webclap) is built from these Rust crates. Each keeps its licence; their own',
  'licence files follow below.',
  '',
  '| Crate | Version | Licence |',
  '|---|---|---|',
  ...crates.map((c) => `| ${c.name} | ${c.version} | ${c.licence} |`),
  '',
];
for (const c of crates) {
  const dir = sourceOf(c);
  const files = dir ? readdirSync(dir).filter((f) => /^(LICEN[CS]E|COPYING|NOTICE)/i.test(f)) : [];
  if (!files.length) continue;
  lines.push(`## ${c.name} ${c.version}`, '');
  for (const f of files) lines.push('```', readFileSync(path.join(dir, f), 'utf8').trim(), '```', '');
}
writeFileSync(path.join(out, 'THIRD-PARTY-NOTICES.md'), lines.join('\n'));
console.log(`staged ${out}: the adapter and the notices of ${crates.length} crates`);
