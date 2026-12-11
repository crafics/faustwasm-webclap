// S0: how long Faust takes (and how much memory) for a .dsp — node time-faust.mjs <file.dsp> [timeout s]
import { spawn } from 'node:child_process';
const [file, limit = '300'] = process.argv.slice(2);
const t0 = performance.now();
const p = spawn('C:/Program Files/Faust/bin/faust.exe', ['-lang', 'wasm', file, '-o', file.replace(/\.dsp$/, '.wasm')], { stdio: ['ignore', 'ignore', 'pipe'] });
let err = '';
p.stderr.on('data', (d) => (err += d));
const kill = setTimeout(() => p.kill(), Number(limit) * 1000);
p.on('exit', (code) => {
  clearTimeout(kill);
  const s = ((performance.now() - t0) / 1000).toFixed(1);
  console.log(`${file.split(/[\\/]/).pop()}: ${code === 0 ? 'ok' : code === null ? `stopped after ${limit} s` : 'error ' + err.trim().slice(0, 200)} — ${s} s`);
});
