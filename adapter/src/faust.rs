// Copyright (c) 2026 Mani Weber
// SPDX-License-Identifier: MIT

//! The two Faust modules.
#![allow(unused_imports)]

use crate::*;

#[link(wasm_import_module = "faust")]
extern "C" {
    #[link_name = "compute"]
    pub(crate) fn voice_compute(dsp: u32, count: i32, inputs: u32, outputs: u32);
    #[link_name = "init"]
    pub(crate) fn voice_init(dsp: u32, sample_rate: i32);
    #[link_name = "setParamValue"]
    pub(crate) fn voice_set_raw(dsp: u32, index: i32, value: S);
    #[link_name = "getParamValue"]
    pub(crate) fn voice_get_raw(dsp: u32, index: i32) -> S;
}
#[link(wasm_import_module = "effect")]
extern "C" {
    #[link_name = "compute"]
    pub(crate) fn effect_compute(dsp: u32, count: i32, inputs: u32, outputs: u32);
    #[link_name = "init"]
    pub(crate) fn effect_init(dsp: u32, sample_rate: i32);
    #[link_name = "setParamValue"]
    pub(crate) fn effect_set_raw(dsp: u32, index: i32, value: S);
    #[link_name = "getParamValue"]
    pub(crate) fn effect_get_raw(dsp: u32, index: i32) -> S;
}

/** The Faust modules' sample: f64 for a patch compiled with -double, f32 by default (Faust's own default) - the
 *  adapter is built once for each (the cargo feature "single"). Their soundfiles' integers are as wide (faustwasm's
 *  Soundfile: fIntSize = fSampleSize). */
#[cfg(not(feature = "single"))]
pub(crate) type S = f64;
#[cfg(feature = "single")]
pub(crate) type S = f32;
#[cfg(not(feature = "single"))]
pub(crate) type I = i64;
#[cfg(feature = "single")]
pub(crate) type I = i32;
pub(crate) const SB: usize = core::mem::size_of::<S>();
/** The single build says so (an export of its own): a build of the package merges a patch only with its precision's. */
#[cfg(feature = "single")]
#[no_mangle]
pub extern "C" fn faustwasm_webclap_single() -> i32 {
    1
}
pub(crate) unsafe fn voice_set(dsp: u32, index: i32, value: f64) {
    voice_set_raw(dsp, index, value as S)
}
pub(crate) unsafe fn voice_get(dsp: u32, index: i32) -> f64 {
    voice_get_raw(dsp, index) as f64
}
pub(crate) unsafe fn effect_set(dsp: u32, index: i32, value: f64) {
    effect_set_raw(dsp, index, value as S)
}
pub(crate) unsafe fn effect_get(dsp: u32, index: i32) -> f64 {
    effect_get_raw(dsp, index) as f64
}
