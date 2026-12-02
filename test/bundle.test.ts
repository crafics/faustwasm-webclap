/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// A plugin's package: the files it holds, the folder it is called, the tar.gz as
// the system's own tar reads it.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { untar } from '@faustwave/webclap-host';
import { packageFolder, pluginPackage, tar } from '../src/bundle.js';

const module = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);

describe('a plugin package', () => {
  it('holds module.wasm, LICENSE and its page — the page cannot take their names', () => {
    const files = pluginPackage(module, '# Keys — licence', new Map([['index.html', new Uint8Array([60])]]));
    expect([...files.keys()]).toEqual(['module.wasm', 'LICENSE', 'index.html']);
    expect(() => pluginPackage(module, '', new Map([['LICENSE', new Uint8Array()]]))).toThrow(/keeps for itself: LICENSE/);
  });

  it('is a folder named after the plugin, safe on every system', () => {
    expect(packageFolder('Warm Keys')).toBe('Warm Keys.wclap');
    expect(packageFolder('a/b:c*?')).toBe('a-b-c-.wclap');
    expect(packageFolder('...')).toBe('plugin.wclap');
  });

  it('round-trips through its own tar — the files at its top; long paths through the prefix', () => {
    const long = `gui/${'assets/'.repeat(14)}stage-worker.js`;
    const files = pluginPackage(module, 'L', new Map([[long, new Uint8Array(1000).fill(7)]]));
    const back = untar(gunzipSync(gzipSync(tar(files))));
    expect([...back.keys()].sort()).toEqual([...files.keys()].sort());
    for (const [p, b] of files) expect(back.get(p)).toEqual(b);
  });

  it("the system's tar expands it into the bundle directory: module.wasm at its top (WebCLAP README)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'faustwasm-webclap-'));
    try {
      const file = path.join(dir, 'Keys.wclap.tar.gz');
      writeFileSync(file, gzipSync(tar(pluginPackage(module, 'LICENCE TEXT'))));
      mkdirSync(path.join(dir, 'Keys.wclap'));
      execFileSync('tar', ['-xzf', '../Keys.wclap.tar.gz'], { cwd: path.join(dir, 'Keys.wclap') });
      expect(readdirSync(path.join(dir, 'Keys.wclap')).sort()).toEqual(['LICENSE', 'module.wasm']);
      expect(readFileSync(path.join(dir, 'Keys.wclap', 'LICENSE'), 'utf8')).toBe('LICENCE TEXT');
      expect(new Uint8Array(readFileSync(path.join(dir, 'Keys.wclap', 'module.wasm')))).toEqual(module);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
