// S0: variants of a device .dsp, each without one part — node bisect.mjs <in.dsp> writes <in>-<variant>.dsp
import { readFileSync, writeFileSync } from 'node:fs';
const src = process.argv[2];
const base = readFileSync(src, 'utf8');
const one = (s, from, to) => {
  if (s.split(from).length !== 2) throw new Error(`not once: ${from.slice(0, 50)}`);
  return s.replace(from, to);
};
const re = (s, r, to) => {
  const out = s.replace(r, to);
  if (out === s) throw new Error(`no match: ${r}`);
  return out;
};
const variants = {
  nochance: (s) => re(s, /^chance\(idx, prob\) = .*$/m, 'chance(idx, prob) = 1;'),
  noopen: (s) => re(s, /^open\(frac, idx, gate, shift, swing\) = .*$/m, 'open(frac, idx, gate, shift, swing) = 1;'),
  nofrac: (s) => one(s, 'placeOf(rate, len, dir) = idx, ma.frac(sixteenths * rate)', 'placeOf(rate, len, dir) = idx, 0.5'),
  noperpattern: (s) => re(s, /^perPattern\(fields, p\) = .*$/m, 'perPattern(fields, p) = fields :> _ : *(0) : +(1);'),
  fwdonly: (s) => re(s, /^    idx = ba\.selectn\(3, dir, .*$/m, '    idx = fwd;'),
};
for (const [name, f] of Object.entries(variants)) writeFileSync(src.replace(/\.dsp$/, `-${name}.dsp`), f(base));
writeFileSync(src.replace(/\.dsp$/, '-bare.dsp'), Object.values(variants).reduce((s, f) => f(s), base));
console.log('variants written');
