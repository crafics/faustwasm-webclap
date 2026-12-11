// T tracks × F fields of P×N sliders, two-stage; each track its own index (its own length) — or all one (shared=1)
const [P, N, T, F, shared] = process.argv.slice(2).map(Number);
let s = `import("stdfaust.lib");\nsongpos = hslider("pos[midi:songpos]", 0, 0, 1e7, 1);\npat = hslider("pattern", 0, 0, ${P - 1}, 1);\n`;
const outs = [];
for (let t = 0; t < T; t++) {
  s += shared ? `idx${t} = int(songpos) % ${N};\n` : `len${t} = hslider("len${t}", ${N}, 1, ${N}, 1);\nidx${t} = int(songpos) % max(1, len${t});\n`;
  const fld = (f) => `(par(p, ${P}, par(i, ${N}, hslider("t${t}/f${f}/p%2p/s%2i", 0, 0, 127, 1))) : par(q, ${P}, ba.selectn(${N}, idx${t})) : ba.selectn(${P}, pat))`;
  outs.push(`(${Array.from({ length: F }, (_, f) => fld(f)).join(' * ')}) : hbargraph("o${t}", 0, 1e9)`);
}
let p = '0';
for (const o of outs) p = `attach(${p}, ${o})`;
s += `process = ${p};\n`;
process.stdout.write(s);
