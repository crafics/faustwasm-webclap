// Builds Tristep: its page (Vite), then the plugin (the CLI of this repository) — out/tristep.wclap.tar.gz.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const root = fileURLToPath(new URL('../../../../', import.meta.url)); // the monorepo
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit', timeout: 300_000 });
run(process.execPath, [`${root}node_modules/vite/bin/vite.js`, 'build', '.', '--config', 'vite.config.mjs', '--base', './', '--target', 'esnext', '--outDir', '../gui-out', '--emptyOutDir', '--logLevel', 'warn'], `${here}tristep-gui`);
run(process.execPath, [`${root}packages/cli/dist/faustwave.mjs`, 'build', 'plugin', 'tristep.dsp', '--sources', '--gui', 'gui-out', '--gui-size', '1400x600', '--out', 'out'], here);
