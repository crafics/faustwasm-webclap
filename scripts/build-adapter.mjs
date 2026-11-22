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
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargoNotices } from './cargo-notices.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const crate = path.join(root, 'adapter');
const target = 'wasm32-unknown-unknown';
const out = path.join(root, 'dist');

execFileSync('cargo', ['build', '--release'], { cwd: crate, stdio: 'inherit' });
mkdirSync(out, { recursive: true });
copyFileSync(path.join(crate, 'target', target, 'release', 'faust_webclap.wasm'), path.join(out, 'faust-webclap.wasm'));

const { text, count } = cargoNotices({
  manifest: path.join(crate, 'Cargo.toml'),
  target,
  self: 'faust-webclap',
  title: 'The plugin adapter — third-party notices',
  intro: ['The part of a plugin that speaks CLAP (faust-webclap) is built from these Rust crates. Each keeps its licence; their own', 'licence files follow below.'],
});
writeFileSync(path.join(out, 'THIRD-PARTY-NOTICES.md'), text);
console.log(`staged ${out}: the adapter and the notices of ${count} crates`);
