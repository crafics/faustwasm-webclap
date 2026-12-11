// S0: does the built device play what its steps say? node play.mjs <bundle> — prints the params' naming, then plays
import { readFileSync } from 'node:fs';
import { ClapHost } from 'file:///C:/Users/Mani%20Weber/Projects/faustwave/faustwave-ide/packages/webclap-host/dist/index.js';
const host = await ClapHost.loadBundle(readFileSync(process.argv[2]));
const ps = host.params;
const id = (module, name) => {
  const hit = ps.filter((p) => p.module === module && p.name === name);
  if (hit.length !== 1) throw new Error(`${module}/${name}: ${hit.length}`);
  return hit[0].id;
};
const sets = [];
const set = (module, name, value) => sets.push({ time: 0, type: 'param', id: id(module, name), value });
// what the steps say: pattern 0 kick on 0 4 8 12, track 1 on 2 6; pattern 15, track 15, step 3; SEQ1 step 0 up a fifth
const run = (pattern, label) => {
  host.reset();
  const evs = [...sets.splice(0), { time: 0, type: 'param', id: id('DRUM', 'pattern'), value: pattern }];
  const got = [];
  const bpm = 120, blocks = Math.ceil((2 * 48000) / 128); // one bar at 120
  for (let b = 0; b < blocks; b++) {
    host.setTransport(true, bpm, (b * 128 * bpm) / 60 / 48000);
    host.process(b === 0 ? evs : []);
    for (const n of host.sentNotes()) if (n.type === 'on') got.push(`${((b * 128 * bpm) / 60 / 48000 * 4).toFixed(2)}:${n.channel}/${n.key}`);
  }
  console.log(label, got.join(' '));
};
host.activate(48000, 128); host.startProcessing();
for (const s of [0, 4, 8, 12]) set(`DRUM/t00/p 0/s${String(s).padStart(2)}`, 'on', 1);
for (const s of [2, 6]) set(`DRUM/t01/p 0/s${String(s).padStart(2)}`, 'on', 1);
set('DRUM/t15/p15/s 3', 'on', 1);
set('SEQ1/steps/p 0/s 0', 'on', 1); set('SEQ1/steps/p 0/s 0', 'pitch', 7);
run(0, 'pattern 0  (sixteenth:channel/key)');
run(15, 'pattern 15 (sixteenth:channel/key)');
