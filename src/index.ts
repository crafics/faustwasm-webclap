/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

export { mergeWasm } from './merge.js';
export { packageFolder, pluginPackage, tar, untar, type PackageFiles } from './bundle.js';
export { measureTail } from './tail.js';
export { ClapHost, type ClapEvent, type ClapOut, type ClapParam } from './host.js';
export { MAX_SOUNDFILE_PARTS, type PluginSample } from './samples.js';
export { configure, soundfilesOf, pluginModule, pluginParams, pluginBargraphs, pluginDescription, paramId, withTail, MAX_PARAMS, MAX_BARGRAPHS, type FaustJson, type FaustPart, type PluginInfo } from './plugin.js';
export { PluginUi, askMessage, connect, gestureMessage, readState, valueMessage, type BargraphDescription, type ParamDescription, type ParamRef, type PluginDescription, type PluginState } from './ui.js';
export { compilePlugin, faustParts, voicesOf, type Compiler, type Faustwasm, type Sounds } from './compile.js';
