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

/** A licence's text by its name as the libraries write it (SPDX's `LicenseRef-` taken off): each that asks for its text
 *  beside the code. */
const TEXTS: Record<string, string> = { 'STK-4.3': STK, MIT, ISC, 'BSD-3-Clause': BSD_3_CLAUSE, 'Apache-2.0': APACHE_2_0, 'Apache License, Version 2.0': APACHE_2_0 };

/** A licence that asks nothing of the compiled code: LGPL with the Faust exception (its text: "the resulting compiled
 *  code has no obligation to be LGPL or GPL"). */
const FREE = /^(LGPL-2\.1-or-later-with-Faust-exception|LGPL with exception)$/;

/** A licence that asks the plugin to be under it too: GPL, AGPL, LGPL without the exception. */
export const isCopyleft = (licence: string): boolean => /\b(A?GPL|LGPL)\b/.test(licence) && !FREE.test(licence.replace(/^LicenseRef-/, ''));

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
  const licences = [...new Set(used.map((u) => (u.licence ?? '').replace(/^LicenseRef-/, '')))].filter(Boolean);
  const named = licences.filter((l) => TEXTS[l]);
  // (a licence neither free of duties, nor with its text here, nor copyleft: said, not passed over)
  const unknown = licences.filter((l) => !TEXTS[l] && !FREE.test(l) && !isCopyleft(l));
  const copyleft = used.filter((u) => u.licence !== undefined && isCopyleft(u.licence));
  return [
    '# Faust libraries — third-party notices',
    '',
    "The plugin's code is compiled by Faust from its patch and from these parts of Faust's libraries — each library or",
    'function with its author, copyright and licence, as the libraries declare them.',
    '',
    ...(copyleft.length
      ? [
          '**Copyleft:** these parts ask the plugin to be under their licence too — ' + copyleft.map((u) => `${u.what} (${u.licence})`).join(', ') + '.',
          '',
        ]
      : []),
    '| Library / function | Author | Copyright | Licence |',
    '|---|---|---|---|',
    ...used.map((u) => `| ${cell(u.what)} | ${cell(u.author)} | ${cell(u.copyright)} | ${cell(u.licence)} |`),
    ...named.flatMap((l) => ['', `## ${l}`, '', '```', TEXTS[l], '```']),
    ...(unknown.length ? ['', `Their texts are not here: ${unknown.join(', ')} — see the library that declares it.`] : []),
    '',
  ].join('\n');
}
