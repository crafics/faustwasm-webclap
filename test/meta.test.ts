/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 */

// A control's Faust metadata as this package reads it — the one meaning a host's UI reads it with too.

import { describe, expect, it } from 'vitest';
import { declaredOf, isHidden, menuOf, midiCcOf, paramIdOf } from '../src/plugin.js';

const control = (...meta: Record<string, string>[]) => ({ type: 'hslider', meta });

describe("a control's Faust metadata", () => {
  it('the MIDI controller it listens to — a ctrl, with a channel or not; none for a key or the pitch wheel', () => {
    expect(midiCcOf(control({ midi: 'ctrl 74' }))).toBe(74);
    expect(midiCcOf(control({ midi: 'ctrl 0 3' }))).toBe(0);
    expect(midiCcOf(control({ midi: 'key 60' }))).toBeUndefined();
    expect(midiCcOf(control({ midi: 'pitchwheel' }))).toBeUndefined();
    // the transport's sync beside a ctrl: the ctrl still counts
    expect(midiCcOf(control({ midi: 'clock' }, { midi: 'ctrl 20' }))).toBe(20);
    expect(midiCcOf(control())).toBeUndefined();
  });

  it("hidden: [hidden:1], and a control the transport plays — not a bargraph that is fed by it", () => {
    expect(isHidden(control({ hidden: '1' }))).toBe(true);
    expect(isHidden(control({ hidden: 'true' }))).toBe(false);
    expect(isHidden(control({ midi: 'start' }))).toBe(true);
    expect(isHidden({ type: 'hbargraph', meta: [{ midi: 'clock' }] })).toBe(false);
  });

  it("a menu's names, the compiler's quotes as hyphens or the source's", () => {
    expect(menuOf(control({ style: "menu{-la-:2;-na-:3}" }))).toEqual([{ label: 'la', value: 2 }, { label: 'na', value: 3 }]);
    expect(menuOf(control({ style: "radio{'a-b':0;'c':1e1}" }))).toEqual([{ label: 'a-b', value: 0 }, { label: 'c', value: 10 }]);
    expect(menuOf(control({ style: 'knob' }))).toEqual([]);
  });
});

describe('what a patch and its package say', () => {
  it("declaredOf: name, author, version, license, description as Faust's meta has them; a name the compiler gave from the file is not one", () => {
    const json = { meta: [{ name: 'tone' }, { filename: 'tone.dsp' }, { author: ' Ann ' }, { description: 'A tone.' }] } as never;
    expect(declaredOf(json)).toEqual({ author: 'Ann', description: 'A tone.' });
  });

  it("paramIdOf: a control's CLAP id by its Faust address, from plugin.json; an address it lacks, named", () => {
    const description = { params: [{ id: 7, address: '/ICE/bass/slide/glide' }, { id: 9, address: '/ICE/lead/slide/glide' }], bargraphs: [] };
    const files = new Map([['plugin.json', new TextEncoder().encode(JSON.stringify(description))]]);
    expect(paramIdOf(files, '/ICE/lead/slide/glide')).toBe(9);
    expect(() => paramIdOf(files, '/ICE/slide/glide')).toThrow('no control at /ICE/slide/glide — it has /ICE/bass/slide/glide, /ICE/lead/slide/glide');
    expect(() => paramIdOf(new Map(), '/a')).toThrow('the bundle has no plugin.json');
  });
});
