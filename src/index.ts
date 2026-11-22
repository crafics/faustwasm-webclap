/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

export { mergeWasm } from './merge.js';
export { packageFolder, pluginPackage, tar, untar, type PackageFiles } from './bundle.js';
export { measureTail } from './tail.js';
// parts to a plugin: the one way (the CLI's compilePlugin and a host that compiles its own parts)
export { buildPlugin, samplesFor } from './build.js';
export { INSTANCES, maximumPages, measureMemory, withMeasuredMemory, withMemoryMaximum } from './memory.js';
export { ClapHost, type ClapEvent, type ClapOut, type ClapParam, type ClapTransport } from './host.js';
export { conformance, type ConformanceResult, type ConformanceStatus } from './conformance.js';
export { MAX_SOUNDFILE_PARTS, type PluginSample } from './samples.js';
export { configure, soundfilesOf, pluginModule, pluginDescription, paramId, midiChannelOf, withTail, MAX_PARAMS, type FaustJson, type FaustPart, type PluginInfo } from './plugin.js';
// a control's Faust metadata as this package reads it — a host's UI reads it alike (one meaning, Faust's)
export { menuOf, isHidden, midiBits, midiCcOf, scaleOf, SYNC_BITS, type FaustControlMeta } from './plugin.js';
export { positionOf, valueAt, type ControlScale } from './scale.js';
export { PluginUi, askMessage, connect, gestureMessage, hostMessage, readHost, readState, valueMessage, isOutput, type ParamDescription, type ParamRef, type PluginDescription, type PluginState } from './ui.js';
export { compilePlugin, declaredOf, faustParts, voicesOf, type Compiler, type Declared, type Faustwasm, type Sounds } from './compile.js';
