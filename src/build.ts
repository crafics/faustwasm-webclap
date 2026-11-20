/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * A patch's compiled parts made into the plugin a host loads: its samples found for its soundfiles, the parts merged
 * with the adapter, its tail measured and written in, its memory's maximum measured. The one way from parts to a
 * plugin — the CLI's `compilePlugin` takes it after compiling, a host that compiles its own parts (the FaustWave IDE's
 * export) takes it as it is.
 */

import { pluginModule, soundfilesOf, withTail, type FaustJson, type FaustPart, type PluginInfo } from './plugin.js';
import type { PluginSample } from './samples.js';
import { measureTail } from './tail.js';
import { withMeasuredMemory } from './memory.js';

/** Decoded sounds by the names a patch's soundfiles give (`soundfile("x[url:{'a.wav';'b.wav'}]", n)`). */
export type Sounds = Record<string, { sampleRate: number; channels: Float32Array[] }>;

/** The samples of a patch: each soundfile at its zone, its parts by the names its url gives, from `sounds`. Throws for a
 *  name `sounds` does not have. */
export function samplesFor(faust: FaustJson, sounds: Sounds): PluginSample[] {
  return soundfilesOf(faust).map((sf) => ({
    index: sf.index,
    parts: sf.names.map((n) => {
      const s = sounds[n];
      if (!s) throw new Error(`the patch plays "${n}" — no such sound was given`);
      return s;
    }),
  }));
}

/** The plugin of `faust` and `effect` as `info` names it, its `samples` in it, its tail measured (`silent`: it went
 *  quiet within the measure) and its memory's maximum (in 64 KiB pages). */
export async function buildPlugin(
  adapter: Uint8Array,
  faust: FaustPart,
  effect: FaustPart,
  info: PluginInfo,
  samples: PluginSample[] = [],
): Promise<{ module: Uint8Array<ArrayBuffer>; tail: number; silent: boolean; memoryPages: number }> {
  const built = pluginModule(adapter, faust, effect, info, samples);
  const { seconds, silent } = await measureTail(built);
  // its memory's maximum: what it takes for INSTANCES of it, measured (memory.ts) — a host need not keep 2 GiB for it
  const { module, pages } = await withMeasuredMemory(withTail(built, seconds));
  return { module, tail: seconds, silent, memoryPages: pages };
}
