// S0 (docs/PLUGIN-STEP-SEQUENCER-FAKTEN-ZIEL.md): the full device as Faust controls, only to measure what it costs.
// Two melodic sequencers (channels 1, 2) and a drum sequencer of 16 tracks (channel 10), each 16 patterns of up to
// 64 steps, every step its four values (the manual, S. 26-27, 41); per pattern its length, rate, direction, swing,
// randomness, probability; the drum tracks each their own length (polyrhythm). The pattern playing is the one control
// a host would automate; every step value is hidden. On the host's transport, as Orbit.
//
//   node device.mjs [patterns=16] [steps=64] [tracks=16] > device.dsp
const [P = 16, N = 64, T = 16] = process.argv.slice(2).map(Number);
const L = [];
const w = (s) => L.push(s);
w(`declare name "S0 Device ${P}x${N}x${T}";`);
w('declare version "0.0.1";');
w('declare description "S0: the full device as Faust controls, to measure its cost.";');
w('import("stdfaust.lib");');
w(`PATTERNS = ${P}; STEPS = ${N};`);
w('play = checkbox("h:sync/play[midi:start][midi:stop][hidden:1]");');
w('clock = checkbox("h:sync/clock[midi:clock][hidden:1]");');
w('songpos = hslider("h:sync/pos[midi:songpos][hidden:1]", 0, 0, 1e7, 1);');
// between two clock ticks the place moves on (Orbit's way): a tick is 1/6 of a sixteenth
w('tick = (clock != clock\') * play;');
w('since = (*(1 - tick) : +(1)) ~ _;');
w('interval = since\' : ba.sAndH(tick);');
w('between = ba.if(interval > 0, min((since - 1) / max(1, interval), 0.999), 0);');
w('sixteenths = songpos + between / 6;');
// one value of each pattern's step: all patterns × steps of one field, the one playing chosen
w('pick(fields, p, i) = fields : ba.selectn(PATTERNS * STEPS, p * STEPS + i);');
w('perPattern(fields, p) = fields : ba.selectn(PATTERNS, p);');
// where a pattern of `len` steps is at `rate` (steps per sixteenth), going `dir` (0 forward, 1 back, 2 back and forth)
// the step from the song position alone (a control: read once a block) — every rate's steps begin on a clock tick
// (1/4 … 1/32T: 24, 16, 12, 8, 6, 4, 3, 2 ticks), so it is exact; only where in the step (the gate, the shift, the
// swing) moves on between the ticks, sample by sample
w('placeOf(rate, len, dir) = idx, ma.frac(sixteenths * rate)');
w('  with {');
w('    at = songpos * rate + 0.001;');
w('    n = int(floor(at));');
w('    l = max(1, len);');
w('    fwd = n % l;');
w('    pp = n % max(1, 2 * l - 2);');
w('    idx = ba.selectn(3, dir, fwd, l - 1 - fwd, ba.if(pp < l, pp, 2 * l - 2 - pp));');
w('  };');
w('RATES = (0.25, 0.5, 1, 2, 0.375, 0.75, 1.5, 3);');
w('rateOf(r) = RATES : ba.selectn(8, r);');
// a sequencer's settings, one set per pattern
const settings = (g) => [
  `len${g} = perPattern(par(p, PATTERNS, hslider("h:${g}/h:patterns/v:p%2p/length[hidden:1]", 16, 1, STEPS, 1)), pat${g});`,
  `rate${g} = rateOf(perPattern(par(p, PATTERNS, hslider("h:${g}/h:patterns/v:p%2p/rate[hidden:1]", 2, 0, 7, 1)), pat${g}));`,
  `dir${g} = perPattern(par(p, PATTERNS, hslider("h:${g}/h:patterns/v:p%2p/direction[hidden:1]", 0, 0, 2, 1)), pat${g});`,
  `swing${g} = perPattern(par(p, PATTERNS, hslider("h:${g}/h:patterns/v:p%2p/swing[hidden:1]", 50, 50, 75, 1)), pat${g});`,
  `random${g} = perPattern(par(p, PATTERNS, hslider("h:${g}/h:patterns/v:p%2p/random[hidden:1]", 0, 0, 100, 1)), pat${g});`,
  `prob${g} = perPattern(par(p, PATTERNS, hslider("h:${g}/h:patterns/v:p%2p/probability[hidden:1]", 0, 0, 100, 1)), pat${g});`,
];
// a field of a track: every pattern's every step
const field = (path, name, init, lo, hi) =>
  `par(p, PATTERNS, par(i, STEPS, hslider("${path}/v:p%2p/h:s%2i/${name}[hidden:1]", ${init}, ${lo}, ${hi}, 1)))`;
// a step's gate: open from its shift for gate % of the step (100: tied over, 101: slid), swung on the odd steps
const gateOpen = 'open(frac, idx, gate, shift, swing) = ba.if(gate >= 100, 1, (f >= 0) & (f < gate / 100)) with { f = frac - shift / 100 - (idx % 2) * (swing - 50) / 50; };';
w(gateOpen);
// the step's chance: drawn once a step (probability: how often a step is left out; randomness: how far its velocity moves)
w('chance(idx, prob) = (no.noise : ba.sAndH(idx != idx\') : *(0.5) : +(0.5)) * 100 >= prob;');

// ---- the melodic sequencers
for (const [g, ch] of [['SEQ1', 1], ['SEQ2', 2]]) {
  w(`pat${g} = hslider("h:${g}/pattern", 0, 0, PATTERNS - 1, 1);`);
  settings(g).forEach(w);
  w(`place${g} = placeOf(rate${g}, len${g}, dir${g});`);
  w(`idx${g} = place${g} : _, !;`);
  w(`frac${g} = place${g} : !, _;`);
  w(`on${g} = pick(${field(`h:${g}/h:steps`, 'on', 0, 0, 1)}, pat${g}, idx${g});`);
  w(`pitch${g} = pick(${field(`h:${g}/h:steps`, 'pitch', 0, -36, 36)}, pat${g}, idx${g});`);
  w(`vel${g} = pick(${field(`h:${g}/h:steps`, 'velocity', 100, 1, 127)}, pat${g}, idx${g});`);
  w(`gate${g} = pick(${field(`h:${g}/h:steps`, 'gate', 50, 1, 101)}, pat${g}, idx${g});`);
  w(`sounds${g} = (1 - random${g} / 200 * (no.noise : ba.sAndH(idx${g} != idx${g}')) : abs) * on${g} * open(frac${g}, idx${g}, gate${g}, 0, swing${g}) * chance(idx${g}, prob${g}) * play;`);
  w(`key${g} = 60 + pitch${g};`);
  w(`note${g}(m) = sounds${g} * (key${g} == m) * vel${g} : hbargraph("h:notes/${g}/n%m[midi:keyon %m ${ch}][hidden:1]", 0, 127);`);
  w(`notes${g} = par(m, 128, note${g}(m)) :> _;`);
}

// ---- the drum sequencer: 16 tracks, one pattern playing for all, each track its own length
w('patDRUM = hslider("h:DRUM/pattern", 0, 0, PATTERNS - 1, 1);');
settings('DRUM').forEach(w);
for (let t = 0; t < T; t++) {
  const path = `h:DRUM/h:t${String(t).padStart(2, '0')}`;
  w(`lenT${t} = perPattern(par(p, PATTERNS, hslider("${path}/v:lengths/p%2p[hidden:1]", 16, 1, STEPS, 1)), patDRUM);`);
  w(`placeT${t} = placeOf(rateDRUM, lenT${t}, dirDRUM);`);
  w(`idxT${t} = placeT${t} : _, !;`);
  w(`fracT${t} = placeT${t} : !, _;`);
  w(`onT${t} = pick(${field(path, 'on', 0, 0, 1)}, patDRUM, idxT${t});`);
  w(`velT${t} = pick(${field(path, 'velocity', 100, 1, 127)}, patDRUM, idxT${t});`);
  w(`gateT${t} = pick(${field(path, 'gate', 50, 1, 100)}, patDRUM, idxT${t});`);
  w(`shiftT${t} = pick(${field(path, 'shift', 0, -50, 50)}, patDRUM, idxT${t});`);
  w(`noteT${t} = onT${t} * open(fracT${t}, idxT${t}, gateT${t}, shiftT${t}, swingDRUM) * chance(idxT${t}, probDRUM) * play * velT${t} * (1 - randomDRUM / 200) : hbargraph("h:notes/DRUM/t${t}[midi:keyon ${36 + t} 10][hidden:1]", 0, 127);`);
}
let drums = '0';
for (let t = 0; t < T; t++) drums = `attach(${drums}, noteT${t})`;
w(`process = attach(attach(${drums}, notesSEQ1), notesSEQ2);`);
process.stdout.write(L.join('\n') + '\n');
