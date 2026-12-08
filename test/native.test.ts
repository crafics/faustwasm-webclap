// Each kind of patch through the NATIVE clap-validator (through the
// wclap-bridge, scripts/validator.mjs) — and the carried-over tests (webclap-host's validate) must say the same: the same
// tests, the same failures. Each kind a plugin is built as: an effect, an instrument, a bargraph, a note effect, presets (the validator's
// preset-discovery tests), a page (clap.gui, clap.webview/3). Runs where the validator and the bridge are named
// (CLAP_VALIDATOR, WCLAP_BRIDGE, or validator.local.json — scripts/validator.mjs); skipped elsewhere, and says so. The validator to use is the one webclap-host's validate follows (built from its
// commit, 5bc2ef3727).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { validate } from '@faustwave/webclap-host';
// @ts-expect-error - a script of this package, plain JavaScript
import { nativeTools, validateNative, wclapFolder } from '../scripts/validator.mjs';
import { moduleOf, PRECISIONS } from './faust.js';

const PATCHES = [
  { name: 'an effect', id: 'com.example.native.effect', voices: 0, source: 'import("stdfaust.lib");\ncut = hslider("cut[unit:Hz]", 800, 50, 5000, 1);\nprocess = par(i, 2, fi.highpass(1, cut) : ef.cubicnl(0.3, 0));\n' },
  { name: 'an instrument', id: 'com.example.native.synth', voices: 4, source: 'declare options "[nvoices:4]";\nimport("stdfaust.lib");\nfreq = hslider("freq", 440, 20, 8000, 0.01);\ngain = hslider("gain", 0.5, 0, 1, 0.01);\ngate = button("gate");\nbright = hslider("bright[unit:Hz]", 2400, 200, 9000, 1);\nprocess = os.sawtooth(freq) : fi.lowpass(2, bright) : *(en.adsr(0.005, 0.1, 0.6, 0.15, gate) * gain) <: _, _;\n' },
  { name: 'an effect with a control and a bargraph', id: 'com.example.native.metered', voices: 0, source: 'import("stdfaust.lib");\ndepth = hslider("depth", 0.5, 0, 1, 0.01);\nprocess = par(i, 2, *(1 - depth * (os.osc(5) + 1) / 2)) : (_ <: attach(_, an.amp_follower(0.1) : hbargraph("level", 0, 1))), _;\n' },
  // (its presets: the validator's preset-discovery tests crawl and load them)
  { name: 'an effect with presets', id: 'com.example.native.presets', voices: 0, source: 'declare name "presets";\nprocess = *(hslider("level", 0.5, 0, 1, 0.01));\n', more: { presets: [{ name: 'Quiet', values: { '/presets/level': 0.1 } }, { name: 'Loud', values: { '/presets/level': 1 } }] } },
  // (both, as every plugin `faustwave build plugin` makes with presets)
  { name: 'an effect with presets and a page', id: 'com.example.native.both', voices: 0, source: 'declare name "both";\nprocess = *(hslider("level", 0.5, 0, 1, 0.01));\n', more: { gui: { width: 360, height: 200 }, presets: [{ name: 'Quiet', values: { '/both/level': 0.1 } }, { name: 'Loud', values: { '/both/level': 1 } }] } },
  // (a note effect: a bargraph tagged [midi:keyon N] sends notes — a note output port, no audio ports; a control that hears a
  // key, a note input beside it)
  { name: 'a note effect', id: 'com.example.native.notes', voices: 0, source: 'held = checkbox("held[midi:key 48]");\nnote = hslider("note", 0, 0, 1, 0.01) * held : hbargraph("c4[midi:keyon 60]", 0, 1);\nprocess = attach(0, note);\n' },
  // (a page: clap.gui with the webview API, resizable, and clap.webview/3)
  { name: 'an instrument with a page', id: 'com.example.native.paged', voices: 4, source: 'declare options "[nvoices:4]";\nimport("stdfaust.lib");\nfreq = hslider("freq", 440, 20, 8000, 0.01);\ngain = hslider("gain", 0.5, 0, 1, 0.01);\ngate = button("gate");\nprocess = os.osc(freq) * en.ar(0.01, 0.2, gate) * gain <: _, _;\n', more: { gui: { width: 480, height: 240 } } },
];

/** What the validator fails, by patch — none. (Measured 26.11., P1: the patch with a bargraph failed
 *  param-set-wrong-namespace while a bargraph was a read-only param; since E2 it is no param.) The validator is the one built
 *  from its source (5bc2ef3), not the 0.4.1 release: that deadlocks in preset discovery at a second preset (fixed upstream
 *  in 91ee840, 23.10., in no release yet) and divides by zero in param-conversions on a plugin without params (02.12.). */
const KNOWN: Record<string, string[]> = {};


const tools = nativeTools();
const ready = !!(tools.validator && tools.bridge && wclapFolder());
// (not run: said, not silent — a green suite without it has not been validated natively)
if (!ready) console.warn('\n!! T2 NOT RUN: no native clap-validator / wclap-bridge named (CLAP_VALIDATOR, WCLAP_BRIDGE or validator.local.json) — NOT validated natively\n');
const tmp = ready ? mkdtempSync(path.join(os.tmpdir(), 'faustwasm-webclap-native-')) : '';
afterAll(() => tmp && rmSync(tmp, { recursive: true, force: true }));

describe.skipIf(!ready)('T2 + T3: the native clap-validator, and the carried-over tests saying the same', () => {
  for (const precision of PRECISIONS) for (const p of PATCHES) {
    it(`${p.name}, ${precision} precision`, async () => {
      const module = await moduleOf(p.source, p.id, p.voices, precision, 'more' in p ? p.more : {});
      const bundle = path.join(tmp, `${p.id}.${precision}.wclap`);
      mkdirSync(bundle, { recursive: true });
      writeFileSync(path.join(bundle, 'module.wasm'), module);
      const [native] = validateNative({ bundle, id: p.id });
      expect(native, 'the validator gave no result (it crashed)').not.toBeNull();
      const ported = await validate(module);
      // (anything but success (the validator's word; 'passed' the carried-over tests'), skipped, a warning: failed — a test the
      // validator stopped is 'crashed', not 'failed')
      const failed = (r: { test: string; status: string }[]) => r.filter((t) => !['success', 'passed', 'skipped', 'warning'].includes(t.status)).map((t) => t.test).sort();
      // T2: what the validator says
      // (what failed, with the validator's status and words — said in the failure)
      const said = native.filter((t: { test: string }) => failed(native).includes(t.test)).map((t: { test: string; status: string; details: string }) => `${t.test} [${t.status}]: ${String(t.details).slice(0, 400)}`);
      expect(failed(native), said.join(' | ')).toEqual(KNOWN[p.name] ?? []);
      // T3: the carried-over tests are the validator's (ours, fw-*, beside them) and fail where it fails
      expect(ported.map((t) => t.test).filter((t) => !t.startsWith('fw-')).sort()).toEqual(native.map((t: { test: string }) => t.test).sort());
      // (but for what the validator itself gets wrong — KNOWN)
      expect(failed(ported)).toEqual(failed(native).filter((t) => !(KNOWN[p.name] ?? []).includes(t)));
    }, 300_000);
  }
});
