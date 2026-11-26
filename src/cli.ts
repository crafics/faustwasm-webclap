#!/usr/bin/env node
/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * `faustwasm-webclap <patch.dsp>` — the patch as a WebCLAP plugin: the folder `<Name>.wclap/` (for a CLAP DAW through the
 * wclap-bridge) and `<Name>.wclap.tar.gz` (for a web host), beside the patch or in `--out`.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { packageFolder, pluginPackage, tar } from './bundle.js';
import { compilePlugin } from './compile.js';

const USAGE = `faustwasm-webclap <patch.dsp> --id <id> [options]

  --ui <dir>          the plugin's page: a folder with an index.html (examples/ui is one for any patch); the
                      bundle gets plugin.json and faustwasm-webclap-ui.js beside it. Given again, a folder lies
                      over the ones before it: --ui examples/ui --ui my-look/ (that page, another theme.css)
  --ui-size <WxH>     the page's size (default: 640x400)
  --name <name>       the plugin's name (default: the patch's \`declare name\`, else the file's)
  --id <id>           its CLAP id, a reverse URI of its maker (com.example.warm-keys) — required
  --vendor <vendor>   (default: the patch's \`declare author\`, else Faust)
  --version <x.y.z>   (default: the patch's \`declare version\`, else 1.0.0)
  --nvoices <n>       a polyphonic instrument of n voices (default: as the patch declares; 0: none)
  --args <args>       Faust compiler arguments (default: "-ftz 2", single precision; "-ftz 2 -double" for double)
  --license <file>    the LICENSE the package carries (default: the patch's name, author and \`declare license\`)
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
    ui: { type: 'string', multiple: true },
    'ui-size': { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help || positionals.length !== 1) {
  console.log(USAGE);
  process.exit(values.help ? 0 : 1);
}
if (!values.id) {
  console.error('--id: a plugin needs its id, a reverse URI of its maker (com.example.warm-keys), as CLAP asks');
  process.exit(1);
}

const file = path.resolve(positionals[0]);
const source = readFileSync(file, 'utf8');
const voices = values.nvoices ? Number(values.nvoices) : undefined;
if (voices !== undefined && !(Number.isInteger(voices) && voices >= 0)) throw new Error(`--nvoices ${values.nvoices}: a whole number`);

// faustwasm, from where the caller has it installed
const dir = path.dirname(createRequire(import.meta.url).resolve('@grame/faustwasm/package.json'));
const faustwasm = await import(pathToFileURL(path.join(dir, 'dist/esm/index.js')).href);
const compiler = new faustwasm.FaustCompiler(new faustwasm.LibFaust(await faustwasm.instantiateFaustModuleFromFile(path.join(dir, 'libfaust-wasm/libfaust-wasm.js'))));
const here = path.dirname(fileURLToPath(import.meta.url));
const adapter = { single: new Uint8Array(readFileSync(path.join(here, 'faustwasm-webclap.wasm'))), double: new Uint8Array(readFileSync(path.join(here, 'faustwasm-webclap-double.wasm'))) };

// the page: its folders' files, by their path in them — a later folder's over an earlier one's
const page = new Map<string, Uint8Array>();
let size: { width: number; height: number } | undefined;
if (values.ui?.length) {
  for (const folder of values.ui) {
    const root = path.resolve(folder);
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const at = path.join(dir, f);
        if (statSync(at).isDirectory()) walk(at);
        else page.set(path.relative(root, at).split(path.sep).join('/'), new Uint8Array(readFileSync(at)));
      }
    };
    walk(root);
  }
  if (!page.has('index.html')) throw new Error(`--ui ${values.ui.join(', ')}: no index.html in it`);
  const wh = /^(\d+)x(\d+)$/.exec(values['ui-size'] ?? '640x400');
  if (!wh) throw new Error(`--ui-size ${values['ui-size']}: as 640x400`);
  size = { width: Number(wh[1]), height: Number(wh[2]) };
}

// (what is not given here the patch's own declarations fill, then the file's name)
const asked = { id: values.id, name: values.name, vendor: values.vendor, version: values.version, ...(voices === undefined ? {} : { voices }), ...(size ? { ui: size } : {}) };
const fileName = path.basename(file).replace(/\.dsp$/i, '');
const built = await compilePlugin(faustwasm, compiler, adapter, source, asked, { args: values.args, name: fileName }).catch((e) => {
  // (a patch with samples needs them decoded: the library takes them, this command has no decoder)
  if (/no such sound was given/.test(String(e))) console.error('A patch with soundfiles is built through the library (compilePlugin, its `sounds`).');
  throw e;
});

// the package: the plugin, the patch's licence, and the notices of what the adapter is built from
const { name } = built.info;
const said = [name, built.declared.author && `by ${built.declared.author}`, built.declared.license && `Licence: ${built.declared.license}`].filter(Boolean);
const license = values.license ? readFileSync(values.license, 'utf8') : `${said.join('\n')}\n`;
const notices = readFileSync(path.join(here, 'THIRD-PARTY-NOTICES.md'));
if (values.ui) {
  // what the page needs beside its own files: the plugin's description and the module that talks to the plugin
  page.set('plugin.json', new TextEncoder().encode(JSON.stringify(built.description, null, 2)));
  if (!page.has('faustwasm-webclap-ui.js')) page.set('faustwasm-webclap-ui.js', new Uint8Array(readFileSync(path.join(here, 'ui.js'))));
}
const files = pluginPackage(built.module, license, new Map([['THIRD-PARTY-NOTICES.md', new Uint8Array(notices)], ...page]));
const folder = packageFolder(name);
const out = path.resolve(values.out ?? path.dirname(file));
for (const [p, bytes] of files) {
  const to = path.join(out, folder, p);
  mkdirSync(path.dirname(to), { recursive: true });
  writeFileSync(to, bytes);
}
writeFileSync(path.join(out, `${folder}.tar.gz`), gzipSync(tar(files)));
const tail = built.tail < 0 ? 'endless' : `${built.tail.toFixed(2)} s`;
console.log(`${path.join(out, folder)} (+ .tar.gz): "${name}" ${built.info.version} by ${built.info.vendor}, ${built.voices ? `an instrument of ${built.voices} voices` : built.faust.inputs ? 'an effect' : 'an instrument'}, tail ${tail}${values.ui ? ', with its page' : ''}`);
