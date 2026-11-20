/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * A patch's samples carried in its plugin: a host need have no file system (a web host
 * has none), so the decoded samples lie in the module itself — one data segment above the memory the module had, its
 * place written into the config block (308 at, 312 length). The adapter makes faustwasm's soundfile structures from it
 * as it starts (lib.rs, soundfiles) and gives each voice the pointer, as faustwasm does after `init`.
 *
 * The segment's layout (little endian; the adapter reads it):
 *   0 count u32 | count × { 0 index u32 (the soundfile's zone in the "faust" module's DSP), 4 parts u32, 8 channels u32
 *                           (the most of its parts, at least 1), 12 table u32 (where its parts' entries are, from 0) }
 *   each part's entry { 0 length u32 (frames), 4 sample rate u32, 8 channels u32, 12 data u32 (from 0: its channels'
 *   samples one after another, f32) }
 */

/** One soundfile of the patch: its zone in the "faust" module's DSP and its parts (`soundfile("x[url:{'a';'b'}]", n)`
 *  names two), each decoded — what faustwasm's AudioData holds. */
export interface PluginSample {
  index: number;
  parts: { sampleRate: number; channels: Float32Array[] }[];
}

/** faustwasm's Soundfile.MAX_SOUNDFILE_PARTS. */
export const MAX_SOUNDFILE_PARTS = 256;
/** The soundfiles a plugin carries (adapter/src/lib.rs MAX_SOUNDFILES). */
export const MAX_SOUNDFILES = 16;

/** The samples as the segment the adapter reads. */
export function samplesBlob(samples: PluginSample[]): Uint8Array<ArrayBuffer> {
  // (the adapter holds MAX_SOUNDFILES; a 17th soundfile's zone stayed unset in every voice — the DSP read whatever the
  // memory held; review 2026-11-20, R1)
  if (samples.length > MAX_SOUNDFILES) throw new Error(`${samples.length} soundfiles — a plugin carries at most ${MAX_SOUNDFILES}`);
  for (const s of samples) {
    if (!s.parts.length) throw new Error('a soundfile without parts');
    if (s.parts.length > MAX_SOUNDFILE_PARTS) throw new Error(`a soundfile of ${s.parts.length} parts — faustwasm holds ${MAX_SOUNDFILE_PARTS}`);
  }
  const head = 4 + samples.length * 16;
  const tables = samples.reduce((n, s) => n + s.parts.length * 16, 0);
  const data = samples.reduce((n, s) => n + s.parts.reduce((m, p) => m + p.channels.reduce((k, c) => k + c.length * 4, 0), 0), 0);
  const out = new Uint8Array(head + tables + data);
  const d = new DataView(out.buffer);
  d.setUint32(0, samples.length, true);
  let table = head;
  let at = head + tables;
  samples.forEach((s, k) => {
    d.setUint32(4 + k * 16, s.index, true);
    d.setUint32(8 + k * 16, s.parts.length, true);
    d.setUint32(12 + k * 16, Math.max(1, ...s.parts.map((p) => p.channels.length)), true);
    d.setUint32(16 + k * 16, table, true);
    for (const p of s.parts) {
      const frames = p.channels[0]?.length ?? 0;
      d.setUint32(table, frames, true);
      d.setUint32(table + 4, p.sampleRate, true);
      d.setUint32(table + 8, p.channels.length, true);
      d.setUint32(table + 12, at, true);
      table += 16;
      for (const c of p.channels) {
        if (c.length !== frames) throw new Error('a part whose channels differ in length');
        new Float32Array(out.buffer, at, c.length).set(c);
        at += c.length * 4;
      }
    }
  });
  return out;
}

class Reader {
  constructor(
    readonly b: Uint8Array,
    public at = 0,
  ) {}
  u32(): number {
    let r = 0;
    let s = 0;
    for (;;) {
      const x = this.b[this.at++];
      r += (x & 0x7f) * 2 ** s;
      if (!(x & 0x80)) return r;
      s += 7;
    }
  }
}
const uleb = (n: number): number[] => {
  const out: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return out;
};
const sleb32 = (n: number): number[] => {
  const out: number[] = [];
  n |= 0;
  for (;;) {
    const b = n & 0x7f;
    n >>= 7;
    if ((n === 0 && !(b & 0x40)) || (n === -1 && b & 0x40)) {
      out.push(b);
      return out;
    }
    out.push(b | 0x80);
  }
};

/**
 * The module with `blob` as one more data segment, at the end of the memory it had (its minimum grown to hold it), and
 * its place written into the config block found by `magic` — a copy.
 */
export function withData(module: Uint8Array, blob: Uint8Array, magic: Uint8Array, atField: number): Uint8Array<ArrayBuffer> {
  const u8 = (a: ArrayLike<number>) => Uint8Array.from(a);
  const parts: Uint8Array[] = [module.subarray(0, 8)];
  let place = -1;
  let sawData = false;
  const r = new Reader(module, 8);
  while (r.at < module.length) {
    const id = module[r.at++];
    const size = r.u32();
    const body = module.subarray(r.at, r.at + size);
    r.at += size;
    let out: Uint8Array = body;
    if (id === 5) {
      // the memory: one, its minimum grown by the pages the blob needs
      const s = new Reader(body);
      if (s.u32() !== 1) throw new Error('a plugin module of more than one memory');
      const flag = body[s.at++];
      const min = s.u32();
      const max = flag & 1 ? s.u32() : null;
      place = min * 65536;
      const grown = min + Math.ceil(blob.length / 65536);
      if (max !== null && max < grown) throw new Error(`the samples need ${grown} pages; the module allows ${max}`);
      out = concat([u8([1, flag, ...uleb(grown), ...(max !== null ? uleb(max) : [])]), body.subarray(s.at)]);
    } else if (id === 11) {
      // the data: one segment more — active, memory 0, at the place
      if (place < 0) throw new Error('the data section before the memory');
      const s = new Reader(body);
      const n = s.u32();
      out = concat([u8(uleb(n + 1)), body.subarray(s.at), u8([0, 0x41, ...sleb32(place), 0x0b, ...uleb(blob.length)])]);
      sawData = true;
    } else if (id === 12) {
      out = u8(uleb(new Reader(body).u32() + 1));
    }
    parts.push(u8([id, ...uleb(out.length + (id === 11 ? blob.length : 0))]), out);
    if (id === 11) parts.push(blob);
  }
  if (!sawData) throw new Error('a plugin module without data (its config block)');
  const bytes = concat(parts);
  const at = indexOf(bytes, magic);
  if (at < 0) throw new Error('the plugin has no config block');
  const d = new DataView(bytes.buffer);
  d.setUint32(at + atField, place, true);
  d.setUint32(at + atField + 4, blob.length, true);
  return bytes;
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function indexOf(hay: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let k = 0; k < needle.length; k++) if (hay[i + k] !== needle[k]) continue outer;
    return i;
  }
  return -1;
}
