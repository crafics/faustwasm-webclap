/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * How long a plugin sounds on after its input or its last note ends (clap.tail: a DAW
 * renders that long past the end, a bounce cuts nothing off), measured on the built plugin at its defaults: an
 * instrument plays a note, held a moment, an effect gets a burst of noise; then it is played on until it has stayed
 * 90 dB below the loudest it was for SILENCE seconds. Relative, so a quiet setting does not shorten it — a level knob
 * scales the sound, not how long it rings. Still sounding after LIMIT seconds: endless (a feedback it keeps up). Silent at
 * its defaults (a level at zero): nothing to measure — endless too, said as such (`silent`).
 */
import { ClapHost } from '@faustwave/webclap-host';

const SR = 48000;
const BLOCK = 128;
/** −90 dB below the loudest moment. */
const BELOW = 3.162e-5;
const HOLD = 0.3;
const SILENCE = 5;
const LIMIT = 60;

/** Seconds it sounds on (a block's precision, rounded up); −1: endless; `silent`: it made no sound at its defaults. */
export async function measureTail(module: Uint8Array<ArrayBuffer>): Promise<{ seconds: number; silent: boolean }> {
  const host = await ClapHost.load(module);
  host.activate(SR, BLOCK);
  const holdBlocks = Math.ceil((HOLD * SR) / BLOCK);
  let seed = 1;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 31 - 1) * 0.5;
  const peakOf = (out: Float32Array[]) => out.reduce((m, ch) => ch.reduce((n, v) => Math.max(n, Math.abs(v)), m), 0);
  let loudest = 0;
  let lastLoud = -1;
  const limitBlocks = holdBlocks + Math.ceil((LIMIT * SR) / BLOCK);
  const silenceBlocks = Math.ceil((SILENCE * SR) / BLOCK);
  for (let b = 0; b < limitBlocks; b++) {
    const events = host.notes
      ? b === 0
        ? [{ time: 0, type: 'on' as const, key: 60, velocity: 1 }]
        : b === holdBlocks
          ? [{ time: 0, type: 'off' as const, key: 60 }]
          : []
      : [];
    const inputs = b < holdBlocks ? Array.from({ length: host.audioIn }, () => Float32Array.from({ length: BLOCK }, noise)) : [];
    const peak = peakOf(host.process(events, inputs));
    loudest = Math.max(loudest, peak);
    if (b < holdBlocks) continue;
    if (loudest === 0) {
      if (b - holdBlocks >= silenceBlocks) return { seconds: -1, silent: true };
      continue;
    }
    if (peak > loudest * BELOW) lastLoud = b;
    else if (b - Math.max(lastLoud, holdBlocks - 1) >= silenceBlocks) return { seconds: lastLoud < 0 ? 0 : ((lastLoud - holdBlocks + 1) * BLOCK) / SR, silent: false };
  }
  return { seconds: -1, silent: false };
}
