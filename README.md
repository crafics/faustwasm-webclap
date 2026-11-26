# faustwasm-webclap

A [Faust](https://faust.grame.fr) patch as a WebCLAP plugin: one `.wasm` module without
imports that speaks [CLAP](https://cleveraudio.org), packed as `<Name>.wclap`.

```
npx faustwasm-webclap examples/keys.dsp --id com.example.warm-keys --name "Warm Keys"
→ Warm Keys.wclap/          module.wasm, LICENSE, THIRD-PARTY-NOTICES.md
→ Warm Keys.wclap.tar.gz    the same, as a web host takes it
```

It plays **as the patch plays in [faustwasm](https://github.com/grame-cncm/faustwasm), sample for sample** — the tests
render every case through both and expect a difference of 0.

Not to be confused with Faust's own `faust2clap`, which builds a native CLAP plugin through C++ and CMake. This
package makes the WebAssembly kind (WCLAP) — for hosts in a browser, and for a CLAP DAW through a wclap bridge — and
needs no toolchain to make one: it runs wherever faustwasm runs.

## How it works

Three wasm modules become one:

| Module | What it is |
|---|---|
| the adapter (`adapter/`, Rust, `no_std`, ~100 kB, most of it the config block) | the CLAP plugin: entry, factory, ports, params, state, notes, voices, the maths Faust imports |
| `faust` | the patch compiled by libfaust — an effect, or an instrument's voice |
| `effect` | an instrument's `effect = …` over the voices' sum, or a module passing its input through |

The Faust modules are compiled with imported memory (faustwasm's `createPolyDSPFactory`), in single precision as Faust
compiles by default, or in double with Faust's own `-double` (`--args "-ftz 2 -double"`); the adapter is built once for
each (`adapter.wasm`, `adapter-double.wasm`), and a patch is merged only with its precision's. What the adapter
must know of a patch — its controls, their ranges, which of them the notes play — is written into a config block in
the adapter's data before the merge (`src/plugin.ts`, `configure`). The merge (`src/merge.ts`) is a small wasm linker
of its own, in place of binaryen's `wasm-merge`: no dependencies, and it runs in a browser as in Node. No Rust is
needed to make a plugin — the built adapter ships with the package.

## What a plugin has

- **An effect or an instrument.** Voices as the patch declares them (`declare options "[nvoices:N]";` or
  `declare nvoices "N";`) or `--nvoices N`; a patch that takes no sound in is an instrument, as with `faust2clap`.
  A polyphonic instrument plays as faustwasm's poly dsp does: `freq` / `gain` / `gate` (and
  `key`, `vel`), voice stealing with its crossfade, a released voice free again below −90 dB.
- **Params**: every other control, automatable, with its unit and steps as text, its groups (`hgroup`, `vgroup`) as
  the param's module, a menu's or radio's values (`[style:menu{'Sine':0;'Saw':1}]`) by their names. A param's id is a hash of its Faust
  path — it stays the same while the control is where it is, so automation and saved states survive a changed patch.
- **Events on their sample**: notes, param values and MIDI split the block where they fall — an instrument's
  `effect` too, which plays after the voices: it is cut where one of its controls changed (faustwasm sets them at the
  block's start).
- **MIDI as faustwasm maps it**: `[midi:ctrl N]`, `[midi:ctrl N M]`, `[midi:pitchwheel]`, `[midi:key N]`,
  `[midi:keyon N]`, `[midi:keyoff N]`, `[midichannel:N]`; CC 120 / 123.
- **Transport** through Faust's own MIDI sync metadata: `[midi:start]` is 1 as the host's transport begins,
  `[midi:stop]` 0 as it ends, `[midi:clock]` toggles 24 times a quarter note at the host's tempo, on its sample. No hand turns
  them, so they are `CLAP_PARAM_IS_HIDDEN` params (as Faust's `[hidden:1]`): a host shows them to no one.
- **Soundfiles**: the decoded samples are carried in the module (a web host has no file system).
- **State** (`clap.state`), **latency** (none), **tail** (`clap.tail`, measured on the built plugin).
- **A page of its own** (`--ui <dir>`): any `index.html` is the plugin's interface, through `clap.gui` with the webview
  API and `clap.webview/3` — see below.
- **Bargraphs told the page**: each bargraph — Faust's output beside the sound — is told the plugin's page, with the
  controls' values, as the last block left it (`state.bargraphs`; `plugin.json` lists them as `bargraphs`). They are no
  CLAP params: in CLAP the host is the controller of the params (`ext/params.h`), and CLAP has no meters — as
  read-only params they failed the clap-validator's param tests. A host does not see them; a state carries the controls.

**Memory**: the module's own (exported), with no maximum declared — it grows as the instances in it need, as many as
a host makes (the wclap-bridge keeps one module for every track of a plugin). The advice to declare a realistic
maximum (wclap-host-js, "Plug-in memory") is for an imported memory, which a host makes.

Limits: 32 voices, 8 channels, one audio port in and out, 16 soundfiles; as many params as the config block holds
(`MAX_PARAMS`, 401 — controls and bargraphs together).

## The library

```ts
import { readFileSync } from 'node:fs';
import { compilePlugin, pluginPackage, packageFolder, tar } from '@crafics/faustwasm-webclap';

// faustwasm and a FaustCompiler of it, loaded as you load them (in Node: src/cli.ts shows how)
const adapter = new Uint8Array(readFileSync(new URL(import.meta.resolve('@crafics/faustwasm-webclap/adapter.wasm'))));
const { module, info, description, tail } = await compilePlugin(faustwasm, compiler, adapter, source, {
  id: 'com.example.warm-keys', // what is left out the patch's own `declare name / author / version` fill
});
const files = pluginPackage(module, licenseText);
const archive = tar(files); // gzip it: zlib, or a browser's CompressionStream
```

Step by step instead: `faustParts` (the two Faust modules), `pluginModule` (the merge), `measureTail` and `withTail`.
Playing a plugin — the tail measurement, the tests, the example pages — goes through
[webclap-host](https://github.com/crafics/webclap-host), a host for any WCLAP and a package of its own (this one
depends on it, never the other way).

## A page for your plugin

A plugin's interface is a web page — any page. `--ui <dir>` puts a folder with an `index.html` into the bundle, and
beside it what the page needs to reach the plugin:

- `plugin.json` — what the plugin is: its controls (their CLAP id, path, Faust address, groups, label, widget, range, step, unit,
  `[scale:log]`, `[style:…]` and a menu's named values) and its bargraphs (path, label, Faust address, range);
- `faustwasm-webclap-ui.js` — one small module without dependencies that talks to the plugin.

```js
import { connect } from './faustwasm-webclap-ui.js';

const plugin = await connect();
plugin.description.params; // every control of the patch
plugin.onState((state) => {
  state.values.get(id); // each param's value, by its id
  state.bargraphs; // each bargraph's value
  state.playing, state.tempo, state.beat; // the host's transport
});
plugin.begin('filter/cutoff'); // a hand takes a control (by its description, id, path or label) …
plugin.set('filter/cutoff', 1200);
plugin.end('filter/cutoff'); // … and lets go: the host records automation between the two
```

`examples/ui` is such a page for any patch — every control by its groups, menus, bargraphs, the transport — and the
pattern for one of your own. How it looks is one file beside it, `theme.css`. The plugin tells its page the host's own name
(`plugin.host`), so the page can look at home where it is shown: `themes/` holds a look for openDAW (its own colours)
and first approximations for Bitwig and Ableton Live. A look of your own is one more file there, or a `theme.css` in a
folder given after — `--ui examples/ui --ui my-look/`. `examples/host` shows a plugin with its page without a DAW:

```
npm run build
npm run example    # http://localhost:8080/host/?plugin=../plugins/Faust%20Keys.wclap/
```

The page's address is a `file:` URI under the bundle's path the host gave at init, as `clap.webview/3` asks; the
messages themselves are described at `webview_receive` and `tell_page` in `adapter/src/lib.rs`. A page that draws
with canvas, WebGL or a framework is as welcome as one of sliders.

## In the browser

Both halves run in a browser. A plugin made here plays in a WebCLAP host on the web (tried in openDAW). And the tool
itself needs no server: with faustwasm on the page, a patch is compiled, made a plugin, played and offered as a
`.wclap.tar.gz` right there — the library has no dependencies and uses nothing of Node.

```
npm run build
npm run example    # http://localhost:8080/
```

The page (`examples/browser`, no bundler) compiles the patch in its text field, shows what the plugin is and — live,
in a small host of its own — the page the plugin brings along, in the look of a host of your choice,
plays two seconds of it and gives the package as a download; below it the example patches (`examples/*.dsp`: a synth,
a plucked string, an echo, a tremolo with a bargraph, a gate on the host's clock), each to load, to open with its
page, to download. Tried in Chrome. `npm run example` lays the examples
out as a small site (`site/`) and serves it on this machine; the same site is the repository's GitHub Pages.

## Building

```
npm install
npm run build     # the adapter (cargo, target wasm32-unknown-unknown) and the library → dist/
npm test          # against faustwasm, sample for sample
```

Rust with `rustup target add wasm32-unknown-unknown`; Node 22 or later.

## Licence

MIT — the tool, and so the adapter inside every plugin made with it. The crates the adapter is built from keep theirs:
`THIRD-PARTY-NOTICES.md` goes into every package the command writes. The patch's own licence is yours:
`--license <file>`.
