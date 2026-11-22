/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * WebAssembly's LEB128 — read and written once for the package (the merge, the samples' data segment and the memory's
 * maximum had a reader each, and two writers).
 */

const dec = new TextDecoder();

/** A wasm module's bytes read from `at` to `end`. */
export class Reader {
  constructor(
    readonly b: Uint8Array,
    public at = 0,
    readonly end = b.length,
  ) {}
  byte(): number {
    return this.b[this.at++];
  }
  /** An unsigned LEB — by arithmetic, not by shifts: a fifth byte's bits past 31 stay right. */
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
  /** A signed LEB of any length, skipped (its bytes returned). */
  sleb(): Uint8Array {
    const from = this.at;
    while (this.b[this.at++] & 0x80);
    return this.b.subarray(from, this.at);
  }
  bytes(n: number): Uint8Array {
    const out = this.b.subarray(this.at, this.at + n);
    this.at += n;
    return out;
  }
  name(): string {
    return dec.decode(this.bytes(this.u32()));
  }
  done(): boolean {
    return this.at >= this.end;
  }
}

/** An unsigned LEB's bytes. */
export function uleb(n: number): number[] {
  const out: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return out;
}

/** A signed 32-bit LEB's bytes. */
export function sleb32(n: number): number[] {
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
}
