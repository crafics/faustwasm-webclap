// Tristep → Lino Drum as on the plugin page: the House preset played for 10 s, each plugin's time per block of 128
// frames at 48 kHz, against the block's 2.667 ms.
import { readFileSync } from 'node:fs';
import { ClapHost } from 'file:///C:/Users/Mani%20Weber/Projects/faustwave/faustwave-ide/packages/webclap-host/dist/index.js';
const [tristepPath, linoPath] = process.argv.slice(2);
const SR = 48000, N = 128, BPM = 122, BLOCKS = Math.round((10 * SR) / N);
const seq = await ClapHost.loadBundle(readFileSync(tristepPath));
const lino = await ClapHost.loadBundle(readFileSync(linoPath));
for (const h of [seq, lino]) { h.activate(SR, N); h.startProcessing(); }
const house = seq.presets().presets.find((p) => p.name === 'House');
seq.loadPreset(house);
let tSeq = 0, tLino = 0, notes = 0, peak = 0;
const worst = [];
for (let b = 0; b < BLOCKS; b++) {
  seq.setTransport(true, BPM, (b * N * BPM) / 60 / SR);
  let t = performance.now(); seq.process(); const sent = seq.sentNotes(); const a = performance.now() - t;
  t = performance.now(); const out = lino.process(sent); const c = performance.now() - t;
  tSeq += a; tLino += c; worst.push(a + c);
  notes += sent.filter((n) => n.type === 'on').length;
  for (const ch of out) for (const v of ch) peak = Math.max(peak, Math.abs(v));
}
worst.sort((x, y) => y - x);
const ms = (x) => (x / BLOCKS).toFixed(3);
const pct = (x) => ((x / BLOCKS / ((N / SR) * 1000)) * 100).toFixed(1);
console.log(`notes ${notes}, peak ${peak.toFixed(2)}`);
console.log(`Tristep ${ms(tSeq)} ms (${pct(tSeq)} %), Lino Drum ${ms(tLino)} ms (${pct(tLino)} %), together ${pct(tSeq + tLino)} % of real time`);
console.log(`slowest blocks: ${worst.slice(0, 5).map((x) => x.toFixed(2)).join(', ')} ms (budget 2.667)`);
