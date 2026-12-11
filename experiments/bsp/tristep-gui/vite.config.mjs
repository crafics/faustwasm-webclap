// Tristep's page, bundled against this package's own gui (dist/gui.js).
import { fileURLToPath } from 'node:url';
export default {
  resolve: { alias: { '@faustwave/faustwasm-webclap/gui': fileURLToPath(new URL('../../../dist/gui.js', import.meta.url)) } },
};
