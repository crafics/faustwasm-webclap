/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * The memory a plugin declares it may grow to (its memory's maximum): a web host gives a plugin without one the whole
 * ceiling, 2 GiB — and a memory-tight browser (iOS) may refuse that. WebCLAP's hosts take the smaller of the declared
 * maximum and their own ceiling (wclap-host-js: "Plug-in authors should declare realistic memory limits at build time").
 *
 * Realistic is measured on the built plugin: one module holds every instance a DAW makes of it (the wclap-bridge keeps
 * one per .wclap), so what one more instance takes is measured — INSTANCES of them made, each activated at the most a
 * host asks (192 kHz, 8192 frames a block) — and the maximum is the module's own part and INSTANCES of them, in whole
 * pages, and one page more.
 */
import { ClapHost } from '@crafics/webclap-host';
import { Reader, uleb } from './leb.js';

/** How many instances of one plugin the memory holds (Mani 2026-11-20: 16 tracks of one instrument). */
export const INSTANCES = 16;
const PAGE = 65536;
/** The ceiling a 32-bit web host keeps (wclap-host-js: 32768 pages, 2 GiB). */
const CEILING_PAGES = 32768;

/** What one instance takes and what is the module's own (bytes), measured. */
export async function measureMemory(module: Uint8Array<ArrayBuffer>): Promise<{ perInstance: number; base: number }> {
  // INSTANCES of them made, not two: the allocator grows by whole 64 KiB pages, so what one more instance takes read
  // from one to two is where a page boundary fell — under the instance's size, 16 of them did not fit the maximum
  // measured so (review R8#18). Over INSTANCES the boundaries even out.
  const one = await ClapHost.load(module);
  one.activate(192000, 8192);
  const withOne = one.memoryBytes();
  for (let k = 1; k < INSTANCES; k++) one.another().activate(192000, 8192);
  const perInstance = Math.max(Math.ceil((one.memoryBytes() - withOne) / (INSTANCES - 1)), 0);
  return { perInstance, base: Math.max(withOne - perInstance, 0) };
}

/** The pages a plugin of this measure declares as its memory's maximum. */
export function maximumPages(m: { perInstance: number; base: number }): number {
  // one page beyond what was measured: the measure is one activation's, a later grow by a few bytes past it would fail
  return Math.min(Math.ceil((m.base + INSTANCES * m.perInstance) / PAGE) + 1, CEILING_PAGES);
}

/** The module with its memory's maximum declared — a copy, its memory section rewritten (each memory's limits:
 *  a maximum flag and `pages`, never below its minimum); everything else as it was. */
export function withMemoryMaximum(module: Uint8Array, pages: number): Uint8Array<ArrayBuffer> {
  const b = module;
  if (b[0] !== 0 || b[1] !== 0x61 || b[2] !== 0x73 || b[3] !== 0x6d) throw new Error('not a wasm module');
  const r = new Reader(b, 8);
  while (!r.done()) {
    const start = r.at;
    const id = r.byte();
    const size = r.u32();
    const end = r.at + size;
    if (id === 5) {
      const body: number[] = [];
      const n = r.u32();
      body.push(...uleb(n));
      for (let k = 0; k < n; k++) {
        const flag = r.u32();
        const min = r.u32();
        if (flag & 1) r.u32();
        body.push(...uleb(flag | 1), ...uleb(min), ...uleb(Math.max(pages, min)));
      }
      if (r.at !== end) throw new Error('the memory section has more than its memories');
      const section = [5, ...uleb(body.length), ...body];
      const out = new Uint8Array(b.length - (end - start) + section.length);
      out.set(b.subarray(0, start), 0);
      out.set(section, start);
      out.set(b.subarray(end), start + section.length);
      return out;
    }
    r.at = end;
  }
  throw new Error('the module defines no memory');
}

/** The built plugin with a realistic maximum declared: measured, then written in. */
export async function withMeasuredMemory(module: Uint8Array<ArrayBuffer>): Promise<{ module: Uint8Array<ArrayBuffer>; pages: number }> {
  const pages = maximumPages(await measureMemory(module));
  return { module: withMemoryMaximum(module, pages), pages };
}
