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
import { pluginModule, soundfilesOf, withTail, type FaustJson, type FaustPart, type PluginInfo } from './plugin.js';
import type { PluginSample } from './samples.js';
import { measureTail } from './tail.js';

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

const withDouble = (args: string) => (/(^|\s)-double(\s|$)/.test(args) ? args : `${args} -double`.trim());

/**
 * A patch's two Faust modules: an instrument's voice and its effect (as faustwasm adapts them to each other), or the
 * patch and a module passing its output through. `voices` undefined: as the patch declares (`[nvoices:N]`), none: an
 * effect. Returns the voices it plays with (undefined: an effect).
 */
export async function faustParts(
  faustwasm: Faustwasm,
  compiler: Compiler,
  source: string,
  options: { voices?: number; args?: string } = {},
): Promise<{ faust: FaustPart; effect: FaustPart; voices: number | undefined }> {
  const args = withDouble(options.args ?? '-ftz 2');
  const partOf = (f: Factory | null): FaustPart => {
    if (!f) throw new Error(compiler.getErrorMessage() || 'the patch did not compile');
    return { code: new Uint8Array(f.code), json: JSON.parse(f.json) as FaustJson };
  };
  const through = async (n: number) => partOf(await compiler.createPolyDSPFactory('through', `process = ${Array(n).fill('_').join(',')};`, args));
  const patch = partOf(await compiler.createPolyDSPFactory('patch', source, args));
  const voices = options.voices ?? voicesOf(patch.json);
  if (!voices) return { faust: patch, effect: await through(patch.json.outputs), voices: undefined };
  const g = new faustwasm.FaustPolyDspGenerator();
  await g.compile(compiler, 'patch', source, args);
  const faust = partOf(g.voiceFactory);
  return { faust, effect: g.effectFactory ? partOf(g.effectFactory) : await through(faust.json.outputs), voices };
}

/** A patch's decoded sounds by the names its soundfiles' urls give (`soundfile("s[url:{'a.wav'}]", 2)`: `a.wav`). */
export type Sounds = Record<string, { sampleRate: number; channels: Float32Array[] }>;

/**
 * The plugin of a patch: compiled, merged with `adapter` (this package's `faust-webclap.wasm`), its samples carried in it,
 * its tail measured. `info.voices` as `faustParts` takes it.
 */
export async function compilePlugin(
  faustwasm: Faustwasm,
  compiler: Compiler,
  adapter: Uint8Array,
  source: string,
  info: PluginInfo,
  options: { args?: string; sounds?: Sounds } = {},
): Promise<{ module: Uint8Array<ArrayBuffer>; faust: FaustJson; effect: FaustJson; voices: number | undefined; tail: number }> {
  const { faust, effect, voices } = await faustParts(faustwasm, compiler, source, { voices: info.voices, args: options.args });
  const sounds = options.sounds ?? {};
  const samples: PluginSample[] = soundfilesOf(faust.json).map((sf) => ({
    index: sf.index,
    parts: sf.names.map((n) => {
      if (!sounds[n]) throw new Error(`the patch plays "${n}" — no such sound was given`);
      return sounds[n];
    }),
  }));
  const { voices: _asked, ...rest } = info;
  const built = pluginModule(adapter, faust, effect, { ...rest, ...(voices ? { voices } : {}) }, samples);
  const { seconds } = await measureTail(built);
  return { module: withTail(built, seconds), faust: faust.json, effect: effect.json, voices, tail: seconds };
}
