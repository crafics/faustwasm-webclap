/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// What of Faust's libraries a plugin carries — read from what libfaust itself writes into a module's meta.

import { describe, expect, it } from 'vitest';
import { librariesUsed, libraryNotices, toCheck } from '../src/libraries.js';
import type { FaustJson } from '../src/plugin.js';
import { faustTools, freshCompiler } from './faust.js';

/** `source` compiled by libfaust: its JSON, meta and all. */
async function jsonOf(source: string): Promise<FaustJson> {
  const { compiler } = await faustTools();
  const factory = await compiler.createMonoDSPFactory('t', source, '-ftz 2');
  return JSON.parse(factory.json) as FaustJson;
}

describe("the notices of Faust's libraries", () => {
  it('a patch of filters and oscillators: each function used with its author, copyright and licence, the STK text once', async () => {
    const json = await jsonOf('import("stdfaust.lib"); process = no.noise : fi.lowpass(2, 1000) : *(os.osc(3));');
    const used = librariesUsed(json);
    expect(used.find((u) => u.what === 'filters.lib/lowpass')).toEqual({
      what: 'filters.lib/lowpass',
      author: 'Julius O. Smith III',
      copyright: 'Copyright (C) 2003-2019 by Julius O. Smith III <jos@ccrma.stanford.edu>',
      licence: 'LicenseRef-STK-4.3',
    });
    // (a whole library's licence too)
    expect(used.find((u) => u.what === 'maths.lib')?.licence).toBe('LicenseRef-LGPL-2.1-or-later-with-Faust-exception');
    const text = libraryNotices(json);
    expect(text).toContain('| filters.lib/lowpass | Julius O. Smith III |');
    expect(text.match(/^## STK-4\.3$/gm)).toHaveLength(1);
    expect(text).toContain('The above copyright notice and this permission notice shall be included');
  }, 120_000);

  it('a function the libraries spell its licence "licence" of: listed as any other (basics.lib parallelMax, GPL-3.0-only)', async () => {
    const json = await jsonOf('import("stdfaust.lib"); process = ba.parallelMax(3);');
    expect(librariesUsed(json).find((u) => u.what === 'basics.lib/parallelMax')?.licence).toBe('GPL-3.0-only');
    // (said to be checked, above the table — not one more row; and that its text is not here)
    const text = libraryNotices(json);
    expect(text).toMatch(/^\*\*To check:\*\* .*basics\.lib\/parallelMax \(GPL-3\.0-only\)/m);
    expect(text).toMatch(/^Their texts are not here: GPL-3\.0-only/m);
  }, 120_000);

  it("each licence Faust's libraries declare, by its very string: to check or not; one not known, to check", () => {
    // (every one the libraries of faustwasm 0.25.1 declare, counted in its libfaust-wasm.data)
    const copyleft = ['GPL-3.0-only', 'GPL-2.0-or-later', 'AGPL-3.0-only', 'LGPL-2.1-only', 'LGPL-3.0-only', 'LGPL-2.1-or-later'];
    const not = ['LicenseRef-STK-4.3', 'STK-4.3', 'MIT', 'LicenseRef-LGPL-2.1-or-later-with-Faust-exception', 'LGPL with exception', 'Apache License, Version 2.0', 'ISC', 'BSD-3-Clause'];
    expect(copyleft.filter((l) => !toCheck(l))).toEqual([]);
    expect(not.filter(toCheck)).toEqual([]);
    expect(['GPLv3', 'LGPL with Faust exception', 'Something-1.0'].filter((l) => !toCheck(l))).toEqual([]);
  });

  it('a patch of no library: no notices', async () => {
    expect(libraryNotices(await jsonOf('process = _ * 0.5;'))).toBe('');
  }, 120_000);
});
