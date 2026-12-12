// Tristep's cost: params, and the time of a block (128 frames, 48 kHz) playing a full pattern on all three sequencers.
import { readFileSync } from 'node:fs';
import { ClapHost } from 'file:///C:/Users/Mani%20Weber/Projects/faustwave/faustwave-ide/packages/webclap-host/dist/index.js';
const t0 = performance.now();
const h = await ClapHost.loadBundle(readFileSync(process.argv[2] ?? new URL('out/tristep.wclap.tar.gz', import.meta.url)));
console.log('params', h.params.length, 'load ms', Math.round(performance.now() - t0));
h.activate(48000, 128); h.startProcessing();
const ev = h.params.filter((p) => /^(SEQ1|SEQ2)\/P 0$|P 0\/tracks/.test(p.module) || /^T /.test(p.module)).slice(0, 400).map((p) => ({ time: 0, type: 'param', id: p.id, value: 1 }));
const blocks = 3750; // 10 s
const t1 = performance.now();
for (let b = 0; b < blocks; b++) { h.setTransport(true, 120, (b * 128 * 2) / 48000); h.process(b === 0 ? ev : []); h.sentNotes(); }
const ms = (performance.now() - t1) / blocks;
console.log('ms per block', ms.toFixed(4), 'of', (128 / 48).toFixed(3), '→', ((ms / (128 / 48)) * 100).toFixed(1), '% of real time');
