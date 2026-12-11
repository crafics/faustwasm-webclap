// gen2's output with each track's picks and place wired once into a lambda — node patch-wired.mjs <in> <out>
import { readFileSync, writeFileSync } from 'node:fs';
const [src, dst] = process.argv.slice(2);
let n = 0;
const s = readFileSync(src, 'utf8').replace(/^v(\d+) = (.*);$/gm, (m, t, body) => {
  const picks = [...body.matchAll(/pick\((par\(p, \d+, par\(i, \d+, hslider\("[^"]*", [^)]*\)\)\)), idx\d+\)/g)].map((x) => x[1]);
  if (picks.length < 4) return m;
  n++;
  const chance = body.includes('chance(') ? ' * chance(ix)' : '';
  return `v${t} = (${picks.map((f) => `pick(${f}, idx${t})`).join(', ')}, frac${t}, idx${t}) : ${String.fromCharCode(92)}(a, b, g, s, fr, ix).(a * b * open(fr, ix, g, s)${chance});`;
});
if (!n) throw new Error('nothing wired');
writeFileSync(dst, s);
console.log(`${n} tracks wired`);
