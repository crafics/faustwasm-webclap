/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * From a patch's source to its plugin, through faustwasm: the two Faust modules compiled as the adapter takes them
 * (imported memory, `-double`), the plugin made of them, its tail measured and written in.
 *
 * faustwasm is the caller's — its module and a compiler of it are handed in, so this package loads none (it runs in a
 * browser as in Node).
 */
import { pluginDescription, pluginModule, soundfilesOf, withTail, type FaustJson, type FaustPart, type PluginInfo } from './plugin.js';
import type { PluginSample } from './samples.js';
import { measureTail } from './tail.js';
import { withMeasuredMemory } from './memory.js';
import type { PluginDescription } from './ui.js';

interface Factory {
  code: Uint8Array;
  json: string;
}
/** The part of faustwasm's FaustCompiler used. */
export interface Compiler {
  createPolyDSPFactory(name: string, code: string, args: string): Promise<Factory | null>;
  getErrorMessage(): string;
}
/** The part of the faustwasm module used: its poly generator splits an instrument into its voice and its effect. */
export interface Faustwasm {
  FaustPolyDspGenerator: new () => {
    compile(compiler: any, name: string, code: string, args: string): Promise<unknown>;
    voiceFactory: Factory | null;
    effectFactory: Factory | null;
  };
}

/** The voices a patch asks for: `declare options "[nvoices:N]";` (faustwasm) or `declare nvoices "N";` (the faust2xx
 *  tools) — 0 without. */
export function voicesOf(json: FaustJson): number {
  for (const m of json.meta ?? []) {
    const found = typeof m.options === 'string' ? /\[nvoices:\s*(\d+)\s*\]/.exec(m.options) : null;
    if (found) return Number(found[1]);
  }
  for (const m of json.meta ?? []) if (typeof m.nvoices === 'string' && /^\s*\d+\s*$/.test(m.nvoices)) return Number(m.nvoices);
  return 0;
}

/** What a patch says of itself: `declare name "…";`, `author`, `version`, `license` — those it declares. */
export interface Declared {
  name?: string;
  author?: string;
  version?: string;
  license?: string;
}
export function declaredOf(json: FaustJson): Declared {
  const out: Declared = {};
  for (const m of json.meta ?? []) for (const key of ['name', 'author', 'version', 'license'] as const) if (typeof m[key] === 'string' && m[key].trim()) out[key] = m[key].trim();
  // (a patch that declares no name is given its file's by the compiler: not its own word)
  const fileName = json.meta?.find((m) => typeof m.filename === 'string')?.filename.replace(/[.]dsp$/, '');
  if (out.name === fileName) delete out.name;
  return out;
}

const withDouble =(args: string) => (/(^|\s)-double(\s|$)/.test(args) ? args : `${args} -double`.trim());

/**
 * A patch's two Faust modules: an instrument's voice and its effect (as faustwasm adapts them to each other), or the
 * patch and a module passing its output through. `voices` undefined: as the patch declares (`[nvoices:N]`), none: an
 * effect. Returns the voices it plays with (undefined: an effect) and what the patch declares of itself.
 */
export async function faustParts(
  faustwasm: Faustwasm,
  compiler: Compiler,
  source: string,
  options: { voices?: number; args?: string } = {},
): Promise<{ faust: FaustPart; effect: FaustPart; voices: number | undefined; declared: Declared }> {
  const args = withDouble(options.args ?? '-ftz 2');
  const partOf = (f: Factory | null): FaustPart => {
    if (!f) throw new Error(compiler.getErrorMessage() || 'the patch did not compile');
    return { code: new Uint8Array(f.code), json: JSON.parse(f.json) as FaustJson };
  };
  const through = async (n: number) => partOf(await compiler.createPolyDSPFactory('through', `process = ${Array(n).fill('_').join(',')};`, args));
  const patch = partOf(await compiler.createPolyDSPFactory('patch', source, args));
  const voices = options.voices ?? voicesOf(patch.json);
  const declared = declaredOf(patch.json);
  if (!voices) return { faust: patch, effect: await through(patch.json.outputs), voices: undefined, declared };
  const g = new faustwasm.FaustPolyDspGenerator();
  await g.compile(compiler, 'patch', source, args);
  const faust = partOf(g.voiceFactory);
  return { faust, effect: g.effectFactory ? partOf(g.effectFactory) : await through(faust.json.outputs), voices, declared };
}

/** A patch's decoded sounds by the names its soundfiles' urls give (`soundfile("s[url:{'a.wav'}]", 2)`: `a.wav`). */
export type Sounds = Record<string, { sampleRate: number; channels: Float32Array[] }>;

/**
 * The plugin of a patch: compiled, merged with `adapter` (this package's `faust-webclap.wasm`), its samples carried in it,
 * its tail measured. What `info` leaves open the patch's own declarations fill: its name (`declare name`, else
 * `options.name` — a file's —, else "Plugin"), its vendor (`declare author`), its version, an id made of its name;
 * `info.voices` as `faustParts` takes it. Returns the plugin, what it was built as (`info`), its description for a page
 * (`plugin.json`), its tail in seconds.
 */
export async function compilePlugin(
  faustwasm: Faustwasm,
  compiler: Compiler,
  adapter: Uint8Array,
  source: string,
  info: Partial<PluginInfo> = {},
  options: { args?: string; sounds?: Sounds; name?: string } = {},
): Promise<{
  module: Uint8Array<ArrayBuffer>;
  info: PluginInfo;
  description: PluginDescription;
  declared: Declared;
  faust: FaustJson;
  effect: FaustJson;
  voices: number | undefined;
  tail: number;
  /** Its memory's declared maximum, in 64 KiB pages (memory.ts). */
  memoryPages: number;
}> {
  const { faust, effect, voices, declared } = await faustParts(faustwasm, compiler, source, { voices: info.voices, args: options.args });
  const name = info.name || declared.name || options.name || 'Plugin';
  const resolved: PluginInfo = {
    id: info.id || `faust.${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'plugin'}`,
    name,
    vendor: info.vendor || declared.author || 'Faust',
    version: info.version || declared.version || '1.0.0',
    ...(voices ? { voices } : {}),
    ...(info.ui ? { ui: info.ui } : {}),
  };
  const sounds = options.sounds ?? {};
  const samples: PluginSample[] = soundfilesOf(faust.json).map((sf) => ({
    index: sf.index,
    parts: sf.names.map((n) => {
      if (!sounds[n]) throw new Error(`the patch plays "${n}" — no such sound was given`);
      return sounds[n];
    }),
  }));
  const built = pluginModule(adapter, faust, effect, resolved, samples);
  const { seconds } = await measureTail(built);
  // its memory's maximum: what it takes for INSTANCES of it, measured (memory.ts)
  const { module, pages } = await withMeasuredMemory(withTail(built, seconds));
  return {
    module,
    memoryPages: pages,
    info: resolved,
    description: pluginDescription(faust.json, effect.json, resolved),
    declared,
    faust: faust.json,
    effect: effect.json,
    voices,
    tail: seconds,
  };
}
