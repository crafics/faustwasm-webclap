/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * The adapter built (Rust, the wasm32-unknown-unknown target) and staged as the package ships it: `dist/faustwasm-webclap.wasm`
 * and `dist/THIRD-PARTY-NOTICES.md` — the crates compiled into it (and so into every plugin made with it), each with its
 * own licence files.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargoNotices } from './cargo-notices.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const crate = path.join(root, 'adapter');
const target = 'wasm32-unknown-unknown';
const out = path.join(root, 'dist');

execFileSync('cargo', ['build', '--release'], { cwd: crate, stdio: 'inherit' });
// the single-precision build (Faust's default; the cargo feature "single"), beside the double one
execFileSync('cargo', ['build', '--release', '--features', 'single', '--target-dir', path.join('target', 'single')], { cwd: crate, stdio: 'inherit' });
mkdirSync(out, { recursive: true });

/** A file staged whole, at once: written beside and renamed over — a host reading it meanwhile (an IDE starting) reads the
 *  old one or the new one, never half; and dated now, as a build is (a copy keeps the crate's date on Windows, and the
 *  IDE's freshness check, the adapter's sources against this file, then built it again on every start). */
const stage = (name, data) => {
  const to = path.join(out, name);
  writeFileSync(`${to}.part`, data);
  renameSync(`${to}.part`, to);
};

const { text, count } = cargoNotices({
  manifest: path.join(crate, 'Cargo.toml'),
  target,
  self: 'faustwasm-webclap',
  title: 'The plugin adapter — third-party notices',
  intro: ['The part of a plugin that speaks CLAP (faustwasm-webclap) is built from these Rust crates. Each keeps its licence; their own', 'licence files follow below.'],
});
stage('THIRD-PARTY-NOTICES.md', text);
// the same text as a module (the package's "./notices"): what a plugin carries beside its module
stage('notices.js', `/** The notices of the crates the adapter is built from — every plugin carries them. */\nexport const notices = ${JSON.stringify(text)};\n`);
stage('notices.d.ts', '/** The notices of the crates the adapter is built from — every plugin carries them. */\nexport declare const notices: string;\n');
stage('faustwasm-webclap-double.wasm', readFileSync(path.join(crate, 'target', target, 'release', 'faustwasm_webclap.wasm')));
// the (single) adapter last: it is the mark the IDE dates a build by
stage('faustwasm-webclap.wasm', readFileSync(path.join(crate, 'target', 'single', target, 'release', 'faustwasm_webclap.wasm')));
console.log(`staged ${out}: the adapter and the notices of ${count} crates`);
