// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

/**
 * What of Faust's libraries a plugin carries, and under which licences: libfaust writes, into a module's meta, the
 * author, copyright and licence of each library and function the patch used (`filters.lib/lowpass:license`, a whole
 * library's `maths.lib/license`). Those that say a licence or a copyright are listed for its notices, each licence's text
 * once where the libraries hold it (STK-4.3, MIT). A function under LGPL with the Faust exception asks nothing of the
 * compiled code — it is listed too: what the plugin is made of is said whole.
 */

import type { FaustJson } from './plugin.js';
import { APACHE_2_0, BSD_3_CLAUSE, ISC } from './licenceTexts.js';

/** The STK 4.3 licence, as Faust's libraries write it (filters.lib, "# Licenses"). */
const STK = `Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

Any person wishing to distribute modifications to the Software is asked to send
the modifications to the original developer so that they can be incorporated
into the canonical version.  For software copyrighted by Julius O. Smith III,
email your modifications to <jos@ccrma.stanford.edu>.  This is, however, not a
binding provision of this license.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.  IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/** The MIT licence's terms, its copyright line the function's own (above, in the table). */
const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/**
 * Each licence Faust's libraries declare (faustwasm 0.21.1: every one in its libfaust-wasm.data), by the very string
 * they write: its text, where it asks for its text beside the code; `free`, where it asks nothing of the compiled code
 * (LGPL with the Faust exception: "the resulting compiled code has no obligation to be LGPL or GPL"); `copyleft`, where
 * it asks the plugin to be under it too. A string not here is no guess: it is checked by whoever ships (`toCheck`).
 */
const LICENCES: Record<string, { text?: string; free?: true; copyleft?: true }> = {
  'LicenseRef-STK-4.3': { text: STK },
  'STK-4.3': { text: STK },
  MIT: { text: MIT },
  ISC: { text: ISC },
  'BSD-3-Clause': { text: BSD_3_CLAUSE },
  'Apache License, Version 2.0': { text: APACHE_2_0 },
  'LicenseRef-LGPL-2.1-or-later-with-Faust-exception': { free: true },
  'LGPL with exception': { free: true },
  'GPL-3.0-only': { copyleft: true },
  'GPL-2.0-or-later': { copyleft: true },
  'AGPL-3.0-only': { copyleft: true },
  'LGPL-2.1-only': { copyleft: true },
  'LGPL-3.0-only': { copyleft: true },
  'LGPL-2.1-or-later': { copyleft: true },
};

/** A licence that asks more of the plugin than its notice — copyleft — or that is not known here: to be checked. */
export const toCheck = (licence: string): boolean => LICENCES[licence]?.copyleft === true || !(licence in LICENCES);

interface Used {
  /** `filters.lib/lowpass`, or a whole library's `maths.lib`. */
  what: string;
  author?: string;
  copyright?: string;
  licence?: string;
}

/** What the modules' meta say of the libraries used: each library or function that says a licence or a copyright. */
export function librariesUsed(...modules: FaustJson[]): Used[] {
  const by = new Map<string, Used>();
  for (const json of modules)
    for (const m of json.meta ?? [])
      for (const [key, value] of Object.entries(m)) {
        // (`x.lib/fn:license`, a function's; `x.lib/license`, a library's — the libraries spell it licence too)
        const k = /^([\w-]+\.lib)\/(?:([\w-]+):)?(author|copyright|license|licence)$/.exec(key);
        if (!k) continue;
        const what = k[2] ? `${k[1]}/${k[2]}` : k[1];
        const u = by.get(what) ?? { what };
        const field = k[3] === 'license' ? 'licence' : k[3];
        u[field as 'author' | 'copyright' | 'licence'] = value;
        by.set(what, u);
      }
  return [...by.values()].filter((u) => u.licence !== undefined || u.copyright !== undefined).sort((a, b) => a.what.localeCompare(b.what));
}

/** The notices of the libraries the modules used, as Markdown ('' when they used none that says a licence). */
export function libraryNotices(...modules: FaustJson[]): string {
  const used = librariesUsed(...modules);
  if (!used.length) return '';
  const cell = (s: string | undefined) => (s ?? '—').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  const licences = [...new Set(used.flatMap((u) => (u.licence === undefined ? [] : [u.licence])))];
  const texts = [...new Set(licences.flatMap((l) => (LICENCES[l]?.text ? [LICENCES[l].text] : [])))];
  const nameOf = (text: string) => licences.find((l) => LICENCES[l]?.text === text)?.replace(/^LicenseRef-/, '');
  // (a licence that asks for more, or of no text here: said — never passed over)
  const without = licences.filter((l) => !LICENCES[l]?.text && !LICENCES[l]?.free);
  const check = used.filter((u) => u.licence !== undefined && toCheck(u.licence));
  return [
    '# Faust libraries — third-party notices',
    '',
    "The plugin's code is compiled by Faust from its patch and from these parts of Faust's libraries — each library or",
    'function with its author, copyright and licence, as the libraries declare them.',
    '',
    ...(check.length
      ? [
          '**To check:** these parts are under a licence that asks the plugin to be under it too, or one not known here — ' + check.map((u) => `${u.what} (${u.licence})`).join(', ') + '.',
          '',
        ]
      : []),
    '| Library / function | Author | Copyright | Licence |',
    '|---|---|---|---|',
    ...used.map((u) => `| ${cell(u.what)} | ${cell(u.author)} | ${cell(u.copyright)} | ${cell(u.licence)} |`),
    ...texts.flatMap((t) => ['', `## ${nameOf(t)}`, '', '```', t, '```']),
    ...(without.length ? ['', `Their texts are not here: ${without.join(', ')} — see the library that declares it.`] : []),
    '',
  ].join('\n');
}
