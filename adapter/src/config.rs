// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! The patch, as it is written in (little endian).
#![allow(unused_imports)]

use crate::*;

// 0 magic[8] | 8 flags (1: an instrument) | 12 faust_size | 16 effect_size | 20 voices | 24 faust_in | 28 faust_out | 32 out
// 36 freq | 40 gain | 44 gate | 48 menus u32, 52 their table u32 | 56 key | 60 vel  (indices in the "faust" module, NONE when absent)
// 64 params | 68 id[64] | 132 name[64] | 196 vendor[64] | 260 version[16] | 276 presets u32, 280 their table u32
// 284 gui u32 (1: the package carries a GUI — clap.gui + clap.webview) | 288 tail f64 (seconds; < 0: endless)
// 296 gui width u32 | 300 gui height u32 | 304 the description u32 (its text's offset, after the presets' table; 0: none)
// 308 samples u32, 312 their length u32 — the segment of the patch's soundfiles (faustwasm-webclap samples.ts; 0, 0 without)
// 316 the patch's MIDI channel u32 ([midichannel:N]: 1..16; 0 every channel)
// 320 freq[128] f64 — each MIDI key's frequency as faustwasm computes it (its pow, not ours: the same last bit)
// 1344 params × { 0 target u32 (0 "faust", 1 "effect"), 4 index u32, 8 min f64, 16 max f64, 24 init f64, 32 step f64,
//                40 name[32], 72 unit[16], 88 flags u32 (1 stepped, PARAM_OUTPUT a bargraph, PARAM_HIDDEN [hidden:1]),
//                92 clap id u32 (a hash of its Faust path: stable), 96 module[64] (the group it lies in; `a/b` where two groups share a name) }
//                — the controls, then the bargraphs: no CLAP params, told the page only (a bargraph's target: 0 "faust",
//                read from voice 0, 1 "effect" — as faustwasm reads a poly patch's output from its effect, else voice 0)
// the menus' table (config 52, from the block's start): menus × { 0 param u32 (its place above), 8 value f64, 16 label[24] }
// — a control's named values (`[style:menu{…}]`, `[style:radio{…}]`)
// (64 KB: about 400 controls)
pub const CFG_LEN: usize = 16777216;
pub(crate) const CFG_FREQ: usize = 320;
pub(crate) const CFG_PARAMS: usize = 1344;
pub(crate) const CFG_PARAM: usize = 160;
pub(crate) const CFG_MENU: usize = 40;
pub(crate) const MAX_PARAMS: usize = (CFG_LEN - CFG_PARAMS) / CFG_PARAM;
pub(crate) const NONE: u32 = u32::MAX;
pub(crate) const MAX_VOICES: usize = 32;
pub(crate) const MAX_CH: usize = 8;
/** (S0) the bargraphs' places and the sync controls' places, found once */
pub(crate) static mut OUTS: [u32; MAX_PARAMS] = [0; MAX_PARAMS];
pub(crate) static mut N_OUTS: usize = 0;
pub(crate) static mut SYNCS: [u32; 64] = [0; 64];
pub(crate) static mut N_SYNCS: usize = 0;
pub(crate) unsafe fn index_params() {
    N_OUTS = 0;
    N_SYNCS = 0;
    let mut i = 0;
    while i < params() {
        if is_output(i) {
            OUTS[N_OUTS] = i as u32;
            N_OUTS += 1;
        }
        if cfg_u32(param(i) + 88) & (SYNC_START | SYNC_STOP | SYNC_CLOCK | SYNC_SONGPOS) != 0 && N_SYNCS < 64 {
            SYNCS[N_SYNCS] = i as u32;
            N_SYNCS += 1;
        }
        i += 1;
    }
}
/** faustwasm's VOICE_STOP_LEVEL: a released voice whose RMS over a block falls below it (-90 dB) is free. */
pub(crate) const STOP_LEVEL: f64 = 3162e-8;

#[no_mangle]
pub static mut FAUSTWASM_WEBCLAP_CONFIG: [u8; CFG_LEN] = {
    let mut a = [0xAAu8; CFG_LEN];
    let m = *b"FAUSTWC2";
    let mut i = 0;
    while i < 8 {
        a[i] = m[i];
        i += 1;
    }
    a
};

pub(crate) unsafe fn cfg(off: usize) -> *const u8 {
    ptr::addr_of!(FAUSTWASM_WEBCLAP_CONFIG).cast::<u8>().add(off)
}
pub(crate) unsafe fn cfg_u32(off: usize) -> u32 {
    let mut b = [0u8; 4];
    let mut i = 0;
    while i < 4 {
        b[i] = ptr::read_volatile(cfg(off + i));
        i += 1;
    }
    u32::from_le_bytes(b)
}
pub(crate) unsafe fn cfg_f64(off: usize) -> f64 {
    f64::from_bits(cfg_u32(off) as u64 | (cfg_u32(off + 4) as u64) << 32)
}
pub(crate) unsafe fn instrument() -> bool {
    cfg_u32(8) & 1 != 0
}
pub(crate) unsafe fn params() -> usize {
    (cfg_u32(64) as usize).min(MAX_PARAMS)
}
pub(crate) unsafe fn voices() -> usize {
    if instrument() { (cfg_u32(20) as usize).clamp(1, MAX_VOICES) } else { 1 }
}
pub(crate) unsafe fn faust_in() -> usize {
    (cfg_u32(24) as usize).min(MAX_CH)
}
pub(crate) unsafe fn faust_out() -> usize {
    (cfg_u32(28) as usize).clamp(1, MAX_CH)
}
pub(crate) unsafe fn out_channels() -> usize {
    (cfg_u32(32) as usize).clamp(1, MAX_CH)
}
pub(crate) unsafe fn param(i: usize) -> usize {
    CFG_PARAMS + i * CFG_PARAM
}
pub(crate) unsafe fn param_id(i: usize) -> u32 {
    cfg_u32(param(i) + 92)
}
/** A control by its CLAP id — its place in the config; usize::MAX when there is none — a bargraph is none: it is no param (CLAP's params are the host's to control, params.h),
 *  only the page is told its value). */
pub(crate) unsafe fn index_of(id: u32) -> usize {
    let mut i = 0;
    while i < params() {
        if param_id(i) == id && !is_output(i) {
            return i;
        }
        i += 1;
    }
    usize::MAX
}
pub(crate) unsafe fn has_gui() -> bool {
    cfg_u32(284) & 1 != 0
}
