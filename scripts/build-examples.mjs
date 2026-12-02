/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * The example patches as a module (the package's "./examples"): `examples` — each `.dsp` by its file name — and
 * `examplePresets` — a patch's `<name>.presets.json` beside it, its text by the patch's file name (parsePresets reads
 * it). → dist/examples.js, dist/examples.d.ts
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'examples');
const out = path.join(root, 'dist');
const files = readdirSync(dir).sort();
const examples = Object.fromEntries(files.filter((f) => f.endsWith('.dsp')).map((f) => [f, readFileSync(path.join(dir, f), 'utf8')]));
const examplePresets = Object.fromEntries(
  files.filter((f) => f.endsWith('.presets.json')).map((f) => [f.replace(/\.presets\.json$/, '.dsp'), readFileSync(path.join(dir, f), 'utf8')]),
);

mkdirSync(out, { recursive: true });
writeFileSync(
  path.join(out, 'examples.js'),
  '/** The example patches, each by its file name. */\n' +
    `export const examples = ${JSON.stringify(examples, null, 2)};\n` +
    "/** A patch's presets file (its text, for parsePresets), by the patch's file name. */\n" +
    `export const examplePresets = ${JSON.stringify(examplePresets, null, 2)};\n`,
);
writeFileSync(
  path.join(out, 'examples.d.ts'),
  '/** The example patches, each by its file name. */\nexport declare const examples: Record<string, string>;\n' +
    "/** A patch's presets file (its text, for parsePresets), by the patch's file name. */\nexport declare const examplePresets: Record<string, string>;\n",
);
console.log(`dist/examples.js: ${Object.keys(examples).length} patches, ${Object.keys(examplePresets).length} with presets`);
