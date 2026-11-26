/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * A plugin as a WCLAP package: the folder `<Name>.wclap/` with `module.wasm` (the
 * plugin), `LICENSE` and — when it has one — its page (`index.html` and what it loads). As a folder for a CLAP DAW (the
 * wclap-bridge finds `*.wclap` folders, unpacks no archive); as `<Name>.wclap.tar.gz` for a host on the web — the
 * folder's contents at the archive's top (WebCLAP README: a `.tar.gz` "which expands into the bundle directory", with
 * `module.wasm` at the bundle's top; WebCLAP's own bundles are packed so, and a host read none other, measured 26.11.). The tar here is plain ustar — gzip is the caller's (Node's zlib, a browser's
 * CompressionStream): no dependencies.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

/** The package's files, by their path inside `<Name>.wclap/`. */
export type PackageFiles = Map<string, Uint8Array>;

/** The folder name of a plugin's package: its name, safe as a file name on every system, `.wclap` after it. */
export function packageFolder(name: string): string {
  const safe = name.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-').replace(/^[.\s-]+|[.\s]+$/g, '') || 'plugin';
  return `${safe}.wclap`;
}

/** The package: `module.wasm`, `LICENSE`, and the page's files (`index.html` …) when there are. */
export function pluginPackage(module: Uint8Array, license: string, page: PackageFiles = new Map()): PackageFiles {
  const files: PackageFiles = new Map([
    ['module.wasm', module],
    ['LICENSE', enc.encode(license)],
  ]);
  for (const [path, bytes] of page) {
    if (files.has(path)) throw new Error(`the page has a file the package keeps for itself: ${path}`);
    files.set(path, bytes);
  }
  return files;
}

// ---- tar (ustar) ---------------------------------------------------------------------------------------------------------
const BLOCK = 512;

function header(path: string, size: number, dir: boolean): Uint8Array {
  const h = new Uint8Array(BLOCK);
  const put = (s: string, at: number, len: number) => h.set(enc.encode(s).subarray(0, len), at);
  const octal = (n: number, len: number) => n.toString(8).padStart(len - 1, '0') + '\0';
  let name = path;
  let prefix = '';
  if (enc.encode(name).length > 100) {
    // (a long path: its folders in the 155-byte prefix, the rest in the name)
    const cut = path.lastIndexOf('/', path.length - 1 - (dir ? 1 : 0));
    prefix = path.slice(0, cut);
    name = path.slice(cut + 1);
    if (enc.encode(name).length > 100 || enc.encode(prefix).length > 155) throw new Error(`a path too long for a tar: ${path}`);
  }
  put(name, 0, 100);
  put(dir ? '0000755\0' : '0000644\0', 100, 8);
  put('0000000\0', 108, 8);
  put('0000000\0', 116, 8);
  put(octal(size, 12), 124, 12);
  put(octal(0, 12), 136, 12);
  put('        ', 148, 8);
  h[156] = dir ? 0x35 : 0x30;
  put('ustar\0', 257, 6);
  put('00', 263, 2);
  put(prefix, 345, 155);
  let sum = 0;
  for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}

/** A tar of the bundle's files at its top (each file's folders before it, then the file). */
export function tar(files: PackageFiles): Uint8Array {
  const parts: Uint8Array[] = [];
  const dirs = new Set<string>();
  for (const [path, bytes] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    const segments = path.split('/');
    for (let i = 1; i < segments.length; i++) {
      const dir = `${segments.slice(0, i).join('/')}/`;
      if (!dirs.has(dir)) (dirs.add(dir), parts.push(header(dir, 0, true)));
    }
    parts.push(header(path, bytes.length, false), bytes, new Uint8Array((BLOCK - (bytes.length % BLOCK)) % BLOCK));
  }
  parts.push(new Uint8Array(2 * BLOCK));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.length));
  return out;
}

/** The files of a tar, by their path — a single top folder (`<Name>.wclap/`, as some packers put one) taken off. */
export function untar(bytes: Uint8Array): PackageFiles {
  const raw = new Map<string, Uint8Array>();
  const str = (at: number, len: number) => dec.decode(bytes.subarray(at, at + len)).replace(/\0.*$/s, '');
  for (let at = 0; at + BLOCK <= bytes.length;) {
    if (bytes.subarray(at, at + BLOCK).every((b) => b === 0)) break;
    const prefix = str(at + 345, 155);
    const path = (prefix ? `${prefix}/` : '') + str(at, 100);
    const size = parseInt(str(at + 124, 12).trim() || '0', 8);
    const type = bytes[at + 156];
    at += BLOCK;
    if (type === 0x30 || type === 0) raw.set(path, new Uint8Array(bytes.subarray(at, at + size)));
    at += Math.ceil(size / BLOCK) * BLOCK;
  }
  const tops = new Set([...raw.keys()].map((p) => p.split('/')[0]));
  if (tops.size !== 1 || [...raw.keys()].some((p) => !p.includes('/'))) return raw;
  const [top] = tops;
  return new Map([...raw].map(([p, b]) => [p.slice(top.length + 1), b]));
}
