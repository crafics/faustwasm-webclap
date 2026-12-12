/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * A patch's presets: the file beside it (`<patch>.presets.json`) and the one rule of what a preset sets — the plugin's
 * (configure writes them in, CLAP's preset-load sets them) and any host's that loads them from the file the same.
 *
 *   { "format": "presets", "presets": [ { "name": "Init", "values": { "/Wavetable/filter/cutoff": 1800 } } ] }
 *
 * Values in the control's units, by its Faust address; what a preset does not name stands at its start.
 */

/** A preset the plugin brings: its name (at most 31 bytes in the plugin) and values by Faust address. */
export interface PluginPreset {
  name: string;
  values: Record<string, number>;
  /** The plugin starts with it: a new instance's values are its (at most one preset says so). */
  start?: boolean;
}

/** The presets file of a patch: beside it, its name with `.presets.json` for `.dsp`. */
export const presetsFileOf = (patch: string): string => patch.replace(/\.dsp$/i, '') + '.presets.json';

/** A presets file's presets — its shape checked (what they name, the build checks against the patch); a wrong one
 *  throws, saying what it should be. */
export function parsePresets(text: string): PluginPreset[] {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    throw new Error(`not JSON — ${e instanceof Error ? e.message : String(e)}`);
  }
  const d = doc as { format?: unknown; presets?: unknown } | null;
  if (d?.format !== 'presets' || !Array.isArray(d.presets)) throw new Error('not a presets file — { "format": "presets", "presets": [ … ] }');
  const presets = d.presets.map((p: unknown, k: number) => {
    const q = p as { name?: unknown; values?: unknown; start?: unknown } | null;
    const values = q?.values as Record<string, unknown> | undefined;
    const ok = typeof q?.name === 'string' && q.name.trim() !== '' && !!values && typeof values === 'object' && !Array.isArray(values) && Object.values(values).every((v) => typeof v === 'number' && Number.isFinite(v)) && (q.start === undefined || typeof q.start === 'boolean');
    if (!ok) throw new Error(`preset ${k + 1} — { "name": "…", "values": { "<Faust address>": <number>, … } } (and "start": true for the one it starts with)`);
    return { name: q!.name as string, values: { ...(values as Record<string, number>) }, ...(q!.start ? { start: true } : {}) };
  });
  if (presets.filter((p) => p.start).length > 1) throw new Error('two presets say "start": a plugin starts with one');
  return presets;
}

/** A presets file's text: its presets, as it is read. */
export const presetsText = (presets: PluginPreset[]): string => JSON.stringify({ format: 'presets', presets }, null, 2) + '\n';

/** What a preset sets a control to: its value kept in the control's range, else where the control starts. */
export function presetValue(preset: PluginPreset, address: string, control: { min: number; max: number; init: number }): number {
  const given = preset.values[address];
  return given === undefined ? control.init : Math.min(control.max, Math.max(control.min, given));
}
