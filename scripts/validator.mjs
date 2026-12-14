// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

/**
 * T2 (the refactor's test suite): a WCLAP bundle through the NATIVE clap-validator (free-audio, MIT), as a native DAW
 * meets it — through the wclap-bridge (WebCLAP, BSL-1.0), a native CLAP plugin that plays the `.wclap` bundles in the
 * WCLAP folder. Neither ships here: CLAP_VALIDATOR and WCLAP_BRIDGE name them (on Windows the bridge needs two fixes of
 * ours; they are kept in wclap-bridge/ of this repository) — or `validator.local.json` beside this package's package.json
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
/** A fuzz finding's replays: at most so many, each at most so long (ms). */
const REPLAYS = 3;
const REPLAY_MS = 120_000;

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
  return alone(bundle, validator, bridge, () => {
    const out = [];
    for (let k = 0; k < runs; k++) {
      // (a validator or bridge that hangs is stopped: the run then counts as crashed, no result)
      const r = run(validator, ['validate', bridge, '-p', `wclap:${id}`, '--json', ...exclude.flatMap((t) => ['--exclude', `^${t}$`])], TIMEOUT_MS);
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
  });
}

/** The validator's fuzzer on the plugin `id` in `bundle`, `seconds` long (random sequences in parallel jobs): `ok`, or
 *  what it said; `crashed`: no result. A finding counts when its seed replays it (`fuzz … --reproduce <seed>`, in-process,
 *  no deadline): the fuzzer's own deadline interrupts the run under way ("wasm trap: interrupt") and says that as a
 *  failure (02.12.: Wavetable, seed 678296407884369404 - replayed, OK). `passedAgain`: the seeds that did not fail again. */
export function fuzzNative({ bundle, id, seconds, validator = nativeTools().validator, bridge = nativeTools().bridge }) {
  return alone(bundle, validator, bridge, () => {
    const lines = (r) =>
      `${r.stdout ?? ''}${r.stderr ?? ''}`
        .replace(/\x1b\[[0-9;]*m/g, '')
        .replace(/\0/g, '')
        .split('\n')
        .filter((l) => l.trim() && !l.startsWith('Opened WCLAP') && !l.startsWith('WCLAP: growing') && !/^\d+$/.test(l.trim()));
    const r = run(validator, ['fuzz', bridge, '-p', `wclap:${id}`, '-d', `${seconds}s`, '-l', '5'], (seconds + 60) * 1000);
    const said = lines(r);
    if (r.status !== 0 && r.status !== 1) return { ok: false, crashed: true, said, passedAgain: [] };
    // (its findings' seeds - "FAILED ─ <seed>", "(…, seed <seed>)" - each replayed, at most REPLAYS of them, each at most
    // REPLAY_MS: a sequence may be slow on a heavy patch, 65 s in-process for the Wavetable; one not replayed counts)
    const seeds = [...new Set(said.flatMap((l) => [...l.matchAll(/(?:FAILED\D+|seed )(\d{6,})/g)].map((m) => m[1])))];
    const passedAgain = [];
    let failedAgain = 0;
    seeds.forEach((seed, k) => {
      if (k >= REPLAYS) return void (failedAgain++, said.push(`seed ${seed}: not replayed (more than ${REPLAYS} findings) - counted as a failure`));
      const again = run(validator, ['fuzz', bridge, '-p', `wclap:${id}`, '--reproduce', seed], REPLAY_MS);
      if (again.status === 0) passedAgain.push(seed);
      else {
        failedAgain++;
        said.push(`seed ${seed} replayed: ${again.error || again.signal ? `no result in ${REPLAY_MS / 1000} s` : 'failed again'}`, ...lines(again).slice(-20));
      }
    });
    return { ok: r.status === 0 || (seeds.length > 0 && failedAgain === 0), crashed: false, said, passedAgain };
  });
}

/** `fn` with the bundle alone in the folder the bridge reads (the bundles there put aside and back after; those of a run
 *  that was killed are not overwritten - the run stops and says where they are). */
function alone(bundle, validator, bridge, fn) {
  const dir = wclapFolder();
  if (!validator || !bridge || !dir) throw new Error('CLAP_VALIDATOR, WCLAP_BRIDGE or validator.local.json (and on this system WCLAP_DIR) name the validator, the bridge and its folder');
  // (a bundle is a <Name>.wclap folder: one named otherwise would land beside the user's bundles, not set apart from them)
  if (!path.basename(bundle).toLowerCase().endsWith('.wclap')) throw new Error(`${bundle}: a bundle is a folder named <Name>.wclap`);
  const at = path.join(dir, path.basename(bundle));
  const aside = `${dir}.validator-aside`;
  if (existsSync(aside)) throw new Error(`${aside} is left from an earlier run (it holds the bundles of ${dir}): move them back into ${dir} first`);
  const before = existsSync(dir) ? readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.wclap')) : [];
  mkdirSync(aside, { recursive: true });
  for (const f of before) renameSync(path.join(dir, f), path.join(aside, f));
  mkdirSync(dir, { recursive: true });
  try {
    cpSync(bundle, at, { recursive: true });
    return fn();
  } finally {
    // (the user's bundles back FIRST, each on its own: a step that fails - a file a crashed sandbox still holds - must
    // not leave them aside; the aside folder goes only once empty)
    const stuck = [];
    // (the bundle under test is a copy: gone BEFORE theirs come back - named as one of theirs, it would take its place,
    // and removing it afterwards would remove theirs)
    let held = false;
    try {
      rmSync(at, { recursive: true, force: true });
    } catch {
      held = true;
    }
    for (const f of before) {
      try {
        if (existsSync(path.join(dir, f))) throw new Error('its place is taken');
        renameSync(path.join(aside, f), path.join(dir, f));
      } catch {
        stuck.push(f);
      }
    }
    if (held) console.error(`(the bundle under test stays in ${dir}: ${path.basename(at)} - still held; remove it when the validator is gone)`);
    if (stuck.length) console.error(`!! ${stuck.join(', ')} could not be put back: they are in ${aside} - move them into ${dir}`);
    else rmSync(aside, { recursive: true, force: true });
  }
}

/** One validator call, at most `ms`; after it, what is left of THIS call's processes ends — its sandbox children outlive a
 *  validator that was stopped or crashed (another run's validator on the machine is none of its business). */
function run(validator, argv, ms) {
  const r = spawnSync(validator, argv, { encoding: 'utf8', maxBuffer: 64 << 20, timeout: ms });
  if (r.pid) endTree(r.pid);
  return r;
}

/** Ends the processes a process started, and theirs (by their parent's id: it stays theirs after the parent is gone). */
function endTree(pid) {
  if (process.platform === 'win32') {
    const ps = `function e($p) { Get-CimInstance Win32_Process -Filter "ParentProcessId=$p" | ForEach-Object { e $_.ProcessId; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } }; e ${pid}; Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue`;
    spawnSync('powershell', ['-NoProfile', '-Command', ps]);
  } else spawnSync('pkill', ['-KILL', '-P', String(pid)]);
}

/** The plugin id of a bundle's module: its descriptor's, read from the clap_plugin_descriptor the factory gives. */
export async function bundleId(bundle) {
  const { ClapHost } = await import('@faustwave/webclap-host');
  const host = await ClapHost.load(new Uint8Array(readFileSync(path.join(bundle, 'module.wasm'))));
  const id = host.descriptor.id;
  host.destroy();
  return id;
}

// `node scripts/validator.mjs <Name>.wclap [--runs 3] [--fuzz <seconds>] [--validator <exe>] [--bridge <.clap>]` -
// each run's counts, each failure and warning, the fuzzer's say; exit 1 on a failure, 2 when no run gave a result.
// (FaustWave's `npm run probe:validator` is this.)
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  const opt = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
  const bundle = args.find((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));
  const runs = Number(opt('runs')) || 1;
  const fuzz = Number(opt('fuzz')) || 0;
  const tools = { validator: opt('validator') ?? nativeTools().validator, bridge: opt('bridge') ?? nativeTools().bridge };
  if (!bundle || !existsSync(path.join(bundle, 'module.wasm'))) {
    console.error('node scripts/validator.mjs <Name>.wclap [--runs 3] [--fuzz <seconds>] [--validator <exe>] [--bridge <.clap>]');
    console.error('  (else CLAP_VALIDATOR, WCLAP_BRIDGE or validator.local.json; WCLAP_DIR; VALIDATOR_TIMEOUT_S - the validator built from its source)');
    process.exit(2);
  }
  const id = await bundleId(bundle);
  console.log(`${id} through the wclap-bridge — clap-validator validate ×${runs}${fuzz ? `, fuzz ${fuzz} s` : ''}`);
  const results = validateNative({ bundle, id, runs, ...tools });
  let failed = 0;
  let crashed = 0;
  const seen = new Map();
  results.forEach((r, k) => {
    if (!r) return void (crashed++, console.log(`run ${k + 1}: crashed - no result`));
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
  if (fuzz) {
    const f = fuzzNative({ bundle, id, seconds: fuzz, ...tools });
    if (f.ok) console.log(`fuzz ${fuzz} s: ${f.passedAgain.length ? `its findings do not replay (seeds ${f.passedAgain.join(', ')}: OK again)` : (f.said.at(-1) ?? 'done')}`);
    else if (f.crashed) {
      crashed++;
      console.log('fuzz: crashed - no result');
    } else {
      failed++;
      seen.set('fuzz', f.said.slice(-30).join('\n'));
    }
  }
  for (const [what, details] of seen) console.log(`\n${what}\n${String(details).trim()}`);
  const checked = results.filter(Boolean).length;
  console.log(`\n${id}: ${failed ? `FAILED: ${failed}` : checked ? 'no failure' : 'nothing checked - no run gave a result'}${crashed ? ` - ${crashed} crashed without a result` : ''}`);
  process.exit(failed ? 1 : checked ? 0 : 2);
}
