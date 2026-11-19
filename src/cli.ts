#!/usr/bin/env node
/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * `faust-webclap <patch.dsp>` — the patch as a WebCLAP plugin: the folder `<Name>.wclap/` (for a CLAP DAW through the
 * wclap-bridge) and `<Name>.wclap.tar.gz` (for a web host), beside the patch or in `--out`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { packageFolder, pluginPackage, tar } from './bundle.js';
import { compilePlugin } from './compile.js';

const USAGE = `faust-webclap <patch.dsp> [options]

  --name <name>       the plugin's name (default: the file's)
  --id <id>           its CLAP id, a reverse domain name (default: faust.<name>)
  --vendor <vendor>   (default: Faust)
  --version <x.y.z>   (default: 1.0.0)
  --nvoices <n>       a polyphonic instrument of n voices (default: as the patch declares; 0: none)
  --args <args>       Faust compiler arguments (default: "-ftz 2"; -double is always added)
  --license <file>    the LICENSE the package carries (default: a line naming the patch)
  --out <dir>         where the package goes (default: beside the patch)`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: 'string' },
    id: { type: 'string' },
    vendor: { type: 'string' },
    version: { type: 'string' },
    nvoices: { type: 'string' },
    args: { type: 'string' },
    license: { type: 'string' },
    out: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help || positionals.length !== 1) {
  console.log(USAGE);
  process.exit(values.help ? 0 : 1);
}

const file = path.resolve(positionals[0]);
const source = readFileSync(file, 'utf8');
const name = values.name || path.basename(file).replace(/\.dsp$/i, '');
const voices = values.nvoices ? Number(values.nvoices) : undefined;
if (voices !== undefined && !(Number.isInteger(voices) && voices >= 0)) throw new Error(`--nvoices ${values.nvoices}: a whole number`);

// faustwasm, from where the caller has it installed
const dir = path.dirname(createRequire(import.meta.url).resolve('@grame/faustwasm/package.json'));
const faustwasm = await import(pathToFileURL(path.join(dir, 'dist/esm/index.js')).href);
const compiler = new faustwasm.FaustCompiler(new faustwasm.LibFaust(await faustwasm.instantiateFaustModuleFromFile(path.join(dir, 'libfaust-wasm/libfaust-wasm.js'))));
const here = path.dirname(fileURLToPath(import.meta.url));
const adapter = new Uint8Array(readFileSync(path.join(here, 'faust-webclap.wasm')));

const built = await compilePlugin(
  faustwasm,
  compiler,
  adapter,
  source,
  {
    id: values.id || `faust.${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name,
    vendor: values.vendor || 'Faust',
    version: values.version || '1.0.0',
    ...(voices === undefined ? {} : { voices }),
  },
  { args: values.args },
).catch((e) => {
  // (a patch with samples needs them decoded: the library takes them, this command has no decoder)
  if (/no such sound was given/.test(String(e))) console.error('A patch with soundfiles is built through the library (compilePlugin, its `sounds`).');
  throw e;
});

// the package: the plugin, the patch's licence, and the notices of what the adapter is built from
const license = values.license ? readFileSync(values.license, 'utf8') : `${name}\n`;
const notices = readFileSync(path.join(here, 'THIRD-PARTY-NOTICES.md'));
const files = pluginPackage(built.module, license, new Map([['THIRD-PARTY-NOTICES.md', new Uint8Array(notices)]]));
const folder = packageFolder(name);
const out = path.resolve(values.out ?? path.dirname(file));
for (const [p, bytes] of files) {
  const to = path.join(out, folder, p);
  mkdirSync(path.dirname(to), { recursive: true });
  writeFileSync(to, bytes);
}
writeFileSync(path.join(out, `${folder}.tar.gz`), gzipSync(tar(folder, files)));
const tail = built.tail < 0 ? 'endless' : `${built.tail.toFixed(2)} s`;
console.log(`${path.join(out, folder)} (+ .tar.gz): ${built.voices ? `an instrument of ${built.voices} voices` : built.faust.inputs ? 'an effect' : 'an instrument'}, tail ${tail}`);
