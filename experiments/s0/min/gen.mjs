// minimal: F fields of P×N sliders, chosen by one index; mode: one (selectn over P*N) | two (step in each pattern, then the pattern)
const [P, N, F, mode] = [...process.argv.slice(2, 5).map(Number), process.argv[5]];
let s = `import("stdfaust.lib");\nsongpos = hslider("pos[midi:songpos]", 0, 0, 1e7, 1);\npat = hslider("pattern", 0, 0, ${P - 1}, 1);\nidx = int(songpos) % ${N};\n`;
const one = (f) => `(par(p, ${P}, par(i, ${N}, hslider("f${f}/p%2p/s%2i", 0, 0, 127, 1))) : ba.selectn(${P * N}, pat * ${N} + idx))`;
const two = (f) => `(par(p, ${P}, par(i, ${N}, hslider("f${f}/p%2p/s%2i", 0, 0, 127, 1))) : par(q, ${P}, ba.selectn(${N}, idx)) : ba.selectn(${P}, pat))`;
s += `process = ${Array.from({ length: F }, (_, f) => (mode === 'two' ? two(f) : one(f))).join(' + ')} : hbargraph("out", 0, 1e5);\n`;
process.stdout.write(s);
