// Tristep: does it play what its steps say? node play.mjs <bundle>
import { readFileSync } from 'node:fs';
import { ClapHost } from 'file:///C:/Users/Mani%20Weber/Projects/faustwave/faustwave-ide/packages/webclap-host/dist/index.js';
const host = await ClapHost.loadBundle(readFileSync(process.argv[2]));
const ps = host.params;
const id = (module, name) => {
  const hit = ps.filter((p) => p.module === module && p.name === name);
  if (hit.length !== 1) throw new Error(`${module} | ${name}: ${hit.length} — modules like: ${[...new Set(ps.map((p) => p.module))].slice(0, 12).join(', ')}`);
  return hit[0].id;
};
const pad = (n) => String(n);
const sets = [];
const set = (m, n, v) => sets.push({ time: 0, type: 'param', id: id(m, n), value: v });
// SEQ1: steps 0 and 8, the second a fifth up; SEQ2: step 4; DRUM: track 0 on 0 4 8 12, track 2 on 4 12
set('SEQ1/steps/on', pad(0), 1); set('SEQ1/steps/on', pad(8), 1); set('SEQ1/steps/pitch', pad(8), 7);
set('SEQ2/steps/on', pad(4), 1);
for (const s of [0, 4, 8, 12]) set('T 0', pad(s), 1);
for (const s of [4, 12]) set('T 2', pad(s), 1);
const noteId = ps.find((p) => /note/.test(p.module) && p.name.replace(/[ _]/g, '') === 'T2'); console.log('T2 note param', noteId?.module, noteId?.name); sets.push({ time: 0, type: 'param', id: noteId.id, value: 60 });
host.activate(48000, 128); host.startProcessing();
const got = [];
const blocks = Math.ceil((2 * 48000) / 128);
for (let b = 0; b < blocks; b++) {
  host.setTransport(true, 120, (b * 128 * 2) / 48000);
  host.process(b === 0 ? sets : []);
  for (const n of host.sentNotes()) got.push(`${((b * 128 * 2) / 48000 * 4).toFixed(2)} ${n.type} ch${n.channel + 1} key${n.key}`);
}
console.log(got.join('\n'));
