/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

/**
 * The third-party notices of a Rust build that ships: every crate compiled into it for its target (`cargo tree`), its
 * licence, and its own licence files (an MIT licence asks for its copyright notice to go along). The build dependencies
 * and the macros do not ship. One function for this package's adapter and for a host's own Rust builds (they had a copy
 * each).
 *
 * A crate whose licence is known neither from its manifest nor from a licence file of its own stops the build: what
 * ships must say what it may be shipped under — it went into the notices as "see its files", with no files.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** The notices as Markdown: `title`, `intro` (lines), the table of crates, their licence files. */
export function cargoNotices({ manifest, target, self, title, intro }) {
  // "<name> v<version>|<licence>"; a crate met again is marked " (*)" at the end: the same crate
  const tree = execFileSync('cargo', ['tree', '--manifest-path', manifest, '--target', target, '-e', 'normal', '--prefix', 'none', '-f', '{p}|{l}'], {
    encoding: 'utf8',
  });
  const crates = [...new Set(tree.split('\n').map((l) => l.trim().replace(/ \(\*\)$/, '')).filter(Boolean))]
    .map((l) => {
      const [p, licence] = l.split('|');
      const [name, version] = p.replace(/ \(.*\)$/, '').split(' ');
      return { name, version: version.replace(/^v/, ''), licence: licence || null };
    })
    .filter((c) => c.name !== self)
    .sort((a, b) => a.name.localeCompare(b.name));

  const registry = path.join(process.env.CARGO_HOME ?? path.join(homedir(), '.cargo'), 'registry', 'src');
  const sourceOf = (c) => (existsSync(registry) ? readdirSync(registry) : []).map((index) => path.join(registry, index, `${c.name}-${c.version}`)).find((dir) => existsSync(dir)) ?? null;
  const filesOf = (c) => {
    const dir = sourceOf(c);
    return dir ? readdirSync(dir).filter((f) => /^(LICEN[CS]E|COPYING|NOTICE)/i.test(f)).map((f) => path.join(dir, f)) : [];
  };
  const files = new Map(crates.map((c) => [c, filesOf(c)]));
  const unknown = crates.filter((c) => !c.licence && !files.get(c).length);
  if (unknown.length) throw new Error(`no licence known for ${unknown.map((c) => `${c.name} ${c.version}`).join(', ')} — neither in its manifest nor in a file of its own; it cannot ship unsaid`);

  const lines = [
    `# ${title}`,
    '',
    ...intro,
    '',
    '| Crate | Version | Licence |',
    '|---|---|---|',
    ...crates.map((c) => `| ${c.name} | ${c.version} | ${c.licence ?? 'see its files'} |`),
    '',
  ];
  for (const c of crates) {
    if (!files.get(c).length) continue;
    lines.push(`## ${c.name} ${c.version}`, '');
    for (const f of files.get(c)) lines.push('```', readFileSync(f, 'utf8').trim(), '```', '');
  }
  return { text: lines.join('\n'), count: crates.length };
}
