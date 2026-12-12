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

/** A licence's text by its name as the libraries write it (with or without SPDX's `LicenseRef-`). */
const TEXTS: Record<string, string> = { 'STK-4.3': STK, MIT };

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
  const named = [...new Set(used.map((u) => (u.licence ?? '').replace(/^LicenseRef-/, '')))].filter((l) => TEXTS[l]);
  return [
    '# Faust libraries — third-party notices',
    '',
    "The plugin's code is compiled by Faust from its patch and from these parts of Faust's libraries — each library or",
    'function with its author, copyright and licence, as the libraries declare them.',
    '',
    '| Library / function | Author | Copyright | Licence |',
    '|---|---|---|---|',
    ...used.map((u) => `| ${cell(u.what)} | ${cell(u.author)} | ${cell(u.copyright)} | ${cell(u.licence)} |`),
    ...named.flatMap((l) => ['', `## ${l}`, '', '```', TEXTS[l], '```']),
    '',
  ].join('\n');
}
