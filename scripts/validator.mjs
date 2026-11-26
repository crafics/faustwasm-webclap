// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

/**
 * T2 (the refactor's test suite): a WCLAP bundle through the NATIVE clap-validator (free-audio, MIT), as a native DAW
 * meets it — through the wclap-bridge (WebCLAP, BSL-1.0), a native CLAP plugin that plays the `.wclap` bundles in the
 * WCLAP folder. Neither ships here: CLAP_VALIDATOR and WCLAP_BRIDGE name them (on Windows the bridge needs two fixes of
 * ours; FaustWave keeps them, tools/wclap-bridge/).
 *
 * The bundle is put into the folder the bridge reads for the run and taken out after (one that was there is put back).
 * The folder: on Windows %LOCALAPPDATA%\Programs\Common\WCLAP (where the bridge looks), on macOS
 * ~/Library/Audio/Plug-Ins/WCLAP (the WebCLAP README); elsewhere WCLAP_DIR (the README names only /usr/lib/wclap).
 * The bridge opens EVERY bundle there - another plugin in it is played too.
 *
 * No test is excused: what the validator says is what is reported.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** How long one validate run may take (ms) before it is stopped. */
const TIMEOUT_MS = 10 * 60 * 1000;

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
export function validateNative({ bundle, id, validator = process.env.CLAP_VALIDATOR, bridge = process.env.WCLAP_BRIDGE, runs = 1 }) {
  const dir = wclapFolder();
  if (!validator || !bridge || !dir) throw new Error('CLAP_VALIDATOR, WCLAP_BRIDGE (and on this system WCLAP_DIR) name the validator, the bridge and its folder');
  const at = path.join(dir, path.basename(bundle));
  // (a bundle of the same name already there is kept aside and put back after; one kept by a run that was killed is
  // not overwritten - the run stops and says where it is)
  const kept = `${at}.validator-kept`;
  if (existsSync(kept)) throw new Error(`${kept} is left from an earlier run: put it back as ${path.basename(at)} (or remove it) first`);
  const had = existsSync(at);
  if (had) renameSync(at, kept);
  try {
    cpSync(bundle, at, { recursive: true });
    const out = [];
    for (let k = 0; k < runs; k++) {
      // (a validator or bridge that hangs is stopped: the run then counts as crashed, no result)
      const r = spawnSync(validator, ['validate', bridge, '-p', `wclap:${id}`, '--json'], { encoding: 'utf8', maxBuffer: 64 << 20, timeout: TIMEOUT_MS });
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
    if (had) renameSync(kept, at);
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
    console.error('node scripts/validator.mjs <Name>.wclap [--runs 3]   (CLAP_VALIDATOR, WCLAP_BRIDGE; WCLAP_DIR)');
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
      if (t.status === 'failed' || t.status === 'warning') seen.set(`${t.status} ${t.test}`, t.details);
      if (t.status === 'failed') failed++;
    }
    console.log(`run ${k + 1}: ${Object.entries(by).map(([s, n]) => `${n} ${s}`).join(', ')}`);
  });
  for (const [what, details] of seen) console.log(`\n${what}\n${String(details).trim()}`);
  const checked = results.filter(Boolean).length;
  console.log(`\n${id}: ${failed ? `FAILED: ${failed}` : checked ? 'no failure' : 'nothing checked - no run gave a result'}`);
  process.exit(failed ? 1 : checked ? 0 : 2);
}
