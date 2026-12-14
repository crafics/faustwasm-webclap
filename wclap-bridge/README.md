# wclap-bridge, patched for Windows

The [wclap-bridge](https://github.com/WebCLAP/wclap-bridge) (WebCLAP, Boost Software License 1.0) is the native CLAP
plugin that loads `.wclap` bundles — how a native host (clap-validator, Bitwig, REAPER) plays our plugins. We use it to
test, nothing of ours depends on it. Its Windows build crashes as a WCLAP opens, and now and then once a host unloads it;
the three fixes here make it run; a fourth patch lets it show a plugin's presets. They are
reported upstream as text (grame/notes/2026-11-20-WCLAP-BRIDGE-WINDOWS-ISSUES.md) — until they are merged, build it so:

| Patch | Repo | On top of |
|---|---|---|
| `wclap-bridge-windows-path-nul.patch` — the scanned folder's path without its terminating NUL | WebCLAP/wclap-bridge | `cd11d22afbe2af350f24cd56e6e0536e5ca86452` |
| `wclap-bridge-windows-pin-library.patch` — the library pinned: after a host unloaded it, the next exception ran its unloaded code (Wasmtime's handler) — validate crashed in 10-50% of runs, `fuzz` at once | WebCLAP/wclap-bridge | the patch above |
| `wclap-bridge-preset-discovery.patch` — CLAP's preset discovery across the bridge, and preset-load's NULL location kept NULL. Without it the validator's three preset-discovery tests are skipped, not run | WebCLAP/wclap-bridge | the two above |
| `wclap-cpp-msvc-arena-order.patch` — `MemoryArenaPool::scoped` takes the reference before the pointer moves (MSVC) | WebCLAP/wclap-cpp (MIT, the bridge's submodule `modules/wclap-cpp`) | `4ad30038a25162e18183d28fa293a9e613b6f593` |

Known, not fixed: with the library pinned, a `clap_init` that fails once (`wclap_global_init`) is not tried again in
the same process — its counter stays up. A host started again initialises it.

```sh
git clone --recursive https://github.com/WebCLAP/wclap-bridge.git   # a short path: the build hits MAX_PATH
cd wclap-bridge && git checkout cd11d22 && git submodule update --init --recursive
git am <this folder>/wclap-bridge-windows-path-nul.patch <this folder>/wclap-bridge-windows-pin-library.patch \
       <this folder>/wclap-bridge-preset-discovery.patch
(cd modules/wclap-cpp && git checkout 4ad3003 && git am <this folder>/wclap-cpp-msvc-arena-order.patch)
```

Build (Windows, Visual Studio 2022 — its CMake and Ninja; checked with MSVC 19.44.35213), in a Developer prompt
(`vcvars64.bat`):

```bat
cd plugin
cmake -G Ninja -B out\dbg -DCMAKE_BUILD_TYPE=RelWithDebInfo
cmake --build out\dbg --target wclap-bridge-plugin_clap
```

→ `plugin/out/dbg/CLAP/wclap-bridge-plugin.clap`. It plays the `.wclap` bundles in `%LOCALAPPDATA%\Programs\Common\WCLAP`
(and `Common Files\WCLAP`); a native host sees each as `wclap:<its id>`. Check:
`clap-validator validate wclap-bridge-plugin.clap -p wclap:<id>`.
