// one track of the device, built up: stage 1 the index from placeOf, 2 + the gate open between ticks, 3 + chance (noise)
const [P, N, T, stage] = process.argv.slice(2).map(Number);
let s = `import("stdfaust.lib");
play = checkbox("play[midi:start][midi:stop]");
clock = checkbox("clock[midi:clock]");
songpos = hslider("pos[midi:songpos]", 0, 0, 1e7, 1);
tick = (clock != clock') * play;
since = (*(1 - tick) : +(1)) ~ _;
interval = since' : ba.sAndH(tick);
between = ba.if(interval > 0, min((since - 1) / max(1, interval), 0.999), 0);
sixteenths = songpos + between / 6;
pat = hslider("pattern", 0, 0, ${P - 1}, 1);
dir = hslider("dir", 0, 0, 2, 1);
placeOf(rate, len, dir) = idx, ma.frac(sixteenths * rate)
  with { at = songpos * rate + 0.001; n = int(floor(at)); l = max(1, len); fwd = n % l; pp = n % max(1, 2 * l - 2);
         idx = ba.selectn(3, dir, fwd, l - 1 - fwd, ba.if(pp < l, pp, 2 * l - 2 - pp)); };
open(frac, idx, gate, shift) = ba.if(gate >= 100, 1, (f >= 0) & (f < gate / 100)) with { f = frac - shift / 100 - (idx % 2) * 0.1; };
chance(idx) = (no.noise : ba.sAndH(idx != idx') : *(0.5) : +(0.5)) * 100 >= 30;
pick(fields, i) = fields : ba.selectn(${P * N}, pat * ${N} + i);
field(t, f) = par(p, ${P}, par(i, ${N}, hslider("t${'${t}'}/f${'${f}'}/p%2p/s%2i", 0, 0, 127, 1)));
`;
let outs = [];
for (let t = 0; t < T; t++) {
  const fld = (f) => `par(p, ${P}, par(i, ${N}, hslider("t${t}/f${f}/p%2p/s%2i", 0, 0, 127, 1)))`;
  s += `len${t} = hslider("t${t}/len", 16, 1, ${N}, 1);\nplace${t} = placeOf(1, len${t}, dir);\nidx${t} = place${t} : _, !;\nfrac${t} = place${t} : !, _;\n`;
  s += `v${t} = pick(${fld(0)}, idx${t}) * pick(${fld(1)}, idx${t})`;
  if (stage >= 2) s += ` * open(frac${t}, idx${t}, pick(${fld(2)}, idx${t}), pick(${fld(3)}, idx${t}))`;
  if (stage >= 3) s += ` * chance(idx${t})`;
  s += `;\n`;
  outs.push(`v${t} : hbargraph("o${t}", 0, 1e5)`);
}
let p = '0';
for (const o of outs) p = `attach(${p}, ${o})`;
s += `process = ${p};\n`;
process.stdout.write(s.replace(/field\(t, f\).*\n/, ''));
