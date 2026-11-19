/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

export { mergeWasm } from './merge.js';
export { packageFolder, pluginPackage, tar, untar, type PackageFiles } from './bundle.js';
export { measureTail } from './tail.js';
export { ClapHost, type ClapEvent, type ClapOut, type ClapParam } from './host.js';
export { MAX_SOUNDFILE_PARTS, type PluginSample } from './samples.js';
export { configure, soundfilesOf, pluginModule, pluginParams, pluginBargraphs, paramId, withTail, MAX_PARAMS, MAX_BARGRAPHS, type FaustJson, type FaustPart, type PluginInfo } from './plugin.js';
export { compilePlugin, faustParts, voicesOf, type Compiler, type Faustwasm, type Sounds } from './compile.js';
