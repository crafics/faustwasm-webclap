/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * From a patch's source to its plugin, through faustwasm: the two Faust modules compiled as the adapter takes them
 * (imported memory; single precision, or `-double` as the arguments say), the plugin made of them, its tail measured and
 * written in.
 *
 * faustwasm is the caller's — its module and a compiler of it are handed in, so this package loads none (it runs in a
 * browser as in Node).
 */
import { pluginDescription, type FaustJson, type FaustPart, type PluginInfo, isDouble } from './plugin.js';
import { buildPlugin, samplesFor, type Sounds } from './build.js';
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


/** Does the source define a top-level `effect` (Faust's poly convention: one effect over the voices' sum)? A look before
 *  compiling it. One inside a comment matches too — the compiler then finds none, and the patch plays without; one
 *  inside a `with` or an environment fails the patch (faustParts: Faust does not say "there is none" of it). Not seen:
 *  an `effect` that only an imported library defines — such an instrument
 *  plays without it (a known limit: asking the compiler instead aborts libfaust uncatchably on a patch without one). */
export function definesEffect(source: string): boolean {
  return /^[ \t]*effect[ \t]*(\(|=)/m.test(source);
}

/**
 * A patch's two Faust modules: an instrument's voice and its effect (as faustwasm adapts them to each other), or the
 * patch and a module passing its output through. `voices` undefined: as the patch declares (`[nvoices:N]`), none: an
 * effect. Returns the voices it plays with (undefined: an effect) and what the patch declares of itself.
 * An effect the patch defines and that does not compile fails the patch (faustwasm would play it without: an
 * instrument whose sound IS its effect was built silent, without a word).
 */
export async function faustParts(
  faustwasm: Faustwasm,
  compiler: Compiler,
  source: string,
  options: { voices?: number; args?: string } = {},
): Promise<{ faust: FaustPart; effect: FaustPart; voices: number | undefined; declared: Declared }> {
  const args = options.args ?? '-ftz 2';
  const partOf = (f: Factory | null): FaustPart => {
    if (!f) throw new Error(compiler.getErrorMessage() || 'the patch did not compile');
    return { code: new Uint8Array(f.code), json: JSON.parse(f.json) as FaustJson };
  };
  const through = async (n: number) => partOf(await compiler.createPolyDSPFactory('through', `process = ${Array(n).fill('_').join(',')};`, args));
  const patch = partOf(await compiler.createPolyDSPFactory('patch', source, args));
  const voices = options.voices ?? voicesOf(patch.json);
  const declared = declaredOf(patch.json);
  // (an effect, or an instrument without an `effect`: faustwasm's poly generator would try the effect anyway — libfaust
  // fails it with an exception it cannot catch, "Aborted(…exception catching…)" — and then compile just the patch,
  // which is `patch` already)
  if (!voices || !definesEffect(source)) return { faust: patch, effect: await through(patch.json.outputs), voices: voices || undefined, declared };
  // (the generator compiles three times — the effect alone, as the patch wrote it; the voice on the bus both share;
  // the effect on that bus — and goes on without the effect when one of them fails, with a warning on the console:
  // what each made and why it failed is kept here. The first one's outputs are the effect's own.)
  const tries: { made?: Factory | null; failed?: unknown }[] = [];
  const seen: Compiler = Object.create(compiler);
  seen.createPolyDSPFactory = async (name, code, a) => {
    const t: (typeof tries)[number] = {};
    tries.push(t);
    try {
      return (t.made = await compiler.createPolyDSPFactory(name, code, a));
    } catch (e) {
      t.failed = e;
      throw e;
    }
  };
  const g = new faustwasm.FaustPolyDspGenerator();
  await g.compile(seen, 'patch', source, args);
  const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const alone = tries[0]?.made;
  if (!g.effectFactory || !alone) {
    const at = tries.findIndex((t) => t.failed !== undefined);
    const why = at < 0 ? compiler.getErrorMessage() : said(tries[at].failed);
    // (an `effect =` the compiler does not see, in a comment: there is no effect)
    if (at === 0 && why.includes('undefined symbol : effect')) return { faust: patch, effect: await through(patch.json.outputs), voices, declared };
    throw new Error(`${at === 1 ? 'the patch does not compile with its effect' : "the patch's effect does not compile"}${why ? `: ${why}` : ''}`);
  }
  // (never 0: Faust does not compile a program without an output)
  const faust = partOf(g.voiceFactory);
  return { faust, effect: { ...partOf(g.effectFactory), sounding: (JSON.parse(alone.json) as FaustJson).outputs }, voices, declared };
}

/** A patch's decoded sounds by the names its soundfiles' urls give (`soundfile("s[url:{'a.wav'}]", 2)`: `a.wav`). */
export type { Sounds };

/**
 * The plugin of a patch: compiled, merged with `adapter` (this package's `faustwasm-webclap.wasm` for single precision,
 * Faust's default, `faustwasm-webclap-double.wasm` for `-double`; or both, the patch's taken), its samples carried in it,
 * its tail measured. What `info` leaves open the patch's own declarations fill: its name (`declare name`, else
 * `options.name` — a file's —, else "Plugin"), its vendor (`declare author`), its version (the id is the caller's: `info.id`, required);
 * `info.voices` as `faustParts` takes it. `info.ui` the page's size, or the size of the page for these controls: asked
 * once the patch is compiled, with the plugin's description and Faust's UI trees (its voice's, its effect's) — a page laid
 * out to its controls starts at its own size (clap.gui get_size). Returns the plugin, what it was built as (`info`), its
 * description for a page (`plugin.json`), its tail in seconds.
 */
/** The size of a plugin's page for its controls: its description (the params a host has, its bargraphs) and Faust's UI
 *  trees, its voice's and its effect's. */
export type PageSizeOf = (description: PluginDescription, trees: unknown[][]) => { width: number; height: number };

export async function compilePlugin(
  faustwasm: Faustwasm,
  compiler: Compiler,
  adapter: Uint8Array | { single: Uint8Array; double: Uint8Array },
  source: string,
  info: Partial<Omit<PluginInfo, 'ui'>> & { ui?: PluginInfo['ui'] | PageSizeOf } = {},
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
}> {
  const { faust, effect, voices, declared } = await faustParts(faustwasm, compiler, source, { voices: info.voices, args: options.args });
  const name = info.name || declared.name || options.name || 'Plugin';
  // the id is its maker's to give: a reverse URI (CLAP plugin.h: "eg: com.u-he.diva") — Faust declares none, and one
  // made of the name collides with another maker's plugin of that name
  if (!info.id) throw new Error('a plugin needs its id: a reverse URI of its maker, as CLAP asks ("com.u-he.diva") — give it (--id, info.id)');
  const resolved: PluginInfo = {
    id: info.id,
    name,
    vendor: info.vendor || declared.author || 'Faust',
    version: info.version || declared.version || '1.0.0',
    ...(voices ? { voices } : {}),
    ...(info.presets?.length ? { presets: info.presets } : {}),
  };
  // (its page's size: given, or of its controls — the description needs none of it)
  const ui = typeof info.ui === 'function' ? info.ui(pluginDescription(faust.json, effect.json, resolved), [faust.json.ui, effect.json.ui]) : info.ui;
  if (ui) resolved.ui = ui;
  // (one adapter: it must be the patch's precision's; both: the one it takes)
  const own = adapter instanceof Uint8Array ? adapter : isDouble(faust) ? adapter.double : adapter.single;
  const { module, tail } = await buildPlugin(own, faust, effect, resolved, samplesFor(faust.json, options.sounds ?? {}));
  return {
    module,
    info: resolved,
    description: pluginDescription(faust.json, effect.json, resolved),
    declared,
    faust: faust.json,
    effect: effect.json,
    voices,
    tail,
  };
}
