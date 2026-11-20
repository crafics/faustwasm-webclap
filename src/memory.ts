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
 * one per .wclap), so what one more instance takes is measured — two instances made, each activated at the most a host
 * asks (192 kHz, 8192 frames a block) — and the maximum is the module's own part and INSTANCES of them, in whole pages.
 */
import { ClapHost } from './host.js';

/** How many instances of one plugin the memory holds (Mani 2026-11-20: 16 tracks of one instrument). */
export const INSTANCES = 16;
const PAGE = 65536;
/** The ceiling a 32-bit web host keeps (wclap-host-js: 32768 pages, 2 GiB). */
const CEILING_PAGES = 32768;

/** What one instance takes and what is the module's own (bytes), measured. */
export async function measureMemory(module: Uint8Array<ArrayBuffer>): Promise<{ perInstance: number; base: number }> {
  const one = await ClapHost.load(module);
  one.activate(192000, 8192);
  const withOne = one.memoryBytes();
  const two = one.another();
  two.activate(192000, 8192);
  const perInstance = Math.max(one.memoryBytes() - withOne, 0);
  return { perInstance, base: Math.max(withOne - perInstance, 0) };
}

/** The pages a plugin of this measure declares as its memory's maximum. */
export function maximumPages(m: { perInstance: number; base: number }): number {
  return Math.min(Math.ceil((m.base + INSTANCES * m.perInstance) / PAGE), CEILING_PAGES);
}

/** The module with its memory's maximum declared — a copy, its memory section rewritten (each memory's limits:
 *  a maximum flag and `pages`, never below its minimum); everything else as it was. */
export function withMemoryMaximum(module: Uint8Array, pages: number): Uint8Array<ArrayBuffer> {
  const b = module;
  if (b[0] !== 0 || b[1] !== 0x61 || b[2] !== 0x73 || b[3] !== 0x6d) throw new Error('not a wasm module');
  let at = 8;
  const uleb = (): number => {
    let v = 0;
    let shift = 0;
    for (;;) {
      const byte = b[at++];
      v += (byte & 0x7f) * 2 ** shift;
      if (!(byte & 0x80)) return v;
      shift += 7;
    }
  };
  const enc = (v: number): number[] => {
    const out: number[] = [];
    do {
      let byte = v % 128;
      v = Math.floor(v / 128);
      if (v > 0) byte |= 0x80;
      out.push(byte);
    } while (v > 0);
    return out;
  };
  while (at < b.length) {
    const start = at;
    const id = b[at++];
    const size = uleb();
    const content = at;
    const end = content + size;
    if (id === 5) {
      const body: number[] = [];
      const n = uleb();
      body.push(...enc(n));
      for (let k = 0; k < n; k++) {
        const flag = uleb();
        const min = uleb();
        if (flag & 1) uleb();
        body.push(...enc(flag | 1), ...enc(min), ...enc(Math.max(pages, min)));
      }
      if (at !== end) throw new Error('the memory section has more than its memories');
      const section = [5, ...enc(body.length), ...body];
      const out = new Uint8Array(b.length - (end - start) + section.length);
      out.set(b.subarray(0, start), 0);
      out.set(section, start);
      out.set(b.subarray(end), start + section.length);
      return out;
    }
    at = end;
  }
  throw new Error('the module defines no memory');
}

/** The built plugin with a realistic maximum declared: measured, then written in. */
export async function withMeasuredMemory(module: Uint8Array<ArrayBuffer>): Promise<{ module: Uint8Array<ArrayBuffer>; pages: number }> {
  const pages = maximumPages(await measureMemory(module));
  return { module: withMemoryMaximum(module, pages), pages };
}
