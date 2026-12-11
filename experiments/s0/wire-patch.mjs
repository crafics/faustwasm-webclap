// S0: device.mjs rewritten so that every big expression is wired once, not passed (copied) as an argument: a track's
// place (its step, where in the step) goes in as two wires; its four picks are made of those wires and go on as wires
import { readFileSync, writeFileSync } from 'node:fs';
const f = new URL('./device.mjs', import.meta.url);
let s = readFileSync(f, 'utf8');
const B = String.fromCharCode(92);
const swap = (re, to) => {
  const before = s;
  s = s.replace(re, to);
  if (s === before) throw new Error('no match: ' + re);
};
// the melodic sequencers: lines from on${g} to notes${g}
swap(/  w\(`on\$\{g\} = pick[\s\S]*?  w\(`notes\$\{g\} = par\(m, 128, note\$\{g\}\(m\)\) :> _;`\);\n/,
  "  w(`track${g} = place${g} : " + B + B + "(ix, fr).((pick(${field(`h:${g}/h:steps`, 'on', 0, 0, 1)}, pat${g}, ix), pick(${field(`h:${g}/h:steps`, 'pitch', 0, -36, 36)}, pat${g}, ix), pick(${field(`h:${g}/h:steps`, 'velocity', 100, 1, 127)}, pat${g}, ix), pick(${field(`h:${g}/h:steps`, 'gate', 50, 1, 101)}, pat${g}, ix)) : " + B + B + "(o, pi, v, ga).(60 + pi, o * open(fr, ix, ga, 0, swing${g}) * chance(ix, prob${g}) * play * v * (1 - random${g} / 200)));`);\n" +
  "  w(`note${g}(m) = (_ == m), _ : * : hbargraph(\"h:notes/${g}/n%m[midi:keyon %m ${ch}][hidden:1]\", 0, 127);`);\n" +
  "  w(`notes${g} = track${g} <: par(m, 128, note${g}(m)) :> _;`);\n");
// the drum tracks: lines from onT${t} to noteT${t}
swap(/  w\(`onT\$\{t\} = pick[\s\S]*?  w\(`noteT\$\{t\} = [^\n]*\n/,
  "  w(`noteT${t} = placeT${t} : " + B + B + "(ix, fr).((pick(${field(path, 'on', 0, 0, 1)}, patDRUM, ix), pick(${field(path, 'velocity', 100, 1, 127)}, patDRUM, ix), pick(${field(path, 'gate', 50, 1, 100)}, patDRUM, ix), pick(${field(path, 'shift', 0, -50, 50)}, patDRUM, ix)) : " + B + B + "(o, v, ga, sh).(o * open(fr, ix, ga, sh, swingDRUM) * chance(ix, probDRUM) * play * v * (1 - randomDRUM / 200))) : hbargraph(\"h:notes/DRUM/t${t}[midi:keyon ${36 + t} 10][hidden:1]\", 0, 127);`);\n");
// the places are wires now: idx/frac lines no longer needed
s = s.replace(/  w\(`idx\$\{g\} = [^\n]*\n  w\(`frac\$\{g\} = [^\n]*\n/, '').replace(/  w\(`idxT\$\{t\} = [^\n]*\n  w\(`fracT\$\{t\} = [^\n]*\n/, '');
writeFileSync(f, s);
console.log('wired');
