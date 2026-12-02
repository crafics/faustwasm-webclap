// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

/**
 * T2 (the refactor's test suite): a WCLAP bundle through the NATIVE clap-validator (free-audio, MIT), as a native DAW
 * meets it — through the wclap-bridge (WebCLAP, BSL-1.0), a native CLAP plugin that plays the `.wclap` bundles in the
 * WCLAP folder. Neither ships here: CLAP_VALIDATOR and WCLAP_BRIDGE name them (on Windows the bridge needs two fixes of
 * ours; FaustWave keeps them, tools/wclap-bridge/) — or `validator.local.json` beside this package's package.json
 * (`{ "validator": …, "bridge": … }`, not committed: this machine's paths).
 *
 * The bundle is put into the folder the bridge reads for the run, ALONE: the bridge opens every bundle there and the
 * validator's library tests crawl them all — one left there by a build was the run's fault (02.12.). The bundles there
 * before are put aside and back after. The folder: on Windows %LOCALAPPDATA%\Programs\Common\WCLAP (where the bridge
 * looks), on macOS ~/Library/Audio/Plug-Ins/WCLAP (the WebCLAP README); elsewhere WCLAP_DIR (the README names only
 * /usr/lib/wclap).
 *
 * Each run has a hard limit (VALIDATOR_TIMEOUT_S, default 60 s): one that hangs is ended with the validator's sandbox
 * processes (they outlive it) and counts as crashed. No test is excused: what the validator says is what is reported.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** How long one validate run may take (ms) before it is stopped. */
const TIMEOUT_MS = Number(process.env.VALIDATOR_TIMEOUT_S ?? 60) * 1000;

/** The validator and the bridge: the environment's, else this machine's validator.local.json. */
export function nativeTools() {
  let local = {};
  const file = fileURLToPath(new URL('../validator.local.json', import.meta.url));
  if (existsSync(file)) local = JSON.parse(readFileSync(file, 'utf8'));
  return { validator: process.env.CLAP_VALIDATOR ?? local.validator, bridge: process.env.WCLAP_BRIDGE ?? local.bridge };
}

/** The folder the bridge reads, or null when this system has none known (WCLAP_DIR names it). */
export function wclapFolder() {
  if (process.env.WCLAP_DIR) return process.env.WCLAP_DIR;
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Common', 'WCLAP');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Audio', 'Plug-Ins', 'WCLAP');
  return null;
}

/**
 * `runs` validate runs of the plugin `id` in `bundle` (a `<Name>.wclap` folder): per run its tests — name, status
 * (success, failed, warning, skipped …) and details — or null when the run gave no result (the validator crashed).
 */
export function validateNative({ bundle, id, validator = nativeTools().validator, bridge = nativeTools().bridge, runs = 1, exclude = [] }) {
  const dir = wclapFolder();
  if (!validator || !bridge || !dir) throw new Error('CLAP_VALIDATOR, WCLAP_BRIDGE (and on this system WCLAP_DIR) name the validator, the bridge and its folder');
  const at = path.join(dir, path.basename(bundle));
  // (the bundles there put aside for the run and back after; those of a run that was killed are not overwritten - the
  // run stops and says where they are)
  const aside = `${dir}.validator-aside`;
  if (existsSync(aside)) throw new Error(`${aside} is left from an earlier run: move its bundles back into ${dir} (or remove it) first`);
  const before = existsSync(dir) ? readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.wclap')) : [];
  mkdirSync(aside, { recursive: true });
  for (const f of before) renameSync(path.join(dir, f), path.join(aside, f));
  mkdirSync(dir, { recursive: true });
  try {
    cpSync(bundle, at, { recursive: true });
    const out = [];
    for (let k = 0; k < runs; k++) {
      // (a validator or bridge that hangs is stopped: the run then counts as crashed, no result)
      const r = spawnSync(validator, ['validate', bridge, '-p', `wclap:${id}`, '--json', ...exclude.flatMap((t) => ['--exclude', `^${t}$`])], { encoding: 'utf8', maxBuffer: 64 << 20, timeout: TIMEOUT_MS });
      // (its sandbox processes outlive a validator that was stopped: ended too)
      if (r.error || r.signal) {
        const exe = path.basename(validator);
        if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/T', '/IM', exe]);
        else spawnSync('pkill', ['-f', exe]);
      }
      // (the report is the JSON from the line that starts with '{' - a line logged before it may hold a brace too)
      const json = (r.stdout ?? '').search(/^\{/m);
      let results = null;
      try {
        results = json >= 0 ? JSON.parse(r.stdout.slice(json)).results : null;
      } catch {
        results = null;
      }
      out.push(results ? results.map((t) => ({ test: Object.values(t.test)[0]?.test ?? '?', status: t.status?.code ?? '?', details: t.status?.details ?? '' })) : null);
    }
    return out;
  } finally {
    rmSync(at, { recursive: true, force: true });
    for (const f of before) renameSync(path.join(aside, f), path.join(dir, f));
    rmSync(aside, { recursive: true, force: true });
  }
}

/** The plugin id of a bundle's module: its descriptor's, read from the clap_plugin_descriptor the factory gives. */
export async function bundleId(bundle) {
  const { ClapHost } = await import('@crafics/webclap-host');
  const host = await ClapHost.load(new Uint8Array(readFileSync(path.join(bundle, 'module.wasm'))));
  const id = host.descriptor.id;
  host.destroy();
  return id;
}

// `node scripts/validator.mjs <Name>.wclap [--runs 3]` - each run's counts, each failure and warning; exit 1 on a
// failure, 2 when no run gave a result
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  const bundle = args.find((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));
  const runs = args.includes('--runs') ? Number(args[args.indexOf('--runs') + 1]) || 1 : 1;
  if (!bundle || !existsSync(path.join(bundle, 'module.wasm'))) {
    console.error('node scripts/validator.mjs <Name>.wclap [--runs 3]   (CLAP_VALIDATOR, WCLAP_BRIDGE or validator.local.json; WCLAP_DIR; VALIDATOR_TIMEOUT_S)');
    process.exit(2);
  }
  const id = await bundleId(bundle);
  const results = validateNative({ bundle, id, runs });
  let failed = 0;
  const seen = new Map();
  results.forEach((r, k) => {
    if (!r) return console.log(`run ${k + 1}: crashed - no result`);
    const by = {};
    for (const t of r) {
      by[t.status] = (by[t.status] ?? 0) + 1;
      // (anything but success, skipped, a warning fails — a test the validator stopped is 'crashed')
      const bad = !['success', 'skipped', 'warning'].includes(t.status);
      if (bad || t.status === 'warning') seen.set(`${t.status} ${t.test}`, t.details);
      if (bad) failed++;
    }
    console.log(`run ${k + 1}: ${Object.entries(by).map(([s, n]) => `${n} ${s}`).join(', ')}`);
  });
  for (const [what, details] of seen) console.log(`\n${what}\n${String(details).trim()}`);
  const checked = results.filter(Boolean).length;
  console.log(`\n${id}: ${failed ? `FAILED: ${failed}` : checked ? 'no failure' : 'nothing checked - no run gave a result'}`);
  process.exit(failed ? 1 : checked ? 0 : 2);
}
